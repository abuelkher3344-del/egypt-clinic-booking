import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { DeploymentEdition, TenantProfile } from './types.js';

export const DEMO_TENANT_ID = 'tenant_demo_portal';

export class CrossTenantAccessError extends Error {
  constructor(message = 'تم رفض الوصول: عدم تطابق معرّف العميل (tenant_id).') {
    super(message);
    this.name = 'CrossTenantAccessError';
  }
}

export class TenantAuthError extends Error {
  constructor(message = 'مفتاح وصول العميل غير صحيح أو مفقود.') {
    super(message);
    this.name = 'TenantAuthError';
  }
}

export function sanitizeTenantId(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '');
  if (cleaned.length < 3 || cleaned.length > 48) {
    throw new Error('Invalid tenant_id format (3-48 chars: a-z, 0-9, -, _).');
  }
  return cleaned;
}

export function deriveTenantEncryptionKey(masterKeyHex: string, tenantId: string): Buffer {
  if (!/^[0-9a-fA-F]{64}$/.test(masterKeyHex)) {
    throw new Error('DATA_ENCRYPTION_KEY must be a 64-character hex string (32 bytes).');
  }
  const masterKey = Buffer.from(masterKeyHex, 'hex');
  const derived = crypto.hkdfSync(
    'sha256',
    masterKey,
    Buffer.from(sanitizeTenantId(tenantId), 'utf8'),
    Buffer.from('aek-tenant-data-v2', 'utf8'),
    32
  );
  return Buffer.from(derived);
}

export function hashTenantAccessKey(tenantId: string, rawKey: string): string {
  return crypto
    .createHash('sha256')
    .update(`${sanitizeTenantId(tenantId)}:${rawKey.trim()}`)
    .digest('hex');
}

export function timingSafeHexEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

