import {
  DEMO_TENANT_ID,
  exportEncryptedTenantBackup,
  getActiveTenantId,
  getActiveTenantProfile,
  importEncryptedTenantBackup,
  listTenantProfiles,
  onTenantSwitchPurge,
  provisionClientTenant,
  resetDemoTenant,
  runIsolationSelfCheck,
  sha256Hex,
  switchActiveTenant,
  tenantGetItem,
  tenantRemoveItem,
  tenantSetItem,
  updateTenantApiBaseUrl,
} from '../../../core/tenant-isolation/browserTenantStore';
import type {
  EncryptedBackupEnvelope,
  IsolationAuditReport,
  ProvisionTenantInput,
  ProvisionTenantResult,
  TenantProfile,
} from '../../../core/tenant-isolation/types';
import { DEFAULT_CLINIC_CONFIG, createEmptyClientConfig } from '../defaultConfig';
import type {
  AdminStats,
  AppointmentPublic,
  AppointmentStatus,
  AuditLogEntry,
  AuditSeverity,
  AuthUser,
  BlockedPeriod,
  BlockedPeriodKind,
  BookingConfirmationMode,
  BookingMode,
  ClinicConfig,
  ClinicalRecordItem,
  ClinicalRecordType,
  StaffMember,
  TimeSlotItem,
  UserRole,
  WaitlistEntry,
  WaitlistStatus,
} from '../types';
import {
  buildWhatsAppUrl,
  formatArabicTime12h,
  getArabicDayName,
  getCairoNow,
  getDayOfWeek,
  normalizeEgyptPhone,
  normalizeTimeToHms,
  parseTimeToSeconds,
  secondsToTimeHms,
} from './egypt';

export const APP_ID = 'egypt-clinic-booking';

const TENANT_KEYS = {
  TOKEN: 'session_token',
  USER: 'session_user',
  CONFIG: 'clinic_config',
  APPOINTMENTS: 'appointments',
  EXACT_LOCKS: 'exact_slot_locks',
  BLOCKS: 'blocked_periods',
  WAITLIST: 'waitlist_entries',
  STAFF: 'staff_members',
  RECORDS: 'clinical_records',
  USERS: 'local_users',
  AUDIT: 'audit_logs',
  API_KEY: 'client_api_key',
};

interface LocalStoredUser {
  id: string;
  tenantId: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: UserRole;
  providerId?: string | null;
  active: boolean;
  salt: string;
  passwordHash: string;
  createdAt: string;
}

export {
  DEMO_TENANT_ID,
  getActiveTenantId,
  getActiveTenantProfile,
  listTenantProfiles,
  onTenantSwitchPurge,
  provisionClientTenant,
  switchActiveTenant,
  updateTenantApiBaseUrl,
};
export type { EncryptedBackupEnvelope, IsolationAuditReport, ProvisionTenantInput, ProvisionTenantResult, TenantProfile };

function randomHex(bytes = 8): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hashLocalPassword(password: string, salt: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const keyMat = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(password),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const bits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: new TextEncoder().encode(salt),
        iterations: 50_000,
        hash: 'SHA-256',
      },
      keyMat,
      256
    );
    return Array.from(new Uint8Array(bits))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return sha256Hex(`${salt}:${password}`);
}

export function getClientApiBaseUrl(): string {
  return (getActiveTenantProfile(APP_ID).apiBaseUrl || '').trim().replace(/\/+$/, '');
}

export function getClientApiAccessKey(): string {
  return (tenantGetItem(APP_ID, TENANT_KEYS.API_KEY) || '').trim();
}

export function setClientApiAccessKey(key: string): void {
  const clean = key.trim();
  if (!clean) tenantRemoveItem(APP_ID, TENANT_KEYS.API_KEY);
  else tenantSetItem(APP_ID, TENANT_KEYS.API_KEY, clean);
}

export function getSavedSession(): { token: string | null; user: AuthUser | null } {
  const activeTid = getActiveTenantId(APP_ID);
  const token = tenantGetItem(APP_ID, TENANT_KEYS.TOKEN);
  const rawUser = tenantGetItem(APP_ID, TENANT_KEYS.USER);
  if (!token || !rawUser) return { token: null, user: null };
  try {
    const user = JSON.parse(rawUser) as AuthUser;
    // Strict session-tenant binding guard
    if (user.tenantId !== activeTid) {
      saveSession(null, null);
      return { token: null, user: null };
    }
    return { token, user };
  } catch {
    return { token: null, user: null };
  }
}

export function saveSession(token: string | null, user: AuthUser | null): void {
  if (token && user) {
    tenantSetItem(APP_ID, TENANT_KEYS.TOKEN, token);
    tenantSetItem(APP_ID, TENANT_KEYS.USER, JSON.stringify(user));
  } else {
    tenantRemoveItem(APP_ID, TENANT_KEYS.TOKEN);
    tenantRemoveItem(APP_ID, TENANT_KEYS.USER);
  }
}

export function isDemoEdition(): boolean {
  const t = getActiveTenantProfile(APP_ID);
  return t.edition === 'demo_portal' && t.tenantId === DEMO_TENANT_ID;
}

