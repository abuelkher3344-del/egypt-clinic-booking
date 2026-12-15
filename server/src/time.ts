const ARABIC_DAYS = [
  'الأحد',
  'الإثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
  'السبت',
];

export interface CairoNow {
  date: string;
  time: string;
  minutes: number;
  dayOfWeek: number;
}

export function getCairoNow(override?: CairoNow): CairoNow {
  if (override) return override;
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
  const year = parts.year;
  const month = parts.month;
  const day = parts.day;
  const hourNum = Number(parts.hour === '24' ? '0' : parts.hour);
  const minNum = Number(parts.minute);
  const date = `${year}-${month}-${day}`;
  const minutes = hourNum * 60 + minNum;
  const time = `${String(hourNum).padStart(2, '0')}:${String(minNum).padStart(2, '0')}`;
  const dayOfWeek = getDayOfWeek(date);
  return { date, time, minutes, dayOfWeek };
}

export function isValidDateStr(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function getDayOfWeek(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function getArabicDayName(dateStr: string): string {
  return ARABIC_DAYS[getDayOfWeek(dateStr)] || '';
}

export function parseTimeToMinutes(timeStr: string): number {
  if (!/^\d{2}:\d{2}$/.test(timeStr)) {
    throw new Error('صيغة الوقت يجب أن تكون HH:MM');
  }
  const [hh, mm] = timeStr.split(':').map(Number);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    throw new Error('قيمة الوقت غير صالحة.');
  }
  return hh * 60 + mm;
}

export function minutesToTime(totalMinutes: number): string {
  const hh = Math.floor(totalMinutes / 60);
  const mm = totalMinutes % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function formatArabicTime12h(timeStr: string): string {
  const [hh, mm] = timeStr.split(':').map(Number);
  const period = hh >= 12 ? 'مساءً' : 'صباحاً';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${String(h12).padStart(2, '0')}:${String(mm).padStart(2, '0')} ${period}`;
}
