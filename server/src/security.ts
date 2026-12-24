import crypto from 'node:crypto';
import type { AuthTokenPayload, BookingMode } from './types.js';

function getEncryptionKeyHex(): string {
  const hex = process.env.DATA_ENCRYPTION_KEY || '';
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error('DATA_ENCRYPTION_KEY must be a 64-character hex string (32 bytes).');
  }
  return hex;
}

function getPhoneHmacKey(): string {
  const key = process.env.PHONE_HMAC_KEY || '';
  if (key.length < 16) {
    throw new Error('PHONE_HMAC_KEY must be configured.');
  }
  return key;
}

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET || '';
  if (secret.length < 16) {
    throw new Error('JWT_SECRET must be configured.');
  }
  return secret;
}

/**
 * Derives an isolated AES-256 encryption key strictly scoped to one tenant_id.
 * Ciphertext from Tenant A can NEVER be decrypted with Tenant B's key.
 */
export function deriveTenantKey(tenantId: string): Buffer {
  const masterKey = Buffer.from(getEncryptionKeyHex(), 'hex');
  const cleanTenant = String(tenantId || '').trim().toLowerCase();
  if (!cleanTenant) {
    throw new Error('tenantId is required for encryption key derivation.');
  }
  const derived = crypto.hkdfSync(
    'sha256',
    masterKey,
    Buffer.from(cleanTenant, 'utf8'),
    Buffer.from('aek-clinic-tenant-v2', 'utf8'),
    32
  );
  return Buffer.from(derived);
}

export function toAsciiDigits(input: string): string {
  return input
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06F0));
}

export function normalizeEgyptPhone(raw: string): string {
  const ascii = toAsciiDigits(String(raw || '')).replace(/[\s\-().+]/g, '');
  let normalized = ascii;
  if (normalized.startsWith('0020')) {
    normalized = '0' + normalized.slice(4);
  } else if (normalized.startsWith('20') && normalized.length === 12) {
    normalized = '0' + normalized.slice(2);
  }
  if (!/^01[0125]\d{8}$/.test(normalized)) {
    throw new Error('رقم الهاتف المصري غير صحيح. يجب أن يبدأ بـ 010 أو 011 أو 012 أو 015 ومكوّن من 11 رقماً.');
  }
  return normalized;
}

export function isValidEgyptPhone(raw: string): boolean {
  try {
    normalizeEgyptPhone(raw);
    return true;
  } catch {
    return false;
  }
}

export function toEgyptWhatsAppIntl(egyptPhone: string): string {
  const normalized = normalizeEgyptPhone(egyptPhone);
  return '20' + normalized.slice(1);
}