export function canAccess(role: UserRole | undefined | null, area: string): boolean {
  if (!role) return false;
  if (role === 'super_admin') return true;
  const matrix: Record<UserRole, string[]> = {
    super_admin: ['*'],
    clinic_admin: ['admin', 'config', 'doctors', 'staff', 'accounts', 'audit', 'isolation', 'records', 'schedule', 'waitlist', 'bookings'],
    page_supervisor: ['admin', 'config', 'audit', 'bookings', 'schedule'],
    doctor: ['records', 'schedule', 'waitlist', 'bookings'],
    staff: ['schedule', 'waitlist', 'bookings', 'records_read'],
    patient: ['my_bookings'],
  };
  return matrix[role]?.includes(area) ?? false;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = tenantGetItem(APP_ID, key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  tenantSetItem(APP_ID, key, JSON.stringify(value));
}

function appendLocalAudit(entry: {
  action: string;
  entityType: string;
  entityId?: string | null;
  summary: string;
  severity?: AuditSeverity;
  actorName?: string;
  actorRole?: string;
  actorId?: string | null;
}): void {
  const tid = getActiveTenantId(APP_ID);
  const { user } = getSavedSession();
  const list = readJson<AuditLogEntry[]>(TENANT_KEYS.AUDIT, []);
  const item: AuditLogEntry = {
    id: `aud-${randomHex(6)}`,
    tenantId: tid,
    actorId: entry.actorId ?? user?.id ?? null,
    actorName: entry.actorName ?? user?.name ?? 'مستخدم محلي',
    actorRole: entry.actorRole ?? user?.role ?? 'anonymous',
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    summary: entry.summary,
    severity: entry.severity ?? 'info',
    ipAddress: 'local-browser',
    createdAt: new Date().toISOString(),
  };
  list.unshift(item);
  writeJson(TENANT_KEYS.AUDIT, list.slice(0, 300));
}

/**
 * Seeds Demo accounts & sample records STRICTLY inside tenant_demo_portal.
 * Never seeds anything inside client_online or client_offline tenants!
 */
export async function ensureDemoPortalSeeded(): Promise<void> {
  if (!isDemoEdition()) return;
  const tid = DEMO_TENANT_ID;

  // Users (only created inside Demo sandbox for testing the 6 roles)
  const users = readJson<LocalStoredUser[]>(TENANT_KEYS.USERS, []);
  if (users.length === 0) {
    const demoPass = 'Demo@2026';
    const roleSeeds: Array<{ id: string; name: string; email: string; phone: string | null; role: UserRole; providerId?: string }> = [
      { id: 'demo-super', name: 'م. محمود — مشرف التطبيق', email: 'super@demo.bayan.eg', phone: null, role: 'super_admin' },
      { id: 'demo-supv', name: 'أ. ليلى — مشرفة الصفحة', email: 'page@demo.bayan.eg', phone: null, role: 'page_supervisor' },
      { id: 'demo-cadmin', name: 'د. حسام — مدير المركز', email: 'clinic@demo.bayan.eg', phone: null, role: 'clinic_admin' },
      { id: 'demo-doc', name: 'د. أحمد المنشاوي', email: 'doctor@demo.bayan.eg', phone: '01001112201', role: 'doctor', providerId: 'doc-ahmed' },
      { id: 'demo-staff', name: 'أ. ريم السيد — استقبال', email: 'staff@demo.bayan.eg', phone: '01022334455', role: 'staff' },
      { id: 'demo-patient', name: 'مراجع تجريبي', email: 'patient@demo.bayan.eg', phone: '01099001122', role: 'patient' },
    ];
    for (const s of roleSeeds) {
      const salt = randomHex(8);
      users.push({
        id: s.id,
        tenantId: tid,
        name: s.name,
        email: s.email,
        phone: s.phone,
        role: s.role,
        providerId: s.providerId || null,
        active: true,
        salt,
        passwordHash: await hashLocalPassword(demoPass, salt),
        createdAt: new Date().toISOString(),
      });
    }
    writeJson(TENANT_KEYS.USERS, users);
  }

  // Staff demo sample
  if (readJson<StaffMember[]>(TENANT_KEYS.STAFF, []).length === 0) {
    const now = new Date().toISOString();
    writeJson<StaffMember[]>(TENANT_KEYS.STAFF, [
      {
        id: 'stf-demo-1',
        tenantId: tid,
        fullName: 'أ. ريم السيد',
        jobTitle: 'مسؤولة استقبال وحجوزات',
        department: 'الاستقبال وخدمة المراجعين',
        shift: 'morning',
        shiftHours: '09:00 - 16:00',
        permissions: ['bookings', 'waitlist', 'receipts'],
        dutyStatus: 'active',
        phone: '01022334455',
        email: 'reception@demo.bayan.eg',
        hireDate: '2025-03-01',
        notes: 'تأكيد المواعيد وإدارة قائمة الانتظار.',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'stf-demo-2',
        tenantId: tid,
        fullName: 'م. كريم عبد الله',
        jobTitle: 'فني أشعة وتشخيص',
        department: 'قسم الأشعة',
        shift: 'evening',
        shiftHours: '14:00 - 22:00',
        permissions: ['radiology', 'schedule_view'],
        dutyStatus: 'active',
        phone: '01133445566',
        email: 'radiology@demo.bayan.eg',
        hireDate: '2024-11-15',
        notes: 'تشغيل أجهزة الأشعة الرقمية والسونار.',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'stf-demo-3',
        tenantId: tid,
        fullName: 'أ. نهى محمود',
        jobTitle: 'ممرضة أولى',
        department: 'التمريض والإجراءات',
        shift: 'rotating',
        shiftHours: 'وردية متناوبة',
        permissions: ['vitals', 'followups', 'procedures'],
        dutyStatus: 'active',
        phone: '01244556677',
        email: 'nursing@demo.bayan.eg',
        hireDate: '2024-06-10',
        notes: 'تجهيز غرف الكشف والإجراءات الصغرى.',
        createdAt: now,
        updatedAt: now,
      },
    ]);
  }
}

export function hasLocalAdminConfigured(): boolean {
  return readJson<LocalStoredUser[]>(TENANT_KEYS.USERS, []).some(
    (u) => u.role === 'super_admin' || u.role === 'clinic_admin'
  );
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const base = getClientApiBaseUrl();
  const activeTenant = getActiveTenantProfile(APP_ID);
  const { token } = getSavedSession();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Tenant-Id': activeTenant.tenantId,
    ...((init?.headers as Record<string, string>) || {}),
  };
  const accessKey = getClientApiAccessKey();
  if (accessKey) headers['X-Tenant-Key'] = accessKey;
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${base}${path}`, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `خطأ في الخادم (${res.status})`);
  }
  return data as T;
}

export async function testBackendConnection(
  url: string,
  tenantId?: string,
  accessKey?: string
): Promise<{ ok: boolean; version?: string; tenantId?: string; edition?: string }> {
  const clean = url.trim().replace(/\/+$/, '');
  const headers: Record<string, string> = {};
  if (tenantId) headers['X-Tenant-Id'] = tenantId;
  if (accessKey) headers['X-Tenant-Key'] = accessKey;
  const res = await fetch(`${clean}/api/health`, { headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'تعذر الاتصال بالخادم.');
  return data as { ok: boolean; version?: string; tenantId?: string; edition?: string };
}

function getLocalConfig(): ClinicConfig {
  const stored = readJson<ClinicConfig | null>(TENANT_KEYS.CONFIG, null);
  if (stored && stored.schemaVersion === '2.0.0') return stored;
  const active = getActiveTenantProfile(APP_ID);
  return active.edition === 'demo_portal'
    ? structuredClone(DEFAULT_CLINIC_CONFIG)
    : createEmptyClientConfig(active.displayName);
}

export async function fetchClinicConfig(): Promise<ClinicConfig> {
  if (getClientApiBaseUrl()) {
    const data = await apiRequest<{ config: ClinicConfig }>('/api/config');
    return data.config;
  }
  return getLocalConfig();
}

export async function updateClinicConfig(cfg: ClinicConfig): Promise<ClinicConfig> {
  normalizeEgyptPhone(cfg.facility.whatsappNumber);
  cfg.schemaVersion = '2.0.0';
  if (getClientApiBaseUrl()) {
    const data = await apiRequest<{ config: ClinicConfig }>('/api/admin/config', {
      method: 'PUT',
      body: JSON.stringify({ config: cfg }),
    });
    return data.config;
  }
  writeJson(TENANT_KEYS.CONFIG, cfg);
  appendLocalAudit({
    action: 'CONFIG_UPDATED',
    entityType: 'clinic_settings',
    summary: `تحديث إعدادات المركز (${cfg.facility.clinicName})`,
  });
  return cfg;
}

function getLocalAppointments(): AppointmentPublic[] {
  const tid = getActiveTenantId(APP_ID);
  return readJson<AppointmentPublic[]>(TENANT_KEYS.APPOINTMENTS, []).filter((a) => a.tenantId === tid);
}

function saveLocalAppointments(list: AppointmentPublic[]): void {
  writeJson(TENANT_KEYS.APPOINTMENTS, list);
}

function getLocalBlocks(): BlockedPeriod[] {
  const tid = getActiveTenantId(APP_ID);
  return readJson<BlockedPeriod[]>(TENANT_KEYS.BLOCKS, []).filter((b) => b.tenantId === tid);
}

function resolveWindow(cfg: ClinicConfig, providerId: string, date: string, mode: BookingMode) {
  const providers = mode === 'vet' ? cfg.vet.providers : cfg.human.providers;
  const provider = providers.find((p) => p.id === providerId);
  const blocks = getLocalBlocks().filter(
    (b) => b.dateFrom <= date && b.dateTo >= date && (b.scope === 'facility' || b.providerId === providerId)
  );
  const holiday = blocks.find((b) => b.kind === 'holiday');
  if (holiday) {
    return { isWorkingDay: false, openSec: 0, closeSec: 0, holidayReason: holiday.reason, blocks };
  }
  const exc = blocks.find((b) => b.kind === 'exceptional_hours' && b.startTimeHms && b.endTimeHms);
  if (exc && exc.startTimeHms && exc.endTimeHms) {
    return {
      isWorkingDay: true,
      openSec: parseTimeToSeconds(exc.startTimeHms),
      closeSec: parseTimeToSeconds(exc.endTimeHms),
      blocks,
    };
  }
  const dow = getDayOfWeek(date);
  const provDay = provider?.weeklySchedule?.[dow];
  if (provDay) {
    if (provDay.off) {
      return { isWorkingDay: false, openSec: 0, closeSec: 0, holidayReason: 'يوم راحة للطبيب', blocks };
    }
    return {
      isWorkingDay: true,
      openSec: parseTimeToSeconds(provDay.open),
      closeSec: parseTimeToSeconds(provDay.close),
      blocks,
    };
  }
  const isClinicDay = cfg.schedule.workingDays.includes(dow);
  return {
    isWorkingDay: isClinicDay,
    openSec: parseTimeToSeconds(cfg.schedule.openTime),
    closeSec: parseTimeToSeconds(cfg.schedule.closeTime),
    holidayReason: isClinicDay ? undefined : 'إجازة رسمية أسبوعية',
    blocks,
  };
}

export async function fetchAvailability(params: {
  date: string;
  providerId: string;
  serviceId?: string;
  mode?: BookingMode;
}): Promise<{ date: string; dayNameAr: string; isWorkingDay: boolean; holidayReason?: string; slots: TimeSlotItem[] }> {
  if (getClientApiBaseUrl()) {
    const qs = new URLSearchParams({
      date: params.date,
      providerId: params.providerId,
      ...(params.serviceId ? { serviceId: params.serviceId } : {}),
      ...(params.mode ? { mode: params.mode } : {}),
    });
    return apiRequest(`/api/availability?${qs.toString()}`);
  }

  const cfg = getLocalConfig();
  const mode = params.mode || cfg.facility.mode;
  const services = mode === 'human' ? cfg.human.visitTypes : cfg.vet.services;
  const service = params.serviceId
    ? services.find((s) => s.id === params.serviceId && s.active)
    : services.find((s) => s.active);
  const durationSec = Math.max(60, (service?.durationMinutes || cfg.schedule.slotStepMinutes || 15) * 60);
  const dayNameAr = getArabicDayName(params.date);
  const win = resolveWindow(cfg, params.providerId, params.date, mode);
  if (!win.isWorkingDay) {
    return { date: params.date, dayNameAr, isWorkingDay: false, holidayReason: win.holidayReason, slots: [] };
  }

  const stepSec = Math.max(5, cfg.schedule.slotStepMinutes || 15) * 60;
  const brkStart = cfg.schedule.breakStart ? parseTimeToSeconds(cfg.schedule.breakStart) : null;
  const brkEnd = cfg.schedule.breakEnd ? parseTimeToSeconds(cfg.schedule.breakEnd) : null;
  const hasBreak = brkStart !== null && brkEnd !== null && brkEnd > brkStart;
  const cairoNow = getCairoNow();
  const minTodaySec = cairoNow.seconds + (cfg.schedule.minAdvanceMinutes || 0) * 60;

  const existing = getLocalAppointments().filter(
    (a) =>
      a.appointmentDate === params.date &&
      a.status !== 'cancelled' &&
      a.status !== 'no_show' &&
      (cfg.schedule.allowConcurrentProviders ? a.providerId === params.providerId : true)
  );
  const manualLocks = win.blocks
    .filter((b) => b.kind === 'blocked_slot' && b.startTimeHms && b.endTimeHms)
    .map((b) => ({
      start: parseTimeToSeconds(b.startTimeHms!),
      end: parseTimeToSeconds(b.endTimeHms!),
      reason: b.reason,
    }));

  const slots: TimeSlotItem[] = [];
  for (let sec = win.openSec; sec < win.closeSec; sec += stepSec) {
    const timeHms = secondsToTimeHms(sec);
    const time = timeHms.slice(0, 5);
    const labelAr = formatArabicTime12h(timeHms);
    const endSec = sec + durationSec;

    if (params.date < cairoNow.date || (params.date === cairoNow.date && sec <= minTodaySec)) {
      slots.push({ time, timeHms, labelAr, minutes: Math.floor(sec / 60), seconds: sec, state: 'past' });
      continue;
    }
    if (hasBreak && brkStart !== null && brkEnd !== null && sec >= brkStart && sec < brkEnd) {
      slots.push({ time, timeHms, labelAr, minutes: Math.floor(sec / 60), seconds: sec, state: 'break' });
      continue;
    }
    const locked = manualLocks.find((l) => sec < l.end && endSec > l.start);
    if (locked) {
      slots.push({ time, timeHms, labelAr, minutes: Math.floor(sec / 60), seconds: sec, state: 'locked', reason: locked.reason });
      continue;
    }
    if (existing.some((b) => sec < b.endSeconds && endSec > b.startSeconds)) {
      slots.push({ time, timeHms, labelAr, minutes: Math.floor(sec / 60), seconds: sec, state: 'booked' });
      continue;
    }
    if (endSec > win.closeSec || (hasBreak && brkStart !== null && brkEnd !== null && sec < brkEnd && endSec > brkStart)) {
      slots.push({ time, timeHms, labelAr, minutes: Math.floor(sec / 60), seconds: sec, state: 'insufficient_time' });
      continue;
    }
    slots.push({ time, timeHms, labelAr, minutes: Math.floor(sec / 60), seconds: sec, state: 'available' });
  }

  return { date: params.date, dayNameAr, isWorkingDay: true, slots };
}

// ========== AUTH ==========
export async function registerPatient(input: {
  name: string;
  phone: string;
  email?: string;
  password: string;
}): Promise<{ token: string; user: AuthUser }> {
  if (getClientApiBaseUrl()) {
    const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    saveSession(res.token, res.user);
    return res;
  }

  const tid = getActiveTenantId(APP_ID);
  const normalizedPhone = normalizeEgyptPhone(input.phone);
  if (input.name.trim().length < 3) throw new Error('يرجى إدخال الاسم بالكامل.');
  if (input.password.length < 6) throw new Error('كلمة المرور يجب أن تكون 6 أحرف على الأقل.');
  const users = readJson<LocalStoredUser[]>(TENANT_KEYS.USERS, []);
  if (users.some((u) => u.phone === normalizedPhone)) throw new Error('رقم الهاتف مسجل بالفعل.');
  const salt = randomHex(8);
  const newUser: LocalStoredUser = {
    id: `usr-${randomHex(6)}`,
    tenantId: tid,
    name: input.name.trim(),
    email: input.email?.trim().toLowerCase() || null,
    phone: normalizedPhone,
    role: 'patient',
    active: true,
    salt,
    passwordHash: await hashLocalPassword(input.password, salt),
    createdAt: new Date().toISOString(),
  };
  users.push(newUser);
  writeJson(TENANT_KEYS.USERS, users);
  const user: AuthUser = { id: newUser.id, tenantId: tid, name: newUser.name, email: newUser.email, phone: newUser.phone, role: 'patient' };
  const token = `local-${tid}-${randomHex(12)}`;
  saveSession(token, user);
  appendLocalAudit({ action: 'USER_REGISTERED', entityType: 'user', entityId: user.id, summary: `تسجيل مراجع جديد: ${user.name}` });
  return { token, user };
}

export async function setupLocalAdmin(input: {
  name: string;
  email: string;
  password: string;
}): Promise<{ token: string; user: AuthUser }> {
  const tid = getActiveTenantId(APP_ID);
  const users = readJson<LocalStoredUser[]>(TENANT_KEYS.USERS, []);
  if (users.some((u) => u.role === 'super_admin' || u.role === 'clinic_admin')) {
    throw new Error('تم تفعيل حساب الإدارة لهذا المركز مسبقاً. يرجى تسجيل الدخول.');
  }
  if (input.password.length < 8) throw new Error('كلمة مرور الإدارة يجب أن تكون 8 أحرف على الأقل.');
  const salt = randomHex(8);
  const admin: LocalStoredUser = {
    id: `adm-${randomHex(6)}`,
    tenantId: tid,
    name: input.name.trim() || 'مدير المركز',
    email: input.email.trim().toLowerCase(),
    phone: null,
    role: 'clinic_admin',
    active: true,
    salt,
    passwordHash: await hashLocalPassword(input.password, salt),
    createdAt: new Date().toISOString(),
  };
  users.push(admin);
  writeJson(TENANT_KEYS.USERS, users);
  const user: AuthUser = { id: admin.id, tenantId: tid, name: admin.name, email: admin.email, phone: null, role: 'clinic_admin' };
  const token = `local-${tid}-${randomHex(12)}`;
  saveSession(token, user);
  appendLocalAudit({
    action: 'CLIENT_ADMIN_INITIALIZED',
    entityType: 'user',
    entityId: admin.id,
    summary: `تهيئة حساب مدير المركز المعزول (${tid})`,
    severity: 'security',
  });
  return { token, user };
}

export async function loginUser(input: { identifier: string; password: string }): Promise<{ token: string; user: AuthUser }> {
  if (getClientApiBaseUrl()) {
    const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    saveSession(res.token, res.user);
    return res;
  }

  await ensureDemoPortalSeeded();
  const tid = getActiveTenantId(APP_ID);
  const users = readJson<LocalStoredUser[]>(TENANT_KEYS.USERS, []);
  const idClean = input.identifier.trim();
  let found: LocalStoredUser | undefined;
  if (idClean.includes('@')) {
    found = users.find((u) => u.email === idClean.toLowerCase() && u.tenantId === tid);
  } else {
    try {
      const normPhone = normalizeEgyptPhone(idClean);
      found = users.find((u) => u.phone === normPhone && u.tenantId === tid);
    } catch {
      found = undefined;
    }
  }
  if (!found || !found.active) {
    appendLocalAudit({
      action: 'LOGIN_FAILED',
      entityType: 'auth',
      summary: `محاولة دخول فاشلة: ${idClean}`,
      severity: 'security',
      actorName: idClean,
      actorRole: 'anonymous',
    });
    throw new Error('بيانات الدخول غير صحيحة.');
  }
  const check = await hashLocalPassword(input.password, found.salt);
  if (check !== found.passwordHash) {
    appendLocalAudit({
      action: 'LOGIN_FAILED',
      entityType: 'auth',
      summary: `كلمة مرور خاطئة للحساب: ${idClean}`,
      severity: 'security',
      actorName: idClean,
      actorRole: 'anonymous',
    });
    throw new Error('بيانات الدخول غير صحيحة.');
  }
  const user: AuthUser = {
    id: found.id,
    tenantId: tid,
    name: found.name,
    email: found.email,
    phone: found.phone,
    role: found.role,
    providerId: found.providerId || null,
  };
  const token = `local-${tid}-${randomHex(12)}`;
  saveSession(token, user);
  appendLocalAudit({ action: 'LOGIN_SUCCESS', entityType: 'auth', entityId: user.id, summary: `تسجيل دخول ناجح (${user.role})` });
  return { token, user };
}

export async function demoQuickLogin(role: UserRole): Promise<{ token: string; user: AuthUser }> {
  if (!isDemoEdition()) {
    throw new Error('الدخول التجريبي السريع معطّل تماماً في نسخ العملاء الحقيقية.');
  }
  await ensureDemoPortalSeeded();
  const emails: Record<UserRole, string> = {
    super_admin: 'super@demo.bayan.eg',
    page_supervisor: 'page@demo.bayan.eg',
    clinic_admin: 'clinic@demo.bayan.eg',
    doctor: 'doctor@demo.bayan.eg',
    staff: 'staff@demo.bayan.eg',
    patient: 'patient@demo.bayan.eg',
  };
  return loginUser({ identifier: emails[role], password: 'Demo@2026' });
}

export function logoutUser(): void {
  const { user } = getSavedSession();
  if (user) {
    appendLocalAudit({ action: 'LOGOUT', entityType: 'auth', entityId: user.id, summary: 'تسجيل خروج آمن.' });
  }
  saveSession(null, null);
}

// ========== APPOINTMENTS (SECOND-LEVEL ATOMIC LOCK) ==========
export async function createAppointment(input: {
  mode: BookingMode;
  providerId: string;
  serviceId: string;
  animalType?: string;
  petName?: string;
  petBreed?: string;
  petAge?: string;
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
}): Promise<AppointmentPublic> {
  if (getClientApiBaseUrl()) {
    const data = await apiRequest<{ appointment: AppointmentPublic }>('/api/appointments', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.appointment;
  }

  const tid = getActiveTenantId(APP_ID);
  const cfg = getLocalConfig();
  const mode = input.mode;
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

  const startTimeHms = normalizeTimeToHms(input.startTime);
  const startSeconds = parseTimeToSeconds(startTimeHms);
  const durationMinutes = service.durationMinutes;
  const endSeconds = startSeconds + durationMinutes * 60;
  const endTimeHms = secondsToTimeHms(endSeconds);
  const cairoNow = getCairoNow();

  const win = resolveWindow(cfg, provider.id, input.appointmentDate, mode);
  if (!win.isWorkingDay) {
    throw new Error(win.holidayReason || 'اليوم المختار إجازة رسمية.');
  }
  if (
    input.appointmentDate < cairoNow.date ||
    (input.appointmentDate === cairoNow.date && startSeconds <= cairoNow.seconds)
  ) {
    throw new Error('لا يمكن حجز موعد في تاريخ أو وقت قديم.');
  }
  if (startSeconds < win.openSec || endSeconds > win.closeSec) {
    throw new Error('الموعد خارج ساعات العمل الرسمية.');
  }
  const manualBlock = win.blocks.find(
    (b) =>
      b.kind === 'blocked_slot' &&
      b.startTimeHms &&
      b.endTimeHms &&
      startSeconds < parseTimeToSeconds(b.endTimeHms) &&
      endSeconds > parseTimeToSeconds(b.startTimeHms)
  );
  if (manualBlock) {
    throw new Error(`هذه الفترة مقفولة إدارياً (${manualBlock.reason}).`);
  }

  const lockProviderId = cfg.schedule.allowConcurrentProviders ? provider.id : '__FACILITY_GLOBAL__';
  const exactLockKey = `${tid}|${lockProviderId}|${input.appointmentDate}|${startTimeHms}`;
  const exactLocks = readJson<Record<string, string>>(TENANT_KEYS.EXACT_LOCKS, {});
  const all = getLocalAppointments();

  if (exactLocks[exactLockKey]) {
    throw new Error(`هذا التوقيت الدقيق (${startTimeHms}) مقفول ذرياً لحجز آخر.`);
  }
  const conflict = all.find(
    (a) =>
      a.appointmentDate === input.appointmentDate &&
      a.status !== 'cancelled' &&
      a.status !== 'no_show' &&
      (cfg.schedule.allowConcurrentProviders ? a.providerId === provider.id : true) &&
      a.startSeconds < endSeconds &&
      a.endSeconds > startSeconds
  );
  if (conflict) {
    throw new Error(`هذا الموعد (${startTimeHms}) متداخل مع حجز آخر (${conflict.startTimeHms} - ${conflict.endTimeHms}).`);
  }

  const bookingType: BookingConfirmationMode =
    input.bookingType || (provider.acceptInstantBooking ? cfg.schedule.defaultBookingType : 'pending_confirmation');
  const status: AppointmentStatus = bookingType === 'instant' ? 'confirmed' : 'pending';
  const priceEgp =
    provider.feeOverrideEgp !== null && provider.feeOverrideEgp !== undefined
      ? provider.feeOverrideEgp
      : service.priceEgp;
  const dayNameAr = getArabicDayName(input.appointmentDate);
  const refPrefix = mode === 'vet' ? 'VET' : 'BYN';
  const referenceCode = `${refPrefix}-${input.appointmentDate.replace(/-/g, '')}-${randomHex(2).toUpperCase()}`;
  const receiptCode = `RCP-${input.appointmentDate.replace(/-/g, '')}-${randomHex(2).toUpperCase()}`;
  const nowIso = new Date().toISOString();

  const created: AppointmentPublic = {
    id: `apt-${randomHex(6)}`,
    tenantId: tid,
    referenceCode,
    receiptCode,
    mode,
    userId: user?.id || null,
    providerId: provider.id,
    providerName: provider.name,
    providerRoom: provider.room,
    specialtyOrCategory: provider.specialty,
    serviceId: service.id,
    serviceCategory: service.category,
    serviceName: service.name,
    animalType: mode === 'vet' ? String(input.animalType).trim() : null,
    petName: mode === 'vet' && input.petName ? input.petName.trim() : null,
    petBreed: mode === 'vet' && input.petBreed ? input.petBreed.trim() : null,
    petAge: mode === 'vet' && input.petAge ? input.petAge.trim() : null,
    petWeightKg: mode === 'vet' && input.petWeightKg ? Number(input.petWeightKg) : null,
    isHomeVisit: Boolean(input.isHomeVisit || service.category === 'vet_home_visit'),
    customerName,
    customerPhone,
    customerWhatsapp: String(input.customerWhatsapp || customerPhone).trim(),
    customerEmail: String(input.customerEmail || '').trim(),
    emergencyContactName: String(input.emergencyContactName || '').trim(),
    emergencyContactPhone: String(input.emergencyContactPhone || '').trim(),
    customerAddress: String(input.customerAddress || '').trim(),
    patientAge: String(input.patientAge || '').trim(),
    patientGender: String(input.patientGender || '').trim(),
    notes: String(input.notes || '').trim(),
    appointmentDate: input.appointmentDate,
    dayNameAr,
    startTime: startTimeHms.slice(0, 5),
    startTimeHms,
    endTime: endTimeHms.slice(0, 5),
    endTimeHms,
    startMinutes: Math.floor(startSeconds / 60),
    endMinutes: Math.ceil(endSeconds / 60),
    startSeconds,
    endSeconds,
    exactLockKey,
    bookingType,
    durationMinutes,
    priceEgp,
    status,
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
      isHomeVisit: Boolean(input.isHomeVisit || service.category === 'vet_home_visit'),
      dayNameAr,
      appointmentDate: input.appointmentDate,
      startTime: startTimeHms,
      durationMinutes,
      priceEgp,
      address: input.isHomeVisit && input.customerAddress ? input.customerAddress : cfg.facility.address,
    }),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  all.unshift(created);
  saveLocalAppointments(all);
  exactLocks[exactLockKey] = created.id;
  writeJson(TENANT_KEYS.EXACT_LOCKS, exactLocks);
  appendLocalAudit({
    action: 'APPOINTMENT_LOCKED',
    entityType: 'appointment',
    entityId: created.id,
    summary: `قفل ذري بالثانية ${referenceCode} مع ${provider.name} في ${input.appointmentDate} الساعة ${startTimeHms}`,
  });
  return created;
}

export async function fetchMyAppointments(): Promise<AppointmentPublic[]> {
  if (getClientApiBaseUrl()) {
    const data = await apiRequest<{ appointments: AppointmentPublic[] }>('/api/appointments/my');
    return data.appointments;
  }
  const { user } = getSavedSession();
  if (!user) return [];
  return getLocalAppointments().filter((a) => a.userId === user.id || (user.phone && a.customerPhone === user.phone));
}

export async function lookupAppointment(referenceCode: string, phone: string): Promise<AppointmentPublic> {
  if (getClientApiBaseUrl()) {
    const qs = new URLSearchParams({ referenceCode: referenceCode.trim().toUpperCase(), phone: normalizeEgyptPhone(phone) });
    const data = await apiRequest<{ appointment: AppointmentPublic }>(`/api/appointments/lookup?${qs}`);
    return data.appointment;
  }
  const norm = normalizeEgyptPhone(phone);
  const code = referenceCode.trim().toUpperCase();
  const found = getLocalAppointments().find((a) => a.referenceCode === code && a.customerPhone === norm);
  if (!found) throw new Error('لم يتم العثور على حجز مطابق داخل هذا المركز.');
  return found;
}

export async function cancelMyAppointment(id: string): Promise<AppointmentPublic> {
  if (getClientApiBaseUrl()) {
    const data = await apiRequest<{ appointment: AppointmentPublic }>(`/api/appointments/${id}/cancel`, { method: 'POST' });
    return data.appointment;
  }
  return updateAdminAppointmentStatus(id, 'cancelled');
}

export async function fetchAdminAppointments(filters?: {
  date?: string;
  mode?: string;
  status?: string;
  providerId?: string;
}): Promise<AppointmentPublic[]> {
  if (getClientApiBaseUrl()) {
    const qs = new URLSearchParams();
    if (filters?.date) qs.set('date', filters.date);
    if (filters?.mode) qs.set('mode', filters.mode);
    if (filters?.status) qs.set('status', filters.status);
    if (filters?.providerId) qs.set('providerId', filters.providerId);
    const data = await apiRequest<{ appointments: AppointmentPublic[] }>(`/api/admin/appointments?${qs.toString()}`);
    return data.appointments;
  }
  return getLocalAppointments().filter((a) => {
    if (filters?.date && a.appointmentDate !== filters.date) return false;
    if (filters?.mode && a.mode !== filters.mode) return false;
    if (filters?.status && a.status !== filters.status) return false;
    if (filters?.providerId && a.providerId !== filters.providerId) return false;
    return true;
  });
}

export async function updateAdminAppointmentStatus(id: string, status: AppointmentStatus): Promise<AppointmentPublic> {
  if (getClientApiBaseUrl()) {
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
  if (status === 'cancelled' || status === 'no_show') {
    const exactLocks = readJson<Record<string, string>>(TENANT_KEYS.EXACT_LOCKS, {});
    delete exactLocks[all[idx].exactLockKey];
    writeJson(TENANT_KEYS.EXACT_LOCKS, exactLocks);
  }
  appendLocalAudit({
    action: `APPOINTMENT_${status.toUpperCase()}`,
    entityType: 'appointment',
    entityId: id,
    summary: `تغيير حالة الحجز ${all[idx].referenceCode} إلى ${status}`,
    severity: status === 'cancelled' ? 'warning' : 'info',
  });
  return all[idx];
}

export async function fetchAdminStats(): Promise<AdminStats> {
  if (getClientApiBaseUrl()) {
    const data = await apiRequest<{ stats: AdminStats }>('/api/admin/stats');
    return data.stats;
  }
  const tid = getActiveTenantId(APP_ID);
  const cairoNow = getCairoNow();
  const rows = getLocalAppointments();
  const active = rows.filter((r) => r.status !== 'cancelled' && r.status !== 'no_show');
  const todayActive = active.filter((r) => r.appointmentDate === cairoNow.date);
  return {
    tenantId: tid,
    cairoDate: cairoNow.date,
    totalActive: active.length,
    todayActive: todayActive.length,
    pendingCount: rows.filter((r) => r.status === 'pending').length,
    cancelledCount: rows.filter((r) => r.status === 'cancelled').length,
    humanCount: active.filter((r) => r.mode === 'human').length,
    vetCount: active.filter((r) => r.mode === 'vet').length,
    staffCount: readJson<StaffMember[]>(TENANT_KEYS.STAFF, []).length,
    waitlistCount: readJson<WaitlistEntry[]>(TENANT_KEYS.WAITLIST, []).filter((w) => w.status === 'waiting').length,
    totalRevenueEgp: active.reduce((s, r) => s + r.priceEgp, 0),
    todayRevenueEgp: todayActive.reduce((s, r) => s + r.priceEgp, 0),
  };
}

// ========== BLOCKED PERIODS ==========
export async function fetchBlockedPeriods(): Promise<BlockedPeriod[]> {
  if (getClientApiBaseUrl()) {
    const data = await apiRequest<{ blocks: BlockedPeriod[] }>('/api/schedule/blocks');
    return data.blocks;
  }
  return getLocalBlocks();
}

export async function createBlockedPeriod(input: {
  scope: 'facility' | 'provider';
  providerId?: string | null;
  kind: BlockedPeriodKind;
  dateFrom: string;
  dateTo: string;
  startTime?: string;
  endTime?: string;
  reason: string;
}): Promise<BlockedPeriod> {
  if (getClientApiBaseUrl()) {
    const data = await apiRequest<{ block: BlockedPeriod }>('/api/schedule/blocks', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.block;
  }
  const tid = getActiveTenantId(APP_ID);
  const { user } = getSavedSession();
  const item: BlockedPeriod = {
    id: `blk-${randomHex(6)}`,
    tenantId: tid,
    scope: input.scope,
    providerId: input.scope === 'provider' ? input.providerId || null : null,
    kind: input.kind,
    dateFrom: input.dateFrom,
    dateTo: input.dateTo || input.dateFrom,
    startTimeHms: input.startTime ? normalizeTimeToHms(input.startTime) : null,
    endTimeHms: input.endTime ? normalizeTimeToHms(input.endTime) : null,
    reason: input.reason.trim() || 'فترة مقفولة إدارياً',
    createdBy: user?.id || null,
    createdAt: new Date().toISOString(),
  };
  const list = getLocalBlocks();
  list.unshift(item);
  writeJson(TENANT_KEYS.BLOCKS, list);
  appendLocalAudit({
    action: 'SCHEDULE_BLOCK_CREATED',
    entityType: 'blocked_period',
    entityId: item.id,
    summary: `إضافة (${item.kind}) ${item.dateFrom} - ${item.reason}`,
    severity: 'warning',
  });
  return item;
}

export async function deleteBlockedPeriod(id: string): Promise<void> {
  if (getClientApiBaseUrl()) {
    await apiRequest(`/api/schedule/blocks/${id}`, { method: 'DELETE' });
    return;
  }
  writeJson(
    TENANT_KEYS.BLOCKS,
    getLocalBlocks().filter((b) => b.id !== id)
  );
  appendLocalAudit({ action: 'SCHEDULE_BLOCK_REMOVED', entityType: 'blocked_period', entityId: id, summary: `إلغاء قفل ${id}` });
}

// ========== WAITLIST ==========
export async function fetchWaitlist(): Promise<WaitlistEntry[]> {
  if (getClientApiBaseUrl()) {
    const data = await apiRequest<{ entries: WaitlistEntry[] }>('/api/waitlist');
    return data.entries;
  }
  const tid = getActiveTenantId(APP_ID);
  return readJson<WaitlistEntry[]>(TENANT_KEYS.WAITLIST, []).filter((w) => w.tenantId === tid);
}

export async function addWaitlistEntry(input: {
  mode: BookingMode;
  providerId: string;
  serviceId: string;
  desiredDate: string;
  customerName: string;
  customerPhone: string;
  whatsapp?: string;
  notes?: string;
  animalType?: string;
  petName?: string;
}): Promise<WaitlistEntry> {
  if (getClientApiBaseUrl()) {
    const data = await apiRequest<{ entry: WaitlistEntry }>('/api/waitlist', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.entry;
  }
  const tid = getActiveTenantId(APP_ID);
  const phone = normalizeEgyptPhone(input.customerPhone);
  const item: WaitlistEntry = {
    id: `wtl-${randomHex(6)}`,
    tenantId: tid,
    mode: input.mode,
    providerId: input.providerId,
    serviceId: input.serviceId,
    desiredDate: input.desiredDate,
    customerName: input.customerName.trim(),
    customerPhone: phone,
    whatsapp: input.whatsapp || phone,
    notes: input.notes || '',
    animalType: input.animalType || null,
    petName: input.petName || null,
    status: 'waiting',
    createdAt: new Date().toISOString(),
  };
  const list = readJson<WaitlistEntry[]>(TENANT_KEYS.WAITLIST, []);
  list.unshift(item);
  writeJson(TENANT_KEYS.WAITLIST, list);
  return item;
}

export async function updateWaitlistStatus(id: string, status: WaitlistStatus): Promise<void> {
  if (getClientApiBaseUrl()) {
    await apiRequest(`/api/waitlist/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
    return;
  }
  const list = readJson<WaitlistEntry[]>(TENANT_KEYS.WAITLIST, []);
  const idx = list.findIndex((w) => w.id === id);
  if (idx !== -1) {
    list[idx] = { ...list[idx], status };
    writeJson(TENANT_KEYS.WAITLIST, list);
  }
}

