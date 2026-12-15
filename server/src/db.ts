import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type { ClinicConfig } from './types.js';
import { hashPassword } from './security.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_CONFIG_PATH = path.resolve(__dirname, '../../config/clinic.config.json');
const DEFAULT_DB_PATH = path.resolve(__dirname, '../data/clinic-booking.db');

export function loadDefaultConfig(): ClinicConfig {
  const raw = fs.readFileSync(DEFAULT_CONFIG_PATH, 'utf8');
  return JSON.parse(raw) as ClinicConfig;
}

export function initDatabase(dbPath?: string): DatabaseSync {
  const targetPath = dbPath || process.env.DB_PATH || DEFAULT_DB_PATH;
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const db = new DatabaseSync(targetPath);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS clinic_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      config_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE,
      phone_hash TEXT UNIQUE,
      phone_encrypted TEXT,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'staff', 'patient')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS appointments (
      id TEXT PRIMARY KEY,
      reference_code TEXT NOT NULL UNIQUE,
      mode TEXT NOT NULL CHECK (mode IN ('human', 'vet')),
      user_id TEXT,
      provider_id TEXT NOT NULL,
      provider_name TEXT NOT NULL,
      specialty_or_category TEXT NOT NULL,
      service_id TEXT NOT NULL,
      service_name TEXT NOT NULL,
      animal_type TEXT,
      pet_name TEXT,
      customer_name TEXT NOT NULL,
      phone_hash TEXT NOT NULL,
      phone_encrypted TEXT NOT NULL,
      notes_encrypted TEXT,
      appointment_date TEXT NOT NULL,
      day_name_ar TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      start_minutes INTEGER NOT NULL,
      end_minutes INTEGER NOT NULL,
      duration_minutes INTEGER NOT NULL,
      price_egp REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'completed', 'cancelled')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_start
      ON appointments (provider_id, appointment_date, start_time)
      WHERE status != 'cancelled';

    CREATE INDEX IF NOT EXISTS idx_appointments_date
      ON appointments (appointment_date, provider_id, status);

    CREATE INDEX IF NOT EXISTS idx_appointments_phone_hash
      ON appointments (phone_hash);

    CREATE TABLE IF NOT EXISTS slot_locks (
      provider_id TEXT NOT NULL,
      appointment_date TEXT NOT NULL,
      slot_minute INTEGER NOT NULL,
      appointment_id TEXT NOT NULL,
      PRIMARY KEY (provider_id, appointment_date, slot_minute),
      FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE CASCADE
    );
  `);

  // Seed clinic settings if empty
  const existingCfg = db.prepare('SELECT config_json FROM clinic_settings WHERE id = 1').get() as { config_json: string } | undefined;
  if (!existingCfg) {
    const defaultCfg = loadDefaultConfig();
    db.prepare('INSERT INTO clinic_settings (id, config_json, updated_at) VALUES (1, ?, ?)').run(
      JSON.stringify(defaultCfg),
      new Date().toISOString()
    );
  }

  // Seed admin account from environment if not already present
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@shifaclinic.eg').trim().toLowerCase();
  const adminName = process.env.ADMIN_NAME || 'مدير النظام الطبي';
  const adminPassword = process.env.ADMIN_PASSWORD || '';
  if (adminEmail && adminPassword) {
    const existingAdmin = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail) as { id: string } | undefined;
    if (!existingAdmin) {
      db.prepare(`
        INSERT INTO users (id, name, email, phone_hash, phone_encrypted, password_hash, role, created_at)
        VALUES (?, ?, ?, NULL, NULL, ?, 'admin', ?)
      `).run(
        crypto.randomUUID(),
        adminName,
        adminEmail,
        hashPassword(adminPassword),
        new Date().toISOString()
      );
    }
  }

  return db;
}

export function getClinicConfig(db: DatabaseSync): ClinicConfig {
  const row = db.prepare('SELECT config_json FROM clinic_settings WHERE id = 1').get() as { config_json: string } | undefined;
  if (!row) {
    return loadDefaultConfig();
  }
  return JSON.parse(row.config_json) as ClinicConfig;
}

export function saveClinicConfig(db: DatabaseSync, config: ClinicConfig): ClinicConfig {
  db.prepare('UPDATE clinic_settings SET config_json = ?, updated_at = ? WHERE id = 1').run(
    JSON.stringify(config),
    new Date().toISOString()
  );
  return config;
}