export function hashPassword(password: string): string {
  if (!password || password.length < 6) {
    throw new Error('كلمة المرور يجب أن تكون 6 أحرف على الأقل.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function encryptField(plaintext: string, tenantId: string): string {
  const key = deriveTenantKey(tenantId);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(tenantId, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptField(payload: string | null | undefined, tenantId: string): string {
  if (!payload) return '';
  const parts = payload.split(':');
  if (parts.length !== 3) return '';
  const [ivB64, tagB64, encB64] = parts;
  const key = deriveTenantKey(tenantId);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAAD(Buffer.from(tenantId, 'utf8'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function hmacPhone(normalizedPhone: string, tenantId: string): string {
  return crypto
    .createHmac('sha256', getPhoneHmacKey())
    .update(`${tenantId}:${normalizedPhone}`)
    .digest('hex');
}

export function encryptBackupPayload(data: string, passphrase: string, tenantId: string) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const iterations = 120_000;
  const key = crypto.pbkdf2Sync(passphrase, salt, iterations, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`egypt-clinic-booking:${tenantId}`, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(data, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const combined = Buffer.concat([ciphertext, tag]);
  const checksumSha256 = crypto.createHash('sha256').update(data, 'utf8').digest('hex');
  return {
    schemaVersion: '2.0.0' as const,
    appId: 'egypt-clinic-booking',
    tenantId,
    exportedAt: new Date().toISOString(),
    checksumSha256,
    kdf: 'PBKDF2-SHA256' as const,
    iterations,
    saltBase64: salt.toString('base64'),
    ivBase64: iv.toString('base64'),
    ciphertextBase64: combined.toString('base64'),
  };
}

export function decryptBackupPayload(
  envelope: {
    schemaVersion: string;
    appId: string;
    tenantId: string;
    checksumSha256: string;
    iterations?: number;
    saltBase64: string;
    ivBase64: string;
    ciphertextBase64: string;
  },
  passphrase: string,
  expectedTenantId: string
): string {
  if (envelope.appId !== 'egypt-clinic-booking') {
    throw new Error('مرفوض أمنياً: النسخة الاحتياطية تخص تطبيقاً مختلفاً.');
  }
  if (envelope.tenantId !== expectedTenantId) {
    throw new Error(
      `مرفوض أمنياً (Zero Cross-Tenant Leakage): النسخة تخص (${envelope.tenantId}) ولا يمكن استيرادها داخل (${expectedTenantId}).`
    );
  }
  const salt = Buffer.from(envelope.saltBase64, 'base64');
  const iv = Buffer.from(envelope.ivBase64, 'base64');
  const combined = Buffer.from(envelope.ciphertextBase64, 'base64');
  if (combined.length < 16) throw new Error('ملف النسخة المشفرة تالف.');
  const tag = combined.subarray(combined.length - 16);
  const ciphertext = combined.subarray(0, combined.length - 16);
  const key = crypto.pbkdf2Sync(passphrase, salt, envelope.iterations || 120_000, 32, 'sha256');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(`egypt-clinic-booking:${expectedTenantId}`, 'utf8'));
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  const hash = crypto.createHash('sha256').update(plain, 'utf8').digest('hex');
  if (hash !== envelope.checksumSha256) {
    throw new Error('فشل التحقق من سلامة النسخة (SHA-256 mismatch).');
  }
  return plain;
}

function base64UrlEncode(buf: Buffer | string): string {
  const b = typeof buf === 'string' ? Buffer.from(buf, 'utf8') : buf;
  return b.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(str: string): Buffer {
  let s = str.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64');
}

export function signToken(
  payload: Omit<AuthTokenPayload, 'iat' | 'exp'>,
  ttlSeconds = 60 * 60 * 24 * 7
): string {
  if (!payload.tenantId) {
    throw new Error('tenantId is required in JWT payload.');
  }
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: AuthTokenPayload = {
    ...payload,
    iat: now,
    exp: now + ttlSeconds,
  };
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadB64 = base64UrlEncode(JSON.stringify(fullPayload));
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = crypto.createHmac('sha256', getJwtSecret()).update(signingInput).digest();
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

export function verifyToken(token: string): AuthTokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const signingInput = `${headerB64}.${payloadB64}`;
    const expectedSig = crypto.createHmac('sha256', getJwtSecret()).update(signingInput).digest();
    const actualSig = base64UrlDecode(sigB64);
    if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
      return null;
    }
    const parsed = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as AuthTokenPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!parsed.sub || !parsed.role || !parsed.tenantId || parsed.exp < now) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function buildWhatsAppLink(params: {
  clinicWhatsapp: string;
  clinicName: string;
  referenceCode: string;
  mode: BookingMode;
  customerName: string;
  customerPhone: string;
  providerName: string;
  serviceName: string;
  animalType?: string | null;
  petName?: string | null;
  isHomeVisit?: boolean;
  dayNameAr: string;
  appointmentDate: string;
  startTimeLabel: string;
  durationMinutes: number;
  priceEgp: number;
  address: string;
}): string {
  const intl = toEgyptWhatsAppIntl(params.clinicWhatsapp);
  const lines = [
    `السلام عليكم، تأكيد حجز موعد في *${params.clinicName}*`,
    `رقم المرجع: *${params.referenceCode}*`,
    `النوع: ${params.mode === 'human' ? 'القسم الطبي البشري' : 'القسم البيطري'}${params.isHomeVisit ? ' (زيارة منزلية)' : ''}`,
    `الاسم: ${params.customerName}`,
    `الموبايل: ${params.customerPhone}`,
    params.mode === 'vet' && params.animalType
      ? `نوع الحيوان: ${params.animalType}${params.petName ? ` (${params.petName})` : ''}`
      : '',
    `الطبيب / المختص: ${params.providerName}`,
    `الخدمة / الزيارة: ${params.serviceName}`,
    `اليوم والتاريخ: ${params.dayNameAr} - ${params.appointmentDate}`,
    `التوقيت المقفل: ${params.startTimeLabel} (المدة: ${params.durationMinutes} دقيقة)`,
    `التكلفة: ${params.priceEgp} ج.م`,
    `العنوان: ${params.address}`,
  ].filter(Boolean);

  return `https://wa.me/${intl}?text=${encodeURIComponent(lines.join('\n'))}`;
}

export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();

  constructor(private maxRequests: number, private windowMs: number) {}

  check(key: string): boolean {
    const now = Date.now();
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      return true;
    }
    if (entry.count >= this.maxRequests) {
      return false;
    }
    entry.count += 1;
    return true;
  }
}