// ========== STAFF ==========
export async function fetchStaffMembers(): Promise<StaffMember[]> {
  if (getClientApiBaseUrl()) {
    const data = await apiRequest<{ staff: StaffMember[] }>('/api/admin/staff');
    return data.staff;
  }
  const tid = getActiveTenantId(APP_ID);
  return readJson<StaffMember[]>(TENANT_KEYS.STAFF, []).filter((s) => s.tenantId === tid);
}

export async function saveStaffMember(member: Partial<StaffMember> & { fullName: string; jobTitle: string }): Promise<StaffMember> {
  if (getClientApiBaseUrl()) {
    const res = await apiRequest<{ id: string }>('/api/admin/staff', {
      method: 'POST',
      body: JSON.stringify(member),
    });
    return { ...(member as StaffMember), id: res.id, tenantId: getActiveTenantId(APP_ID) };
  }
  const tid = getActiveTenantId(APP_ID);
  const now = new Date().toISOString();
  const list = readJson<StaffMember[]>(TENANT_KEYS.STAFF, []);
  const id = member.id || `stf-${randomHex(6)}`;
  const idx = list.findIndex((s) => s.id === id);
  const saved: StaffMember = {
    id,
    tenantId: tid,
    fullName: member.fullName.trim(),
    jobTitle: member.jobTitle.trim(),
    department: member.department || 'الاستقبال',
    shift: member.shift || 'morning',
    shiftHours: member.shiftHours || '09:00 - 17:00',
    permissions: member.permissions || [],
    dutyStatus: member.dutyStatus || 'active',
    phone: member.phone || '',
    email: member.email || '',
    hireDate: member.hireDate || getCairoNow().date,
    notes: member.notes || '',
    createdAt: idx !== -1 ? list[idx].createdAt : now,
    updatedAt: now,
  };
  if (idx !== -1) list[idx] = saved;
  else list.unshift(saved);
  writeJson(TENANT_KEYS.STAFF, list);
  appendLocalAudit({ action: 'STAFF_SAVED', entityType: 'staff', entityId: id, summary: `حفظ بيانات الموظف: ${saved.fullName}` });
  return saved;
}

