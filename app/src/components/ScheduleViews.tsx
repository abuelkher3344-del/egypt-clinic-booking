import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Calendar, CalendarDays, Clock, Lock, Plus, Trash2 } from 'lucide-react';
import {
  addWaitlistEntry,
  createBlockedPeriod,
  deleteBlockedPeriod,
  fetchAdminAppointments,
  fetchBlockedPeriods,
  fetchWaitlist,
  updateWaitlistStatus,
} from '../lib/engine';
import { ARABIC_DAYS, ARABIC_MONTHS, addDays, formatArabicTime12h, getArabicDayName, getCairoNow, getDayOfWeek } from '../lib/egypt';
import {
  STATUS_LABELS_AR,
  type AppointmentPublic,
  type AuthUser,
  type BlockedPeriod,
  type BlockedPeriodKind,
  type BookingPrefill,
  type ClinicConfig,
  type WaitlistEntry,
} from '../types';

interface ScheduleViewProps {
  config: ClinicConfig;
  user: AuthUser | null;
  view: 'schedule-weekly' | 'schedule-monthly' | 'schedule-locks' | 'waitlist';
  onBookPrefill: (prefill: BookingPrefill) => void;
  onChanged: () => void;
}

export function ScheduleViews({ config, user, view, onBookPrefill, onChanged }: ScheduleViewProps) {
  const cairo = useMemo(() => getCairoNow(), []);
  const allProviders = useMemo(() => [...config.human.providers, ...config.vet.providers], [config]);
  const [selectedProviderId, setSelectedProviderId] = useState<string>('');
  const [weekStart, setWeekStart] = useState<string>(cairo.date);
  const [monthCursor, setMonthCursor] = useState<string>(cairo.date.slice(0, 7));
  const [selectedDay, setSelectedDay] = useState<string>(cairo.date);

  const [appointments, setAppointments] = useState<AppointmentPublic[]>([]);
  const [blocks, setBlocks] = useState<BlockedPeriod[]>([]);
  const [waitlist, setWaitlist] = useState<WaitlistEntry[]>([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Block form
  const [blkScope, setBlkScope] = useState<'facility' | 'provider'>('facility');
  const [blkProvider, setBlkProvider] = useState<string>(allProviders[0]?.id || '');
  const [blkKind, setBlkKind] = useState<BlockedPeriodKind>('holiday');
  const [blkFrom, setBlkFrom] = useState<string>(cairo.date);
  const [blkTo, setBlkTo] = useState<string>(cairo.date);
  const [blkStart, setBlkStart] = useState<string>('11:00:00');
  const [blkEnd, setBlkEnd] = useState<string>('12:00:00');
  const [blkReason, setBlkReason] = useState<string>('');

  // Waitlist form
  const [wtlName, setWtlName] = useState('');
  const [wtlPhone, setWtlPhone] = useState('');
  const [wtlDate, setWtlDate] = useState(cairo.date);
  const [wtlProvider, setWtlProvider] = useState(allProviders[0]?.id || '');
  const [wtlNotes, setWtlNotes] = useState('');

  const canManage = user && ['super_admin', 'clinic_admin', 'doctor', 'staff'].includes(user.role);

  async function loadAll() {
    setError('');
    try {
      const [blks, apts, wtls] = await Promise.all([
        fetchBlockedPeriods(),
        canManage ? fetchAdminAppointments({ providerId: selectedProviderId || undefined }) : Promise.resolve([]),
        canManage ? fetchWaitlist() : Promise.resolve([]),
      ]);
      setBlocks(blks);
      setAppointments(apts);
      setWaitlist(wtls);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    void loadAll();
  }, [view, selectedProviderId, user]);

  async function handleAddBlock(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await createBlockedPeriod({
        scope: blkScope,
        providerId: blkScope === 'provider' ? blkProvider : null,
        kind: blkKind,
        dateFrom: blkFrom,
        dateTo: blkTo || blkFrom,
        startTime: blkKind === 'holiday' ? undefined : blkStart,
        endTime: blkKind === 'holiday' ? undefined : blkEnd,
        reason: blkReason || 'إغلاق إداري',
      });
      setBlkReason('');
      setNotice('تم حفظ قفل الفترة / الإجازة وتطبيقه فوراً على الحجوزات.');
      await loadAll();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleDeleteBlock(id: string) {
    try {
      await deleteBlockedPeriod(id);
      await loadAll();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleAddWaitlist(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const prov = allProviders.find((p) => p.id === wtlProvider);
      await addWaitlistEntry({
        mode: prov?.division || 'human',
        providerId: wtlProvider,
        serviceId: prov?.division === 'vet' ? config.vet.services[0]?.id || '' : config.human.visitTypes[0]?.id || '',
        desiredDate: wtlDate,
        customerName: wtlName,
        customerPhone: wtlPhone,
        notes: wtlNotes,
      });
      setWtlName('');
      setWtlPhone('');
      setWtlNotes('');
      setNotice('تم تسجيل الحالة في قائمة الانتظار بنجاح.');
      await loadAll();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (view === 'schedule-weekly') {
    const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
    return (
      <div className="space-y-4">
        <div className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-bold flex items-center gap-2 text-slate-900 dark:text-white">
            <CalendarDays className="w-5 h-5 text-teal-600" /> الجدول الأسبوعي للمواعيد
          </h2>
          <div className="flex flex-wrap gap-2">
            <select
              value={selectedProviderId}
              onChange={(e) => setSelectedProviderId(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold"
            >
              <option value="">جميع الأطباء</option>
              {allProviders.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <input
              type="date"
              value={weekStart}
              onChange={(e) => setWeekStart(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-7 gap-2.5">
          {days.map((date) => {
            const dayBlocks = blocks.filter((b) => b.dateFrom <= date && b.dateTo >= date);
            const isHol = dayBlocks.some((b) => b.kind === 'holiday');
            const dayApts = appointments.filter((a) => a.appointmentDate === date && a.status !== 'cancelled');
            return (
              <div
                key={date}
                className={`p-3 rounded-2xl border min-h-[160px] flex flex-col gap-2 ${
                  isHol
                    ? 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900'
                    : 'bg-white dark:bg-[#13222A] border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="border-b border-slate-100 dark:border-slate-800 pb-1.5">
                  <p className="font-bold text-xs text-slate-900 dark:text-white">{getArabicDayName(date)}</p>
                  <p className="text-[11px] font-mono text-slate-500">{date}</p>
                </div>
                {isHol && <span className="text-[10px] font-bold text-rose-700 dark:text-rose-300">إجازة مغلقة</span>}
                {dayApts.map((a) => (
                  <div key={a.id} className="p-1.5 rounded-lg bg-teal-50 dark:bg-teal-950/60 border border-teal-200/70 dark:border-teal-800 text-[10px]">
                    <p className="font-mono font-bold text-teal-800 dark:text-teal-200">{a.startTimeHms}</p>
                    <p className="font-bold truncate">{a.customerName}</p>
                    <p className="text-slate-500 truncate">{a.providerName}</p>
                  </div>
                ))}
                {!isHol && (
                  <button
                    type="button"
                    onClick={() => onBookPrefill({ desiredDate: date, providerId: selectedProviderId || undefined })}
                    className="mt-auto w-full py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[10px] font-bold hover:bg-teal-700 hover:text-white transition"
                  >
                    + حجز هذا اليوم
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (view === 'schedule-monthly') {
    const [yr, mo] = monthCursor.split('-').map(Number);
    const daysInMonth = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
    const firstDow = getDayOfWeek(`${monthCursor}-01`);
    const dayCells = Array.from({ length: daysInMonth }, (_, i) => `${monthCursor}-${String(i + 1).padStart(2, '0')}`);
    const selectedDayApts = appointments.filter((a) => a.appointmentDate === selectedDay);

    return (
      <div className="space-y-4">
        <div className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-bold flex items-center gap-2">
            <Calendar className="w-5 h-5 text-teal-600" /> الجدول الشهري — {ARABIC_MONTHS[mo - 1]} {yr}
          </h2>
          <input
            type="month"
            value={monthCursor}
            onChange={(e) => setMonthCursor(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold"
          />
        </div>

        <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-bold text-slate-500">
          {ARABIC_DAYS.map((d) => (
            <div key={d} className="py-1">{d}</div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1.5">
          {Array.from({ length: firstDow }).map((_, i) => (
            <div key={`pad-${i}`} />
          ))}
          {dayCells.map((date) => {
            const cnt = appointments.filter((a) => a.appointmentDate === date && a.status !== 'cancelled').length;
            const isHol = blocks.some((b) => b.kind === 'holiday' && b.dateFrom <= date && b.dateTo >= date);
            const active = selectedDay === date;
            return (
              <button
                key={date}
                type="button"
                onClick={() => setSelectedDay(date)}
                className={`p-2 rounded-xl border text-center min-h-[68px] flex flex-col items-center justify-between transition ${
                  active
                    ? 'border-teal-700 bg-teal-700 text-white'
                    : isHol
                    ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300'
                    : 'bg-white dark:bg-[#13222A] border-slate-200 dark:border-slate-800 hover:border-teal-400'
                }`}
              >
                <span className="text-xs font-extrabold">{Number(date.slice(8))}</span>
                {isHol ? (
                  <span className="text-[9px] font-bold">إجازة</span>
                ) : cnt > 0 ? (
                  <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold ${active ? 'bg-white/20' : 'bg-teal-100 text-teal-800 dark:bg-teal-900 dark:text-teal-200'}`}>
                    {cnt} حجز
                  </span>
                ) : (
                  <span className="text-[9px] opacity-40">متاح</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm">مواعيد يوم {selectedDay}</h3>
            <button
              type="button"
              onClick={() => onBookPrefill({ desiredDate: selectedDay })}
              className="px-3 py-1.5 rounded-xl bg-teal-700 text-white text-xs font-bold"
            >
              + حجز موعد
            </button>
          </div>
          {selectedDayApts.length === 0 ? (
            <p className="text-xs text-slate-500">لا توجد حجوزات مسجلة في هذا اليوم.</p>
          ) : (
            selectedDayApts.map((a) => (
              <div key={a.id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/50 flex flex-wrap justify-between gap-2 text-xs">
                <span className="font-bold">{a.customerName} — {a.providerName}</span>
                <span className="font-mono text-teal-700 dark:text-teal-300">{a.startTimeHms} ({STATUS_LABELS_AR[a.status]})</span>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  if (view === 'schedule-locks') {
    return (
      <div className="space-y-4">
        <div className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-4">
          <h2 className="font-bold flex items-center gap-2">
            <Lock className="w-5 h-5 text-teal-600" /> قفل الفترات والإجازات والساعات الاستثنائية
          </h2>
          {notice && <p className="text-xs font-bold text-emerald-700 bg-emerald-50 p-2.5 rounded-xl">{notice}</p>}
          {error && <p className="text-xs font-bold text-rose-700 bg-rose-50 p-2.5 rounded-xl">{error}</p>}

          {canManage ? (
            <form onSubmit={handleAddBlock} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <select value={blkKind} onChange={(e) => setBlkKind(e.target.value as BlockedPeriodKind)} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold">
                <option value="holiday">إجازة كاملة (إغلاق اليوم)</option>
                <option value="blocked_slot">قفل فترة زمنية محددة (HH:MM:SS)</option>
                <option value="exceptional_hours">ساعات عمل استثنائية</option>
              </select>
              <select value={blkScope} onChange={(e) => setBlkScope(e.target.value as 'facility' | 'provider')} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold">
                <option value="facility">المركز بالكامل</option>
                <option value="provider">طبيب محدد فقط</option>
              </select>
              {blkScope === 'provider' && (
                <select value={blkProvider} onChange={(e) => setBlkProvider(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold">
                  {allProviders.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              )}
              <input type="date" value={blkFrom} onChange={(e) => setBlkFrom(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
              <input type="date" value={blkTo} onChange={(e) => setBlkTo(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
              {blkKind !== 'holiday' && (
                <>
                  <input type="text" dir="ltr" value={blkStart} onChange={(e) => setBlkStart(e.target.value)} placeholder="11:00:00" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono text-left" />
                  <input type="text" dir="ltr" value={blkEnd} onChange={(e) => setBlkEnd(e.target.value)} placeholder="12:00:00" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono text-left" />
                </>
              )}
              <input type="text" value={blkReason} onChange={(e) => setBlkReason(e.target.value)} placeholder="السبب (مثال: إجازة رسمية / مؤتمر طبي)" className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
              <button type="submit" className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-bold">
                <Plus className="w-4 h-4" /> تطبيق القفل
              </button>
            </form>
          ) : (
            <p className="text-xs text-amber-700 font-bold">تسجيل الدخول كإدارة أو طبيب أو موظف مطلوب لإضافة أو إزالة أقفال الفترات.</p>
          )}
        </div>

        <div className="space-y-2">
          {blocks.map((b) => (
            <div key={b.id} className="p-3.5 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <p className="font-bold text-slate-900 dark:text-white">
                  {b.kind === 'holiday' ? 'إجازة كاملة' : b.kind === 'blocked_slot' ? 'فترة مقفولة' : 'ساعات استثنائية'} — {b.reason}
                </p>
                <p className="text-slate-500">
                  {b.dateFrom} ← {b.dateTo} {b.startTimeHms ? `• ${formatArabicTime12h(b.startTimeHms, true)} - ${formatArabicTime12h(b.endTimeHms || b.startTimeHms, true)}` : ''}
                </p>
              </div>
              {canManage && (
                <button type="button" onClick={() => void handleDeleteBlock(b.id)} className="px-3 py-1.5 rounded-xl border border-rose-300 text-rose-700 font-bold inline-flex items-center gap-1">
                  <Trash2 className="w-3.5 h-3.5" /> إلغاء القفل
                </button>
              )}
            </div>
          ))}
          {blocks.length === 0 && <p className="text-xs text-slate-500">لا توجد فترات مقفولة أو إجازات مسجلة حالياً.</p>}
        </div>
      </div>
    );
  }

  // Waitlist
  return (
    <div className="space-y-4">
      <div className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-4">
        <h2 className="font-bold flex items-center gap-2"><Clock className="w-5 h-5 text-teal-600" /> سجل الانتظار</h2>
        {notice && <p className="text-xs font-bold text-emerald-700 bg-emerald-50 p-2.5 rounded-xl">{notice}</p>}
        {error && <p className="text-xs font-bold text-rose-700 bg-rose-50 p-2.5 rounded-xl">{error}</p>}
        <form onSubmit={handleAddWaitlist} className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <input type="text" required value={wtlName} onChange={(e) => setWtlName(e.target.value)} placeholder="الاسم بالكامل" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
          <input type="tel" required dir="ltr" value={wtlPhone} onChange={(e) => setWtlPhone(e.target.value)} placeholder="01012345678" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-left" />
          <select value={wtlProvider} onChange={(e) => setWtlProvider(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs">
            {allProviders.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <input type="date" value={wtlDate} onChange={(e) => setWtlDate(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
          <input type="text" value={wtlNotes} onChange={(e) => setWtlNotes(e.target.value)} placeholder="ملاحظات / الوقت المفضل" className="sm:col-span-3 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
          <button type="submit" className="px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-bold">إضافة لسجل الانتظار</button>
        </form>
      </div>

      {canManage && (
        <div className="space-y-2">
          {waitlist.map((w) => (
            <div key={w.id} className="p-3.5 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <p className="font-bold">{w.customerName} <span className="font-mono text-slate-500" dir="ltr">({w.customerPhone})</span></p>
                <p className="text-slate-500">اليوم المطلوب: {w.desiredDate} • {w.notes}</p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onBookPrefill({ mode: w.mode, providerId: w.providerId, serviceId: w.serviceId, desiredDate: w.desiredDate, customerName: w.customerName, customerPhone: w.customerPhone })}
                  className="px-3 py-1.5 rounded-xl bg-teal-700 text-white font-bold"
                >
                  تحويل لحجز
                </button>
                <button
                  type="button"
                  onClick={() => void updateWaitlistStatus(w.id, 'cancelled').then(loadAll)}
                  className="px-3 py-1.5 rounded-xl border border-slate-300 font-bold"
                >
                  إلغاء
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
