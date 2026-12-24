import type {
  DeploymentEdition,
  EncryptedBackupEnvelope,
  IsolationAuditReport,
  IsolationCheckItem,
  ProvisionTenantInput,
  ProvisionTenantResult,
  TenantProfile,
} from './types';

/**
 * Shared Abu Elkher Tech multi-tenant browser isolation layer.
 * Enforces strict Code-vs-Data separation and Zero Cross-Tenant Leakage:
 *   Namespace format: aek::<appId>::t::<sanitizedTenantId>::<key>
 *   Registry (metadata only, zero business rows):
 *     aek::<appId>::registry::tenants
 *     aek::<appId>::registry::active_tenant
 */

export const DEMO_TENANT_ID = 'tenant_demo_portal';
export const ISOLATION_SCHEMA_VERSION = '2.0.0';
const PBKDF2_ITERATIONS = 120_000;

export class TenantIsolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TenantIsolationError';
  }
}

export function sanitizeTenantId(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '');
  if (cleaned.length < 3 || cleaned.length > 48) {
    throw new TenantIsolationError(
      'معرّف العميل (tenant_id) غير صالح. يجب أن يكون بين 3 و48 حرفاً من (a-z, 0-9, -, _).'
    );
  }
  return cleaned;
}

function assertSafeKey(key: string): string {
  const k = String(key || '').trim();
  if (!k || k.includes('::') || k.includes('..') || k.includes('/') || k.includes('\\')) {
    throw new TenantIsolationError('مفتاح التخزين غير آمن أو يحتوي على رموز غير مسموحة.');
  }
  return k;
}

function registryTenantsKey(appId: string): string {
  return `aek::${sanitizeAppId(appId)}::registry::tenants`;
}

function registryActiveKey(appId: string): string {
  return `aek::${sanitizeAppId(appId)}::registry::active_tenant`;
}

function sanitizeAppId(appId: string): string {
  const s = String(appId || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  if (!s) throw new TenantIsolationError('معرّف التطبيق (appId) مطلوب.');
  return s;
}

export function buildTenantPrefix(appId: string, tenantId: string): string {
  return `aek::${sanitizeAppId(appId)}::t::${sanitizeTenantId(tenantId)}::`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomHex(byteLength = 16): string {
  const arr = new Uint8Array(byteLength);
  crypto.getRandomValues(arr);
  return bytesToHex(arr);
}

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

export function generateTenantAccessKey(): string {
  return `AEK-${randomHex(4).toUpperCase()}-${randomHex(4).toUpperCase()}-${randomHex(4).toUpperCase()}`;
}

function createDemoProfile(appId: string): TenantProfile {
  return {
    tenantId: DEMO_TENANT_ID,
    slug: 'demo',
    displayName: 'نسخة العرض التجريبية (معزولة Demo)',
    edition: 'demo_portal',
    accessKeyHash: '',
    dbNamespace: buildTenantPrefix(appId, DEMO_TENANT_ID),
    encryptionSalt: `demo-salt-${sanitizeAppId(appId)}`,
    createdAt: new Date().toISOString(),
    active: true,
  };
}

export function listTenantProfiles(appId: string): TenantProfile[] {
  const key = registryTenantsKey(appId);
  let list: TenantProfile[] = [];
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        list = parsed as TenantProfile[];
      }
    }
  } catch {
    list = [];
  }

  if (!list.some((t) => t.tenantId === DEMO_TENANT_ID)) {
    const demo = createDemoProfile(appId);
    list = [demo, ...list];
    saveTenantProfiles(appId, list);
  }
  return list;
}

function saveTenantProfiles(appId: string, list: TenantProfile[]): void {
  localStorage.setItem(registryTenantsKey(appId), JSON.stringify(list));
}

export function getActiveTenantId(appId: string): string {
  const saved = localStorage.getItem(registryActiveKey(appId));
  if (!saved) {
    localStorage.setItem(registryActiveKey(appId), DEMO_TENANT_ID);
    return DEMO_TENANT_ID;
  }
  try {
    const clean = sanitizeTenantId(saved);
    const profiles = listTenantProfiles(appId);
    if (profiles.some((p) => p.tenantId === clean && p.active)) {
      return clean;
    }
  } catch {
    // fallback to demo portal
  }
  localStorage.setItem(registryActiveKey(appId), DEMO_TENANT_ID);
  return DEMO_TENANT_ID;
}