export async function deleteStaffMember(id: string): Promise<void> {
  if (getClientApiBaseUrl()) {
    await apiRequest(`/api/admin/staff/${id}`, { method: 'DELETE' });
    return;
  }
  writeJson(
    TENANT_KEYS.STAFF,
    readJson<StaffMember[]>(TENANT_KEYS.STAFF, []).filter((s) => s.id !== id)
  );
  appendLocalAudit({ action: 'STAFF_DELETED', entityType: 'staff', entityId: id, summary: `حذف الموظف ${id}`, severity: 'warning' });
}

// ========== USERS & ROLES ==========
export async function fetchTenantUsers(): Promise<AuthUser[]> {
  if (getClientApiBaseUrl()) {
    const data = await apiRequest<{ users: AuthUser[] }>('/api/admin/users');
    return data.users;
  }
  const tid = getActiveTenantId(APP_ID);
  return readJson<LocalStoredUser[]>(TENANT_KEYS.USERS, [])
    .filter((u) => u.tenantId === tid)
    .map((u) => ({
      id: u.id,
      tenantId: u.tenantId,
      name: u.name,
      email: u.email,
      phone: u.phone,
      role: u.role,
      providerId: u.providerId,
      active: u.active,
      createdAt: u.createdAt,
    }));
}

