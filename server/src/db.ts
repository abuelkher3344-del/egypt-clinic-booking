import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type { AuditSeverity, ClinicConfig, TenantProfile, UserRole } from './types.js';
import { encryptField, hashPassword, hmacPhone } from './security.js';
import { DEMO_TENANT_ID } from './tenantIsolation.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_CONFIG_PATH = path.resolve(__dirname, '../../config/clinic.config.json');

export function loadDefaultConfig(): ClinicConfig {
  const raw = fs.readFileSync(DEFAULT_CONFIG_PATH, 'utf8');
  return JSON.parse(raw) as ClinicConfig;
}

export function initializeTenantSchema(db: DatabaseSync, tenant: TenantProfile): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS clinic_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      tenant_id TEXT NOT NULL,
      config_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT UNIQUE,
      phone_hash TEXT UNIQUE,
      phone_encrypted TEXT,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('super_admin', 'page_supervisor', 'clinic_admin', 'doctor', 'staff', 'patient')),
      provider_id TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS appointments (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      reference_code TEXT NOT NULL UNIQUE,
      receipt_code TEXT NOT NULL UNIQUE,
      mode TEXT NOT NULL CHECK (mode IN ('human', 'vet')),
      user_id TEXT,
      provider_id TEXT NOT NULL,
      provider_name TEXT NOT NULL,
      provider_room TEXT NOT NULL DEFAULT '',
      specialty_or_category TEXT NOT NULL,
      service_id TEXT NOT NULL,
      service_category TEXT NOT NULL DEFAULT 'visit',
      service_name TEXT NOT NULL,
      animal_type TEXT,
      pet_name TEXT,
      pet_breed TEXT,
      pet_age TEXT,
      pet_weight_kg REAL,
      is_home_visit INTEGER NOT NULL DEFAULT 0,
      customer_name TEXT NOT NULL,
      phone_hash TEXT NOT NULL,
      phone_encrypted TEXT NOT NULL,
      whatsapp_encrypted TEXT,
      email_encrypted TEXT,
      emergency_name_encrypted TEXT,
      emergency_phone_encrypted TEXT,
      address_encrypted TEXT,
      patient_age TEXT,
      patient_gender TEXT,
      notes_encrypted TEXT,
      appointment_date TEXT NOT NULL,
      day_name_ar TEXT NOT NULL,
      start_time TEXT NOT NULL,
      start_time_hms TEXT NOT NULL,
      end_time TEXT NOT NULL,
      end_time_hms TEXT NOT NULL,
      start_minutes INTEGER NOT NULL,
      end_minutes INTEGER NOT NULL,
      start_seconds INTEGER NOT NULL,
      end_seconds INTEGER NOT NULL,
      exact_lock_key TEXT NOT NULL,
      booking_type TEXT NOT NULL DEFAULT 'instant' CHECK (booking_type IN ('instant', 'pending_confirmation')),
      duration_minutes INTEGER NOT NULL,
      price_egp REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_start_hms
      ON appointments (tenant_id, provider_id, appointment_date, start_time_hms)
      WHERE status NOT IN ('cancelled', 'no_show');

    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_exact_lock_key
      ON appointments (exact_lock_key)
      WHERE status NOT IN ('cancelled', 'no_show');

    CREATE INDEX IF NOT EXISTS idx_appointments_date_sec
      ON appointments (tenant_id, appointment_date, provider_id, status, start_seconds, end_seconds);

    CREATE INDEX IF NOT EXISTS idx_appointments_phone_hash
      ON appointments (tenant_id, phone_hash);

    -- Atomic second-level lock table: Doctor/Clinic + Date + HH:MM:SS
    CREATE TABLE IF NOT EXISTS exact_slot_locks (
      tenant_id TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      appointment_date TEXT NOT NULL,
      exact_time_hms TEXT NOT NULL,
      start_seconds INTEGER NOT NULL,
      end_seconds INTEGER NOT NULL,
      appointment_id TEXT NOT NULL,
      locked_at TEXT NOT NULL,
      PRIMARY KEY (tenant_id, provider_id, appointment_date, exact_time_hms),
      FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE CASCADE
    );

    -- 1-minute slice lock table for interval overlap prevention across variable durations
    CREATE TABLE IF NOT EXISTS slot_locks (
      tenant_id TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      appointment_date TEXT NOT NULL,
      slot_minute INTEGER NOT NULL,
      appointment_id TEXT NOT NULL,
      PRIMARY KEY (tenant_id, provider_id, appointment_date, slot_minute),
      FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS blocked_periods (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      scope TEXT NOT NULL CHECK (scope IN ('facility', 'provider')),
      provider_id TEXT,
      kind TEXT NOT NULL CHECK (kind IN ('holiday', 'blocked_slot', 'exceptional_hours')),
      date_from TEXT NOT NULL,
      date_to TEXT NOT NULL,
      start_time_hms TEXT,
      end_time_hms TEXT,
      reason TEXT NOT NULL,
      created_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_blocked_periods_lookup
      ON blocked_periods (tenant_id, date_from, date_to, kind);

    CREATE TABLE IF NOT EXISTS waitlist_entries (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('human', 'vet')),
      provider_id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      desired_date TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      phone_encrypted TEXT NOT NULL,
      whatsapp_encrypted TEXT,
      notes_encrypted TEXT,
      animal_type TEXT,
      pet_name TEXT,
      status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'contacted', 'converted', 'cancelled')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS staff_members (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      full_name TEXT NOT NULL,
      job_title TEXT NOT NULL,
      department TEXT NOT NULL,
      shift TEXT NOT NULL CHECK (shift IN ('morning', 'evening', 'night', 'rotating')),
      shift_hours TEXT NOT NULL,
      permissions_json TEXT NOT NULL,
      duty_status TEXT NOT NULL DEFAULT 'active' CHECK (duty_status IN ('active', 'on_leave', 'off_shift', 'suspended')),
      phone_encrypted TEXT,
      email TEXT,
      hire_date TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS clinical_records (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      record_type TEXT NOT NULL CHECK (record_type IN ('medical_record', 'prescription', 'followup', 'pet_record', 'vaccination')),
      patient_name TEXT NOT NULL,
      phone_hash TEXT,
      phone_encrypted TEXT,
      provider_id TEXT NOT NULL,
      provider_name TEXT NOT NULL,
      appointment_id TEXT,
      payload_encrypted TEXT NOT NULL,
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_clinical_records_type
      ON clinical_records (tenant_id, record_type, created_at);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      actor_id TEXT,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      summary TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'security')),
      ip_address TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_logs_created
      ON audit_logs (tenant_id, created_at DESC);
  `);

  // Seed clinic settings cleanly per tenant
  const existingCfg = db.prepare('SELECT config_json FROM clinic_settings WHERE id = 1').get() as
    | { config_json: string }
    | undefined;
  if (!existingCfg) {
    const defaultCfg = loadDefaultConfig();
    if (tenant.edition !== 'demo_portal') {
      // Client tenant gets clean facility identity with its own displayName
      defaultCfg.facility.clinicName = tenant.displayName;
      defaultCfg.facility.clinicSubtitle = 'منظومة بيان لإدارة وحجز العيادات (قاعدة بيانات معزولة)';
    }
    db.prepare('INSERT INTO clinic_settings (id, tenant_id, config_json, updated_at) VALUES (1, ?, ?, ?)').run(
      tenant.tenantId,
      JSON.stringify(defaultCfg),
      new Date().toISOString()
    );
  }

  // Seed super/clinic admin from env ONLY if configured (and never copy Demo data into client tenants)
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@shifaclinic.eg').trim().toLowerCase();
  const adminName = process.env.ADMIN_NAME || 'مشرف منظومة بيان';
  const adminPassword = process.env.ADMIN_PASSWORD || '';
  if (adminEmail && adminPassword) {
    const existingAdmin = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);
    if (!existingAdmin) {
      db.prepare(`
        INSERT INTO users (id, tenant_id, name, email, phone_hash, phone_encrypted, password_hash, role, provider_id, active, created_at)
        VALUES (?, ?, ?, ?, NULL, NULL, ?, 'super_admin', NULL, 1, ?)
      `).run(crypto.randomUUID(), tenant.tenantId, adminName, adminEmail, hashPassword(adminPassword), new Date().toISOString());
    }
  }

  // Demo-only staff seed (STRICTLY forbidden inside client tenants)
  if (tenant.edition === 'demo_portal' && tenant.tenantId === DEMO_TENANT_ID) {
    const staffCount = db.prepare('SELECT COUNT(*) as c FROM staff_members').get() as { c: number };
    if (staffCount.c === 0) {
      const nowIso = new Date().toISOString();
      const ins = db.prepare(`
        INSERT INTO staff_members (
          id, tenant_id, full_name, job_title, department, shift, shift_hours,
          permissions_json, duty_status, phone_encrypted, email, hire_date, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      ins.run(
        'stf-demo-1',
        tenant.tenantId,
        'أ. ريم السيد',
        'مسؤولة استقبال وحجوزات',
        'الاستقبال وخدمة المراجعين',
        'morning',
        '09:00 - 16:00',
        JSON.stringify(['bookings', 'waitlist', 'receipts']),
        'active',
        encryptField('01022334455', tenant.tenantId),
        'reception@demo.bayan.eg',
        '2025-03-01',
        'مسؤولة تأكيد المواعيد وإدارة قائمة الانتظار.',
        nowIso,
        nowIso
      );
      ins.run(
        'stf-demo-2',
        tenant.tenantId,
        'م. كريم عبد الله',
        'فني أشعة وتشخيص',
        'قسم الأشعة',
        'evening',
        '14:00 - 22:00',
        JSON.stringify(['radiology', 'schedule_view']),
        'active',
        encryptField('01133445566', tenant.tenantId),
        'radiology@demo.bayan.eg',
        '2024-11-15',
        'تشغيل أجهزة الأشعة الرقمية والسونار.',
        nowIso,
        nowIso
      );
      ins.run(
        'stf-demo-3',
        tenant.tenantId,
        'أ. نهى محمود',
        'ممرضة أولى',
        'التمريض والإجراءات',
        'rotating',
        'وردية متناوبة',
        JSON.stringify(['vitals', 'followups', 'procedures']),
        'active',
        encryptField('01244556677', tenant.tenantId),
        'nursing@demo.bayan.eg',
        '2024-06-10',
        'تجهيز غرف الكشف والإجراءات الصغرى.',
        nowIso,
        nowIso
      );
    }

    // Add one demo patient account if encryption keys are valid
    const demoPatientPhone = '01099001122';
    const phHash = hmacPhone(demoPatientPhone, tenant.tenantId);
    const hasPatient = db.prepare('SELECT id FROM users WHERE phone_hash = ?').get(phHash);
    if (!hasPatient && process.env.DEMO_USER_PASSWORD) {
      db.prepare(`
        INSERT INTO users (id, tenant_id, name, email, phone_hash, phone_encrypted, password_hash, role, provider_id, active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'patient', NULL, 1, ?)
      `).run(
        'usr-demo-patient',
        tenant.tenantId,
        'مراجع تجريبي',
        'patient@demo.bayan.eg',
        phHash,
        encryptField(demoPatientPhone, tenant.tenantId),
        hashPassword(process.env.DEMO_USER_PASSWORD),
        new Date().toISOString()
      );
    }
  }
}

