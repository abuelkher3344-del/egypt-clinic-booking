import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AppointmentPublic,
  AppointmentStatus,
  BookingMode,
  ClinicConfig,
  ProviderItem,
  ServiceItem,
  TimeSlotItem,
  UserRole,
} from './types.js';
import {
  buildWhatsAppLink,
  decryptField,
  encryptField,
  hmacPhone,
  normalizeEgyptPhone,
} from './security.js';
import {
  type CairoNow,
  formatArabicTime12h,
  getArabicDayName,
  getCairoNow,
  getDayOfWeek,
  isValidDateStr,
  minutesToTime,
  parseTimeToMinutes,
} from './time.js';

export class BookingValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BookingValidationError';
  }
}

export class SlotConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SlotConflictError';
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class ForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ForbiddenError';
  }
}

const SLICE_MINUTES = 5;

function getModeCatalog(config: ClinicConfig, mode: BookingMode): {
  services: ServiceItem[];
  providers: ProviderItem[];
} {
  if (mode === 'human') {
    return {
      services: config.human.visitTypes,
      providers: config.human.providers,
    };
  }
  return {
    services: config.vet.services,
    providers: config.vet.providers,
  };
}

function getLockScopeProviderId(config: ClinicConfig, providerId: string): string {
  return config.schedule.allowConcurrentProviders ? providerId : '__FACILITY_GLOBAL__';
}

function getBreakWindow(config: ClinicConfig): { start: number; end: number } | null {
  const { breakStart, breakEnd } = config.schedule;
  if (!breakStart || !breakEnd) return null;
  const start = parseTimeToMinutes(breakStart);
  const end = parseTimeToMinutes(breakEnd);
  if (end <= start) return null;
  return { start, end };
}

function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && aEnd > bStart;
}

export function getAvailableSlots(
  db: DatabaseSync,
  config: ClinicConfig,
  params: {
    date: string;
    providerId: string;
    serviceId?: string;
    mode?: BookingMode;
    nowOverride?: CairoNow;
  }
): {
  date: string;
  dayNameAr: string;
  isWorkingDay: boolean;
  slots: TimeSlotItem[];
} {
  if (!isValidDateStr(params.date)) {
    throw new BookingValidationError('تاريخ الموعد غير صالح.');
  }

  const mode: BookingMode = params.mode || config.facility.mode;
  const catalog = getModeCatalog(config, mode);
  const provider = catalog.providers.find((p) => p.id === params.providerId && p.active);
  if (!provider) {
    throw new BookingValidationError('الطبيب أو المختص المحدد غير متاح حالياً.');
  }

  const service = params.serviceId
    ? catalog.services.find((s) => s.id === params.serviceId && s.active)
    : catalog.services.find((s) => s.active);
  const durationMinutes = service?.durationMinutes || config.schedule.slotStepMinutes || 15;

  const dayOfWeek = getDayOfWeek(params.date);
  const dayNameAr = getArabicDayName(params.date);
  const isWorkingDay = config.schedule.workingDays.includes(dayOfWeek);

  const openMin = parseTimeToMinutes(config.schedule.openTime);
  const closeMin = parseTimeToMinutes(config.schedule.closeTime);
  const step = Math.max(5, config.schedule.slotStepMinutes || 15);
  const brk = getBreakWindow(config);
  const cairoNow = getCairoNow(params.nowOverride);
  const minAllowedToday = cairoNow.minutes + (config.schedule.minAdvanceMinutes || 0);

  const lockProviderId = getLockScopeProviderId(config, provider.id);
  const lockedRows = db
    .prepare('SELECT slot_minute FROM slot_locks WHERE provider_id = ? AND appointment_date = ?')
    .all(lockProviderId, params.date) as Array<{ slot_minute: number }>;
  const lockedSet = new Set(lockedRows.map((r) => r.slot_minute));

  const slots: TimeSlotItem[] = [];
  for (let m = openMin; m < closeMin; m += step) {
    const time = minutesToTime(m);
    const labelAr = formatArabicTime12h(time);
    const slotEnd = m + durationMinutes;

    if (!isWorkingDay) {
      slots.push({ time, labelAr, minutes: m, state: 'closed' });
      continue;
    }

    if (params.date < cairoNow.date || (params.date === cairoNow.date && m <= minAllowedToday)) {
      slots.push({ time, labelAr, minutes: m, state: 'past' });
      continue;
    }

    if (brk && m >= brk.start && m < brk.end) {
      slots.push({ time, labelAr, minutes: m, state: 'break' });
      continue;
    }

    // Check if any 5-minute slice in [m, m + duration) is locked
    let hasBookedConflict = false;
    for (let s = m; s < slotEnd; s += SLICE_MINUTES) {
      if (lockedSet.has(s)) {
        hasBookedConflict = true;
        break;
      }
    }
    if (hasBookedConflict) {
      slots.push({ time, labelAr, minutes: m, state: 'booked' });
      continue;
    }

    if (slotEnd > closeMin || (brk && rangesOverlap(m, slotEnd, brk.start, brk.end))) {
      slots.push({ time, labelAr, minutes: m, state: 'insufficient_time' });
      continue;
    }

    slots.push({ time, labelAr, minutes: m, state: 'available' });
  }

  return { date: params.date, dayNameAr, isWorkingDay, slots };
}