export async function createTenantUser(input: {
  name: string;
  email: string;
  phone?: string;
  password: string;
  role: UserRole;
  providerId?: string;
}): Promise<AuthUser> {
  if (getClientApiBaseUrl()) {
    return apiRequest<AuthUser>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }
  const tid = getActiveTenantId(APP_ID);
  const users = readJson<LocalStoredUser[]>(TENANT_KEYS.USERS, []);
  if (users.some((u) => u.email === input.email.trim().toLowerCase())) {
    throw new Error('البريد الإلكتروني مسجل مسبقاً.');
  }
  const salt = randomHex(8);
  const created: LocalStoredUser = {
    id: `usr-${randomHex(6)}`,
    tenantId: tid,
    name: input.name.trim(),
    email: input.email.trim().toLowerCase(),
    phone: input.phone ? normalizeEgyptPhone(input.phone) : null,
    role: input.role,
    providerId: input.providerId || null,
    active: true,
    salt,
    passwordHash: await hashLocalPassword(input.password, salt),
    createdAt: new Date().toISOString(),
  };
  users.unshift(created);
  writeJson(TENANT_KEYS.USERS, users);
  appendLocalAudit({
    action: 'USER_CREATED',
    entityType: 'user',
    entityId: created.id,
    summary: `إنشاء حساب ${created.name} بدور ${created.role}`,
    severity: 'security',
  });
  return { id: created.id, tenantId: tid, name: created.name, email: created.email, phone: created.phone, role: created.role, active: true };
}

