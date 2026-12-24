import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import type { DatabaseSync } from 'node:sqlite';
import {
  BookingValidationError,
  ForbiddenError,
  NotFoundError,
  SlotConflictError,
  createAppointmentAtomic,
  formatAppointmentPublic,
  getAvailableSlots,
  getMonthlyScheduleSummary,
  getWeeklyScheduleSummary,
  updateAppointmentStatusAtomic,
  type RawAppointmentRow,
} from './bookingEngine.js';
import { getClinicConfig, initializeTenantSchema, saveClinicConfig, writeAuditLog } from './db.js';
import {
  RateLimiter,
  decryptBackupPayload,
  decryptField,
  encryptBackupPayload,
  encryptField,
  hashPassword,
  hmacPhone,
  normalizeEgyptPhone,
  signToken,
  verifyPassword,
  verifyToken,
} from './security.js';
import { getCairoNow, normalizeTimeToHms } from './time.js';
import {
  CrossTenantAccessError,
  DEMO_TENANT_ID,
  ServerTenantManager,
  TenantAuthError,
} from './tenantIsolation.js';
import type {
  AppointmentStatus,
  AuthTokenPayload,
  BlockedPeriodKind,
  ClinicConfig,
  ClinicalRecordType,
  DeploymentEdition,
  StaffDutyStatus,
  TenantProfile,
  UserRecord,
  UserRole,
  WaitlistStatus,
} from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

interface TenantRequest extends Request {
  tenant?: TenantProfile;
  tenantDb?: DatabaseSync;
  user?: AuthTokenPayload;
}

const VALID_ROLES: UserRole[] = [
  'super_admin',
  'page_supervisor',
  'clinic_admin',
  'doctor',
  'staff',
  'patient',
];

const VALID_STATUSES: AppointmentStatus[] = [
  'pending',
  'confirmed',
  'in_progress',
  'completed',
  'cancelled',
  'no_show',
];

const VALID_RECORD_TYPES: ClinicalRecordType[] = [
  'medical_record',
  'prescription',
  'followup',
  'pet_record',
  'vaccination',
];