export interface CreateAppointmentInput {
  mode?: BookingMode;
  userId?: string | null;
  providerId: string;
  serviceId: string;
  animalType?: string | null;
  petName?: string | null;
  customerName: string;
  customerPhone: string;
  notes?: string;
  appointmentDate: string;
  startTime: string;
  nowOverride?: CairoNow;
}

export interface RawAppointmentRow {
  id: string;
  reference_code: string;
  mode: BookingMode;
  user_id: string | null;
  provider_id: string;
  provider_name: string;
  specialty_or_category: string;
  service_id: string;
  service_name: string;
  animal_type: string | null;
  pet_name: string | null;
  customer_name: string;
  phone_hash: string;
  phone_encrypted: string;
  notes_encrypted: string | null;
  appointment_date: string;
  day_name_ar: string;
  start_time: string;
  end_time: string;
  start_minutes: number;
  end_minutes: number;
  duration_minutes: number;
  price_egp: number;
  status: AppointmentStatus;
  created_at: string;
  updated_at: string;
}

export function formatAppointmentPublic(row: RawAppointmentRow, config: ClinicConfig): AppointmentPublic {
  const customerPhone = decryptField(row.phone_encrypted);
  const notes = decryptField(row.notes_encrypted);
  const startTimeLabel = formatArabicTime12h(row.start_time);

  return {
    id: row.id,
    referenceCode: row.reference_code,
    mode: row.mode,
    userId: row.user_id,
    providerId: row.provider_id,
    providerName: row.provider_name,
    specialtyOrCategory: row.specialty_or_category,
    serviceId: row.service_id,
    serviceName: row.service_name,
    animalType: row.animal_type,
    petName: row.pet_name,
    customerName: row.customer_name,
    customerPhone,
    notes,
    appointmentDate: row.appointment_date,
    dayNameAr: row.day_name_ar,
    startTime: row.start_time,
    endTime: row.end_time,
    startMinutes: row.start_minutes,
    endMinutes: row.end_minutes,
    durationMinutes: row.duration_minutes,
    priceEgp: row.price_egp,
    status: row.status,
    whatsappUrl: buildWhatsAppLink({
      clinicWhatsapp: config.facility.whatsappNumber,
      clinicName: config.facility.clinicName,
      referenceCode: row.reference_code,
      mode: row.mode,
      customerName: row.customer_name,
      customerPhone,
      providerName: row.provider_name,
      serviceName: row.service_name,
      animalType: row.animal_type,
      petName: row.pet_name,
      dayNameAr: row.day_name_ar,
      appointmentDate: row.appointment_date,
      startTimeLabel,
      durationMinutes: row.duration_minutes,
      priceEgp: row.price_egp,
      address: config.facility.address,
    }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function generateReferenceCode(mode: BookingMode, dateStr: string): string {
  const prefix = mode === 'vet' ? 'VET' : 'CLN';
  const compactDate = dateStr.replace(/-/g, '');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${prefix}-${compactDate}-${rand}`;
}

export function createAppointmentAtomic(
  db: DatabaseSync,
  config: ClinicConfig,
  input: CreateAppointmentInput
): AppointmentPublic {
  const mode: BookingMode = input.mode || config.facility.mode;
  if (mode !== config.facility.mode) {
    throw new BookingValidationError('وضع الحجز المطلوب لا يطابق وضع التشغيل النشط حالياً في العيادة.');
  }

  const customerName = String(input.customerName || '').trim();
  if (customerName.length < 3 || customerName.length > 80) {
    throw new BookingValidationError('يرجى إدخال الاسم بالكامل (3 أحرف على الأقل).');
  }

  let normalizedPhone: string;
  try {
    normalizedPhone = normalizeEgyptPhone(input.customerPhone);
  } catch (err) {
    throw new BookingValidationError((err as Error).message);
  }

  if (!isValidDateStr(input.appointmentDate)) {
    throw new BookingValidationError('تاريخ الموعد غير صالح.');
  }

  let startMinutes: number;
  try {
    startMinutes = parseTimeToMinutes(input.startTime);
  } catch (err) {
    throw new BookingValidationError((err as Error).message);
  }

  const catalog = getModeCatalog(config, mode);
  const provider = catalog.providers.find((p) => p.id === input.providerId && p.active);
  if (!provider) {
    throw new BookingValidationError('يرجى اختيار الطبيب أو المختص المتاح.');
  }

  const service = catalog.services.find((s) => s.id === input.serviceId && s.active);
  if (!service) {
    throw new BookingValidationError('يرجى اختيار نوع الزيارة أو الخدمة المتاحة.');
  }

  let animalType: string | null = null;
  let petName: string | null = null;
  if (mode === 'vet') {
    const rawAnimal = String(input.animalType || '').trim();
    if (!rawAnimal) {
      throw new BookingValidationError('يرجى تحديد نوع الحيوان للعيادة البيطرية.');
    }
    animalType = rawAnimal;
    petName = input.petName ? String(input.petName).trim().slice(0, 60) : null;
  }

  const dayOfWeek = getDayOfWeek(input.appointmentDate);
  if (!config.schedule.workingDays.includes(dayOfWeek)) {
    throw new BookingValidationError('اليوم المختار إجازة رسمية خارج أيام العمل.');
  }

  const cairoNow = getCairoNow(input.nowOverride);
  const minAllowedToday = cairoNow.minutes + (config.schedule.minAdvanceMinutes || 0);
  if (
    input.appointmentDate < cairoNow.date ||
    (input.appointmentDate === cairoNow.date && startMinutes <= minAllowedToday)
  ) {
    throw new BookingValidationError('لا يمكن حجز موعد في تاريخ أو وقت قديم أو منتهٍ.');
  }

  const openMin = parseTimeToMinutes(config.schedule.openTime);
  const closeMin = parseTimeToMinutes(config.schedule.closeTime);
  const durationMinutes = Math.max(SLICE_MINUTES, service.durationMinutes);
  const endMinutes = startMinutes + durationMinutes;

  if (startMinutes < openMin || endMinutes > closeMin) {
    throw new BookingValidationError(
      `الموعد خارج ساعات العمل الرسمية (${config.schedule.openTime} - ${config.schedule.closeTime}).`
    );
  }

  const brk = getBreakWindow(config);
  if (brk && rangesOverlap(startMinutes, endMinutes, brk.start, brk.end)) {
    throw new BookingValidationError(
      `الموعد يتعارض مع فترة الاستراحة الرسمية (${config.schedule.breakStart} - ${config.schedule.breakEnd}).`
    );
  }

  if (startMinutes % SLICE_MINUTES !== 0) {
    throw new BookingValidationError('توقيت البداية يجب أن يكون من مضاعفات 5 دقائق.');
  }

  const priceEgp =
    provider.feeOverrideEgp !== null && provider.feeOverrideEgp !== undefined
      ? Number(provider.feeOverrideEgp)
      : Number(service.priceEgp);

  const lockProviderId = getLockScopeProviderId(config, provider.id);
  const appointmentId = crypto.randomUUID();
  const referenceCode = generateReferenceCode(mode, input.appointmentDate);
  const dayNameAr = getArabicDayName(input.appointmentDate);
  const startTime = minutesToTime(startMinutes);
  const endTime = minutesToTime(endMinutes);
  const nowIso = new Date().toISOString();
  const phoneHash = hmacPhone(normalizedPhone);
  const phoneEncrypted = encryptField(normalizedPhone);
  const notesEncrypted = encryptField(String(input.notes || '').trim().slice(0, 500));

  db.exec('BEGIN IMMEDIATE');
  try {
    // 1. Strict interval overlap check inside exclusive write transaction
    const overlap = config.schedule.allowConcurrentProviders
      ? (db
          .prepare(
            `SELECT id, start_time, end_time FROM appointments
             WHERE provider_id = ?
               AND appointment_date = ?
               AND status != 'cancelled'
               AND start_minutes < ?
               AND end_minutes > ?
             LIMIT 1`
          )
          .get(provider.id, input.appointmentDate, endMinutes, startMinutes) as
          | { id: string; start_time: string; end_time: string }
          | undefined)
      : (db
          .prepare(
            `SELECT id, start_time, end_time FROM appointments
             WHERE appointment_date = ?
               AND status != 'cancelled'
               AND start_minutes < ?
               AND end_minutes > ?
             LIMIT 1`
          )
          .get(input.appointmentDate, endMinutes, startMinutes) as
          | { id: string; start_time: string; end_time: string }
          | undefined);

    if (overlap) {
      throw new SlotConflictError(
        `هذا الموعد (${startTime}) محجوز أو متداخل مع موعد آخر (${overlap.start_time} - ${overlap.end_time}). يرجى اختيار ساعة أخرى.`
      );
    }

    // 2. Insert appointment row (also guarded by partial UNIQUE index on active start_time)
    db.prepare(`
      INSERT INTO appointments (
        id, reference_code, mode, user_id, provider_id, provider_name,
        specialty_or_category, service_id, service_name, animal_type, pet_name,
        customer_name, phone_hash, phone_encrypted, notes_encrypted,
        appointment_date, day_name_ar, start_time, end_time,
        start_minutes, end_minutes, duration_minutes, price_egp,
        status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?)
    `).run(
      appointmentId,
      referenceCode,
      mode,
      input.userId || null,
      provider.id,
      provider.name,
      provider.specialty,
      service.id,
      service.name,
      animalType,
      petName,
      customerName,
      phoneHash,
      phoneEncrypted,
      notesEncrypted,
      input.appointmentDate,
      dayNameAr,
      startTime,
      endTime,
      startMinutes,
      endMinutes,
      durationMinutes,
      priceEgp,
      nowIso,
      nowIso
    );

    // 3. Insert 5-minute lock slices into slot_locks PRIMARY KEY
    const insertLock = db.prepare(
      'INSERT INTO slot_locks (provider_id, appointment_date, slot_minute, appointment_id) VALUES (?, ?, ?, ?)'
    );
    for (let s = startMinutes; s < endMinutes; s += SLICE_MINUTES) {
      insertLock.run(lockProviderId, input.appointmentDate, s, appointmentId);
    }

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error if already rolled back
    }
    const msg = (err as Error).message || '';
    if (err instanceof SlotConflictError) {
      throw err;
    }
    if (msg.includes('UNIQUE constraint failed') || msg.includes('SQLITE_CONSTRAINT')) {
      throw new SlotConflictError('تم حجز هذا الموعد للتو في نفس اللحظة. يرجى اختيار توقيت متاح آخر.');
    }
    throw err;
  }

  const created = db.prepare('SELECT * FROM appointments WHERE id = ?').get(appointmentId) as unknown as RawAppointmentRow;
  return formatAppointmentPublic(created, config);
}

export function updateAppointmentStatusAtomic(
  db: DatabaseSync,
  config: ClinicConfig,
  appointmentId: string,
  newStatus: AppointmentStatus,
  actor: { userId: string; role: UserRole }
): AppointmentPublic {
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db.prepare('SELECT * FROM appointments WHERE id = ?').get(appointmentId) as unknown as
      | RawAppointmentRow
      | undefined;
    if (!existing) {
      throw new NotFoundError('الحجز المطلوب غير موجود.');
    }

    const isAdminOrStaff = actor.role === 'admin' || actor.role === 'staff';
    if (!isAdminOrStaff) {
      if (newStatus !== 'cancelled' || existing.user_id !== actor.userId) {
        throw new ForbiddenError('غير مصرح لك بتعديل هذا الحجز.');
      }
    }

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE appointments SET status = ?, updated_at = ? WHERE id = ?').run(
      newStatus,
      nowIso,
      appointmentId
    );

    if (newStatus === 'cancelled') {
      db.prepare('DELETE FROM slot_locks WHERE appointment_id = ?').run(appointmentId);
    }

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }

  const updated = db.prepare('SELECT * FROM appointments WHERE id = ?').get(appointmentId) as unknown as RawAppointmentRow;
  return formatAppointmentPublic(updated, config);
}