export function getClinicConfig(db: DatabaseSync): ClinicConfig {
  const row = db.prepare('SELECT config_json FROM clinic_settings WHERE id = 1').get() as
    | { config_json: string }
    | undefined;
  if (!row) return loadDefaultConfig();
  return JSON.parse(row.config_json) as ClinicConfig;
}

export function saveClinicConfig(db: DatabaseSync, tenantId: string, config: ClinicConfig): ClinicConfig {
  db.prepare('UPDATE clinic_settings SET config_json = ?, updated_at = ? WHERE id = 1 AND tenant_id = ?').run(
    JSON.stringify(config),
    new Date().toISOString(),
    tenantId
  );
  return config;
}

export function writeAuditLog(
  db: DatabaseSync,
  entry: {
    tenantId: string;
    actorId?: string | null;
    actorName: string;
    actorRole: UserRole | 'system' | 'anonymous';
    action: string;
    entityType: string;
    entityId?: string | null;
    summary: string;
    severity?: AuditSeverity;
    ipAddress?: string;
  }
): void {
  db.prepare(`
    INSERT INTO audit_logs (
      id, tenant_id, actor_id, actor_name, actor_role, action,
      entity_type, entity_id, summary, severity, ip_address, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    entry.tenantId,
    entry.actorId || null,
    entry.actorName,
    entry.actorRole,
    entry.action,
    entry.entityType,
    entry.entityId || null,
    entry.summary,
    entry.severity || 'info',
    entry.ipAddress || 'local',
    new Date().toISOString()
  );
}
