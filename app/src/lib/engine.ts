import { DEFAULT_CLINIC_CONFIG } from '../defaultConfig';
import type {
  AdminStats,
  AppointmentPublic,
  AppointmentStatus,
  AuthUser,
  BookingMode,
  ClinicConfig,
  TimeSlotItem,
} from '../types';
import {
  buildWhatsAppUrl,
  formatArabicTime12h,
  getArabicDayName,
  getCairoNow,
  getDayOfWeek,
  minutesToTime,
  normalizeEgyptPhone,
  parseTimeToMinutes,
} from './egypt';

const KEYS = {
  API_URL: 'ecb_api_url_v1',
  TOKEN: 'ecb_auth_token_v1',
  USER: 'ecb_auth_user_v1',
  CONFIG: 'ecb_local_config_v1',
  APPOINTMENTS: 'ecb_local_appointments_v1',
  LOCAL_USERS: 'ecb_local_users_v1',
};

interface LocalStoredUser {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: 'admin' | 'staff' | 'patient';
  salt: string;
  passwordHash: string;
}

async function sha256Hex(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function randomId(bytes = 8): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function getApiBaseUrl(): string {
  return (localStorage.getItem(KEYS.API_URL) || '').trim().replace(/\/+$/, '');
}

export function setApiBaseUrl(url: string): void {
  const clean = url.trim().replace(/\/+$/, '');
  if (!clean) {
    localStorage.removeItem(KEYS.API_URL);
  } else {
    localStorage.setItem(KEYS.API_URL, clean);
  }
}

export function getSavedSession(): { token: string | null; user: AuthUser | null } {
  const token = localStorage.getItem(KEYS.TOKEN);
  const rawUser = localStorage.getItem(KEYS.USER);
  try {
    return { token, user: rawUser ? (JSON.parse(rawUser) as AuthUser) : null };
  } catch {
    return { token: null, user: null };
  }
}

export function saveSession(token: string | null, user: AuthUser | null): void {
  if (token && user) {
    localStorage.setItem(KEYS.TOKEN, token);
    localStorage.setItem(KEYS.USER, JSON.stringify(user));
  } else {
    localStorage.removeItem(KEYS.TOKEN);
    localStorage.removeItem(KEYS.USER);
  }
}

function getLocalConfig(): ClinicConfig {
  try {
    const raw = localStorage.getItem(KEYS.CONFIG);
    if (raw) return JSON.parse(raw) as ClinicConfig;
  } catch {
    // ignore
  }
  return structuredClone(DEFAULT_CLINIC_CONFIG);
}

function saveLocalConfig(cfg: ClinicConfig): ClinicConfig {
  localStorage.setItem(KEYS.CONFIG, JSON.stringify(cfg));
  return cfg;
}

function getLocalAppointments(): AppointmentPublic[] {
  try {
    const raw = localStorage.getItem(KEYS.APPOINTMENTS);
    return raw ? (JSON.parse(raw) as AppointmentPublic[]) : [];
  } catch {
    return [];
  }
}

function saveLocalAppointments(list: AppointmentPublic[]): void {
  localStorage.setItem(KEYS.APPOINTMENTS, JSON.stringify(list));
}

function getLocalUsers(): LocalStoredUser[] {
  try {
    const raw = localStorage.getItem(KEYS.LOCAL_USERS);
    return raw ? (JSON.parse(raw) as LocalStoredUser[]) : [];
  } catch {
    return [];
  }
}

function saveLocalUsers(users: LocalStoredUser[]): void {
  localStorage.setItem(KEYS.LOCAL_USERS, JSON.stringify(users));
}

export function hasLocalAdminConfigured(): boolean {
  return getLocalUsers().some((u) => u.role === 'admin');
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const base = getApiBaseUrl();
  const { token } = getSavedSession();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${base}${path}`, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `خطأ في الخادم (${res.status})`);
  }
  return data as T;
}

export async function testBackendConnection(url: string): Promise<{ ok: boolean; mode?: string }> {
  const clean = url.trim().replace(/\/+$/, '');
  const res = await fetch(`${clean}/api/health`);
  if (!res.ok) throw new Error('تعذر الاتصال بالخادم.');
  return (await res.json()) as { ok: boolean; mode?: string };
}

export async function fetchClinicConfig(): Promise<ClinicConfig> {
  if (getApiBaseUrl()) {
    const data = await apiRequest<{ config: ClinicConfig }>('/api/config');
    return data.config;
  }
  return getLocalConfig();
}

export async function updateClinicConfig(cfg: ClinicConfig): Promise<ClinicConfig> {
  normalizeEgyptPhone(cfg.facility.whatsappNumber);
  if (getApiBaseUrl()) {
    const data = await apiRequest<{ config: ClinicConfig }>('/api/admin/config', {
      method: 'PUT',
      body: JSON.stringify({ config: cfg }),
    });
    return data.config;
  }
  return saveLocalConfig(cfg);
}

function computeLocalSlots(
  cfg: ClinicConfig,
  params: { date: string; providerId: string; serviceId?: string; mode?: BookingMode }
): { date: string; dayNameAr: string; isWorkingDay: boolean; slots: TimeSlotItem[] } {
  const mode = params.mode || cfg.facility.mode;
  const services = mode === 'human' ? cfg.human.visitTypes : cfg.vet.services;
  const service = params.serviceId
    ? services.find((s) => s.id === params.serviceId && s.active)
    : services.find((s) => s.active);
  const durationMinutes = service?.durationMinutes || cfg.schedule.slotStepMinutes || 15;

  const dayOfWeek = getDayOfWeek(params.date);
  const dayNameAr = getArabicDayName(params.date);
  const isWorkingDay = cfg.schedule.workingDays.includes(dayOfWeek);

  const openMin = parseTimeToMinutes(cfg.schedule.openTime);
  const closeMin = parseTimeToMinutes(cfg.schedule.closeTime);
  const step = Math.max(5, cfg.schedule.slotStepMinutes || 15);
  const brkStart = cfg.schedule.breakStart ? parseTimeToMinutes(cfg.schedule.breakStart) : null;
  const brkEnd = cfg.schedule.breakEnd ? parseTimeToMinutes(cfg.schedule.breakEnd) : null;
  const hasBreak = brkStart !== null && brkEnd !== null && brkEnd > brkStart;

  const cairoNow = getCairoNow();
  const minAllowedToday = cairoNow.minutes + (cfg.schedule.minAdvanceMinutes || 0);

  const existing = getLocalAppointments().filter(
    (a) =>
      a.appointmentDate === params.date &&
      a.status !== 'cancelled' &&
      (cfg.schedule.allowConcurrentProviders ? a.providerId === params.providerId : true)
  );

  const slots: TimeSlotItem[] = [];
  for (let m = openMin; m < closeMin; m += step) {
    const time = minutesToTime(m);
    const labelAr = formatArabicTime12h(time);
    const endM = m + durationMinutes;

    if (!isWorkingDay) {
      slots.push({ time, labelAr, minutes: m, state: 'closed' });
      continue;
    }
    if (params.date < cairoNow.date || (params.date === cairoNow.date && m <= minAllowedToday)) {
      slots.push({ time, labelAr, minutes: m, state: 'past' });
      continue;
    }
    if (hasBreak && brkStart !== null && brkEnd !== null && m >= brkStart && m < brkEnd) {
      slots.push({ time, labelAr, minutes: m, state: 'break' });
      continue;
    }
    const overlapsBooking = existing.some((b) => b.startMinutes < endM && b.endMinutes > m);
    if (overlapsBooking) {
      slots.push({ time, labelAr, minutes: m, state: 'booked' });
      continue;
    }
    if (
      endM > closeMin ||
      (hasBreak && brkStart !== null && brkEnd !== null && m < brkEnd && endM > brkStart)
    ) {
      slots.push({ time, labelAr, minutes: m, state: 'insufficient_time' });
      continue;
    }
    slots.push({ time, labelAr, minutes: m, state: 'available' });
  }

  return { date: params.date, dayNameAr, isWorkingDay, slots };
}

export async function fetchAvailability(params: {
  date: string;
  providerId: string;
  serviceId?: string;
  mode?: BookingMode;
}) {
  if (getApiBaseUrl()) {
    const qs = new URLSearchParams({
      date: params.date,
      providerId: params.providerId,
      ...(params.serviceId ? { serviceId: params.serviceId } : {}),
      ...(params.mode ? { mode: params.mode } : {}),
    });
    return apiRequest<{
      date: string;
      dayNameAr: string;
      isWorkingDay: boolean;
      slots: TimeSlotItem[];
    }>(`/api/availability?${qs.toString()}`);
  }
  return computeLocalSlots(getLocalConfig(), params);
}

export async function registerPatient(input: {
  name: string;
  phone: string;
  email?: string;
  password: string;
}): Promise<{ token: string; user: AuthUser }> {
  if (getApiBaseUrl()) {
    const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    saveSession(res.token, res.user);
    return res;
  }

  const normalizedPhone = normalizeEgyptPhone(input.phone);
  if (input.name.trim().length < 3) throw new Error('يرجى إدخال الاسم بالكامل.');
  if (input.password.length < 6) throw new Error('كلمة المرور يجب أن تكون 6 أحرف على الأقل.');
  const users = getLocalUsers();
  if (users.some((u) => u.phone === normalizedPhone)) {
    throw new Error('رقم الهاتف مسجل بالفعل.');
  }
  const salt = randomId(8);
  const passwordHash = await sha256Hex(`${salt}:${input.password}`);
  const newUser: LocalStoredUser = {
    id: `usr-${randomId(6)}`,
    name: input.name.trim(),
    email: input.email?.trim().toLowerCase() || null,
    phone: normalizedPhone,
    role: 'patient',
    salt,
    passwordHash,
  };
  users.push(newUser);
  saveLocalUsers(users);
  const user: AuthUser = {
    id: newUser.id,
    name: newUser.name,
    email: newUser.email,
    phone: newUser.phone,
    role: 'patient',
  };
  const token = `local-${randomId(12)}`;
  saveSession(token, user);
  return { token, user };
}

export async function setupLocalAdmin(input: {
  name: string;
  email: string;
  password: string;
}): Promise<{ token: string; user: AuthUser }> {
  const users = getLocalUsers();
  if (users.some((u) => u.role === 'admin')) {
    throw new Error('تم تفعيل حساب الإدارة المحلي مسبقاً. يرجى تسجيل الدخول.');
  }
  if (input.password.length < 8) {
    throw new Error('كلمة مرور الإدارة يجب أن تكون 8 أحرف على الأقل.');
  }
  const salt = randomId(8);
  const passwordHash = await sha256Hex(`${salt}:${input.password}`);
  const admin: LocalStoredUser = {
    id: `adm-${randomId(6)}`,
    name: input.name.trim() || 'مدير العيادة',
    email: input.email.trim().toLowerCase(),
    phone: null,
    role: 'admin',
    salt,
    passwordHash,
  };
  users.push(admin);
  saveLocalUsers(users);
  const user: AuthUser = {
    id: admin.id,
    name: admin.name,
    email: admin.email,
    phone: null,
    role: 'admin',
  };
  const token = `local-adm-${randomId(12)}`;
  saveSession(token, user);
  return { token, user };
}

export async function loginUser(input: {
  identifier: string;
  password: string;
}): Promise<{ token: string; user: AuthUser }> {
  if (getApiBaseUrl()) {
    const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    saveSession(res.token, res.user);
    return res;
  }

  const users = getLocalUsers();
  const idClean = input.identifier.trim();
  let found: LocalStoredUser | undefined;
  if (idClean.includes('@')) {
    found = users.find((u) => u.email === idClean.toLowerCase());
  } else {
    const normPhone = normalizeEgyptPhone(idClean);
    found = users.find((u) => u.phone === normPhone);
  }
  if (!found) {
    throw new Error('بيانات الدخول غير صحيحة.');
  }
  const check = await sha256Hex(`${found.salt}:${input.password}`);
  if (check !== found.passwordHash) {
    throw new Error('بيانات الدخول غير صحيحة.');
  }
  const user: AuthUser = {
    id: found.id,
    name: found.name,
    email: found.email,
    phone: found.phone,
    role: found.role,
  };
  const token = `local-${randomId(12)}`;
  saveSession(token, user);
  return { token, user };
}

export function logoutUser(): void {
  saveSession(null, null);
}

export async function createAppointment(input: {
  mode: BookingMode;
  providerId: string;
  serviceId: string;
  animalType?: string;
  petName?: string;
  customerName: string;
  customerPhone: string;
  notes?: string;
  appointmentDate: string;
  startTime: string;
}): Promise<AppointmentPublic> {
  if (getApiBaseUrl()) {
    const data = await apiRequest<{ appointment: AppointmentPublic }>('/api/appointments', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.appointment;
  }

  const cfg = getLocalConfig();
  const mode = cfg.facility.mode;
  const { user } = getSavedSession();
  const customerName = input.customerName.trim();
  if (customerName.length < 3) throw new Error('يرجى إدخال الاسم بالكامل.');
  const customerPhone = normalizeEgyptPhone(input.customerPhone);

  const providers = mode === 'human' ? cfg.human.providers : cfg.vet.providers;
  const services = mode === 'human' ? cfg.human.visitTypes : cfg.vet.services;
  const provider = providers.find((p) => p.id === input.providerId && p.active);
  const service = services.find((s) => s.id === input.serviceId && s.active);
  if (!provider || !service) throw new Error('الطبيب أو الخدمة غير متاحة.');

  if (mode === 'vet' && !String(input.animalType || '').trim()) {
    throw new Error('يرجى تحديد نوع الحيوان.');
  }

  const startMinutes = parseTimeToMinutes(input.startTime);
  const durationMinutes = service.durationMinutes;
  const endMinutes = startMinutes + durationMinutes;
  const cairoNow = getCairoNow();

  if (!cfg.schedule.workingDays.includes(getDayOfWeek(input.appointmentDate))) {
    throw new Error('اليوم المختار إجازة رسمية.');
  }
  if (
    input.appointmentDate < cairoNow.date ||
    (input.appointmentDate === cairoNow.date && startMinutes <= cairoNow.minutes)
  ) {
    throw new Error('لا يمكن حجز موعد في تاريخ أو وقت قديم.');
  }

  const openMin = parseTimeToMinutes(cfg.schedule.openTime);
  const closeMin = parseTimeToMinutes(cfg.schedule.closeTime);
  if (startMinutes < openMin || endMinutes > closeMin) {
    throw new Error('الموعد خارج ساعات العمل الرسمية.');
  }

  const all = getLocalAppointments();
  const conflict = all.find(
    (a) =>
      a.appointmentDate === input.appointmentDate &&
      a.status !== 'cancelled' &&
      (cfg.schedule.allowConcurrentProviders ? a.providerId === provider.id : true) &&
      a.startMinutes < endMinutes &&
      a.endMinutes > startMinutes
  );

  if (conflict) {
    throw new Error(`هذا الموعد (${input.startTime}) محجوز أو متداخل مع موعد آخر. يرجى اختيار ساعة أخرى.`);
  }

  const priceEgp =
    provider.feeOverrideEgp !== null && provider.feeOverrideEgp !== undefined
      ? provider.feeOverrideEgp
      : service.priceEgp;
  const dayNameAr = getArabicDayName(input.appointmentDate);
  const endTime = minutesToTime(endMinutes);
  const refPrefix = mode === 'vet' ? 'VET' : 'CLN';
  const referenceCode = `${refPrefix}-${input.appointmentDate.replace(/-/g, '')}-${randomId(2).toUpperCase()}`;
  const nowIso = new Date().toISOString();

  const created: AppointmentPublic = {
    id: `apt-${randomId(6)}`,
    referenceCode,
    mode,
    userId: user?.id || null,
    providerId: provider.id,
    providerName: provider.name,
    specialtyOrCategory: provider.specialty,
    serviceId: service.id,
    serviceName: service.name,
    animalType: mode === 'vet' ? String(input.animalType).trim() : null,
    petName: mode === 'vet' && input.petName ? input.petName.trim() : null,
    customerName,
    customerPhone,
    notes: String(input.notes || '').trim(),
    appointmentDate: input.appointmentDate,
    dayNameAr,
    startTime: input.startTime,
    endTime,
    startMinutes,
    endMinutes,
    durationMinutes,
    priceEgp,
    status: 'confirmed',
    whatsappUrl: buildWhatsAppUrl({
      clinicWhatsapp: cfg.facility.whatsappNumber,
      clinicName: cfg.facility.clinicName,
      referenceCode,
      mode,
      customerName,
      customerPhone,
      providerName: provider.name,
      serviceName: service.name,
      animalType: mode === 'vet' ? String(input.animalType).trim() : null,
      petName: mode === 'vet' ? input.petName : null,
      dayNameAr,
      appointmentDate: input.appointmentDate,
      startTime: input.startTime,
      durationMinutes,
      priceEgp,
      address: cfg.facility.address,
    }),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  all.unshift(created);
  saveLocalAppointments(all);
  return created;
}

export async function fetchMyAppointments(): Promise<AppointmentPublic[]> {
  if (getApiBaseUrl()) {
    const data = await apiRequest<{ appointments: AppointmentPublic[] }>('/api/appointments/my');
    return data.appointments;
  }
  const { user } = getSavedSession();
  if (!user) return [];
  return getLocalAppointments().filter(
    (a) => a.userId === user.id || (user.phone && a.customerPhone === user.phone)
  );
}

export async function lookupAppointment(referenceCode: string, phone: string): Promise<AppointmentPublic> {
  if (getApiBaseUrl()) {
    const qs = new URLSearchParams({
      referenceCode: referenceCode.trim().toUpperCase(),
      phone: normalizeEgyptPhone(phone),
    });
    const data = await apiRequest<{ appointment: AppointmentPublic }>(`/api/appointments/lookup?${qs}`);
    return data.appointment;
  }
  const norm = normalizeEgyptPhone(phone);
  const code = referenceCode.trim().toUpperCase();
  const found = getLocalAppointments().find(
    (a) => a.referenceCode === code && a.customerPhone === norm
  );
  if (!found) throw new Error('لم يتم العثور على حجز مطابق لرقم المرجع والهاتف.');
  return found;
}

export async function cancelMyAppointment(id: string): Promise<AppointmentPublic> {
  if (getApiBaseUrl()) {
    const data = await apiRequest<{ appointment: AppointmentPublic }>(`/api/appointments/${id}/cancel`, {
      method: 'POST',
    });
    return data.appointment;
  }
  const all = getLocalAppointments();
  const idx = all.findIndex((a) => a.id === id);
  if (idx === -1) throw new Error('الحجز غير موجود.');
  all[idx] = { ...all[idx], status: 'cancelled', updatedAt: new Date().toISOString() };
  saveLocalAppointments(all);
  return all[idx];
}

export async function fetchAdminAppointments(filters?: {
  date?: string;
  mode?: string;
  status?: string;
}): Promise<AppointmentPublic[]> {
  if (getApiBaseUrl()) {
    const qs = new URLSearchParams();
    if (filters?.date) qs.set('date', filters.date);
    if (filters?.mode) qs.set('mode', filters.mode);
    if (filters?.status) qs.set('status', filters.status);
    const data = await apiRequest<{ appointments: AppointmentPublic[] }>(
      `/api/admin/appointments?${qs.toString()}`
    );
    return data.appointments;
  }
  return getLocalAppointments().filter((a) => {
    if (filters?.date && a.appointmentDate !== filters.date) return false;
    if (filters?.mode && a.mode !== filters.mode) return false;
    if (filters?.status && a.status !== filters.status) return false;
    return true;
  });
}

export async function updateAdminAppointmentStatus(
  id: string,
  status: AppointmentStatus
): Promise<AppointmentPublic> {
  if (getApiBaseUrl()) {
    const data = await apiRequest<{ appointment: AppointmentPublic }>(`/api/admin/appointments/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    return data.appointment;
  }
  const all = getLocalAppointments();
  const idx = all.findIndex((a) => a.id === id);
  if (idx === -1) throw new Error('الحجز غير موجود.');
  all[idx] = { ...all[idx], status, updatedAt: new Date().toISOString() };
  saveLocalAppointments(all);
  return all[idx];
}

export async function fetchAdminStats(): Promise<AdminStats> {
  if (getApiBaseUrl()) {
    const data = await apiRequest<{ stats: AdminStats }>('/api/admin/stats');
    return data.stats;
  }
  const cairoNow = getCairoNow();
  const rows = getLocalAppointments();
  const active = rows.filter((r) => r.status !== 'cancelled');
  const todayActive = active.filter((r) => r.appointmentDate === cairoNow.date);
  return {
    cairoDate: cairoNow.date,
    totalActive: active.length,
    todayActive: todayActive.length,
    cancelledCount: rows.filter((r) => r.status === 'cancelled').length,
    humanCount: active.filter((r) => r.mode === 'human').length,
    vetCount: active.filter((r) => r.mode === 'vet').length,
    totalRevenueEgp: active.reduce((s, r) => s + r.priceEgp, 0),
    todayRevenueEgp: todayActive.reduce((s, r) => s + r.priceEgp, 0),
  };
}
