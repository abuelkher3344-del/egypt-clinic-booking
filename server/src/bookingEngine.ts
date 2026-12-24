import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AppointmentPublic,
  AppointmentStatus,
  BlockedPeriod,
  BookingConfirmationMode,
  BookingMode,
  ClinicConfig,
  ProviderItem,
  ServiceCategory,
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
  addDaysUtc,
  formatArabicTime12h,
  getArabicDayName,
  getCairoNow,
  getDayOfWeek,
  isValidDateStr,
  normalizeTimeToHms,
  parseTimeToSeconds,
  secondsToTimeHm,
  secondsToTimeHms,
} from './time.js';
import { writeAuditLog } from './db.js';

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

function getModeCatalog(config: ClinicConfig, mode: BookingMode): {
  services: ServiceItem[];
  providers: ProviderItem[];
} {
  if (mode === 'human') {
    return { services: config.human.visitTypes, providers: config.human.providers };
  }
  return { services: config.vet.services, providers: config.vet.providers };
}

function getLockScopeProviderId(config: ClinicConfig, providerId: string): string {
  return config.schedule.allowConcurrentProviders ? providerId : '__FACILITY_GLOBAL__';
}

function getBreakWindowSeconds(config: ClinicConfig): { start: number; end: number } | null {
  const { breakStart, breakEnd } = config.schedule;
  if (!breakStart || !breakEnd) return null;
  const start = parseTimeToSeconds(breakStart);
  const end = parseTimeToSeconds(breakEnd);
  if (end <= start) return null;
  return { start, end };
}

function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && aEnd > bStart;
}

export function getBlockedPeriodsForDate(
  db: DatabaseSync,
  tenantId: string,
  date: string,
  providerId?: string
): BlockedPeriod[] {
  const rows = db
    .prepare(
      `SELECT * FROM blocked_periods
       WHERE tenant_id = ?
         AND date_from <= ?
         AND date_to >= ?
         AND (scope = 'facility' OR provider_id = ?)`
    )
    .all(tenantId, date, date, providerId || '') as Array<{
    id: string;
    tenant_id: string;
    scope: 'facility' | 'provider';
    provider_id: string | null;
    kind: BlockedPeriod['kind'];
    date_from: string;
    date_to: string;
    start_time_hms: string | null;
    end_time_hms: string | null;
    reason: string;
    created_by: string | null;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    tenantId: r.tenant_id,
    scope: r.scope,
    providerId: r.provider_id,
    kind: r.kind,
    dateFrom: r.date_from,
    dateTo: r.date_to,
    startTimeHms: r.start_time_hms,
    endTimeHms: r.end_time_hms,
    reason: r.reason,
    createdBy: r.created_by,
    createdAt: r.created_at,
  }));
}

function resolveWorkingWindowForDay(
  config: ClinicConfig,
  provider: ProviderItem,
  date: string,
  blocks: BlockedPeriod[]
): { isWorkingDay: boolean; openSec: number; closeSec: number; holidayReason?: string } {
  const holiday = blocks.find((b) => b.kind === 'holiday');
  if (holiday) {
    return {
      isWorkingDay: false,
      openSec: 0,
      closeSec: 0,
      holidayReason: holiday.reason || 'إجازة رسمية / استثنائية',
    };
  }

  const exceptional = blocks.find((b) => b.kind === 'exceptional_hours' && b.startTimeHms && b.endTimeHms);
  if (exceptional && exceptional.startTimeHms && exceptional.endTimeHms) {
    return {
      isWorkingDay: true,
      openSec: parseTimeToSeconds(exceptional.startTimeHms),
      closeSec: parseTimeToSeconds(exceptional.endTimeHms),
    };
  }

  const dayOfWeek = getDayOfWeek(date);
  const provDay = provider.weeklySchedule?.[dayOfWeek];
  if (provDay) {
    if (provDay.off) {
      return {
        isWorkingDay: false,
        openSec: 0,
        closeSec: 0,
        holidayReason: 'يوم راحة في جدول الطبيب',
      };
    }
    return {
      isWorkingDay: true,
      openSec: parseTimeToSeconds(provDay.open),
      closeSec: parseTimeToSeconds(provDay.close),
    };
  }

  const isClinicDay = config.schedule.workingDays.includes(dayOfWeek);
  return {
    isWorkingDay: isClinicDay,
    openSec: parseTimeToSeconds(config.schedule.openTime),
    closeSec: parseTimeToSeconds(config.schedule.closeTime),
    holidayReason: isClinicDay ? undefined : 'يوم إجازة أسبوعية للعيادة',
  };
}

