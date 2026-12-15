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
  updateAppointmentStatusAtomic,
  type RawAppointmentRow,
} from './bookingEngine.js';
import { getClinicConfig, initDatabase, saveClinicConfig } from './db.js';
import {
  RateLimiter,
  decryptField,
  encryptField,
  hashPassword,
  hmacPhone,
  normalizeEgyptPhone,
  signToken,
  verifyPassword,
  verifyToken,
} from './security.js';
import { getCairoNow } from './time.js';
import type { AppointmentStatus, AuthTokenPayload, ClinicConfig, UserRecord, UserRole } from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

interface AuthedRequest extends Request {
  user?: AuthTokenPayload;
}

export function createApp(options?: { dbPath?: string }) {
  const db: DatabaseSync = initDatabase(options?.dbPath);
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
    })
  );

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '2mb' }));

  const authLimiter = new RateLimiter(40, 60_000);

  function extractUser(req: AuthedRequest): AuthTokenPayload | null {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    return verifyToken(token);
  }

  function requireAuth(roles?: UserRole[]) {
    return (req: AuthedRequest, res: Response, next: NextFunction) => {
      const user = extractUser(req);
      if (!user) {
        res.status(401).json({ error: 'يرجى تسجيل الدخول للمتابعة.' });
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

  app.get('/api/health', (_req, res) => {
    const cfg = getClinicConfig(db);
    res.json({
      ok: true,
      service: 'egypt-clinic-booking-server',
      mode: cfg.facility.mode,
      timezone: cfg.facility.timezone,
      currency: cfg.facility.currency,
      cairoNow: getCairoNow(),
    });
  });

  app.get('/api/config', (_req, res) => {
    const cfg = getClinicConfig(db);
    res.json({ config: cfg, cairoNow: getCairoNow() });
  });

  app.get('/api/availability', (req, res) => {
    try {
      const cfg = getClinicConfig(db);
      const date = String(req.query.date || '');
      const providerId = String(req.query.providerId || '');
      const serviceId = req.query.serviceId ? String(req.query.serviceId) : undefined;
      const modeParam = req.query.mode === 'human' || req.query.mode === 'vet' ? req.query.mode : undefined;
      const result = getAvailableSlots(db, cfg, { date, providerId, serviceId, mode: modeParam });
      res.json(result);
    } catch (err) {
      if (err instanceof BookingValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'حدث خطأ أثناء فحص المواعيد المتاحة.' });
    }
  });

  app.post('/api/auth/register', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!authLimiter.check(`reg:${ip}`)) {
      res.status(429).json({ error: 'تم تجاوز الحد المسموح. يرجى المحاولة بعد دقيقة.' });
      return;
    }
    try {
      const name = String(req.body?.name || '').trim();
      const rawPhone = String(req.body?.phone || '');
      const password = String(req.body?.password || '');
      const email = req.body?.email ? String(req.body.email).trim().toLowerCase() : null;

      if (name.length < 3) {
        res.status(400).json({ error: 'يرجى إدخال الاسم بالكامل (3 أحرف على الأقل).' });
        return;
      }
      const normalizedPhone = normalizeEgyptPhone(rawPhone);
      const phoneHash = hmacPhone(normalizedPhone);
      const existingPhone = db.prepare('SELECT id FROM users WHERE phone_hash = ?').get(phoneHash);
      if (existingPhone) {
        res.status(409).json({ error: 'رقم الهاتف مسجل بالفعل. يمكنك تسجيل الدخول مباشرة.' });
        return;
      }
      if (email) {
        const existingEmail = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
        if (existingEmail) {
          res.status(409).json({ error: 'البريد الإلكتروني مسجل بالفعل.' });
          return;
        }
      }

      const id = crypto.randomUUID();
      const nowIso = new Date().toISOString();
      db.prepare(`
        INSERT INTO users (id, name, email, phone_hash, phone_encrypted, password_hash, role, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'patient', ?)
      `).run(
        id,
        name,
        email,
        phoneHash,
        encryptField(normalizedPhone),
        hashPassword(password),
        nowIso
      );

      const token = signToken({ sub: id, role: 'patient', name });
      res.status(201).json({
        token,
        user: {
          id,
          name,
          email,
          phone: normalizedPhone,
          role: 'patient',
        },
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || 'تعذر إنشاء الحساب.' });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!authLimiter.check(`login:${ip}`)) {
      res.status(429).json({ error: 'تم تجاوز محاولات الدخول. يرجى الانتظار دقيقة.' });
      return;
    }

    const identifier = String(req.body?.identifier || req.body?.email || req.body?.phone || '').trim();
    const password = String(req.body?.password || '');
    if (!identifier || !password) {
      res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني أو رقم الهاتف المصري وكلمة المرور.' });
      return;
    }

    let user: UserRecord | undefined;
    if (identifier.includes('@')) {
      user = db.prepare('SELECT * FROM users WHERE email = ?').get(identifier.toLowerCase()) as unknown as
        | UserRecord
        | undefined;
    } else {
      try {
        const phoneHash = hmacPhone(normalizeEgyptPhone(identifier));
        user = db.prepare('SELECT * FROM users WHERE phone_hash = ?').get(phoneHash) as unknown as
          | UserRecord
          | undefined;
      } catch {
        user = undefined;
      }
    }

    if (!user || !verifyPassword(password, user.password_hash)) {
      res.status(401).json({ error: 'بيانات الدخول غير صحيحة.' });
      return;
    }

    const token = signToken({ sub: user.id, role: user.role, name: user.name });
    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone_encrypted ? decryptField(user.phone_encrypted) : null,
        role: user.role,
      },
    });
  });

  app.get('/api/auth/me', requireAuth(), (req: AuthedRequest, res) => {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user!.sub) as unknown as
      | UserRecord
      | undefined;
    if (!user) {
      res.status(404).json({ error: 'المستخدم غير موجود.' });
      return;
    }
    res.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone_encrypted ? decryptField(user.phone_encrypted) : null,
        role: user.role,
      },
    });
  });

  app.post('/api/appointments', (req: AuthedRequest, res) => {
    try {
      const cfg = getClinicConfig(db);
      const authedUser = extractUser(req);
      const appointment = createAppointmentAtomic(db, cfg, {
        mode: req.body?.mode,
        userId: authedUser?.sub || null,
        providerId: String(req.body?.providerId || ''),
        serviceId: String(req.body?.serviceId || ''),
        animalType: req.body?.animalType,
        petName: req.body?.petName,
        customerName: String(req.body?.customerName || ''),
        customerPhone: String(req.body?.customerPhone || ''),
        notes: req.body?.notes,
        appointmentDate: String(req.body?.appointmentDate || ''),
        startTime: String(req.body?.startTime || ''),
      });
      res.status(201).json({ appointment });
    } catch (err) {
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

  app.get('/api/appointments/my', requireAuth(), (req: AuthedRequest, res) => {
    const cfg = getClinicConfig(db);
    const user = db.prepare('SELECT phone_hash FROM users WHERE id = ?').get(req.user!.sub) as
      | { phone_hash: string | null }
      | undefined;

    const rows = user?.phone_hash
      ? (db
          .prepare(
            `SELECT * FROM appointments WHERE user_id = ? OR phone_hash = ? ORDER BY appointment_date DESC, start_minutes DESC`
          )
          .all(req.user!.sub, user.phone_hash) as unknown as RawAppointmentRow[])
      : (db
          .prepare(
            `SELECT * FROM appointments WHERE user_id = ? ORDER BY appointment_date DESC, start_minutes DESC`
          )
          .all(req.user!.sub) as unknown as RawAppointmentRow[]);

    res.json({
      appointments: rows.map((r) => formatAppointmentPublic(r, cfg)),
    });
  });

  app.get('/api/appointments/lookup', (req, res) => {
    try {
      const cfg = getClinicConfig(db);
      const referenceCode = String(req.query.referenceCode || '').trim().toUpperCase();
      const phone = normalizeEgyptPhone(String(req.query.phone || ''));
      const phoneHash = hmacPhone(phone);
      const row = db
        .prepare('SELECT * FROM appointments WHERE reference_code = ? AND phone_hash = ?')
        .get(referenceCode, phoneHash) as unknown as RawAppointmentRow | undefined;
      if (!row) {
        res.status(404).json({ error: 'لم يتم العثور على حجز مطابق لرقم المرجع والهاتف.' });
        return;
      }
      res.json({ appointment: formatAppointmentPublic(row, cfg) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/appointments/:id/cancel', requireAuth(), (req: AuthedRequest, res) => {
    try {
      const cfg = getClinicConfig(db);
      const updated = updateAppointmentStatusAtomic(db, cfg, String(req.params.id), 'cancelled', {
        userId: req.user!.sub,
        role: req.user!.role,
      });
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

  app.get('/api/admin/appointments', requireAuth(['admin', 'staff']), (req, res) => {
    const cfg = getClinicConfig(db);
    const clauses: string[] = [];
    const args: Array<string> = [];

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
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM appointments ${whereSql} ORDER BY appointment_date DESC, start_minutes ASC`)
      .all(...args) as unknown as RawAppointmentRow[];

    res.json({ appointments: rows.map((r) => formatAppointmentPublic(r, cfg)) });
  });

  app.patch('/api/admin/appointments/:id/status', requireAuth(['admin', 'staff']), (req: AuthedRequest, res) => {
    const status = req.body?.status as AppointmentStatus;
    if (!['confirmed', 'completed', 'cancelled'].includes(status)) {
      res.status(400).json({ error: 'حالة الحجز غير صالحة.' });
      return;
    }
    try {
      const cfg = getClinicConfig(db);
      const updated = updateAppointmentStatusAtomic(db, cfg, String(req.params.id), status, {
        userId: req.user!.sub,
        role: req.user!.role,
      });
      res.json({ appointment: updated });
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'تعذر تحديث حالة الحجز.' });
    }
  });

  app.put('/api/admin/config', requireAuth(['admin']), (req, res) => {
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
      incoming.facility.whatsappNumber = normalizeEgyptPhone(incoming.facility.whatsappNumber);
      incoming.facility.currency = 'EGP';
      incoming.facility.timezone = 'Africa/Cairo';
      const saved = saveClinicConfig(db, incoming);
      res.json({ config: saved });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || 'تعذر حفظ الإعدادات.' });
    }
  });

  app.get('/api/admin/stats', requireAuth(['admin', 'staff']), (_req, res) => {
    const cairoNow = getCairoNow();
    const rows = db
      .prepare('SELECT mode, status, price_egp, appointment_date FROM appointments')
      .all() as Array<{ mode: string; status: string; price_egp: number; appointment_date: string }>;

    const active = rows.filter((r) => r.status !== 'cancelled');
    const todayActive = active.filter((r) => r.appointment_date === cairoNow.date);
    const totalRevenueEgp = active.reduce((acc, r) => acc + Number(r.price_egp || 0), 0);
    const todayRevenueEgp = todayActive.reduce((acc, r) => acc + Number(r.price_egp || 0), 0);

    res.json({
      stats: {
        cairoDate: cairoNow.date,
        totalActive: active.length,
        todayActive: todayActive.length,
        cancelledCount: rows.filter((r) => r.status === 'cancelled').length,
        humanCount: active.filter((r) => r.mode === 'human').length,
        vetCount: active.filter((r) => r.mode === 'vet').length,
        totalRevenueEgp,
        todayRevenueEgp,
      },
    });
  });

  return { app, db };
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const port = Number(process.env.PORT || 4100);
  const { app } = createApp();
  app.listen(port, () => {
    console.log(`[EgyptClinicBooking] API server running on http://localhost:${port}`);
  });
}