// ========== CLINICAL & VET RECORDS ==========
export async function fetchClinicalRecords(recordType?: ClinicalRecordType): Promise<ClinicalRecordItem[]> {
  if (getClientApiBaseUrl()) {
    const qs = recordType ? `?recordType=${encodeURIComponent(recordType)}` : '';
    const data = await apiRequest<{ records: ClinicalRecordItem[] }>(`/api/records${qs}`);
    return data.records;
  }
  const tid = getActiveTenantId(APP_ID);
  const { user } = getSavedSession();
  let rows = readJson<ClinicalRecordItem[]>(TENANT_KEYS.RECORDS, []).filter((r) => r.tenantId === tid);
  if (recordType) rows = rows.filter((r) => r.recordType === recordType);
  if (user?.role === 'patient') {
    rows = rows.filter((r) => user.phone && r.phone === user.phone);
  }
  return rows;
}

export async function createClinicalRecord(input: {
  recordType: ClinicalRecordType;
  patientName: string;
  phone?: string;
  providerId?: string;
  providerName?: string;
  appointmentId?: string | null;
  payload: Record<string, unknown>;
}): Promise<ClinicalRecordItem> {
  if (getClientApiBaseUrl()) {
    const data = await apiRequest<{ record: ClinicalRecordItem }>('/api/records', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.record;
  }
  const tid = getActiveTenantId(APP_ID);
  const { user } = getSavedSession();
  const now = new Date().toISOString();
  const item: ClinicalRecordItem = {
    id: `rec-${randomHex(6)}`,
    tenantId: tid,
    recordType: input.recordType,
    patientName: input.patientName.trim(),
    phone: input.phone?.trim() || '',
    providerId: input.providerId || user?.providerId || '',
    providerName: input.providerName || user?.name || 'الطبيب المختص',
    appointmentId: input.appointmentId || null,
    payload: input.payload,
    createdBy: user?.id || null,
    createdAt: now,
    updatedAt: now,
  };
  const list = readJson<ClinicalRecordItem[]>(TENANT_KEYS.RECORDS, []);
  list.unshift(item);
  writeJson(TENANT_KEYS.RECORDS, list);
  appendLocalAudit({
    action: 'CLINICAL_RECORD_CREATED',
    entityType: input.recordType,
    entityId: item.id,
    summary: `إضافة سجل (${input.recordType}) للحالة: ${item.patientName}`,
  });
  return item;
}

// ========== AUDIT LOG ==========
export async function fetchAuditLogs(): Promise<AuditLogEntry[]> {
  if (getClientApiBaseUrl()) {
    const data = await apiRequest<{ logs: AuditLogEntry[] }>('/api/admin/audit-logs?limit=150');
    return data.logs;
  }
  const tid = getActiveTenantId(APP_ID);
  return readJson<AuditLogEntry[]>(TENANT_KEYS.AUDIT, []).filter((l) => l.tenantId === tid);
}

// ========== TENANT ISOLATION, BACKUPS & DEMO RESET ==========
export function runCurrentIsolationCheck(): IsolationAuditReport {
  const { user } = getSavedSession();
  return runIsolationSelfCheck(APP_ID, user?.tenantId || null);
}

export async function exportTenantBackup(passphrase: string): Promise<EncryptedBackupEnvelope> {
  if (getClientApiBaseUrl()) {
    const data = await apiRequest<{ envelope: EncryptedBackupEnvelope }>('/api/tenant/backup/export', {
      method: 'POST',
      body: JSON.stringify({ passphrase }),
    });
    return data.envelope;
  }
  const env = await exportEncryptedTenantBackup(APP_ID, passphrase);
  appendLocalAudit({
    action: 'ENCRYPTED_BACKUP_EXPORTED',
    entityType: 'backup',
    summary: `تصدير نسخة احتياطية مشفرة AES-256-GCM للعميل ${env.tenantId}`,
    severity: 'security',
  });
  return env;
}

export async function importTenantBackup(envelope: EncryptedBackupEnvelope, passphrase: string) {
  if (getClientApiBaseUrl()) {
    return apiRequest<{ ok: boolean; tenantId: string }>('/api/tenant/backup/import', {
      method: 'POST',
      body: JSON.stringify({ envelope, passphrase }),
    });
  }
  const res = await importEncryptedTenantBackup(APP_ID, envelope, passphrase);
  appendLocalAudit({
    action: 'ENCRYPTED_BACKUP_IMPORTED',
    entityType: 'backup',
    summary: `استعادة نسخة احتياطية مشفرة للعميل ${res.tenantId} (${res.restoredKeys} عنصراً)`,
    severity: 'security',
  });
  return res;
}

export async function resetDemoDataOnly(): Promise<number> {
  const removed = resetDemoTenant(APP_ID);
  await ensureDemoPortalSeeded();
  return removed;
}