export function getAvailableSlots(
  db: DatabaseSync,
  tenantId: string,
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
  holidayReason?: string;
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
  const durationSec = Math.max(60, (service?.durationMinutes || config.schedule.slotStepMinutes || 15) * 60);

  const dayNameAr = getArabicDayName(params.date);
  const blocks = getBlockedPeriodsForDate(db, tenantId, params.date, provider.id);
  const window = resolveWorkingWindowForDay(config, provider, params.date, blocks);

  const stepSec = Math.max(5, config.schedule.slotStepMinutes || 15) * 60;
  const brk = getBreakWindowSeconds(config);
  const cairoNow = getCairoNow(params.nowOverride);
  const minAllowedTodaySec = cairoNow.seconds + (config.schedule.minAdvanceMinutes || 0) * 60;

  const lockProviderId = getLockScopeProviderId(config, provider.id);
  const activeIntervals = db
    .prepare(
      `SELECT start_seconds, end_seconds FROM appointments
       WHERE tenant_id = ?
         AND appointment_date = ?
         AND status NOT IN ('cancelled', 'no_show')
         ${config.schedule.allowConcurrentProviders ? 'AND provider_id = ?' : ''}`
    )
    .all(
      ...(config.schedule.allowConcurrentProviders
        ? [tenantId, params.date, provider.id]
        : [tenantId, params.date])
    ) as Array<{ start_seconds: number; end_seconds: number }>;

  const manualLocks = blocks
    .filter((b) => b.kind === 'blocked_slot' && b.startTimeHms && b.endTimeHms)
    .map((b) => ({
      start: parseTimeToSeconds(b.startTimeHms!),
      end: parseTimeToSeconds(b.endTimeHms!),
      reason: b.reason,
    }));

  const exactLocks = db
    .prepare(
      'SELECT start_seconds, end_seconds FROM exact_slot_locks WHERE tenant_id = ? AND provider_id = ? AND appointment_date = ?'
    )
    .all(tenantId, lockProviderId, params.date) as Array<{ start_seconds: number; end_seconds: number }>;

  const slots: TimeSlotItem[] = [];
  if (!window.isWorkingDay) {
    return {
      date: params.date,
      dayNameAr,
      isWorkingDay: false,
      holidayReason: window.holidayReason,
      slots,
    };
  }

  for (let sec = window.openSec; sec < window.closeSec; sec += stepSec) {
    const timeHms = secondsToTimeHms(sec);
    const time = timeHms.slice(0, 5);
    const labelAr = formatArabicTime12h(timeHms);
    const slotEndSec = sec + durationSec;

    if (params.date < cairoNow.date || (params.date === cairoNow.date && sec <= minAllowedTodaySec)) {
      slots.push({ time, timeHms, labelAr, minutes: Math.floor(sec / 60), seconds: sec, state: 'past' });
      continue;
    }

    if (brk && sec >= brk.start && sec < brk.end) {
      slots.push({ time, timeHms, labelAr, minutes: Math.floor(sec / 60), seconds: sec, state: 'break' });
      continue;
    }

    const manualBlock = manualLocks.find((l) => rangesOverlap(sec, slotEndSec, l.start, l.end));
    if (manualBlock) {
      slots.push({
        time,
        timeHms,
        labelAr,
        minutes: Math.floor(sec / 60),
        seconds: sec,
        state: 'locked',
        reason: manualBlock.reason,
      });
      continue;
    }

    const bookedConflict =
      activeIntervals.some((a) => rangesOverlap(sec, slotEndSec, a.start_seconds, a.end_seconds)) ||
      exactLocks.some((l) => rangesOverlap(sec, slotEndSec, l.start_seconds, l.end_seconds));
    if (bookedConflict) {
      slots.push({ time, timeHms, labelAr, minutes: Math.floor(sec / 60), seconds: sec, state: 'booked' });
      continue;
    }

    if (slotEndSec > window.closeSec || (brk && rangesOverlap(sec, slotEndSec, brk.start, brk.end))) {
      slots.push({
        time,
        timeHms,
        labelAr,
        minutes: Math.floor(sec / 60),
        seconds: sec,
        state: 'insufficient_time',
      });
      continue;
    }

    slots.push({ time, timeHms, labelAr, minutes: Math.floor(sec / 60), seconds: sec, state: 'available' });
  }

  return { date: params.date, dayNameAr, isWorkingDay: true, slots };
}