export function generateServerAccessKey(): string {
  return `AEK-${crypto.randomBytes(4).toString('hex').toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export interface ServerTenantManagerOptions {
  dataRoot: string;
  onInitializeTenantDb: (db: DatabaseSync, tenant: TenantProfile) => void;
}

/**
 * Reusable DB-per-Tenant Manager (Code vs. Data Separation).
 * Stores tenant registry and separate physical SQLite files inside <dataRoot>,
 * strictly outside the application source code directory.
 */
export class ServerTenantManager {
  private readonly dataRoot: string;
  private readonly tenantsDir: string;
  private readonly registryPath: string;
  private readonly dbCache = new Map<string, DatabaseSync>();
  private readonly onInitializeTenantDb: (db: DatabaseSync, tenant: TenantProfile) => void;

  constructor(options: ServerTenantManagerOptions) {
    this.dataRoot = path.resolve(options.dataRoot);
    this.tenantsDir = path.join(this.dataRoot, 'tenants');
    this.registryPath = path.join(this.dataRoot, 'tenants-registry.json');
    this.onInitializeTenantDb = options.onInitializeTenantDb;

    fs.mkdirSync(this.tenantsDir, { recursive: true });
    this.ensureRegistry();
  }

  private ensureRegistry(): void {
    const list = this.readRegistry();
    if (!list.some((t) => t.tenantId === DEMO_TENANT_ID)) {
      const demo: TenantProfile = {
        tenantId: DEMO_TENANT_ID,
        slug: 'demo',
        displayName: 'نسخة العرض التجريبية (Demo Portal)',
        edition: 'demo_portal',
        accessKeyHash: '',
        dbNamespace: 'tenant_demo_portal.db',
        encryptionSalt: crypto.randomBytes(16).toString('hex'),
        createdAt: new Date().toISOString(),
        active: true,
      };
      this.writeRegistry([demo, ...list]);
    }
  }

  private readRegistry(): TenantProfile[] {
    if (!fs.existsSync(this.registryPath)) return [];
    const raw = fs.readFileSync(this.registryPath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as TenantProfile[]) : [];
  }

  private writeRegistry(list: TenantProfile[]): void {
    fs.mkdirSync(path.dirname(this.registryPath), { recursive: true });
    fs.writeFileSync(this.registryPath, JSON.stringify(list, null, 2), 'utf8');
  }

  public getTenantDbPath(tenantId: string): string {
    return path.join(this.tenantsDir, `${sanitizeTenantId(tenantId)}.db`);
  }

  public listTenants(): TenantProfile[] {
    return this.readRegistry().map((t) => ({ ...t }));
  }

  public getTenant(tenantId: string): TenantProfile | undefined {
    const clean = sanitizeTenantId(tenantId);
    return this.readRegistry().find((t) => t.tenantId === clean);
  }

  public provisionTenant(input: {
    tenantId: string;
    displayName: string;
    edition: Exclude<DeploymentEdition, 'demo_portal'>;
    accessKey?: string;
    apiBaseUrl?: string;
  }): { profile: TenantProfile; rawAccessKey: string } {
    const tenantId = sanitizeTenantId(input.tenantId);
    if (tenantId === DEMO_TENANT_ID) {
      throw new Error('Cannot overwrite demo_portal tenant.');
    }
    const list = this.readRegistry();
    if (list.some((t) => t.tenantId === tenantId)) {
      throw new Error(`Tenant already exists: ${tenantId}`);
    }
    const rawAccessKey = input.accessKey?.trim() || generateServerAccessKey();
    const profile: TenantProfile = {
      tenantId,
      slug: tenantId,
      displayName: input.displayName.trim(),
      edition: input.edition,
      accessKeyHash: hashTenantAccessKey(tenantId, rawAccessKey),
      apiBaseUrl: input.apiBaseUrl,
      dbNamespace: `${tenantId}.db`,
      encryptionSalt: crypto.randomBytes(16).toString('hex'),
      createdAt: new Date().toISOString(),
      active: true,
    };
    list.push(profile);
    this.writeRegistry(list);
    // Immediately initialize isolated physical SQLite database for this client
    this.getDatabase(tenantId);
    return { profile, rawAccessKey };
  }

  public verifyTenantRequest(rawTenantId: string | undefined, rawAccessKey: string | undefined): TenantProfile {
    const tenantId = rawTenantId ? sanitizeTenantId(rawTenantId) : DEMO_TENANT_ID;
    const profile = this.getTenant(tenantId);
    if (!profile || !profile.active) {
      throw new TenantAuthError('العميل المطلوب غير موجود أو غير مفعّل.');
    }
    if (profile.edition !== 'demo_portal') {
      const provided = String(rawAccessKey || '').trim();
      if (!provided) {
        throw new TenantAuthError('مفتاح وصول العميل (X-Tenant-Key) مطلوب للوصول إلى قاعدة بيانات هذا المركز.');
      }
      const computed = hashTenantAccessKey(tenantId, provided);
      if (!timingSafeHexEqual(computed, profile.accessKeyHash)) {
        throw new TenantAuthError('مفتاح وصول العميل (X-Tenant-Key) غير صحيح.');
      }
    }
    return profile;
  }

  public assertTokenMatchesTenant(tokenTenantId: string | undefined, requestTenantId: string): void {
    if (!tokenTenantId || tokenTenantId !== requestTenantId) {
      throw new CrossTenantAccessError(
        `منع تسرب البيانات: الجلسة تخص العميل (${tokenTenantId || 'unknown'}) بينما الطلب موجّه للعميل (${requestTenantId}).`
      );
    }
  }

  public getDatabase(tenantId: string): DatabaseSync {
    const clean = sanitizeTenantId(tenantId);
    const cached = this.dbCache.get(clean);
    if (cached) return cached;

    const profile = this.getTenant(clean);
    if (!profile) {
      throw new Error(`Tenant not registered: ${clean}`);
    }
    const dbPath = this.getTenantDbPath(clean);
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const db = new DatabaseSync(dbPath);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.onInitializeTenantDb(db, profile);
    this.dbCache.set(clean, db);
    return db;
  }

  public closeAll(): void {
    for (const db of this.dbCache.values()) {
      try {
        db.close();
      } catch {
        // ignore close errors
      }
    }
    this.dbCache.clear();
  }
}
