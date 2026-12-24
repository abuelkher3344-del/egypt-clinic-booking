import { useEffect, useState, type FormEvent } from 'react';
import { Calendar, Clock, MessageCircle, Search, Trash2, UserCheck } from 'lucide-react';
import { cancelMyAppointment, fetchMyAppointments, lookupAppointment } from '../lib/engine';
import { formatEgp } from '../lib/egypt';
import { STATUS_LABELS_AR, type AppointmentPublic, type AuthUser } from '../types';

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
      setBookings(await fetchMyAppointments());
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
      setLookupResult(await lookupAppointment(refCode, phone));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleCancel(id: string) {
    setError('');
    try {
      await cancelMyAppointment(id);
      await loadMine();
      if (lookupResult?.id === id) setLookupResult({ ...lookupResult, status: 'cancelled' });
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const renderCard = (apt: AppointmentPublic, allowCancel: boolean) => (
    <div key={apt.id} className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-700 shadow-sm space-y-3">
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div>
          <span className="text-xs font-mono font-bold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950 px-2.5 py-1 rounded-lg">
            {apt.referenceCode}
          </span>
          <h3 className="mt-2 font-bold text-slate-900 dark:text-white">{apt.providerName}</h3>
          <p className="text-xs text-slate-500">
            {apt.serviceName} {apt.mode === 'vet' && apt.animalType ? `• ${apt.animalType}` : ''}
          </p>
        </div>
        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-200">
          {STATUS_LABELS_AR[apt.status]}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs bg-slate-50 dark:bg-slate-900/60 p-3 rounded-xl">
        <div className="flex items-center gap-1.5"><Calendar className="w-4 h-4 text-teal-600" /> {apt.dayNameAr} {apt.appointmentDate}</div>
        <div className="flex items-center gap-1.5 font-mono" dir="ltr"><Clock className="w-4 h-4 text-teal-600" /> {apt.startTimeHms}</div>
        <div className="font-bold text-teal-700 dark:text-teal-300">{formatEgp(apt.priceEgp)}</div>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <a
          href={apt.whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-[#25D366] text-white"
        >
          <MessageCircle className="w-4 h-4" /> واتساب
        </a>
        {allowCancel && (apt.status === 'confirmed' || apt.status === 'pending') && (
          <button
            type="button"
            onClick={() => void handleCancel(apt.id)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border border-rose-300 text-rose-700 hover:bg-rose-50"
          >
            <Trash2 className="w-3.5 h-3.5" /> إلغاء وفتح التوقيت
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-3">
        <h2 className="font-bold flex items-center gap-2"><Search className="w-5 h-5 text-teal-600" /> الاستعلام السريع عن حجز برقم المرجع</h2>
        <form onSubmit={handleLookup} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input required dir="ltr" value={refCode} onChange={(e) => setRefCode(e.target.value)} placeholder="BYN-20261224-AB12" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-left" />
          <input required dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="01012345678" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-left" />
          <button type="submit" className="px-4 py-2 rounded-xl bg-teal-700 text-white text-sm font-bold">بحث</button>
        </form>
        {error && <p className="text-xs font-bold text-rose-600">{error}</p>}
        {lookupResult && renderCard(lookupResult, Boolean(user))}
      </div>

      <div className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="font-bold flex items-center gap-2"><UserCheck className="w-5 h-5 text-teal-600" /> سجل مواعيد حسابي (داخل المركز الحالي فقط)</h2>
          {!user && (
            <button type="button" onClick={onOpenAuth} className="px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-bold">
              تسجيل الدخول
            </button>
          )}
        </div>
        {loading && <p className="text-xs text-slate-500">جاري التحميل...</p>}
        {!loading && user && bookings.length === 0 && <p className="text-xs text-slate-500">لا توجد حجوزات مسجلة على حسابك.</p>}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">{bookings.map((b) => renderCard(b, true))}</div>
      </div>
    </div>
  );
}
