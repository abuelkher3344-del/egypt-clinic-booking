import { useEffect, useState, type FormEvent } from 'react';
import { Calendar, Clock, MessageCircle, Search, Trash2, UserCheck } from 'lucide-react';
import { cancelMyAppointment, fetchMyAppointments, lookupAppointment } from '../lib/engine';
import { formatArabicTime12h, formatEgp } from '../lib/egypt';
import type { AppointmentPublic, AuthUser } from '../types';

interface MyBookingsViewProps {
  user: AuthUser | null;
  onOpenAuth: () => void;
  onChanged: () => void;
}

export function MyBookingsView({ user, onOpenAuth, onChanged }: MyBookingsViewProps) {
  const [bookings, setBookings] = useState<AppointmentPublic[]>([]);
  const [loading, setLoading] = useState(false);
  const [refCode, setRefCode] = useState('');
  const [phone, setPhone] = useState('');
  const [lookupResult, setLookupResult] = useState<AppointmentPublic | null>(null);
  const [error, setError] = useState('');

  async function loadMine() {
    if (!user) {
      setBookings([]);
      return;
    }
    setLoading(true);
    try {
      const list = await fetchMyAppointments();
      setBookings(list);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadMine();
  }, [user]);

  async function handleLookup(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLookupResult(null);
    try {
      const apt = await lookupAppointment(refCode, phone);
      setLookupResult(apt);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleCancel(id: string) {
    setError('');
    try {
      await cancelMyAppointment(id);
      await loadMine();
      if (lookupResult?.id === id) {
        setLookupResult({ ...lookupResult, status: 'cancelled' });
      }
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const statusBadge = (status: AppointmentPublic['status']) => {
    if (status === 'confirmed') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200">
          مؤكد ومحجوز
        </span>
      );
    }
    if (status === 'completed') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-200">
          تم الكشف
        </span>
      );
    }
    return (
      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200">
        ملغي
      </span>
    );
  };

  const renderCard = (apt: AppointmentPublic, allowCancel: boolean) => (
    <div
      key={apt.id}
      className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3"
    >
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div>
          <span className="text-xs font-mono font-bold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950 px-2.5 py-1 rounded-lg">
            {apt.referenceCode}
          </span>
          <h3 className="mt-2 font-bold text-slate-900 dark:text-white">{apt.providerName}</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {apt.serviceName}
            {apt.mode === 'vet' && apt.animalType ? ` • ${apt.animalType}` : ''}
          </p>
        </div>
        {statusBadge(apt.status)}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/60 p-3 rounded-xl">
        <div className="flex items-center gap-1.5">
          <Calendar className="w-4 h-4 text-teal-600" />
          <span>
            {apt.dayNameAr} {apt.appointmentDate}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <Clock className="w-4 h-4 text-teal-600" />
          <span>
            {formatArabicTime12h(apt.startTime)} ({apt.durationMinutes} د)
          </span>
        </div>
        <div className="font-bold text-teal-700 dark:text-teal-300">{formatEgp(apt.priceEgp)}</div>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <a
          href={apt.whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-[#25D366] text-white hover:bg-[#20bd5a] transition"
        >
          <MessageCircle className="w-4 h-4" />
          إرسال عبر واتساب
        </a>
        {allowCancel && apt.status === 'confirmed' && (
          <button
            type="button"
            onClick={() => handleCancel(apt.id)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition"
          >
            <Trash2 className="w-3.5 h-3.5" />
            إلغاء الموعد وفتح الساعة
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Lookup by Reference + Egyptian Phone */}
      <div className="p-5 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-700 shadow-sm">
        <h2 className="font-bold text-slate-900 dark:text-white flex items-center gap-2 mb-3">
          <Search className="w-5 h-5 text-teal-600" />
          الاستعلام السريع عن حجز برقم المرجع
        </h2>
        <form onSubmit={handleLookup} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            required
            dir="ltr"
            value={refCode}
            onChange={(e) => setRefCode(e.target.value)}
            placeholder="CLN-20261218-AB12"
            className="px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-left"
          />
          <input
            type="tel"
            required
            dir="ltr"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="01012345678"
            className="px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-left"
          />
          <button
            type="submit"
            className="px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-bold transition"
          >
            بحث عن الحجز
          </button>
        </form>
        {error && <p className="mt-3 text-xs font-semibold text-rose-600 dark:text-rose-400">{error}</p>}
        {lookupResult && <div className="mt-4">{renderCard(lookupResult, Boolean(user))}</div>}
      </div>

      {/* Logged-in Patient Bookings */}
      <div className="p-5 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-700 shadow-sm">
        <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
          <h2 className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-teal-600" />
            سجل مواعيد حسابي
          </h2>
          {!user && (
            <button
              type="button"
              onClick={onOpenAuth}
              className="px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-bold hover:bg-teal-800 transition"
            >
              تسجيل الدخول لعرض مواعيدك
            </button>
          )}
        </div>

        {loading && <p className="text-sm text-slate-500">جاري تحميل المواعيد...</p>}
        {!loading && user && bookings.length === 0 && (
          <p className="text-sm text-slate-500 dark:text-slate-400">لا توجد مواعيد مسجلة على حسابك حتى الآن.</p>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {bookings.map((b) => renderCard(b, true))}
        </div>
      </div>
    </div>
  );
}