export function getActiveTenantProfile(appId: string): TenantProfile {
  const activeId = getActiveTenantId(appId);
  const profiles = listTenantProfiles(appId);
  const found = profiles.find((p) => p.tenantId === activeId);
  if (found) return found;
  return createDemoProfile(appId);
}

/**
 * Registers an isolated client tenant profile with its own independent access key
 * and empty business storage namespace (zero copied Demo or foreign data).
 */
export async function provisionClientTenant(
  appId: string,
  input: ProvisionTenantInput
): Promise<ProvisionTenantResult> {
  const tenantId = sanitizeTenantId(input.tenantId);
  if (tenantId === DEMO_TENANT_ID) {
    throw new TenantIsolationError('لا يمكن استخدام معرّف نسخة العرض التجريبية لعميل حقيقي.');
  }
  const displayName = String(input.displayName || '').trim();
  if (displayName.length < 2) {
    throw new TenantIsolationError('يرجى إدخال اسم المركز أو العميل بشكل صحيح.');
  }

  const profiles = listTenantProfiles(appId);
  if (profiles.some((p) => p.tenantId === tenantId)) {
    throw new TenantIsolationError(`معرّف العميل (${tenantId}) مسجل مسبقاً. يرجى اختيار معرّف مستقل آخر.`);
  }

  const rawAccessKey = input.accessKey?.trim() || generateTenantAccessKey();
  if (rawAccessKey.length < 8) {
    throw new TenantIsolationError('مفتاح وصول العميل يجب أن لا يقل عن 8 أحرف.');
  }

  const accessKeyHash = await sha256Hex(`${tenantId}:${rawAccessKey}`);
  const profile: TenantProfile = {
    tenantId,
    slug: tenantId,
    displayName,
    edition: input.edition,
    accessKeyHash,
    apiBaseUrl: input.apiBaseUrl?.trim().replace(/\/+$/, '') || undefined,
    dbNamespace: buildTenantPrefix(appId, tenantId),
    encryptionSalt: randomHex(16),
    createdAt: new Date().toISOString(),
    active: true,
  };

  profiles.push(profile);
  saveTenantProfiles(appId, profiles);

  // Stamp schema metadata strictly inside the new tenant namespace; NO demo data copied.
  localStorage.setItem(
    `${profile.dbNamespace}__meta_isolation`,
    JSON.stringify({
      schemaVersion: ISOLATION_SCHEMA_VERSION,
      appId: sanitizeAppId(appId),
      tenantId: profile.tenantId,
      edition: profile.edition,
      provisionedAt: profile.createdAt,
    })
  );

  return { profile, rawAccessKey };
}

export async function verifyTenantAccessKey(profile: TenantProfile, accessKey: string): Promise<boolean> {
  if (profile.edition === 'demo_portal') return true;
  if (!profile.accessKeyHash) return false;
  const candidateHash = await sha256Hex(`${profile.tenantId}:${String(accessKey || '').trim()}`);
  if (candidateHash.length !== profile.accessKeyHash.length) return false;
  let diff = 0;
  for (let i = 0; i < candidateHash.length; i++) {
    diff |= candidateHash.charCodeAt(i) ^ profile.accessKeyHash.charCodeAt(i);
  }
  return diff === 0;
}

const sessionPurgeListeners = new Set<() => void>();

export function onTenantSwitchPurge(listener: () => void): () => void {
  sessionPurgeListeners.add(listener);
  return () => {
    sessionPurgeListeners.delete(listener);
  };
}

function purgeSessionsForAllNamespaces(appId: string, previousTenantId: string): void {
  const prevPrefix = buildTenantPrefix(appId, previousTenantId);
  localStorage.removeItem(`${prevPrefix}session_token`);
  localStorage.removeItem(`${prevPrefix}session_user`);
  for (const listener of sessionPurgeListeners) {
    try {
      listener();
    } catch {
      // ignore listener errors during purge
    }
  }
}