export interface CreateAppointmentInput {
  tenantId: string;
  mode?: BookingMode;
  userId?: string | null;
  providerId: string;
  serviceId: string;
  animalType?: string | null;
  petName?: string | null;
  petBreed?: string | null;
  petAge?: string | null;
  petWeightKg?: number | null;
  isHomeVisit?: boolean;
  customerName: string;
  customerPhone: string;
  customerWhatsapp?: string;
  customerEmail?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  customerAddress?: string;
  patientAge?: string;
  patientGender?: string;
  notes?: string;
  appointmentDate: string;
  startTime: string;
  bookingType?: BookingConfirmationMode;
  nowOverride?: CairoNow;
  actorName?: string;
  actorRole?: UserRole | 'anonymous';
  ipAddress?: string;
}

export interface RawAppointmentRow {
  id: string;
  tenant_id: string;
  reference_code: string;
  receipt_code: string;
  mode: BookingMode;
  user_id: string | null;
  provider_id: string;
  provider_name: string;
  provider_room: string;
  specialty_or_category: string;
  service_id: string;
  service_category: ServiceCategory;
  service_name: string;
  animal_type: string | null;
  pet_name: string | null;
  pet_breed: string | null;
  pet_age: string | null;
  pet_weight_kg: number | null;
  is_home_visit: number;
  customer_name: string;
  phone_hash: string;
  phone_encrypted: string;
  whatsapp_encrypted: string | null;
  email_encrypted: string | null;
  emergency_name_encrypted: string | null;
  emergency_phone_encrypted: string | null;
  address_encrypted: string | null;
  patient_age: string | null;
  patient_gender: string | null;
  notes_encrypted: string | null;
  appointment_date: string;
  day_name_ar: string;
  start_time: string;
  start_time_hms: string;
  end_time: string;
  end_time_hms: string;
  start_minutes: number;
  end_minutes: number;
  start_seconds: number;
  end_seconds: number;
  exact_lock_key: string;
  booking_type: BookingConfirmationMode;
  duration_minutes: number;
  price_egp: number;
  status: AppointmentStatus;
  created_at: string;
  updated_at: string;
}