export function createApp(options?: { dataRoot?: string; dbPath?: string }) {
  const defaultDataRoot = process.env.DATA_ROOT
    ? path.resolve(process.env.DATA_ROOT)
    : options?.dbPath
    ? path.dirname(path.resolve(options.dbPath))
    : path.resolve(__dirname, '../data');

  const dataRoot = options?.dataRoot ? path.resolve(options.dataRoot) : defaultDataRoot;
  const tenantManager = new ServerTenantManager({
    dataRoot,
    onInitializeTenantDb: initializeTenantSchema,
  });

  // Warm demo DB immediately
  const defaultDb = tenantManager.getDatabase(DEMO_TENANT_ID);

  const app = express();
  const corsOrigins = (process.env.CORS_ORIGIN || '*')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || corsOrigins.includes('*') || corsOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(null, true);
      },
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Tenant-Id', 'X-Tenant-Key'],
    })
  );

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-AEK-Isolation', 'v2-db-per-tenant');
    next();
  });

  app.use(express.json({ limit: '6mb' }));

  const authLimiter = new RateLimiter(60, 60_000);

  // Strict tenant resolution middleware for all /api routes
  app.use('/api', (req: TenantRequest, res: Response, next: NextFunction) => {
    try {
      const rawTenantId = req.headers['x-tenant-id'] as string | undefined;
      const rawTenantKey = req.headers['x-tenant-key'] as string | undefined;
      const tenant = tenantManager.verifyTenantRequest(rawTenantId, rawTenantKey);
      req.tenant = tenant;
      req.tenantDb = tenantManager.getDatabase(tenant.tenantId);
      res.setHeader('X-Resolved-Tenant', tenant.tenantId);
      next();
    } catch (err) {
      if (err instanceof TenantAuthError) {
        res.status(403).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: 'تعذر التحقق من هوية المركز / العميل.' });
    }
  });

  function extractUser(req: TenantRequest): AuthTokenPayload | null {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    return verifyToken(token);
  }

  function requireAuth(roles?: UserRole[]) {
    return (req: TenantRequest, res: Response, next: NextFunction) => {
      const user = extractUser(req);
      if (!user) {
        res.status(401).json({ error: 'يرجى تسجيل الدخول للمتابعة.' });
        return;
      }
      try {
        tenantManager.assertTokenMatchesTenant(user.tenantId, req.tenant!.tenantId);
      } catch (err) {
        if (err instanceof CrossTenantAccessError) {
          writeAuditLog(req.tenantDb!, {
            tenantId: req.tenant!.tenantId,
            actorId: user.sub,
            actorName: user.name,
            actorRole: user.role,
            action: 'CROSS_TENANT_ACCESS_DENIED',
            entityType: 'security',
            summary: err.message,
            severity: 'security',
            ipAddress: req.ip || 'unknown',
          });
          res.status(403).json({ error: err.message });
          return;
        }
        res.status(403).json({ error: 'تم رفض الوصول.' });
        return;
      }
      if (roles && !roles.includes(user.role)) {
        res.status(403).json({ error: 'ليس لديك صلاحية تنفيذ هذا الإجراء.' });
        return;
      }
      req.user = user;
      next();
    };
  }

  // ========== HEALTH & TENANT INFO ==========
  app.get('/api/health', (req: TenantRequest, res) => {
    const cfg = getClinicConfig(req.tenantDb!);
    res.json({
      ok: true,
      service: 'bayan-egypt-clinic-booking-server',
      version: '2.0.0',
      tenantId: req.tenant!.tenantId,
      edition: req.tenant!.edition,
      isolation: 'db-per-tenant + hkdf-aes-256-gcm + jwt-tenant-binding',
      mode: cfg.facility.mode,
      timezone: cfg.facility.timezone,
      currency: cfg.facility.currency,
      cairoNow: getCairoNow(),
    });
  });

  app.get('/api/tenant/info', (req: TenantRequest, res) => {
    const t = req.tenant!;
    res.json({
      tenant: {
        tenantId: t.tenantId,
        displayName: t.displayName,
        edition: t.edition,
        dbNamespace: t.dbNamespace,
        createdAt: t.createdAt,
        active: t.active,
      },
      codeVsDataSeparated: true,
      zeroCrossTenantLeakage: true,
    });
  });

  // Provision a brand-new isolated client database (only super_admin on demo or parent admin)
  app.post('/api/tenants/provision', requireAuth(['super_admin']), (req: TenantRequest, res) => {
    try {
      const tenantId = String(req.body?.tenantId || '').trim();
      const displayName = String(req.body?.displayName || '').trim();
      const edition = (req.body?.edition === 'client_offline' ? 'client_offline' : 'client_online') as Exclude<
        DeploymentEdition,
        'demo_portal'
      >;
      const accessKey = req.body?.accessKey ? String(req.body.accessKey) : undefined;
      if (!tenantId || !displayName) {
        res.status(400).json({ error: 'يرجى تحديد معرّف العميل واسم المركز.' });
        return;
      }

      const provisioned = tenantManager.provisionTenant({ tenantId, displayName, edition, accessKey });

      // Optionally seed an isolated clinic_admin account inside the NEW tenant DB only
      const adminEmail = req.body?.adminEmail ? String(req.body.adminEmail).trim().toLowerCase() : '';
      const adminPassword = req.body?.adminPassword ? String(req.body.adminPassword) : '';
      if (adminEmail && adminPassword) {
        const newDb = tenantManager.getDatabase(provisioned.profile.tenantId);
        newDb
          .prepare(
            `INSERT INTO users (id, tenant_id, name, email, phone_hash, phone_encrypted, password_hash, role, provider_id, active, created_at)
             VALUES (?, ?, ?, ?, NULL, NULL, ?, 'clinic_admin', NULL, 1, ?)`
          )
          .run(
            crypto.randomUUID(),
            provisioned.profile.tenantId,
            `مدير ${displayName}`,
            adminEmail,
            hashPassword(adminPassword),
            new Date().toISOString()
          );
      }

      writeAuditLog(req.tenantDb!, {
        tenantId: req.tenant!.tenantId,
        actorId: req.user!.sub,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'TENANT_PROVISIONED',
        entityType: 'tenant',
        entityId: provisioned.profile.tenantId,
        summary: `إنشاء قاعدة بيانات مستقلة ومعزولة للعميل: ${displayName} (${provisioned.profile.tenantId})`,
        severity: 'security',
        ipAddress: req.ip || 'unknown',
      });

      res.status(201).json({
        tenant: {
          tenantId: provisioned.profile.tenantId,
          displayName: provisioned.profile.displayName,
          edition: provisioned.profile.edition,
          dbNamespace: provisioned.profile.dbNamespace,
          createdAt: provisioned.profile.createdAt,
        },
        rawAccessKey: provisioned.rawAccessKey,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || 'تعذر إنشاء مساحة العميل.' });
    }
  });

  // ========== CONFIG ==========
  app.get('/api/config', (req: TenantRequest, res) => {
    const cfg = getClinicConfig(req.tenantDb!);
    res.json({
      config: cfg,
      tenantId: req.tenant!.tenantId,
      edition: req.tenant!.edition,
      cairoNow: getCairoNow(),
    });
  });

  app.put('/api/admin/config', requireAuth(['super_admin', 'clinic_admin', 'page_supervisor']), (req: TenantRequest, res) => {
    try {
      const incoming = req.body?.config as ClinicConfig | undefined;
      if (!incoming || !incoming.facility || !incoming.schedule || !incoming.human || !incoming.vet) {
        res.status(400).json({ error: 'بيانات الإعدادات غير مكتملة.' });
        return;
      }
      if (!['human', 'vet'].includes(incoming.facility.mode)) {
        res.status(400).json({ error: 'وضع التشغيل يجب أن يكون human أو vet.' });
        return;
      }
      incoming.schemaVersion = '2.0.0';
      incoming.facility.whatsappNumber = normalizeEgyptPhone(incoming.facility.whatsappNumber);
      incoming.facility.currency = 'EGP';
      incoming.facility.timezone = 'Africa/Cairo';
      const saved = saveClinicConfig(req.tenantDb!, req.tenant!.tenantId, incoming);
      writeAuditLog(req.tenantDb!, {
        tenantId: req.tenant!.tenantId,
        actorId: req.user!.sub,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'CONFIG_UPDATED',
        entityType: 'clinic_settings',
        summary: `تحديث إعدادات المركز (${saved.facility.clinicName}) والوضع: ${saved.facility.mode}`,
        ipAddress: req.ip || 'unknown',
      });
      res.json({ config: saved });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || 'تعذر حفظ الإعدادات.' });
    }
  });

  // ========== AVAILABILITY & SCHEDULES ==========
  app.get('/api/availability', (req: TenantRequest, res) => {
    try {
      const cfg = getClinicConfig(req.tenantDb!);
      const date = String(req.query.date || '');
      const providerId = String(req.query.providerId || '');
      const serviceId = req.query.serviceId ? String(req.query.serviceId) : undefined;
      const modeParam = req.query.mode === 'human' || req.query.mode === 'vet' ? req.query.mode : undefined;
      const result = getAvailableSlots(req.tenantDb!, req.tenant!.tenantId, cfg, {
        date,
        providerId,
        serviceId,
        mode: modeParam,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof BookingValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'حدث خطأ أثناء فحص المواعيد المتاحة.' });
    }
  });

  app.get('/api/schedule/weekly', (req: TenantRequest, res) => {
    try {
      const cfg = getClinicConfig(req.tenantDb!);
      const startDate = String(req.query.startDate || getCairoNow().date);
      const providerId = req.query.providerId ? String(req.query.providerId) : undefined;
      res.json(getWeeklyScheduleSummary(req.tenantDb!, req.tenant!.tenantId, cfg, startDate, providerId));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/schedule/monthly', (req: TenantRequest, res) => {
    const cairo = getCairoNow();
    const year = Number(req.query.year || cairo.date.slice(0, 4));
    const month = Number(req.query.month || cairo.date.slice(5, 7));
    const providerId = req.query.providerId ? String(req.query.providerId) : undefined;
    if (month < 1 || month > 12 || year < 2020 || year > 2100) {
      res.status(400).json({ error: 'الشهر أو السنة غير صالحة.' });
      return;
    }
    res.json(getMonthlyScheduleSummary(req.tenantDb!, req.tenant!.tenantId, year, month, providerId));
  });

  // ========== BLOCKED PERIODS (HOLIDAYS / LOCKED SLOTS / EXCEPTIONAL HOURS) ==========
  app.get('/api/schedule/blocks', (req: TenantRequest, res) => {
    const rows = req
      .tenantDb!.prepare('SELECT * FROM blocked_periods WHERE tenant_id = ? ORDER BY date_from ASC, start_time_hms ASC')
      .all(req.tenant!.tenantId) as Array<Record<string, unknown>>;
    res.json({
      blocks: rows.map((r) => ({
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
      })),
    });
  });

  app.post(
    '/api/schedule/blocks',
    requireAuth(['super_admin', 'clinic_admin', 'doctor', 'staff']),
    (req: TenantRequest, res) => {
      try {
        const kind = req.body?.kind as BlockedPeriodKind;
        if (!['holiday', 'blocked_slot', 'exceptional_hours'].includes(kind)) {
          res.status(400).json({ error: 'نوع الإغلاق غير صالح.' });
          return;
        }
        const scope = req.body?.scope === 'provider' ? 'provider' : 'facility';
        const providerId = scope === 'provider' ? String(req.body?.providerId || '') : null;
        const dateFrom = String(req.body?.dateFrom || '');
        const dateTo = String(req.body?.dateTo || dateFrom);
        const reason = String(req.body?.reason || '').trim() || 'إجازة / قفل فترة إداري';
        const startTimeHms = req.body?.startTime ? normalizeTimeToHms(String(req.body.startTime)) : null;
        const endTimeHms = req.body?.endTime ? normalizeTimeToHms(String(req.body.endTime)) : null;

        const id = crypto.randomUUID();
        const nowIso = new Date().toISOString();
        req
          .tenantDb!.prepare(
            `INSERT INTO blocked_periods (id, tenant_id, scope, provider_id, kind, date_from, date_to, start_time_hms, end_time_hms, reason, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(id, req.tenant!.tenantId, scope, providerId, kind, dateFrom, dateTo, startTimeHms, endTimeHms, reason, req.user!.sub, nowIso);

        writeAuditLog(req.tenantDb!, {
          tenantId: req.tenant!.tenantId,
          actorId: req.user!.sub,
          actorName: req.user!.name,
          actorRole: req.user!.role,
          action: 'SCHEDULE_BLOCK_CREATED',
          entityType: 'blocked_period',
          entityId: id,
          summary: `إضافة (${kind}) من ${dateFrom} إلى ${dateTo} — ${reason}`,
          severity: 'warning',
          ipAddress: req.ip || 'unknown',
        });

        res.status(201).json({
          block: {
            id,
            tenantId: req.tenant!.tenantId,
            scope,
            providerId,
            kind,
            dateFrom,
            dateTo,
            startTimeHms,
            endTimeHms,
            reason,
            createdBy: req.user!.sub,
            createdAt: nowIso,
          },
        });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.delete(
    '/api/schedule/blocks/:id',
    requireAuth(['super_admin', 'clinic_admin', 'doctor', 'staff']),
    (req: TenantRequest, res) => {
      const id = String(req.params.id);
      const info = req
        .tenantDb!.prepare('DELETE FROM blocked_periods WHERE id = ? AND tenant_id = ?')
        .run(id, req.tenant!.tenantId);
      if (Number(info.changes) === 0) {
        res.status(404).json({ error: 'السجل غير موجود.' });
        return;
      }
      writeAuditLog(req.tenantDb!, {
        tenantId: req.tenant!.tenantId,
        actorId: req.user!.sub,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'SCHEDULE_BLOCK_REMOVED',
        entityType: 'blocked_period',
        entityId: id,
        summary: `إزالة قفل/إجازة رقم ${id}`,
        ipAddress: req.ip || 'unknown',
      });
      res.json({ ok: true });
    }
  );

  // ========== WAITLIST ==========
  app.get('/api/waitlist', requireAuth(['super_admin', 'clinic_admin', 'doctor', 'staff']), (req: TenantRequest, res) => {
    const tid = req.tenant!.tenantId;
    const rows = req
      .tenantDb!.prepare('SELECT * FROM waitlist_entries WHERE tenant_id = ? ORDER BY created_at DESC')
      .all(tid) as Array<Record<string, string | null>>;
    res.json({
      entries: rows.map((r) => ({
        id: r.id,
        tenantId: tid,
        mode: r.mode,
        providerId: r.provider_id,
        serviceId: r.service_id,
        desiredDate: r.desired_date,
        customerName: r.customer_name,
        customerPhone: decryptField(r.phone_encrypted, tid),
        whatsapp: decryptField(r.whatsapp_encrypted, tid),
        notes: decryptField(r.notes_encrypted, tid),
        animalType: r.animal_type,
        petName: r.pet_name,
        status: r.status,
        createdAt: r.created_at,
      })),
    });
  });

  app.post('/api/waitlist', (req: TenantRequest, res) => {
    try {
      const tid = req.tenant!.tenantId;
      const customerName = String(req.body?.customerName || '').trim();
      const customerPhone = normalizeEgyptPhone(String(req.body?.customerPhone || ''));
      const desiredDate = String(req.body?.desiredDate || '');
      const providerId = String(req.body?.providerId || '');
      const serviceId = String(req.body?.serviceId || '');
      const mode = req.body?.mode === 'vet' ? 'vet' : 'human';
      if (customerName.length < 3 || !desiredDate || !providerId) {
        res.status(400).json({ error: 'يرجى استكمال بيانات قائمة الانتظار.' });
        return;
      }
      const id = crypto.randomUUID();
      const nowIso = new Date().toISOString();
      req
        .tenantDb!.prepare(
          `INSERT INTO waitlist_entries (id, tenant_id, mode, provider_id, service_id, desired_date, customer_name, phone_encrypted, whatsapp_encrypted, notes_encrypted, animal_type, pet_name, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?)`
        )
        .run(
          id,
          tid,
          mode,
          providerId,
          serviceId,
          desiredDate,
          customerName,
          encryptField(customerPhone, tid),
          encryptField(String(req.body?.whatsapp || customerPhone), tid),
          encryptField(String(req.body?.notes || ''), tid),
          req.body?.animalType || null,
          req.body?.petName || null,
          nowIso
        );
      res.status(201).json({ entry: { id, tenantId: tid, desiredDate, customerName, status: 'waiting', createdAt: nowIso } });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch(
    '/api/waitlist/:id',
    requireAuth(['super_admin', 'clinic_admin', 'doctor', 'staff']),
    (req: TenantRequest, res) => {
      const status = req.body?.status as WaitlistStatus;
      if (!['waiting', 'contacted', 'converted', 'cancelled'].includes(status)) {
        res.status(400).json({ error: 'حالة غير صالحة.' });
        return;
      }
      req
        .tenantDb!.prepare('UPDATE waitlist_entries SET status = ? WHERE id = ? AND tenant_id = ?')
        .run(status, String(req.params.id), req.tenant!.tenantId);
      res.json({ ok: true });
    }
  );

  // ========== AUTH ==========
  app.post('/api/auth/register', (req: TenantRequest, res) => {
    const ip = req.ip || 'unknown';
    if (!authLimiter.check(`reg:${ip}`)) {
      res.status(429).json({ error: 'تم تجاوز الحد المسموح. يرجى المحاولة بعد دقيقة.' });
      return;
    }
    try {
      const tid = req.tenant!.tenantId;
      const name = String(req.body?.name || '').trim();
      const rawPhone = String(req.body?.phone || '');
      const password = String(req.body?.password || '');
      const email = req.body?.email ? String(req.body.email).trim().toLowerCase() : null;

      if (name.length < 3) {
        res.status(400).json({ error: 'يرجى إدخال الاسم بالكامل (3 أحرف على الأقل).' });
        return;
      }
      const normalizedPhone = normalizeEgyptPhone(rawPhone);
      const phoneHash = hmacPhone(normalizedPhone, tid);
      if (req.tenantDb!.prepare('SELECT id FROM users WHERE phone_hash = ?').get(phoneHash)) {
        res.status(409).json({ error: 'رقم الهاتف مسجل بالفعل داخل هذا المركز.' });
        return;
      }
      if (email && req.tenantDb!.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
        res.status(409).json({ error: 'البريد الإلكتروني مسجل بالفعل.' });
        return;
      }

      const id = crypto.randomUUID();
      const nowIso = new Date().toISOString();
      req
        .tenantDb!.prepare(
          `INSERT INTO users (id, tenant_id, name, email, phone_hash, phone_encrypted, password_hash, role, provider_id, active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'patient', NULL, 1, ?)`
        )
        .run(id, tid, name, email, phoneHash, encryptField(normalizedPhone, tid), hashPassword(password), nowIso);

      writeAuditLog(req.tenantDb!, {
        tenantId: tid,
        actorId: id,
        actorName: name,
        actorRole: 'patient',
        action: 'USER_REGISTERED',
        entityType: 'user',
        entityId: id,
        summary: `تسجيل مراجع جديد: ${name}`,
        ipAddress: ip,
      });

      const token = signToken({ sub: id, tenantId: tid, role: 'patient', name });
      res.status(201).json({
        token,
        user: { id, tenantId: tid, name, email, phone: normalizedPhone, role: 'patient', providerId: null },
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || 'تعذر إنشاء الحساب.' });
    }
  });

  app.post('/api/auth/login', (req: TenantRequest, res) => {
    const ip = req.ip || 'unknown';
    if (!authLimiter.check(`login:${ip}`)) {
      res.status(429).json({ error: 'تم تجاوز محاولات الدخول. يرجى الانتظار دقيقة.' });
      return;
    }

    const tid = req.tenant!.tenantId;
    const identifier = String(req.body?.identifier || req.body?.email || req.body?.phone || '').trim();
    const password = String(req.body?.password || '');
    if (!identifier || !password) {
      res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني أو رقم الهاتف وكلمة المرور.' });
      return;
    }

    let user: UserRecord | undefined;
    if (identifier.includes('@')) {
      user = req
        .tenantDb!.prepare('SELECT * FROM users WHERE email = ? AND tenant_id = ?')
        .get(identifier.toLowerCase(), tid) as unknown as UserRecord | undefined;
    } else {
      try {
        const phoneHash = hmacPhone(normalizeEgyptPhone(identifier), tid);
        user = req
          .tenantDb!.prepare('SELECT * FROM users WHERE phone_hash = ? AND tenant_id = ?')
          .get(phoneHash, tid) as unknown as UserRecord | undefined;
      } catch {
        user = undefined;
      }
    }

    if (!user || !user.active || !verifyPassword(password, user.password_hash)) {
      writeAuditLog(req.tenantDb!, {
        tenantId: tid,
        actorName: identifier,
        actorRole: 'anonymous',
        action: 'LOGIN_FAILED',
        entityType: 'auth',
        summary: `محاولة دخول فاشلة للحساب: ${identifier}`,
        severity: 'security',
        ipAddress: ip,
      });
      res.status(401).json({ error: 'بيانات الدخول غير صحيحة أو الحساب غير مفعّل.' });
      return;
    }

    writeAuditLog(req.tenantDb!, {
      tenantId: tid,
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role,
      action: 'LOGIN_SUCCESS',
      entityType: 'auth',
      entityId: user.id,
      summary: `تسجيل دخول ناجح (${user.role})`,
      ipAddress: ip,
    });

    const token = signToken({
      sub: user.id,
      tenantId: tid,
      role: user.role,
      name: user.name,
      providerId: user.provider_id,
    });
    res.json({
      token,
      user: {
        id: user.id,
        tenantId: tid,
        name: user.name,
        email: user.email,
        phone: user.phone_encrypted ? decryptField(user.phone_encrypted, tid) : null,
        role: user.role,
        providerId: user.provider_id,
      },
    });
  });

  app.post('/api/auth/logout', requireAuth(), (req: TenantRequest, res) => {
    writeAuditLog(req.tenantDb!, {
      tenantId: req.tenant!.tenantId,
      actorId: req.user!.sub,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'LOGOUT',
      entityType: 'auth',
      entityId: req.user!.sub,
      summary: 'تسجيل خروج آمن وإغلاق الجلسة.',
      ipAddress: req.ip || 'unknown',
    });
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth(), (req: TenantRequest, res) => {
    const tid = req.tenant!.tenantId;
    const user = req
      .tenantDb!.prepare('SELECT * FROM users WHERE id = ? AND tenant_id = ?')
      .get(req.user!.sub, tid) as unknown as UserRecord | undefined;
    if (!user) {
      res.status(404).json({ error: 'المستخدم غير موجود.' });
      return;
    }
    res.json({
      user: {
        id: user.id,
        tenantId: tid,
        name: user.name,
        email: user.email,
        phone: user.phone_encrypted ? decryptField(user.phone_encrypted, tid) : null,
        role: user.role,
        providerId: user.provider_id,
      },
    });
  });

  app.post('/api/auth/change-password', requireAuth(), (req: TenantRequest, res) => {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    const tid = req.tenant!.tenantId;
    const user = req
      .tenantDb!.prepare('SELECT * FROM users WHERE id = ? AND tenant_id = ?')
      .get(req.user!.sub, tid) as unknown as UserRecord | undefined;
    if (!user || !verifyPassword(currentPassword, user.password_hash)) {
      res.status(400).json({ error: 'كلمة المرور الحالية غير صحيحة.' });
      return;
    }
    try {
      req
        .tenantDb!.prepare('UPDATE users SET password_hash = ? WHERE id = ? AND tenant_id = ?')
        .run(hashPassword(newPassword), user.id, tid);
      writeAuditLog(req.tenantDb!, {
        tenantId: tid,
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        action: 'PASSWORD_CHANGED',
        entityType: 'user',
        entityId: user.id,
        summary: 'تغيير كلمة المرور بنجاح.',
        severity: 'security',
        ipAddress: req.ip || 'unknown',
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ========== APPOINTMENTS ==========
  app.post('/api/appointments', (req: TenantRequest, res) => {
    try {
      const cfg = getClinicConfig(req.tenantDb!);
      const authedUser = extractUser(req);
      if (authedUser) {
        tenantManager.assertTokenMatchesTenant(authedUser.tenantId, req.tenant!.tenantId);
      }
      const appointment = createAppointmentAtomic(req.tenantDb!, cfg, {
        tenantId: req.tenant!.tenantId,
        mode: req.body?.mode,
        userId: authedUser?.sub || null,
        providerId: String(req.body?.providerId || ''),
        serviceId: String(req.body?.serviceId || ''),
        animalType: req.body?.animalType,
        petName: req.body?.petName,
        petBreed: req.body?.petBreed,
        petAge: req.body?.petAge,
        petWeightKg: req.body?.petWeightKg,
        isHomeVisit: Boolean(req.body?.isHomeVisit),
        customerName: String(req.body?.customerName || ''),
        customerPhone: String(req.body?.customerPhone || ''),
        customerWhatsapp: req.body?.customerWhatsapp,
        customerEmail: req.body?.customerEmail,
        emergencyContactName: req.body?.emergencyContactName,
        emergencyContactPhone: req.body?.emergencyContactPhone,
        customerAddress: req.body?.customerAddress,
        patientAge: req.body?.patientAge,
        patientGender: req.body?.patientGender,
        notes: req.body?.notes,
        appointmentDate: String(req.body?.appointmentDate || ''),
        startTime: String(req.body?.startTime || ''),
        bookingType: req.body?.bookingType,
        actorName: authedUser?.name,
        actorRole: authedUser?.role || 'anonymous',
        ipAddress: req.ip || 'unknown',
      });
      res.status(201).json({ appointment });
    } catch (err) {
      if (err instanceof CrossTenantAccessError) {
        res.status(403).json({ error: err.message });
        return;
      }
      if (err instanceof SlotConflictError) {
        res.status(409).json({ error: err.message });
        return;
      }
      if (err instanceof BookingValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'تعذر إتمام الحجز حالياً.' });
    }
  });

  app.get('/api/appointments/my', requireAuth(), (req: TenantRequest, res) => {
    const tid = req.tenant!.tenantId;
    const cfg = getClinicConfig(req.tenantDb!);
    const user = req
      .tenantDb!.prepare('SELECT phone_hash FROM users WHERE id = ? AND tenant_id = ?')
      .get(req.user!.sub, tid) as { phone_hash: string | null } | undefined;

    const rows = user?.phone_hash
      ? (req
          .tenantDb!.prepare(
            `SELECT * FROM appointments WHERE tenant_id = ? AND (user_id = ? OR phone_hash = ?) ORDER BY appointment_date DESC, start_seconds DESC`
          )
          .all(tid, req.user!.sub, user.phone_hash) as unknown as RawAppointmentRow[])
      : (req
          .tenantDb!.prepare(
            `SELECT * FROM appointments WHERE tenant_id = ? AND user_id = ? ORDER BY appointment_date DESC, start_seconds DESC`
          )
          .all(tid, req.user!.sub) as unknown as RawAppointmentRow[]);

    res.json({ appointments: rows.map((r) => formatAppointmentPublic(r, cfg)) });
  });

  app.get('/api/appointments/lookup', (req: TenantRequest, res) => {
    try {
      const tid = req.tenant!.tenantId;
      const cfg = getClinicConfig(req.tenantDb!);
      const referenceCode = String(req.query.referenceCode || '').trim().toUpperCase();
      const phone = normalizeEgyptPhone(String(req.query.phone || ''));
      const phoneHash = hmacPhone(phone, tid);
      const row = req
        .tenantDb!.prepare('SELECT * FROM appointments WHERE tenant_id = ? AND reference_code = ? AND phone_hash = ?')
        .get(tid, referenceCode, phoneHash) as unknown as RawAppointmentRow | undefined;
      if (!row) {
        res.status(404).json({ error: 'لم يتم العثور على حجز مطابق داخل هذا المركز.' });
        return;
      }
      res.json({ appointment: formatAppointmentPublic(row, cfg) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/appointments/:id/cancel', requireAuth(), (req: TenantRequest, res) => {
    try {
      const cfg = getClinicConfig(req.tenantDb!);
      const updated = updateAppointmentStatusAtomic(
        req.tenantDb!,
        req.tenant!.tenantId,
        cfg,
        String(req.params.id),
        'cancelled',
        { userId: req.user!.sub, role: req.user!.role, name: req.user!.name, ipAddress: req.ip || 'unknown' }
      );
      res.json({ appointment: updated });
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      if (err instanceof ForbiddenError) {
        res.status(403).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'تعذر إلغاء الحجز.' });
    }
  });

  app.get(
    '/api/admin/appointments',
    requireAuth(['super_admin', 'page_supervisor', 'clinic_admin', 'doctor', 'staff']),
    (req: TenantRequest, res) => {
      const tid = req.tenant!.tenantId;
      const cfg = getClinicConfig(req.tenantDb!);
      const clauses: string[] = ['tenant_id = ?'];
      const args: string[] = [tid];

      if (req.query.date) {
        clauses.push('appointment_date = ?');
        args.push(String(req.query.date));
      }
      if (req.query.mode === 'human' || req.query.mode === 'vet') {
        clauses.push('mode = ?');
        args.push(req.query.mode);
      }
      if (req.query.status) {
        clauses.push('status = ?');
        args.push(String(req.query.status));
      }
      if (req.query.providerId) {
        clauses.push('provider_id = ?');
        args.push(String(req.query.providerId));
      } else if (req.user!.role === 'doctor' && req.user!.providerId) {
        clauses.push('provider_id = ?');
        args.push(req.user!.providerId);
      }

      const rows = req
        .tenantDb!.prepare(
          `SELECT * FROM appointments WHERE ${clauses.join(' AND ')} ORDER BY appointment_date DESC, start_seconds ASC`
        )
        .all(...args) as unknown as RawAppointmentRow[];

      res.json({ appointments: rows.map((r) => formatAppointmentPublic(r, cfg)) });
    }
  );

  app.patch(
    '/api/admin/appointments/:id/status',
    requireAuth(['super_admin', 'clinic_admin', 'doctor', 'staff']),
    (req: TenantRequest, res) => {
      const status = req.body?.status as AppointmentStatus;
      if (!VALID_STATUSES.includes(status)) {
        res.status(400).json({ error: 'حالة الحجز غير صالحة.' });
        return;
      }
      try {
        const cfg = getClinicConfig(req.tenantDb!);
        const updated = updateAppointmentStatusAtomic(
          req.tenantDb!,
          req.tenant!.tenantId,
          cfg,
          String(req.params.id),
          status,
          { userId: req.user!.sub, role: req.user!.role, name: req.user!.name, ipAddress: req.ip || 'unknown' }
        );
        res.json({ appointment: updated });
      } catch (err) {
        if (err instanceof NotFoundError) {
          res.status(404).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: 'تعذر تحديث حالة الحجز.' });
      }
    }
  );

  app.get(
    '/api/admin/stats',
    requireAuth(['super_admin', 'page_supervisor', 'clinic_admin', 'doctor', 'staff']),
    (req: TenantRequest, res) => {
      const tid = req.tenant!.tenantId;
      const cairoNow = getCairoNow();
      const rows = req
        .tenantDb!.prepare('SELECT mode, status, price_egp, appointment_date FROM appointments WHERE tenant_id = ?')
        .all(tid) as Array<{ mode: string; status: string; price_egp: number; appointment_date: string }>;

      const active = rows.filter((r) => r.status !== 'cancelled' && r.status !== 'no_show');
      const todayActive = active.filter((r) => r.appointment_date === cairoNow.date);
      const pendingCount = rows.filter((r) => r.status === 'pending').length;
      const staffCount = (
        req.tenantDb!.prepare('SELECT COUNT(*) as c FROM staff_members WHERE tenant_id = ?').get(tid) as { c: number }
      ).c;
      const waitlistCount = (
        req
          .tenantDb!.prepare("SELECT COUNT(*) as c FROM waitlist_entries WHERE tenant_id = ? AND status = 'waiting'")
          .get(tid) as { c: number }
      ).c;

      res.json({
        stats: {
          tenantId: tid,
          cairoDate: cairoNow.date,
          totalActive: active.length,
          todayActive: todayActive.length,
          pendingCount,
          cancelledCount: rows.filter((r) => r.status === 'cancelled').length,
          humanCount: active.filter((r) => r.mode === 'human').length,
          vetCount: active.filter((r) => r.mode === 'vet').length,
          staffCount,
          waitlistCount,
          totalRevenueEgp: active.reduce((acc, r) => acc + Number(r.price_egp || 0), 0),
          todayRevenueEgp: todayActive.reduce((acc, r) => acc + Number(r.price_egp || 0), 0),
        },
      });
    }
  );

  // ========== STAFF MANAGEMENT ==========
  app.get('/api/admin/staff', requireAuth(['super_admin', 'clinic_admin', 'page_supervisor']), (req: TenantRequest, res) => {
    const tid = req.tenant!.tenantId;
    const rows = req
      .tenantDb!.prepare('SELECT * FROM staff_members WHERE tenant_id = ? ORDER BY created_at DESC')
      .all(tid) as Array<Record<string, string | null>>;
    res.json({
      staff: rows.map((r) => ({
        id: r.id,
        tenantId: tid,
        fullName: r.full_name,
        jobTitle: r.job_title,
        department: r.department,
        shift: r.shift,
        shiftHours: r.shift_hours,
        permissions: JSON.parse(r.permissions_json || '[]'),
        dutyStatus: r.duty_status,
        phone: decryptField(r.phone_encrypted, tid),
        email: r.email || '',
        hireDate: r.hire_date,
        notes: r.notes || '',
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    });
  });

  app.post('/api/admin/staff', requireAuth(['super_admin', 'clinic_admin']), (req: TenantRequest, res) => {
    const tid = req.tenant!.tenantId;
    const id = req.body?.id ? String(req.body.id) : `stf-${crypto.randomUUID().slice(0, 8)}`;
    const fullName = String(req.body?.fullName || '').trim();
    const jobTitle = String(req.body?.jobTitle || '').trim();
    const department = String(req.body?.department || '').trim();
    const shift = ['morning', 'evening', 'night', 'rotating'].includes(req.body?.shift) ? req.body.shift : 'morning';
    const shiftHours = String(req.body?.shiftHours || '09:00 - 17:00');
    const permissions = Array.isArray(req.body?.permissions) ? req.body.permissions : [];
    const dutyStatus: StaffDutyStatus = ['active', 'on_leave', 'off_shift', 'suspended'].includes(req.body?.dutyStatus)
      ? req.body.dutyStatus
      : 'active';
    const phone = String(req.body?.phone || '').trim();
    const email = String(req.body?.email || '').trim();
    const hireDate = String(req.body?.hireDate || getCairoNow().date);
    const notes = String(req.body?.notes || '').trim();
    const nowIso = new Date().toISOString();

    if (!fullName || !jobTitle) {
      res.status(400).json({ error: 'يرجى إدخال اسم الموظف والمسمى الوظيفي.' });
      return;
    }

    req
      .tenantDb!.prepare(
        `INSERT OR REPLACE INTO staff_members (id, tenant_id, full_name, job_title, department, shift, shift_hours, permissions_json, duty_status, phone_encrypted, email, hire_date, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM staff_members WHERE id = ?), ?), ?)`
      )
      .run(
        id,
        tid,
        fullName,
        jobTitle,
        department,
        shift,
        shiftHours,
        JSON.stringify(permissions),
        dutyStatus,
        encryptField(phone, tid),
        email,
        hireDate,
        notes,
        id,
        nowIso,
        nowIso
      );

    writeAuditLog(req.tenantDb!, {
      tenantId: tid,
      actorId: req.user!.sub,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'STAFF_SAVED',
      entityType: 'staff',
      entityId: id,
      summary: `حفظ بيانات الموظف: ${fullName} (${jobTitle})`,
      ipAddress: req.ip || 'unknown',
    });

    res.status(201).json({ ok: true, id });
  });

  app.delete('/api/admin/staff/:id', requireAuth(['super_admin', 'clinic_admin']), (req: TenantRequest, res) => {
    const id = String(req.params.id);
    req.tenantDb!.prepare('DELETE FROM staff_members WHERE id = ? AND tenant_id = ?').run(id, req.tenant!.tenantId);
    writeAuditLog(req.tenantDb!, {
      tenantId: req.tenant!.tenantId,
      actorId: req.user!.sub,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'STAFF_DELETED',
      entityType: 'staff',
      entityId: id,
      summary: `حذف سجل الموظف: ${id}`,
      severity: 'warning',
      ipAddress: req.ip || 'unknown',
    });
    res.json({ ok: true });
  });

  // ========== USERS & ROLES ==========
  app.get('/api/admin/users', requireAuth(['super_admin', 'clinic_admin']), (req: TenantRequest, res) => {
    const tid = req.tenant!.tenantId;
    const rows = req
      .tenantDb!.prepare('SELECT * FROM users WHERE tenant_id = ? ORDER BY created_at DESC')
      .all(tid) as unknown as UserRecord[];
    res.json({
      users: rows.map((u) => ({
        id: u.id,
        tenantId: tid,
        name: u.name,
        email: u.email,
        phone: u.phone_encrypted ? decryptField(u.phone_encrypted, tid) : null,
        role: u.role,
        providerId: u.provider_id,
        active: Boolean(u.active),
        createdAt: u.created_at,
      })),
    });
  });

  app.post('/api/admin/users', requireAuth(['super_admin', 'clinic_admin']), (req: TenantRequest, res) => {
    try {
      const tid = req.tenant!.tenantId;
      const name = String(req.body?.name || '').trim();
      const email = req.body?.email ? String(req.body.email).trim().toLowerCase() : null;
      const password = String(req.body?.password || '');
      const role = req.body?.role as UserRole;
      const providerId = req.body?.providerId ? String(req.body.providerId) : null;
      if (!name || !VALID_ROLES.includes(role)) {
        res.status(400).json({ error: 'بيانات الحساب أو الدور غير صالحة.' });
        return;
      }
      if (role === 'super_admin' && req.user!.role !== 'super_admin') {
        res.status(403).json({ error: 'فقط مشرف التطبيق يمكنه إنشاء حساب مشرف تطبيق.' });
        return;
      }
      const phone = req.body?.phone ? normalizeEgyptPhone(String(req.body.phone)) : null;
      const id = crypto.randomUUID();
      req
        .tenantDb!.prepare(
          `INSERT INTO users (id, tenant_id, name, email, phone_hash, phone_encrypted, password_hash, role, provider_id, active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
        )
        .run(
          id,
          tid,
          name,
          email,
          phone ? hmacPhone(phone, tid) : null,
          phone ? encryptField(phone, tid) : null,
          hashPassword(password),
          role,
          providerId,
          new Date().toISOString()
        );
      writeAuditLog(req.tenantDb!, {
        tenantId: tid,
        actorId: req.user!.sub,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'USER_CREATED',
        entityType: 'user',
        entityId: id,
        summary: `إنشاء حساب ${name} بصلاحية ${role}`,
        severity: 'security',
        ipAddress: req.ip || 'unknown',
      });
      res.status(201).json({ id, tenantId: tid, name, email, role });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ========== ENCRYPTED CLINICAL & VET RECORDS ==========
  app.get('/api/records', requireAuth(), (req: TenantRequest, res) => {
    const tid = req.tenant!.tenantId;
    const recordType = req.query.recordType ? String(req.query.recordType) : '';
    const clauses: string[] = ['tenant_id = ?'];
    const args: string[] = [tid];

    if (recordType) {
      if (!VALID_RECORD_TYPES.includes(recordType as ClinicalRecordType)) {
        res.status(400).json({ error: 'نوع السجل غير صالح.' });
        return;
      }
      clauses.push('record_type = ?');
      args.push(recordType);
    }

    if (req.user!.role === 'patient') {
      const user = req
        .tenantDb!.prepare('SELECT phone_hash FROM users WHERE id = ? AND tenant_id = ?')
        .get(req.user!.sub, tid) as { phone_hash: string | null } | undefined;
      if (!user?.phone_hash) {
        res.json({ records: [] });
        return;
      }
      clauses.push('phone_hash = ?');
      args.push(user.phone_hash);
    }

    const rows = req
      .tenantDb!.prepare(`SELECT * FROM clinical_records WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC`)
      .all(...args) as Array<Record<string, string | null>>;

    res.json({
      records: rows.map((r) => ({
        id: r.id,
        tenantId: tid,
        recordType: r.record_type,
        patientName: r.patient_name,
        phone: decryptField(r.phone_encrypted, tid),
        providerId: r.provider_id,
        providerName: r.provider_name,
        appointmentId: r.appointment_id,
        payload: JSON.parse(decryptField(r.payload_encrypted, tid) || '{}'),
        createdBy: r.created_by,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    });
  });

  app.post(
    '/api/records',
    requireAuth(['super_admin', 'clinic_admin', 'doctor', 'staff']),
    (req: TenantRequest, res) => {
      try {
        const tid = req.tenant!.tenantId;
        const recordType = req.body?.recordType as ClinicalRecordType;
        if (!VALID_RECORD_TYPES.includes(recordType)) {
          res.status(400).json({ error: 'نوع السجل الطبي/البيطري غير صالح.' });
          return;
        }
        const patientName = String(req.body?.patientName || '').trim();
        const rawPhone = String(req.body?.phone || '').trim();
        const normalizedPhone = rawPhone ? normalizeEgyptPhone(rawPhone) : '';
        const providerId = String(req.body?.providerId || req.user!.providerId || '');
        const providerName = String(req.body?.providerName || req.user!.name);
        const payload = req.body?.payload && typeof req.body.payload === 'object' ? req.body.payload : {};
        const id = crypto.randomUUID();
        const nowIso = new Date().toISOString();

        req
          .tenantDb!.prepare(
            `INSERT INTO clinical_records (id, tenant_id, record_type, patient_name, phone_hash, phone_encrypted, provider_id, provider_name, appointment_id, payload_encrypted, created_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            id,
            tid,
            recordType,
            patientName,
            normalizedPhone ? hmacPhone(normalizedPhone, tid) : null,
            normalizedPhone ? encryptField(normalizedPhone, tid) : null,
            providerId,
            providerName,
            req.body?.appointmentId || null,
            encryptField(JSON.stringify(payload), tid),
            req.user!.sub,
            nowIso,
            nowIso
          );

        writeAuditLog(req.tenantDb!, {
          tenantId: tid,
          actorId: req.user!.sub,
          actorName: req.user!.name,
          actorRole: req.user!.role,
          action: 'CLINICAL_RECORD_CREATED',
          entityType: recordType,
          entityId: id,
          summary: `إنشاء سجل مشفّر (${recordType}) للمريض/الحالة: ${patientName}`,
          ipAddress: req.ip || 'unknown',
        });

        res.status(201).json({
          record: { id, tenantId: tid, recordType, patientName, providerId, providerName, payload, createdAt: nowIso },
        });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  // ========== AUDIT LOG ==========
  app.get(
    '/api/admin/audit-logs',
    requireAuth(['super_admin', 'clinic_admin', 'page_supervisor']),
    (req: TenantRequest, res) => {
      const limit = Math.min(200, Math.max(10, Number(req.query.limit || 100)));
      const rows = req
        .tenantDb!.prepare('SELECT * FROM audit_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?')
        .all(req.tenant!.tenantId, limit) as Array<Record<string, unknown>>;
      res.json({
        logs: rows.map((r) => ({
          id: r.id,
          tenantId: r.tenant_id,
          actorId: r.actor_id,
          actorName: r.actor_name,
          actorRole: r.actor_role,
          action: r.action,
          entityType: r.entity_type,
          entityId: r.entity_id,
          summary: r.summary,
          severity: r.severity,
          ipAddress: r.ip_address,
          createdAt: r.created_at,
        })),
      });
    }
  );

  // ========== ENCRYPTED TENANT BACKUP EXPORT / IMPORT ==========
  app.post('/api/tenant/backup/export', requireAuth(['super_admin', 'clinic_admin']), (req: TenantRequest, res) => {
    const passphrase = String(req.body?.passphrase || '');
    if (passphrase.length < 8) {
      res.status(400).json({ error: 'كلمة مرور تشفير النسخة الاحتياطية يجب أن تكون 8 أحرف على الأقل.' });
      return;
    }
    const tid = req.tenant!.tenantId;
    const db = req.tenantDb!;
    const snapshot = {
      config: getClinicConfig(db),
      appointments: db.prepare('SELECT * FROM appointments WHERE tenant_id = ?').all(tid),
      blockedPeriods: db.prepare('SELECT * FROM blocked_periods WHERE tenant_id = ?').all(tid),
      waitlist: db.prepare('SELECT * FROM waitlist_entries WHERE tenant_id = ?').all(tid),
      staff: db.prepare('SELECT * FROM staff_members WHERE tenant_id = ?').all(tid),
      clinicalRecords: db.prepare('SELECT * FROM clinical_records WHERE tenant_id = ?').all(tid),
    };
    const envelope = encryptBackupPayload(JSON.stringify(snapshot), passphrase, tid);
    writeAuditLog(db, {
      tenantId: tid,
      actorId: req.user!.sub,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'ENCRYPTED_BACKUP_EXPORTED',
      entityType: 'backup',
      summary: `تصدير نسخة احتياطية مشفّرة (AES-256-GCM) للعميل ${tid}`,
      severity: 'security',
      ipAddress: req.ip || 'unknown',
    });
    res.json({ envelope });
  });

  app.post('/api/tenant/backup/import', requireAuth(['super_admin', 'clinic_admin']), (req: TenantRequest, res) => {
    try {
      const passphrase = String(req.body?.passphrase || '');
      const envelope = req.body?.envelope;
      const tid = req.tenant!.tenantId;
      const plain = decryptBackupPayload(envelope, passphrase, tid);
      const parsed = JSON.parse(plain) as { config?: ClinicConfig };
      if (parsed.config) {
        saveClinicConfig(req.tenantDb!, tid, parsed.config);
      }
      writeAuditLog(req.tenantDb!, {
        tenantId: tid,
        actorId: req.user!.sub,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'ENCRYPTED_BACKUP_VERIFIED_IMPORT',
        entityType: 'backup',
        summary: `تحقق واستعادة نسخة احتياطية مشفرة للعميل ${tid}`,
        severity: 'security',
        ipAddress: req.ip || 'unknown',
      });
      res.json({ ok: true, tenantId: tid });
    } catch (err) {
      res.status(403).json({ error: (err as Error).message });
    }
  });

  return { app, db: defaultDb, tenantManager };
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const port = Number(process.env.PORT || 4100);
  const { app } = createApp();
  app.listen(port, () => {
    console.log(`[Bayan / EgyptClinicBooking v2.0.0] Multi-tenant API running on http://localhost:${port}`);
  });
}