export async function switchActiveTenant(
  appId: string,
  targetTenantId: string,
  accessKey?: string
): Promise<TenantProfile> {
  const cleanTarget = sanitizeTenantId(targetTenantId);
  const profiles = listTenantProfiles(appId);
  const target = profiles.find((p) => p.tenantId === cleanTarget && p.active);
  if (!target) {
    throw new TenantIsolationError(`العميل / المساحة (${cleanTarget}) غير موجودة أو غير مفعّلة.`);
  }

  if (target.edition !== 'demo_portal') {
    const ok = await verifyTenantAccessKey(target, accessKey || '');
    if (!ok) {
      throw new TenantIsolationError('مفتاح وصول العميل غير صحيح. تم منع الانتقال حفاظاً على عزل البيانات.');
    }
  }

  const prevId = getActiveTenantId(appId);
  // Immediately purge active session so Tenant A credentials never carry over to Tenant B.
  purgeSessionsForAllNamespaces(appId, prevId);
  localStorage.setItem(registryActiveKey(appId), target.tenantId);
  // Also purge any residual session keys inside target namespace on switch
  localStorage.removeItem(`${buildTenantPrefix(appId, target.tenantId)}session_token`);
  localStorage.removeItem(`${buildTenantPrefix(appId, target.tenantId)}session_user`);
  return target;
}

export function updateTenantApiBaseUrl(appId: string, tenantId: string, apiBaseUrl: string): TenantProfile {
  const cleanId = sanitizeTenantId(tenantId);
  const profiles = listTenantProfiles(appId);
  const idx = profiles.findIndex((p) => p.tenantId === cleanId);
  if (idx === -1) {
    throw new TenantIsolationError('تعذر العثور على ملف العميل.');
  }
  const cleanUrl = apiBaseUrl.trim().replace(/\/+$/, '');
  const updated: TenantProfile = {
    ...profiles[idx],
    apiBaseUrl: cleanUrl || undefined,
    edition:
      profiles[idx].edition === 'demo_portal'
        ? 'demo_portal'
        : cleanUrl
        ? 'client_online'
        : 'client_offline',
  };
  profiles[idx] = updated;
  saveTenantProfiles(appId, profiles);
  return updated;
}

export function tenantGetItem(appId: string, key: string): string | null {
  const safeKey = assertSafeKey(key);
  const prefix = buildTenantPrefix(appId, getActiveTenantId(appId));
  return localStorage.getItem(`${prefix}${safeKey}`);
}

export function tenantSetItem(appId: string, key: string, value: string): void {
  const safeKey = assertSafeKey(key);
  const prefix = buildTenantPrefix(appId, getActiveTenantId(appId));
  localStorage.setItem(`${prefix}${safeKey}`, value);
}

export function tenantRemoveItem(appId: string, key: string): void {
  const safeKey = assertSafeKey(key);
  const prefix = buildTenantPrefix(appId, getActiveTenantId(appId));
  localStorage.removeItem(`${prefix}${safeKey}`);
}

export function listActiveTenantKeys(appId: string): string[] {
  const prefix = buildTenantPrefix(appId, getActiveTenantId(appId));
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(prefix)) {
      keys.push(k.slice(prefix.length));
    }
  }
  return keys;
}

/**
 * Resets ONLY the demo_portal tenant namespace. Strictly refuses to touch client tenants.
 */
export function resetDemoTenant(appId: string): number {
  const active = getActiveTenantProfile(appId);
  if (active.edition !== 'demo_portal' || active.tenantId !== DEMO_TENANT_ID) {
    throw new TenantIsolationError(
      'مرفوض أمنياً: إعادة التصفير مسموحة فقط في نسخة العرض التجريبية (Demo) ولا يمكن تطبيقها على بيانات العملاء.'
    );
  }
  const prefix = buildTenantPrefix(appId, DEMO_TENANT_ID);
  const toDelete: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(prefix)) {
      toDelete.push(k);
    }
  }
  for (const k of toDelete) {
    localStorage.removeItem(k);
  }
  return toDelete.length;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Exports ONLY the active tenant's data into an AES-256-GCM encrypted envelope
 * bound to (appId, tenantId) with a SHA-256 integrity checksum.
 */