export function formatAppointmentPublic(row: RawAppointmentRow, config: ClinicConfig): AppointmentPublic {
  const tid = row.tenant_id;
  const customerPhone = decryptField(row.phone_encrypted, tid);
  const customerWhatsapp = decryptField(row.whatsapp_encrypted, tid) || customerPhone;
  const customerEmail = decryptField(row.email_encrypted, tid);
  const emergencyContactName = decryptField(row.emergency_name_encrypted, tid);
  const emergencyContactPhone = decryptField(row.emergency_phone_encrypted, tid);
  const customerAddress = decryptField(row.address_encrypted, tid);
  const notes = decryptField(row.notes_encrypted, tid);
  const startTimeLabel = formatArabicTime12h(row.start_time_hms, true);

  return {
    id: row.id,
    tenantId: tid,
    referenceCode: row.reference_code,
    receiptCode: row.receipt_code,
    mode: row.mode,
    userId: row.user_id,
    providerId: row.provider_id,
    providerName: row.provider_name,
    providerRoom: row.provider_room || '',
    specialtyOrCategory: row.specialty_or_category,
    serviceId: row.service_id,
    serviceCategory: row.service_category || 'visit',
    serviceName: row.service_name,
    animalType: row.animal_type,
    petName: row.pet_name,
    petBreed: row.pet_breed,
    petAge: row.pet_age,
    petWeightKg: row.pet_weight_kg,
    isHomeVisit: Boolean(row.is_home_visit),
    customerName: row.customer_name,
    customerPhone,
    customerWhatsapp,
    customerEmail,
    emergencyContactName,
    emergencyContactPhone,
    customerAddress,
    patientAge: row.patient_age || '',
    patientGender: row.patient_gender || '',
    notes,
    appointmentDate: row.appointment_date,
    dayNameAr: row.day_name_ar,
    startTime: row.start_time,
    startTimeHms: row.start_time_hms,
    endTime: row.end_time,
    endTimeHms: row.end_time_hms,
    startMinutes: row.start_minutes,
    endMinutes: row.end_minutes,
    startSeconds: row.start_seconds,
    endSeconds: row.end_seconds,
    exactLockKey: row.exact_lock_key,
    bookingType: row.booking_type || 'instant',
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
      isHomeVisit: Boolean(row.is_home_visit),
      dayNameAr: row.day_name_ar,
      appointmentDate: row.appointment_date,
      startTimeLabel,
      durationMinutes: row.duration_minutes,
      priceEgp: row.price_egp,
      address: row.is_home_visit && customerAddress ? customerAddress : config.facility.address,
    }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function generateReferenceCode(mode: BookingMode, dateStr: string): string {
  const prefix = mode === 'vet' ? 'VET' : 'BYN';
  const compactDate = dateStr.replace(/-/g, '');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${prefix}-${compactDate}-${rand}`;
}

export function createAppointmentAtomic(
  db: DatabaseSync,
  config: ClinicConfig,
  input: CreateAppointmentInput
): AppointmentPublic {
  const tenantId = input.tenantId;
  const mode: BookingMode = input.mode || config.facility.mode;
  const catalog = getModeCatalog(config, mode);

  const customerName = String(input.customerName || '').trim();
  if (customerName.length < 3 || customerName.length > 100) {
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

  let startTimeHms: string;
  let startSeconds: number;
  try {
    startTimeHms = normalizeTimeToHms(input.startTime);
    startSeconds = parseTimeToSeconds(startTimeHms);
  } catch (err) {
    throw new BookingValidationError((err as Error).message);
  }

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
  let petBreed: string | null = null;
  let petAge: string | null = null;
  let petWeightKg: number | null = null;
  if (mode === 'vet') {
    const rawAnimal = String(input.animalType || '').trim();
    if (!rawAnimal) {
      throw new BookingValidationError('يرجى تحديد نوع الحيوان للعيادة البيطرية.');
    }
    animalType = rawAnimal;
    petName = input.petName ? String(input.petName).trim().slice(0, 60) : null;
    petBreed = input.petBreed ? String(input.petBreed).trim().slice(0, 60) : null;
    petAge = input.petAge ? String(input.petAge).trim().slice(0, 30) : null;
    petWeightKg =
      input.petWeightKg !== null && input.petWeightKg !== undefined && Number(input.petWeightKg) > 0
        ? Number(input.petWeightKg)
        : null;
  }

  const blocks = getBlockedPeriodsForDate(db, tenantId, input.appointmentDate, provider.id);
  const window = resolveWorkingWindowForDay(config, provider, input.appointmentDate, blocks);
  if (!window.isWorkingDay) {
    throw new BookingValidationError(window.holidayReason || 'اليوم المختار إجازة خارج أيام العمل.');
  }

  const cairoNow = getCairoNow(input.nowOverride);
  const minAllowedTodaySec = cairoNow.seconds + (config.schedule.minAdvanceMinutes || 0) * 60;
  if (
    input.appointmentDate < cairoNow.date ||
    (input.appointmentDate === cairoNow.date && startSeconds <= minAllowedTodaySec)
  ) {
    throw new BookingValidationError('لا يمكن حجز موعد في تاريخ أو وقت قديم أو منتهٍ.');
  }

  const durationMinutes = Math.max(5, service.durationMinutes);
  const durationSeconds = durationMinutes * 60;
  const endSeconds = startSeconds + durationSeconds;

  if (startSeconds < window.openSec || endSeconds > window.closeSec) {
    throw new BookingValidationError(
      `الموعد خارج ساعات العمل الرسمية (${secondsToTimeHm(window.openSec)} - ${secondsToTimeHm(window.closeSec)}).`
    );
  }

  const brk = getBreakWindowSeconds(config);
  if (brk && rangesOverlap(startSeconds, endSeconds, brk.start, brk.end)) {
    throw new BookingValidationError(
      `الموعد يتعارض مع فترة الاستراحة الرسمية (${config.schedule.breakStart} - ${config.schedule.breakEnd}).`
    );
  }

  const manualBlock = blocks.find(
    (b) =>
      b.kind === 'blocked_slot' &&
      b.startTimeHms &&
      b.endTimeHms &&
      rangesOverlap(startSeconds, endSeconds, parseTimeToSeconds(b.startTimeHms), parseTimeToSeconds(b.endTimeHms))
  );
  if (manualBlock) {
    throw new SlotConflictError(
      `هذه الفترة مقفولة إدارياً (${manualBlock.reason || 'فترة مغلقة'}). يرجى اختيار موعد آخر.`
    );
  }

  const bookingType: BookingConfirmationMode =
    input.bookingType || (provider.acceptInstantBooking ? config.schedule.defaultBookingType : 'pending_confirmation');
  const initialStatus: AppointmentStatus = bookingType === 'instant' ? 'confirmed' : 'pending';

  const priceEgp =
    provider.feeOverrideEgp !== null && provider.feeOverrideEgp !== undefined
      ? Number(provider.feeOverrideEgp)
      : Number(service.priceEgp);

  const lockProviderId = getLockScopeProviderId(config, provider.id);
  const appointmentId = crypto.randomUUID();
  const referenceCode = generateReferenceCode(mode, input.appointmentDate);
  const receiptCode = `RCP-${input.appointmentDate.replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const dayNameAr = getArabicDayName(input.appointmentDate);
  const startTime = secondsToTimeHm(startSeconds);
  const endTimeHms = secondsToTimeHms(endSeconds);
  const endTime = endTimeHms.slice(0, 5);
  const startMinutes = Math.floor(startSeconds / 60);
  const endMinutes = Math.ceil(endSeconds / 60);
  const exactLockKey = `${tenantId}|${lockProviderId}|${input.appointmentDate}|${startTimeHms}`;
  const nowIso = new Date().toISOString();

  const phoneHash = hmacPhone(normalizedPhone, tenantId);
  const phoneEncrypted = encryptField(normalizedPhone, tenantId);
  const whatsappEncrypted = encryptField(String(input.customerWhatsapp || normalizedPhone).trim(), tenantId);
  const emailEncrypted = encryptField(String(input.customerEmail || '').trim(), tenantId);
  const emergencyNameEncrypted = encryptField(String(input.emergencyContactName || '').trim(), tenantId);
  const emergencyPhoneEncrypted = encryptField(String(input.emergencyContactPhone || '').trim(), tenantId);
  const addressEncrypted = encryptField(String(input.customerAddress || '').trim(), tenantId);
  const notesEncrypted = encryptField(String(input.notes || '').trim().slice(0, 800), tenantId);

  db.exec('BEGIN IMMEDIATE');
  try {
    // 1. Atomic second-level interval overlap check inside exclusive write transaction
    const overlap = config.schedule.allowConcurrentProviders
      ? (db
          .prepare(
            `SELECT id, start_time_hms, end_time_hms FROM appointments
             WHERE tenant_id = ?
               AND provider_id = ?
               AND appointment_date = ?
               AND status NOT IN ('cancelled', 'no_show')
               AND start_seconds < ?
               AND end_seconds > ?
             LIMIT 1`
          )
          .get(tenantId, provider.id, input.appointmentDate, endSeconds, startSeconds) as
          | { id: string; start_time_hms: string; end_time_hms: string }
          | undefined)
      : (db
          .prepare(
            `SELECT id, start_time_hms, end_time_hms FROM appointments
             WHERE tenant_id = ?
               AND appointment_date = ?
               AND status NOT IN ('cancelled', 'no_show')
               AND start_seconds < ?
               AND end_seconds > ?
             LIMIT 1`
          )
          .get(tenantId, input.appointmentDate, endSeconds, startSeconds) as
          | { id: string; start_time_hms: string; end_time_hms: string }
          | undefined);

    if (overlap) {
      throw new SlotConflictError(
        `هذا الموعد (${startTimeHms}) محجوز أو متداخل مع موعد آخر (${overlap.start_time_hms} - ${overlap.end_time_hms}). يرجى اختيار وقت آخر.`
      );
    }

    // 2. Insert appointment row (also guarded by UNIQUE exact_lock_key and partial UNIQUE index)
    db.prepare(`
      INSERT INTO appointments (
        id, tenant_id, reference_code, receipt_code, mode, user_id, provider_id, provider_name,
        provider_room, specialty_or_category, service_id, service_category, service_name,
        animal_type, pet_name, pet_breed, pet_age, pet_weight_kg, is_home_visit,
        customer_name, phone_hash, phone_encrypted, whatsapp_encrypted, email_encrypted,
        emergency_name_encrypted, emergency_phone_encrypted, address_encrypted,
        patient_age, patient_gender, notes_encrypted,
        appointment_date, day_name_ar, start_time, start_time_hms, end_time, end_time_hms,
        start_minutes, end_minutes, start_seconds, end_seconds, exact_lock_key,
        booking_type, duration_minutes, price_egp, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      appointmentId,
      tenantId,
      referenceCode,
      receiptCode,
      mode,
      input.userId || null,
      provider.id,
      provider.name,
      provider.room,
      provider.specialty,
      service.id,
      service.category,
      service.name,
      animalType,
      petName,
      petBreed,
      petAge,
      petWeightKg,
      input.isHomeVisit || service.category === 'vet_home_visit' ? 1 : 0,
      customerName,
      phoneHash,
      phoneEncrypted,
      whatsappEncrypted,
      emailEncrypted,
      emergencyNameEncrypted,
      emergencyPhoneEncrypted,
      addressEncrypted,
      String(input.patientAge || '').trim() || null,
      String(input.patientGender || '').trim() || null,
      notesEncrypted,
      input.appointmentDate,
      dayNameAr,
      startTime,
      startTimeHms,
      endTime,
      endTimeHms,
      startMinutes,
      endMinutes,
      startSeconds,
      endSeconds,
      exactLockKey,
      bookingType,
      durationMinutes,
      priceEgp,
      initialStatus,
      nowIso,
      nowIso
    );

    // 3. Atomic exact second lock (Doctor/Clinic + Date + HH:MM:SS)
    db.prepare(`
      INSERT INTO exact_slot_locks (
        tenant_id, provider_id, appointment_date, exact_time_hms,
        start_seconds, end_seconds, appointment_id, locked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(tenantId, lockProviderId, input.appointmentDate, startTimeHms, startSeconds, endSeconds, appointmentId, nowIso);

    // 4. Minute-level slice locks covering the full duration
    const insertMinLock = db.prepare(
      'INSERT INTO slot_locks (tenant_id, provider_id, appointment_date, slot_minute, appointment_id) VALUES (?, ?, ?, ?, ?)'
    );
    for (let m = startMinutes; m < endMinutes; m++) {
      insertMinLock.run(tenantId, lockProviderId, input.appointmentDate, m, appointmentId);
    }

    writeAuditLog(db, {
      tenantId,
      actorId: input.userId || null,
      actorName: input.actorName || customerName,
      actorRole: input.actorRole || 'patient',
      action: 'APPOINTMENT_LOCKED',
      entityType: 'appointment',
      entityId: appointmentId,
      summary: `حجز وقفل ذري ${referenceCode} مع ${provider.name} في ${input.appointmentDate} الساعة ${startTimeHms}`,
      severity: 'info',
      ipAddress: input.ipAddress,
    });

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    const msg = (err as Error).message || '';
    if (err instanceof SlotConflictError) throw err;
    if (msg.includes('UNIQUE constraint failed') || msg.includes('SQLITE_CONSTRAINT')) {
      throw new SlotConflictError(
        `تم قفل هذه اللحظة الدقيقة (${startTimeHms}) لحجز متزامن آخر. يرجى اختيار توقيت متاح.`
      );
    }
    throw err;
  }

  const created = db
    .prepare('SELECT * FROM appointments WHERE id = ? AND tenant_id = ?')
    .get(appointmentId, tenantId) as unknown as RawAppointmentRow;
  return formatAppointmentPublic(created, config);
}

export function updateAppointmentStatusAtomic(
  db: DatabaseSync,
  tenantId: string,
  config: ClinicConfig,
  appointmentId: string,
  newStatus: AppointmentStatus,
  actor: { userId: string; role: UserRole; name?: string; ipAddress?: string }
): AppointmentPublic {
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db
      .prepare('SELECT * FROM appointments WHERE id = ? AND tenant_id = ?')
      .get(appointmentId, tenantId) as unknown as RawAppointmentRow | undefined;
    if (!existing) {
      throw new NotFoundError('الحجز المطلوب غير موجود داخل هذا المركز.');
    }

    const privilegedRoles: UserRole[] = ['super_admin', 'clinic_admin', 'doctor', 'staff'];
    const isPrivileged = privilegedRoles.includes(actor.role);
    if (!isPrivileged) {
      if (newStatus !== 'cancelled' || existing.user_id !== actor.userId) {
        throw new ForbiddenError('غير مصرح لك بتعديل هذا الحجز.');
      }
    }

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE appointments SET status = ?, updated_at = ? WHERE id = ? AND tenant_id = ?').run(
      newStatus,
      nowIso,
      appointmentId,
      tenantId
    );

    if (newStatus === 'cancelled' || newStatus === 'no_show') {
      db.prepare('DELETE FROM exact_slot_locks WHERE appointment_id = ? AND tenant_id = ?').run(appointmentId, tenantId);
      db.prepare('DELETE FROM slot_locks WHERE appointment_id = ? AND tenant_id = ?').run(appointmentId, tenantId);
    }

    writeAuditLog(db, {
      tenantId,
      actorId: actor.userId,
      actorName: actor.name || actor.role,
      actorRole: actor.role,
      action: `APPOINTMENT_${newStatus.toUpperCase()}`,
      entityType: 'appointment',
      entityId: appointmentId,
      summary: `تغيير حالة الحجز ${existing.reference_code} من ${existing.status} إلى ${newStatus}`,
      severity: newStatus === 'cancelled' ? 'warning' : 'info',
      ipAddress: actor.ipAddress,
    });

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }

  const updated = db
    .prepare('SELECT * FROM appointments WHERE id = ? AND tenant_id = ?')
    .get(appointmentId, tenantId) as unknown as RawAppointmentRow;
  return formatAppointmentPublic(updated, config);
}

export function getWeeklyScheduleSummary(
  db: DatabaseSync,
  tenantId: string,
  config: ClinicConfig,
  startDate: string,
  providerId?: string
) {
  if (!isValidDateStr(startDate)) {
    throw new BookingValidationError('تاريخ بداية الأسبوع غير صالح.');
  }
  const days = [];
  for (let i = 0; i < 7; i++) {
    const date = addDaysUtc(startDate, i);
    const clauses = ['tenant_id = ?', 'appointment_date = ?'];
    const args: string[] = [tenantId, date];
    if (providerId) {
      clauses.push('provider_id = ?');
      args.push(providerId);
    }
    const rows = db
      .prepare(`SELECT * FROM appointments WHERE ${clauses.join(' AND ')} ORDER BY start_seconds ASC`)
      .all(...args) as unknown as RawAppointmentRow[];
    const blocks = getBlockedPeriodsForDate(db, tenantId, date, providerId);
    days.push({
      date,
      dayNameAr: getArabicDayName(date),
      isHoliday: blocks.some((b) => b.kind === 'holiday'),
      blocks,
      appointments: rows.map((r) => formatAppointmentPublic(r, config)),
    });
  }
  return { startDate, days };
}

export function getMonthlyScheduleSummary(
  db: DatabaseSync,
  tenantId: string,
  year: number,
  month: number,
  providerId?: string
) {
  const mm = String(month).padStart(2, '0');
  const firstDay = `${year}-${mm}-01`;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lastDay = `${year}-${mm}-${String(daysInMonth).padStart(2, '0')}`;

  const aptRows = db
    .prepare(
      `SELECT appointment_date, status, COUNT(*) as cnt
       FROM appointments
       WHERE tenant_id = ?
         AND appointment_date >= ? AND appointment_date <= ?
         ${providerId ? 'AND provider_id = ?' : ''}
       GROUP BY appointment_date, status`
    )
    .all(...(providerId ? [tenantId, firstDay, lastDay, providerId] : [tenantId, firstDay, lastDay])) as Array<{
    appointment_date: string;
    status: string;
    cnt: number;
  }>;

  const blockRows = db
    .prepare(
      `SELECT date_from, date_to, kind, reason FROM blocked_periods
       WHERE tenant_id = ? AND date_from <= ? AND date_to >= ?
         ${providerId ? "AND (scope = 'facility' OR provider_id = ?)" : ''}`
    )
    .all(...(providerId ? [tenantId, lastDay, firstDay, providerId] : [tenantId, lastDay, firstDay])) as Array<{
    date_from: string;
    date_to: string;
    kind: string;
    reason: string;
  }>;

  const days = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${year}-${mm}-${String(d).padStart(2, '0')}`;
    const dayStats = aptRows.filter((r) => r.appointment_date === date);
    const activeCount = dayStats
      .filter((r) => r.status !== 'cancelled' && r.status !== 'no_show')
      .reduce((acc, r) => acc + r.cnt, 0);
    const pendingCount = dayStats
      .filter((r) => r.status === 'pending')
      .reduce((acc, r) => acc + r.cnt, 0);
    const dayBlocks = blockRows.filter((b) => b.date_from <= date && b.date_to >= date);
    days.push({
      date,
      dayNumber: d,
      dayOfWeek: getDayOfWeek(date),
      dayNameAr: getArabicDayName(date),
      activeCount,
      pendingCount,
      isHoliday: dayBlocks.some((b) => b.kind === 'holiday'),
      hasBlockedSlots: dayBlocks.some((b) => b.kind === 'blocked_slot'),
      hasExceptionalHours: dayBlocks.some((b) => b.kind === 'exceptional_hours'),
      holidayReason: dayBlocks.find((b) => b.kind === 'holiday')?.reason || null,
    });
  }

  return { year, month, days };
}
