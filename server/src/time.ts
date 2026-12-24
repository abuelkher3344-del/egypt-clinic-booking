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
  timeHms: string;
  minutes: number;
  seconds: number;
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
    second: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const year = parts.year;
  const month = parts.month;
  const day = parts.day;
  const hourNum = Number(parts.hour === '24' ? '0' : parts.hour);
  const minNum = Number(parts.minute);
  const secNum = Number(parts.second || '0');
  const date = `${year}-${month}-${day}`;
  const minutes = hourNum * 60 + minNum;
  const seconds = hourNum * 3600 + minNum * 60 + secNum;
  const time = `${String(hourNum).padStart(2, '0')}:${String(minNum).padStart(2, '0')}`;
  const timeHms = `${time}:${String(secNum).padStart(2, '0')}`;
  const dayOfWeek = getDayOfWeek(date);
  return { date, time, timeHms, minutes, seconds, dayOfWeek };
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

export function addDaysUtc(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function parseTimeToMinutes(timeStr: string): number {
  const hms = normalizeTimeToHms(timeStr);
  const [hh, mm] = hms.split(':').map(Number);
  return hh * 60 + mm;
}

export function normalizeTimeToHms(input: string): string {
  const trimmed = String(input || '').trim();
  const matchHm = /^(\d{2}):(\d{2})$/.exec(trimmed);
  if (matchHm) {
    const hh = Number(matchHm[1]);
    const mm = Number(matchHm[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
      throw new Error('قيمة الوقت غير صالحة.');
    }
    return `${matchHm[1]}:${matchHm[2]}:00`;
  }
  const matchHms = /^(\d{2}):(\d{2}):(\d{2})$/.exec(trimmed);
  if (matchHms) {
    const hh = Number(matchHms[1]);
    const mm = Number(matchHms[2]);
    const ss = Number(matchHms[3]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) {
      throw new Error('قيمة الساعة/الدقيقة/الثانية غير صالحة.');
    }
    return `${matchHms[1]}:${matchHms[2]}:${matchHms[3]}`;
  }
  throw new Error('صيغة الوقت يجب أن تكون HH:MM أو HH:MM:SS');
}

export function parseTimeToSeconds(timeStr: string): number {
  const hms = normalizeTimeToHms(timeStr);
  const [hh, mm, ss] = hms.split(':').map(Number);
  return hh * 3600 + mm * 60 + ss;
}

export function secondsToTimeHms(totalSeconds: number): string {
  const clamped = Math.max(0, Math.min(86399, Math.floor(totalSeconds)));
  const hh = Math.floor(clamped / 3600);
  const mm = Math.floor((clamped % 3600) / 60);
  const ss = clamped % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

export function secondsToTimeHm(totalSeconds: number): string {
  return secondsToTimeHms(totalSeconds).slice(0, 5);
}

export function minutesToTime(totalMinutes: number): string {
  const hh = Math.floor(totalMinutes / 60);
  const mm = totalMinutes % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function formatArabicTime12h(timeStr: string, includeSeconds = false): string {
  const hms = normalizeTimeToHms(timeStr);
  const [hh, mm, ss] = hms.split(':').map(Number);
  const period = hh >= 12 ? 'مساءً' : 'صباحاً';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  if (includeSeconds) {
    return `${String(h12).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')} ${period}`;
  }
  return `${String(h12).padStart(2, '0')}:${String(mm).padStart(2, '0')} ${period}`;
}
