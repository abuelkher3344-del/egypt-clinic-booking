import { useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  Award,
  Building2,
  CalendarPlus,
  Clock,
  FileHeart,
  FileText,
  FlaskConical,
  Pill,
  Printer,
  Scan,
  Star,
} from 'lucide-react';
import { createClinicalRecord, fetchClinicalRecords } from '../lib/engine';
import { ARABIC_DAYS, formatEgp } from '../lib/egypt';
import type {
  AuthUser,
  BookingPrefill,
  ClinicConfig,
  ClinicalRecordItem,
  ClinicalRecordType,
  ProviderItem,
} from '../types';

interface HumanViewsProps {
  config: ClinicConfig;
  user: AuthUser | null;
  view:
    | 'human-specialties'
    | 'human-doctors'
    | 'human-radiology'
    | 'human-lab'
    | 'human-procedures'
    | 'human-records'
    | 'human-prescriptions'
    | 'human-followups';
  onBookPrefill: (prefill: BookingPrefill) => void;
}

export function HumanDivisionViews({ config, user, view, onBookPrefill }: HumanViewsProps) {
  const [selectedDoctor, setSelectedDoctor] = useState<ProviderItem | null>(null);
  const [records, setRecords] = useState<ClinicalRecordItem[]>([]);
  const [patientName, setPatientName] = useState('');
  const [phone, setPhone] = useState('');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [nextDate, setNextDate] = useState('');
  const [notice, setNotice] = useState('');

  const canWrite = user && ['super_admin', 'clinic_admin', 'doctor', 'staff'].includes(user.role);
  const recordTypeMap: Record<string, ClinicalRecordType> = {
    'human-records': 'medical_record',
    'human-prescriptions': 'prescription',
    'human-followups': 'followup',
  };
  const currentRecordType = recordTypeMap[view];

  async function loadRecords() {
    if (!currentRecordType || !user) return;
    const list = await fetchClinicalRecords(currentRecordType).catch(() => []);
    setRecords(list);
  }

  useEffect(() => {
    void loadRecords();
  }, [view, user]);

  async function handleSaveRecord(e: FormEvent) {
    e.preventDefault();
    if (!currentRecordType) return;
    await createClinicalRecord({
      recordType: currentRecordType,
      patientName,
      phone,
      providerId: user?.providerId || config.human.providers[0]?.id || '',
      providerName: user?.name || 'الطبيب المختص',
      payload: { title, details, nextDate },
    });
    setPatientName('');
    setPhone('');
    setTitle('');
    setDetails('');
    setNextDate('');
    setNotice('تم حفظ السجل مشفّراً داخل مساحة العميل فقط.');
    await loadRecords();
  }

  if (view === 'human-specialties') {
    return (
      <div className="space-y-4">
        <h2 className="text-lg font-extrabold flex items-center gap-2">
          <Building2 className="w-5 h-5 text-sky-600" /> التخصصات الطبية البشرية
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {config.human.specialties.map((spec) => {
            const count = config.human.providers.filter((p) => p.specialty.includes(spec.split(' ')[0])).length;
            return (
              <div key={spec} className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-2">
                <h3 className="font-bold text-slate-900 dark:text-white">{spec}</h3>
                <p className="text-xs text-slate-500">{count} طبيب متاح في هذا التخصص</p>
                <button
                  type="button"
                  onClick={() => onBookPrefill({ mode: 'human' })}
                  className="text-xs font-bold text-teal-700 dark:text-teal-300 hover:underline"
                >
                  احجز كشف الآن ←
                </button>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (view === 'human-doctors') {
    return (
      <div className="space-y-4">
        <h2 className="text-lg font-extrabold">ملفات الأطباء المستقلة (القسم البشري)</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {config.human.providers.map((doc) => (
            <div key={doc.id} className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-14 h-14 rounded-2xl bg-teal-100 dark:bg-teal-950 text-teal-800 dark:text-teal-200 flex items-center justify-center font-extrabold text-lg overflow-hidden">
                    {doc.photoUrl ? <img src={doc.photoUrl} alt={doc.name} className="w-full h-full object-cover" /> : doc.name.slice(0, 2)}
                  </div>
                  <div>
                    <h3 className="font-extrabold text-slate-900 dark:text-white">{doc.name}</h3>
                    <p className="text-xs text-teal-700 dark:text-teal-300 font-bold">{doc.title} — {doc.specialty}</p>
                    <p className="text-[11px] text-slate-500">{doc.room}</p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-600 bg-amber-50 dark:bg-amber-950/40 px-2 py-1 rounded-lg">
                  <Star className="w-3.5 h-3.5 fill-amber-500" /> {doc.rating} ({doc.reviewsCount})
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                <Award className="w-4 h-4 text-sky-600 shrink-0" /> {doc.degrees} • خبرة {doc.yearsExperience} سنة
              </p>
              <p className="text-xs text-slate-500">{doc.bio}</p>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <span className="text-sm font-extrabold text-teal-700 dark:text-teal-300">{formatEgp(doc.feeOverrideEgp ?? doc.feeEgp)}</span>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setSelectedDoctor(doc)} className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold">
                    جدول الدوام
                  </button>
                  <button
                    type="button"
                    onClick={() => onBookPrefill({ mode: 'human', providerId: doc.id })}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-teal-700 text-white text-xs font-bold"
                  >
                    <CalendarPlus className="w-3.5 h-3.5" /> احجز مع الطبيب
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>

        {selectedDoctor && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" onClick={() => setSelectedDoctor(null)}>
            <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#13222A] p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
              <h3 className="font-extrabold">{selectedDoctor.name} — جدول الدوام الأسبوعي</h3>
              <div className="space-y-1.5 text-xs">
                {ARABIC_DAYS.map((day, idx) => {
                  const win = selectedDoctor.weeklySchedule?.[idx];
                  return (
                    <div key={day} className="flex justify-between p-2 rounded-lg bg-slate-50 dark:bg-slate-900">
                      <span className="font-bold">{day}</span>
                      <span>{!win || win.off ? 'إجازة' : `${win.open} - ${win.close}`}</span>
                    </div>
                  );
                })}
              </div>
              <button type="button" onClick={() => setSelectedDoctor(null)} className="w-full py-2 rounded-xl bg-teal-700 text-white text-xs font-bold">إغلاق</button>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (view === 'human-radiology' || view === 'human-lab' || view === 'human-procedures') {
    const cat = view === 'human-radiology' ? 'radiology' : view === 'human-lab' ? 'lab' : 'procedure';
    const items = config.human.visitTypes.filter((s) => s.category === cat);
    const titleText =
      cat === 'radiology' ? 'أقسام الأشعة التشخيصية' : cat === 'lab' ? 'أقسام التحاليل والمختبر' : 'العمليات والإجراءات الطبية';
    const Icon = cat === 'radiology' ? Scan : cat === 'lab' ? FlaskConical : Activity;
    return (
      <div className="space-y-4">
        <h2 className="text-lg font-extrabold flex items-center gap-2"><Icon className="w-5 h-5 text-teal-600" /> {titleText}</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items.map((srv) => (
            <div key={srv.id} className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex justify-between gap-2">
                <h3 className="font-bold">{srv.name}</h3>
                <span className="text-sm font-extrabold text-teal-700 dark:text-teal-300">{formatEgp(srv.priceEgp)}</span>
              </div>
              <p className="text-xs text-slate-500">{srv.description}</p>
              <div className="flex justify-between items-center pt-2">
                <span className="text-xs text-slate-500 inline-flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> {srv.durationMinutes} دقيقة</span>
                <button
                  type="button"
                  onClick={() => onBookPrefill({ mode: 'human', serviceId: srv.id })}
                  className="px-4 py-1.5 rounded-xl bg-teal-700 text-white text-xs font-bold"
                >
                  احجز الآن
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const label =
    view === 'human-records' ? 'الملف الطبي المحمي' : view === 'human-prescriptions' ? 'الروشتات الرقمية' : 'المتابعات الطبية';
  const Icon = view === 'human-records' ? FileHeart : view === 'human-prescriptions' ? Pill : FileText;

  return (
    <div className="space-y-4">
      <div className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex justify-between items-center">
          <h2 className="font-extrabold flex items-center gap-2"><Icon className="w-5 h-5 text-teal-600" /> {label}</h2>
          {view === 'human-prescriptions' && (
            <button type="button" onClick={() => window.print()} className="no-print inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border text-xs font-bold">
              <Printer className="w-3.5 h-3.5" /> طباعة الروشتة
            </button>
          )}
        </div>
        {notice && <p className="text-xs font-bold text-emerald-700 bg-emerald-50 p-2 rounded-xl">{notice}</p>}
        {!user ? (
          <p className="text-xs text-amber-700 font-bold">يرجى تسجيل الدخول لعرض أو إضافة السجلات المحمية.</p>
        ) : canWrite ? (
          <form onSubmit={handleSaveRecord} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input required value={patientName} onChange={(e) => setPatientName(e.target.value)} placeholder="اسم المريض" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
            <input dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="01012345678" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-left" />
            <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder={view === 'human-prescriptions' ? 'التشخيص الرئيسي' : 'عنوان السجل'} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
            <input type="date" value={nextDate} onChange={(e) => setNextDate(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
            <textarea required rows={3} value={details} onChange={(e) => setDetails(e.target.value)} placeholder={view === 'human-prescriptions' ? 'الأدوية والجرعات والتعليمات...' : 'تفاصيل الكشف والتوصيات...'} className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
            <button type="submit" className="sm:col-span-2 py-2.5 rounded-xl bg-teal-700 text-white text-xs font-bold">حفظ السجل المشفّر</button>
          </form>
        ) : null}
      </div>

      <div className="space-y-2.5">
        {records.map((r) => (
          <div key={r.id} className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-1">
            <div className="flex justify-between text-xs">
              <strong className="text-sm">{r.patientName} — {String(r.payload.title || '')}</strong>
              <span className="text-slate-500">{r.providerName}</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap">{String(r.payload.details || '')}</p>
            {Boolean(r.payload.nextDate) && <p className="text-[11px] font-bold text-teal-700">الموعد القادم: {String(r.payload.nextDate)}</p>}
          </div>
        ))}
        {user && records.length === 0 && <p className="text-xs text-slate-500">لا توجد سجلات محفوظة حالياً ضمن هذا المعزل.</p>}
      </div>
    </div>
  );
}