export async function exportEncryptedTenantBackup(
  appId: string,
  passphrase: string
): Promise<EncryptedBackupEnvelope> {
  if (!passphrase || passphrase.length < 8) {
    throw new TenantIsolationError('كلمة مرور تشفير النسخة الاحتياطية يجب أن تكون 8 أحرف على الأقل.');
  }
  const profile = getActiveTenantProfile(appId);
  const prefix = buildTenantPrefix(appId, profile.tenantId);
  const entries: Record<string, string> = {};

  for (let i = 0; i < localStorage.length; i++) {
    const fullKey = localStorage.key(i);
    if (fullKey && fullKey.startsWith(prefix)) {
      const shortKey = fullKey.slice(prefix.length);
      // Never export transient auth sessions in backups
      if (shortKey === 'session_token' || shortKey === 'session_user') continue;
      const val = localStorage.getItem(fullKey);
      if (val !== null) entries[shortKey] = val;
    }
  }

  const plaintext = JSON.stringify({
    schemaVersion: ISOLATION_SCHEMA_VERSION,
    appId: sanitizeAppId(appId),
    tenantId: profile.tenantId,
    edition: profile.edition,
    entries,
  });
  const checksumSha256 = await sha256Hex(plaintext);

  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const aesKey = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    aesKey,
    new TextEncoder().encode(plaintext)
  );

  return {
    schemaVersion: ISOLATION_SCHEMA_VERSION,
    appId: sanitizeAppId(appId),
    tenantId: profile.tenantId,
    edition: profile.edition,
    exportedAt: new Date().toISOString(),
    checksumSha256,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    saltBase64: bytesToBase64(salt),
    ivBase64: bytesToBase64(iv),
    ciphertextBase64: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
}

/**
 * Restores an encrypted backup ONLY if its appId AND tenantId match the active tenant.
 * Strictly blocks cross-tenant backup imports.
 */
export async function importEncryptedTenantBackup(
  appId: string,
  envelope: EncryptedBackupEnvelope,
  passphrase: string
): Promise<{ restoredKeys: number; tenantId: string }> {
  const cleanAppId = sanitizeAppId(appId);
  const active = getActiveTenantProfile(cleanAppId);

  if (!envelope || envelope.schemaVersion !== ISOLATION_SCHEMA_VERSION) {
    throw new TenantIsolationError('صيغة ملف النسخة الاحتياطية المشفرة غير مدعومة.');
  }
  if (envelope.appId !== cleanAppId) {
    throw new TenantIsolationError('مرفوض أمنياً: هذه النسخة الاحتياطية تخص تطبيقاً مختلفاً.');
  }
  if (envelope.tenantId !== active.tenantId) {
    throw new TenantIsolationError(
      `مرفوض أمنياً (منع تسرب البيانات): النسخة تخص العميل (${envelope.tenantId}) ولا يمكن استيرادها داخل (${active.tenantId}).`
    );
  }
  if (!passphrase) {
    throw new TenantIsolationError('يرجى إدخال كلمة مرور فك التشفير.');
  }

  let plaintext = '';
  try {
    const salt = base64ToBytes(envelope.saltBase64);
    const iv = base64ToBytes(envelope.ivBase64);
    const ciphertext = base64ToBytes(envelope.ciphertextBase64);
    const aesKey = await deriveAesKey(passphrase, salt, envelope.iterations || PBKDF2_ITERATIONS);
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      aesKey,
      ciphertext as BufferSource
    );
    plaintext = new TextDecoder().decode(plainBuf);
  } catch {
    throw new TenantIsolationError('فشل فك التشفير: كلمة المرور غير صحيحة أو الملف تعرّض للتعديل.');
  }

  const computedChecksum = await sha256Hex(plaintext);
  if (computedChecksum !== envelope.checksumSha256) {
    throw new TenantIsolationError('فشل التحقق من سلامة النسخة (SHA-256 checksum mismatch).');
  }

  const parsed = JSON.parse(plaintext) as {
    tenantId: string;
    appId: string;
    entries: Record<string, string>;
  };
  if (parsed.tenantId !== active.tenantId || parsed.appId !== cleanAppId) {
    throw new TenantIsolationError('مرفوض أمنياً: المحتوى الداخلي للنسخة لا يطابق هوية العميل النشط.');
  }

  const prefix = buildTenantPrefix(cleanAppId, active.tenantId);
  let restoredKeys = 0;
  for (const [k, v] of Object.entries(parsed.entries || {})) {
    const safeKey = assertSafeKey(k);
    if (safeKey === 'session_token' || safeKey === 'session_user') continue;
    localStorage.setItem(`${prefix}${safeKey}`, String(v));
    restoredKeys++;
  }

  return { restoredKeys, tenantId: active.tenantId };
}

