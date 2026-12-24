import { useEffect, useState, type FormEvent } from 'react';
import { Award, CalendarPlus, FileHeart, Home, Microscope, PawPrint, Scissors, Star, Syringe } from 'lucide-react';
import { createClinicalRecord, fetchClinicalRecords } from '../lib/engine';
import { formatEgp } from '../lib/egypt';
import type { AuthUser, BookingPrefill, ClinicConfig, ClinicalRecordItem } from '../types';

interface VetViewsProps {
  config: ClinicConfig;
  user: AuthUser | null;
  view:
    | 'vet-categories'
    | 'vet-doctors'
    | 'vet-vaccines'
    | 'vet-surgery'
    | 'vet-diagnostics'
    | 'vet-home-visits'
    | 'vet-pets';
  onBookPrefill: (prefill: BookingPrefill) => void;
}

export function VetDivisionViews({ config, user, view, onBookPrefill }: VetViewsProps) {
  const [records, setRecords] = useState<ClinicalRecordItem[]>([]);
  const [ownerName, setOwnerName] = useState('');
  const [phone, setPhone] = useState('');
  const [petName, setPetName] = useState('');
  const [animalType, setAnimalType] = useState(config.vet.animalTypes[0] || 'قطط');
  const [details, setDetails] = useState('');
  const [nextDate, setNextDate] = useState('');

  const canWrite = user && ['super_admin', 'clinic_admin', 'doctor', 'staff'].includes(user.role);
  const isPets = view === 'vet-pets';

  useEffect(() => {
    if (isPets && user) {
      void fetchClinicalRecords('pet_record').then(setRecords).catch(() => {});
    }
  }, [isPets, user]);

  async function handleSavePet(e: FormEvent) {
    e.preventDefault();
    await createClinicalRecord({
      recordType: 'pet_record',
      patientName: `${ownerName} — ${petName}`,
      phone,
      providerName: user?.name || 'الطبيب البيطري',
      payload: { ownerName, petName, animalType, details, nextDate },
    });
    setOwnerName('');
    setPhone('');
    setPetName('');
    setDetails('');
    setNextDate('');
    setRecords(await fetchClinicalRecords('pet_record'));
  }

  if (view === 'vet-categories') {
    return (
      <div className="space-y-4">
        <h2 className="text-lg font-extrabold flex items-center gap-2"><PawPrint className="w-5 h-5 text-emerald-600" /> تخصصات الحيوانات والرعاية البيطرية</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {config.vet.animalTypes.map((type) => (
            <div key={type} className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-emerald-200/60 dark:border-emerald-900 space-y-2">
              <div className="w-11 h-11 rounded-2xl bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 flex items-center justify-center">
                <PawPrint className="w-6 h-6" />
              </div>
              <h3 className="font-extrabold text-base">{type}</h3>
              <p className="text-xs text-slate-500">كشف، تطعيمات، تحاليل، جراحة ومتابعة دورية مخصصة لـ {type}.</p>
              <button
                type="button"
                onClick={() => onBookPrefill({ mode: 'vet', animalType: type })}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-bold"
              >
                <CalendarPlus className="w-3.5 h-3.5" /> حجز كشف {type}
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (view === 'vet-doctors') {
    return (
      <div className="space-y-4">
        <h2 className="text-lg font-extrabold">الأطباء البيطريون</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {config.vet.providers.map((doc) => (
            <div key={doc.id} className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="font-extrabold">{doc.name}</h3>
                  <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300">{doc.title} — {doc.specialty}</p>
                  <p className="text-[11px] text-slate-500">{doc.room}</p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-600"><Star className="w-3.5 h-3.5 fill-amber-500" /> {doc.rating}</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1"><Award className="w-4 h-4 text-emerald-600 shrink-0" /> {doc.degrees}</p>
              <div className="flex justify-between items-center pt-2 border-t border-slate-100 dark:border-slate-800">
                <strong className="text-emerald-700 dark:text-emerald-300 text-sm">{formatEgp(doc.feeOverrideEgp ?? doc.feeEgp)}</strong>
                <button
                  type="button"
                  onClick={() => onBookPrefill({ mode: 'vet', providerId: doc.id })}
                  className="px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-bold"
                >
                  حجز موعد بيطري
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (view === 'vet-vaccines' || view === 'vet-surgery' || view === 'vet-diagnostics' || view === 'vet-home-visits') {
    const map = {
      'vet-vaccines': { cat: 'vet_vaccine', title: 'التطعيمات والتحصينات البيطرية', Icon: Syringe },
      'vet-surgery': { cat: 'vet_surgery', title: 'الجراحة البيطرية والتعقيم', Icon: Scissors },
      'vet-diagnostics': { cat: 'vet_diagnostics', title: 'التحاليل والسونار البيطري', Icon: Microscope },
      'vet-home-visits': { cat: 'vet_home_visit', title: 'الزيارات المنزلية والمزارع البيطرية', Icon: Home },
    }[view];
    const items = config.vet.services.filter((s) => s.category === map.cat);
    const Icon = map.Icon;
    return (
      <div className="space-y-4">
        <h2 className="text-lg font-extrabold flex items-center gap-2"><Icon className="w-5 h-5 text-emerald-600" /> {map.title}</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items.map((srv) => (
            <div key={srv.id} className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex justify-between">
                <h3 className="font-bold">{srv.name}</h3>
                <strong className="text-emerald-700 dark:text-emerald-300">{formatEgp(srv.priceEgp)}</strong>
              </div>
              <p className="text-xs text-slate-500">{srv.description}</p>
              <button
                type="button"
                onClick={() => onBookPrefill({ mode: 'vet', serviceId: srv.id, isHomeVisit: view === 'vet-home-visits' })}
                className="px-4 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-bold"
              >
                احجز هذه الخدمة الآن
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-3">
        <h2 className="font-extrabold flex items-center gap-2"><FileHeart className="w-5 h-5 text-emerald-600" /> سجل المربي والحيوان والتطعيمات</h2>
        {canWrite ? (
          <form onSubmit={handleSavePet} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input required value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="اسم المربي / المالك" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
            <input dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="01012345678" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-left" />
            <input required value={petName} onChange={(e) => setPetName(e.target.value)} placeholder="اسم الحيوان / رقم الحصان" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
            <select value={animalType} onChange={(e) => setAnimalType(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs">
              {config.vet.animalTypes.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <textarea rows={2} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="التطعيمات السابقة والجرعات والملاحظات..." className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
            <input type="date" value={nextDate} onChange={(e) => setNextDate(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
            <button type="submit" className="py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold">حفظ سجل المربي والحيوان</button>
          </form>
        ) : (
          <p className="text-xs text-amber-700 font-bold">تسجيل الدخول كطبيب بيطري أو إدارة مطلوب لتعديل سجلات المربين والحيوانات.</p>
        )}
      </div>

      <div className="space-y-2">
        {records.map((r) => (
          <div key={r.id} className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 text-xs space-y-1">
            <p className="font-extrabold text-sm">{r.patientName} ({String(r.payload.animalType || '')})</p>
            <p className="text-slate-600 dark:text-slate-300">{String(r.payload.details || '')}</p>
            {Boolean(r.payload.nextDate) && <p className="text-emerald-700 font-bold">التطعيم القادم: {String(r.payload.nextDate)}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}
