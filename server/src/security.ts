import crypto from 'node:crypto';
import type { AuthTokenPayload, BookingMode } from './types.js';

function getEncryptionKey(): Buffer {
  const hex = process.env.DATA_ENCRYPTION_KEY || '';
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error('DATA_ENCRYPTION_KEY must be a 64-character hex string (32 bytes).');
  }
  return Buffer.from(hex, 'hex');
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

export function encryptField(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptField(payload: string | null | undefined): string {
  if (!payload) return '';
  const parts = payload.split(':');
  if (parts.length !== 3) return '';
  const [ivB64, tagB64, encB64] = parts;
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function hmacPhone(normalizedPhone: string): string {
  return crypto
    .createHmac('sha256', getPhoneHmacKey())
    .update(normalizedPhone)
    .digest('hex');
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

export function signToken(payload: Omit<AuthTokenPayload, 'iat' | 'exp'>, ttlSeconds = 60 * 60 * 24 * 7): string {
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
    if (!parsed.sub || !parsed.role || parsed.exp < now) {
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
    `النوع: ${params.mode === 'human' ? 'عيادة / رعاية بشرية' : 'عيادة بيطرية'}`,
    `الاسم: ${params.customerName}`,
    `الموبايل: ${params.customerPhone}`,
    params.mode === 'vet' && params.animalType ? `نوع الحيوان: ${params.animalType}${params.petName ? ` (${params.petName})` : ''}` : '',
    `الطبيب / المختص: ${params.providerName}`,
    `الخدمة / الزيارة: ${params.serviceName}`,
    `اليوم والتاريخ: ${params.dayNameAr} - ${params.appointmentDate}`,
    `الساعة: ${params.startTimeLabel} (المدة: ${params.durationMinutes} دقيقة)`,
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
