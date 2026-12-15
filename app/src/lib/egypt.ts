import type { BookingMode } from '../types';

export const ARABIC_DAYS = [
  'الأحد',
  'الإثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
  'السبت',
];

export const ARABIC_MONTHS = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
];

export const EGYPT_GOVERNORATES = [
  'القاهرة',
  'الجيزة',
  'الإسكندرية',
  'القليوبية',
  'الدقهلية',
  'الشرقية',
  'الغربية',
  'المنوفية',
  'البحيرة',
  'كفر الشيخ',
  'دمياط',
  'بورسعيد',
  'الإسماعيلية',
  'السويس',
  'الفيوم',
  'بني سويف',
  'المنيا',
  'أسيوط',
  'سوهاج',
  'قنا',
  'الأقصر',
  'أسوان',
  'البحر الأحمر',
  'مطروح',
  'جنوب سيناء',
  'شمال سيناء',
  'الوادي الجديد',
];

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
    throw new Error('رقم الهاتف المصري غير صحيح. يجب أن يبدأ بـ 010 أو 011 أو 012 أو 015 ويتكون من 11 رقماً.');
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

export function formatEgp(amount: number): string {
  return `${Number(amount || 0).toLocaleString('en-US')} ج.م`;
}

export function getCairoNow() {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const hour = Number(parts.hour === '24' ? '0' : parts.hour);
  const minute = Number(parts.minute);
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return {
    date,
    minutes: hour * 60 + minute,
    time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    dayOfWeek: getDayOfWeek(date),
  };
}

export function getDayOfWeek(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function getArabicDayName(dateStr: string): string {
  return ARABIC_DAYS[getDayOfWeek(dateStr)] || '';
}

export function formatArabicDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dayName = getArabicDayName(dateStr);
  const monthName = ARABIC_MONTHS[(m || 1) - 1] || '';
  return `${dayName} ${d} ${monthName} ${y}`;
}

export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function parseTimeToMinutes(timeStr: string): number {
  const [hh, mm] = timeStr.split(':').map(Number);
  return hh * 60 + mm;
}

export function minutesToTime(totalMinutes: number): string {
  const hh = Math.floor(totalMinutes / 60);
  const mm = totalMinutes % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function formatArabicTime12h(timeStr: string): string {
  const [hh, mm] = timeStr.split(':').map(Number);
  const period = hh >= 12 ? 'م' : 'ص';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${String(h12).padStart(2, '0')}:${String(mm).padStart(2, '0')} ${period}`;
}

export function buildWhatsAppUrl(params: {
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
  startTime: string;
  durationMinutes: number;
  priceEgp: number;
  address: string;
}): string {
  const norm = normalizeEgyptPhone(params.clinicWhatsapp);
  const intl = `20${norm.slice(1)}`;
  const lines = [
    `السلام عليكم، تأكيد حجز موعد في *${params.clinicName}*`,
    `رقم المرجع: *${params.referenceCode}*`,
    `النوع: ${params.mode === 'human' ? 'عيادة / رعاية بشرية' : 'عيادة بيطرية'}`,
    `الاسم: ${params.customerName}`,
    `الموبايل: ${params.customerPhone}`,
    params.mode === 'vet' && params.animalType
      ? `نوع الحيوان: ${params.animalType}${params.petName ? ` (${params.petName})` : ''}`
      : '',
    `الطبيب / المختص: ${params.providerName}`,
    `الخدمة / الزيارة: ${params.serviceName}`,
    `اليوم والتاريخ: ${params.dayNameAr} - ${params.appointmentDate}`,
    `الساعة: ${formatArabicTime12h(params.startTime)} (المدة: ${params.durationMinutes} دقيقة)`,
    `التكلفة: ${params.priceEgp} ج.م`,
    `العنوان: ${params.address}`,
  ].filter(Boolean);

  return `https://wa.me/${intl}?text=${encodeURIComponent(lines.join('\n'))}`;
}