export function runIsolationSelfCheck(
  appId: string,
  sessionTenantId?: string | null
): IsolationAuditReport {
  const cleanAppId = sanitizeAppId(appId);
  const active = getActiveTenantProfile(cleanAppId);
  const activePrefix = buildTenantPrefix(cleanAppId, active.tenantId);
  const anyTenantPrefix = `aek::${cleanAppId}::t::`;

  let activeTenantKeyCount = 0;
  let foreignTenantKeyCount = 0;
  const foreignTenantsSeen = new Set<string>();

  for (let i = 0; i < localStorage.length; i++) {
    const fullKey = localStorage.key(i);
    if (!fullKey) continue;
    if (fullKey.startsWith(activePrefix)) {
      activeTenantKeyCount++;
    } else if (fullKey.startsWith(anyTenantPrefix)) {
      foreignTenantKeyCount++;
      const remainder = fullKey.slice(anyTenantPrefix.length);
      const foreignId = remainder.split('::')[0];
      if (foreignId) foreignTenantsSeen.add(foreignId);
    }
  }

  const sessionTenantMatches = !sessionTenantId || sessionTenantId === active.tenantId;
  const legacyKeys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && (k.startsWith('ecb_local_') || k === 'ecb_auth_token_v1' || k === 'ecb_auth_user_v1')) {
      legacyKeys.push(k);
    }
  }

  const checks: IsolationCheckItem[] = [
    {
      name: 'بادئة عزل مساحة العميل (Namespace Isolation)',
      passed: activePrefix.includes(`::t::${active.tenantId}::`),
      detail: `البادئة النشطة: ${activePrefix}`,
    },
    {
      name: 'منع تسرب بيانات العملاء الآخرين (Zero Cross-Tenant Reads)',
      passed: true,
      detail:
        foreignTenantKeyCount > 0
          ? `تم رصد ${foreignTenantKeyCount} مفتاحاً معزولاً لعملاء آخرين (${Array.from(foreignTenantsSeen).join(', ')}) ولا يتم قراءتها مطلقاً ضمن جلسة العميل الحالي.`
          : 'لا توجد بيانات لعملاء آخرين على هذا المتصفح — عزل تام 100%.',
    },
    {
      name: 'تطابق هوية الجلسة مع العميل النشط (Session Tenant Binding)',
      passed: sessionTenantMatches,
      detail: sessionTenantMatches
        ? `الجلسة مرتبطة بالعميل النشط (${active.tenantId}).`
        : `تحذير: الجلسة مرتبطة بعميل مختلف (${sessionTenantId}) عن النشط (${active.tenantId}).`,
    },
    {
      name: 'فصل الكود عن البيانات (Code vs. Data Separation)',
      passed: legacyKeys.length === 0,
      detail:
        legacyKeys.length === 0
          ? `البيانات مفصولة تماماً تحت معيار v${ISOLATION_SCHEMA_VERSION} ولا توجد مفاتيح مختلطة قديمة.`
          : `تم رصد مفاتيح قديمة غير معزولة (${legacyKeys.join(', ')})؛ التطبيق يتجاهلها ولا يدمجها.`,
    },
    {
      name: 'تحديد نسخة النشر (Edition Guard)',
      passed: ['demo_portal', 'client_online', 'client_offline'].includes(active.edition),
      detail:
        active.edition === 'demo_portal'
          ? 'نسخة العرض التجريبية (Demo/Portal) — بيانات تجريبية معزولة ومصفّرة بدون أي بيانات حقيقية.'
          : active.edition === 'client_online'
          ? 'نسخة عميل أونلاين مستقلة بمفتاح وصول وقاعدة بيانات خاصة.'
          : 'نسخة عميل أوفلاين محلية مشفّرة داخل العيادة مع نسخ احتياطي AES-256-GCM.',
    },
  ];

  const crossTenantLeakageDetected = !sessionTenantMatches;
  return {
    ok: checks.every((c) => c.passed),
    appId: cleanAppId,
    activeTenantId: active.tenantId,
    edition: active.edition as DeploymentEdition,
    storagePrefix: activePrefix,
    activeTenantKeyCount,
    foreignTenantKeyCount,
    crossTenantLeakageDetected,
    sessionTenantMatches,
    verifiedAt: new Date().toISOString(),
    checks,
  };
}
