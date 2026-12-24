import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Home,
  Lock,
  Mail,
  MapPin,
  MessageCircle,
  PawPrint,
  Phone,
  Printer,
  RefreshCw,
  ShieldAlert,
  Stethoscope,
  User,
} from 'lucide-react';
import { createAppointment, fetchAvailability } from '../lib/engine';
import {
  addDays,
  formatArabicDate,
  formatEgp,
  getArabicDayName,
  getCairoNow,
  getDayOfWeek,
  isValidEgyptPhone,
} from '../lib/egypt';
import type {
  AppointmentPublic,
  AuthUser,
  BookingConfirmationMode,
  BookingMode,
  BookingPrefill,
  ClinicConfig,
  ProviderItem,
  ServiceItem,
  TimeSlotItem,
} from '../types';

interface BookingWizardProps {
  config: ClinicConfig;
  user: AuthUser | null;
  prefill?: BookingPrefill | null;
  refreshTrigger: number;
  onBooked: () => void;
}

export function BookingWizard({ config, user, prefill, refreshTrigger, onBooked }: BookingWizardProps) {
  const [mode, setMode] = useState<BookingMode>(prefill?.mode || config.facility.mode);
  const isVet = mode === 'vet';

  const services: ServiceItem[] = useMemo(
    () => (isVet ? config.vet.services : config.human.visitTypes).filter((s) => s.active),
    [config, isVet]
  );
  const providers: ProviderItem[] = useMemo(
    () => (isVet ? config.vet.providers : config.human.providers).filter((p) => p.active),
    [config, isVet]
  );

  const cairoNow = useMemo(() => getCairoNow(), []);
  const calendarDays = useMemo(() => {
    const list: Array<{ date: string; dayName: string; dayNum: string; isWorking: boolean }> = [];
    for (let i = 0; i < 14; i++) {
      const date = addDays(cairoNow.date, i);
      const dow = getDayOfWeek(date);
      list.push({
        date,
        dayName: i === 0 ? 'اليوم' : i === 1 ? 'غداً' : getArabicDayName(date),
        dayNum: date.slice(8),
        isWorking: config.schedule.workingDays.includes(dow),
      });
    }
    return list;
  }, [cairoNow.date, config.schedule.workingDays]);

  const firstWorkingDate = useMemo(
    () => calendarDays.find((d) => d.isWorking)?.date || cairoNow.date,
    [calendarDays, cairoNow.date]
  );

  const [selectedServiceId, setSelectedServiceId] = useState<string>(prefill?.serviceId || services[0]?.id || '');
  const [selectedProviderId, setSelectedProviderId] = useState<string>(prefill?.providerId || providers[0]?.id || '');
  const [selectedDate, setSelectedDate] = useState<string>(prefill?.desiredDate || firstWorkingDate);
  const [selectedTime, setSelectedTime] = useState<string>('');
  const [exactSeconds, setExactSeconds] = useState<string>('00');
  const [bookingType, setBookingType] = useState<BookingConfirmationMode>(config.schedule.defaultBookingType || 'instant');

  const [animalType, setAnimalType] = useState<string>(prefill?.animalType || config.vet.animalTypes[0] || 'قطط');
  const [petName, setPetName] = useState<string>('');
  const [petBreed, setPetBreed] = useState<string>('');
  const [petAge, setPetAge] = useState<string>('');
  const [petWeightKg, setPetWeightKg] = useState<string>('');
  const [isHomeVisit, setIsHomeVisit] = useState<boolean>(Boolean(prefill?.isHomeVisit));

  const [customerName, setCustomerName] = useState<string>(prefill?.customerName || user?.name || '');
  const [customerPhone, setCustomerPhone] = useState<string>(prefill?.customerPhone || user?.phone || '');
  const [customerWhatsapp, setCustomerWhatsapp] = useState<string>('');
  const [customerEmail, setCustomerEmail] = useState<string>(user?.email || '');
  const [emergencyContactName, setEmergencyContactName] = useState<string>('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState<string>('');
  const [customerAddress, setCustomerAddress] = useState<string>('');
  const [patientAge, setPatientAge] = useState<string>('');
  const [patientGender, setPatientGender] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  const [slots, setSlots] = useState<TimeSlotItem[]>([]);
  const [isWorkingDay, setIsWorkingDay] = useState<boolean>(true);
  const [holidayReason, setHolidayReason] = useState<string>('');
  const [loadingSlots, setLoadingSlots] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [confirmed, setConfirmed] = useState<AppointmentPublic | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  useEffect(() => {
    if (!prefill) return;
    if (prefill.mode) setMode(prefill.mode);
    if (prefill.serviceId) setSelectedServiceId(prefill.serviceId);
    if (prefill.providerId) setSelectedProviderId(prefill.providerId);
    if (prefill.animalType) setAnimalType(prefill.animalType);
    if (prefill.isHomeVisit !== undefined) setIsHomeVisit(prefill.isHomeVisit);
    if (prefill.desiredDate) setSelectedDate(prefill.desiredDate);
    if (prefill.customerName) setCustomerName(prefill.customerName);
    if (prefill.customerPhone) setCustomerPhone(prefill.customerPhone);
  }, [prefill]);

  useEffect(() => {
    if (!services.some((s) => s.id === selectedServiceId)) setSelectedServiceId(services[0]?.id || '');
  }, [services, selectedServiceId]);

  useEffect(() => {
    if (!providers.some((p) => p.id === selectedProviderId)) setSelectedProviderId(providers[0]?.id || '');
  }, [providers, selectedProviderId]);

  async function loadSlots() {
    if (!selectedProviderId || !selectedDate) {
      setSlots([]);
      return;
    }
    setLoadingSlots(true);
    setError('');
    try {
      const res = await fetchAvailability({ date: selectedDate, providerId: selectedProviderId, serviceId: selectedServiceId, mode });
      setSlots(res.slots);
      setIsWorkingDay(res.isWorkingDay);
      setHolidayReason(res.holidayReason || '');
      if (selectedTime && !res.slots.some((s) => s.time === selectedTime && s.state === 'available')) {
        setSelectedTime('');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingSlots(false);
    }
  }

  useEffect(() => {
    void loadSlots();
  }, [selectedDate, selectedProviderId, selectedServiceId, mode, refreshTrigger, config]);

  const activeService = services.find((s) => s.id === selectedServiceId) || services[0];
  const activeProvider = providers.find((p) => p.id === selectedProviderId) || providers[0];
  const finalFeeEgp =
    activeProvider?.feeOverrideEgp !== null && activeProvider?.feeOverrideEgp !== undefined
      ? activeProvider.feeOverrideEgp
      : activeService?.priceEgp || 0;
  const phoneValid = !customerPhone || isValidEgyptPhone(customerPhone);

  const selectedTimeHms = selectedTime ? `${selectedTime}:${exactSeconds.padStart(2, '0')}` : '';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!selectedTime) {
      setError('يرجى اختيار ساعة متاحة من الجدول.');
      return;
    }
    if (!isValidEgyptPhone(customerPhone)) {
      setError('يرجى إدخال رقم موبايل مصري صحيح (010 / 011 / 012 / 015).');
      return;
    }
    setSubmitting(true);
    try {
      const apt = await createAppointment({
        mode,
        providerId: selectedProviderId,
        serviceId: selectedServiceId,
        animalType: isVet ? animalType : undefined,
        petName: isVet ? petName : undefined,
        petBreed: isVet ? petBreed : undefined,
        petAge: isVet ? petAge : undefined,
        petWeightKg: isVet && petWeightKg ? Number(petWeightKg) : null,
        isHomeVisit: isVet && isHomeVisit,
        customerName,
        customerPhone,
        customerWhatsapp: customerWhatsapp || customerPhone,
        customerEmail,
        emergencyContactName,
        emergencyContactPhone,
        customerAddress,
        patientAge,
        patientGender,
        notes,
        appointmentDate: selectedDate,
        startTime: selectedTimeHms,
        bookingType,
      });
      setConfirmed(apt);
      setSelectedTime('');
      onBooked();
      await loadSlots();
    } catch (err) {
      setError((err as Error).message);
      await loadSlots();
    } finally {
      setSubmitting(false);
    }
  }

  async function copyRef(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  }

  if (confirmed) {
    return (
      <div className="max-w-2xl mx-auto p-6 sm:p-8 rounded-3xl bg-white dark:bg-[#13222A] border border-teal-200 dark:border-teal-800 shadow-lg space-y-5">
        <div className="text-center space-y-2">
          <div className="w-16 h-16 mx-auto rounded-full bg-emerald-100 dark:bg-emerald-900/50 flex items-center justify-center text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="w-10 h-10" />
          </div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
            {confirmed.status === 'confirmed' ? 'تم تأكيد وقفل الموعد بالثانية بنجاح' : 'تم تسجيل طلب الحجز (بانتظار التأكيد)'}
          </h2>
          <p className="text-xs text-slate-500">
            إيصال رسمي رقم <span className="font-mono font-bold">{confirmed.receiptCode}</span> • التوقيت مقفل ذرياً لمنع التعارض
          </p>
        </div>

        <div className="flex items-center justify-between bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 rounded-2xl px-4 py-3">
          <div>
            <p className="text-xs text-teal-800 dark:text-teal-300 font-semibold">الرقم المرجعي للحجز</p>
            <p className="text-lg font-mono font-extrabold text-teal-900 dark:text-white" dir="ltr">
              {confirmed.referenceCode}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void copyRef(confirmed.referenceCode)}
            className="no-print inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-teal-200 text-xs font-bold text-teal-800 dark:text-teal-200"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
            {copied ? 'تم النسخ' : 'نسخ'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm bg-slate-50 dark:bg-slate-900/60 rounded-2xl p-4">
          <div><span className="text-xs text-slate-500 block">الاسم</span><strong>{confirmed.customerName}</strong></div>
          <div><span className="text-xs text-slate-500 block">الموبايل</span><strong dir="ltr">{confirmed.customerPhone}</strong></div>
          <div><span className="text-xs text-slate-500 block">الطبيب / العيادة</span><strong>{confirmed.providerName} — {confirmed.providerRoom}</strong></div>
          <div><span className="text-xs text-slate-500 block">الخدمة</span><strong>{confirmed.serviceName} ({confirmed.durationMinutes} د)</strong></div>
          <div><span className="text-xs text-slate-500 block">اليوم والتاريخ</span><strong>{confirmed.dayNameAr} {confirmed.appointmentDate}</strong></div>
          <div>
            <span className="text-xs text-slate-500 block">القفل الذري الدقيق (س:د:ث)</span>
            <strong className="text-teal-700 dark:text-teal-300 font-mono" dir="ltr">
              {confirmed.startTimeHms} → {confirmed.endTimeHms}
            </strong>
          </div>
          {confirmed.mode === 'vet' && (
            <div>
              <span className="text-xs text-slate-500 block">الحيوان</span>
              <strong>{confirmed.animalType} {confirmed.petName ? `(${confirmed.petName})` : ''}</strong>
            </div>
          )}
          <div><span className="text-xs text-slate-500 block">التكلفة المقررة</span><strong className="text-emerald-700 dark:text-emerald-300">{formatEgp(confirmed.priceEgp)}</strong></div>
        </div>

        <div className="no-print flex flex-wrap gap-3">
          <a
            href={confirmed.whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-[#25D366] hover:bg-[#1ebe5c] text-white font-bold text-sm"
          >
            <MessageCircle className="w-5 h-5" />
            تأكيد عبر واتساب
          </a>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-4 py-3 rounded-2xl border border-slate-200 dark:border-slate-700 font-bold text-sm"
          >
            <Printer className="w-4 h-4" /> طباعة الإيصال
          </button>
          <button
            type="button"
            onClick={() => setConfirmed(null)}
            className="px-4 py-3 rounded-2xl bg-teal-700 text-white font-bold text-sm"
          >
            حجز جديد
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Division Switch */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex bg-white dark:bg-[#13222A] p-1 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <button
            type="button"
            onClick={() => setMode('human')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition ${
              !isVet ? 'bg-teal-700 text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Stethoscope className="w-4 h-4" /> العيادات والمستشفيات البشرية
          </button>
          <button
            type="button"
            onClick={() => setMode('vet')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition ${
              isVet ? 'bg-emerald-700 text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <PawPrint className="w-4 h-4" /> العيادات والمراكز البيطرية
          </button>
        </div>
        <div className="inline-flex items-center gap-1.5 text-xs font-bold text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 px-3 py-1.5 rounded-xl">
          <Lock className="w-3.5 h-3.5" /> قفل ذري لمنع التعارض (الطبيب + التاريخ + HH:MM:SS)
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <form onSubmit={handleSubmit} className="xl:col-span-8 space-y-5">
          {/* Step 1: Service & Doctor */}
          <section className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
            <h2 className="font-bold text-base text-slate-900 dark:text-white">
              1. {isVet ? 'نوع الحيوان والخدمة والطبيب البيطري' : 'الخدمة الطبية والطبيب المختص'}
            </h2>

            {isVet && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900">
                <div className="sm:col-span-2 flex flex-wrap gap-1.5">
                  {config.vet.animalTypes.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setAnimalType(t)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                        animalType === t ? 'bg-emerald-700 text-white' : 'bg-white dark:bg-slate-900 border border-emerald-200 dark:border-slate-700'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={petName}
                  onChange={(e) => setPetName(e.target.value)}
                  placeholder="اسم الحيوان (اختياري)"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <input
                  type="text"
                  value={petBreed}
                  onChange={(e) => setPetBreed(e.target.value)}
                  placeholder="السلالة / النوع الفرعي"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <input
                  type="text"
                  value={petAge}
                  onChange={(e) => setPetAge(e.target.value)}
                  placeholder="العمر (مثال: 8 شهور)"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={petWeightKg}
                    onChange={(e) => setPetWeightKg(e.target.value)}
                    placeholder="الوزن كجم"
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                  <label className="inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer whitespace-nowrap">
                    <input type="checkbox" checked={isHomeVisit} onChange={(e) => setIsHomeVisit(e.target.checked)} />
                    <Home className="w-3.5 h-3.5 text-emerald-700" /> زيارة منزلية
                  </label>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {services.map((srv) => (
                <button
                  key={srv.id}
                  type="button"
                  onClick={() => setSelectedServiceId(srv.id)}
                  className={`text-right p-3 rounded-2xl border transition ${
                    srv.id === selectedServiceId
                      ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/50 ring-2 ring-teal-500/20'
                      : 'border-slate-200 dark:border-slate-700 hover:border-teal-400'
                  }`}
                >
                  <div className="flex justify-between gap-2">
                    <span className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white">{srv.name}</span>
                    <span className="text-xs font-extrabold text-teal-700 dark:text-teal-300 whitespace-nowrap">
                      {formatEgp(srv.priceEgp)}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1 line-clamp-1">{srv.description}</p>
                  <span className="text-[10px] text-slate-500 inline-flex items-center gap-1 mt-1">
                    <Clock className="w-3 h-3" /> {srv.durationMinutes} دقيقة
                  </span>
                </button>
              ))}
            </div>

            {providers.length === 0 ? (
              <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs font-bold text-amber-800 dark:text-amber-200">
                لا يوجد أطباء مضافون حالياً في هذا القسم. يمكن لمدير المركز إضافة الأطباء من قائمة «الإدارة والموظفين».
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {providers.map((prov) => (
                  <button
                    key={prov.id}
                    type="button"
                    onClick={() => setSelectedProviderId(prov.id)}
                    className={`text-right p-3 rounded-2xl border transition ${
                      prov.id === selectedProviderId
                        ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/50 ring-2 ring-teal-500/20'
                        : 'border-slate-200 dark:border-slate-700 hover:border-teal-400'
                    }`}
                  >
                    <p className="font-bold text-sm text-slate-900 dark:text-white">{prov.name}</p>
                    <p className="text-[11px] text-slate-500">{prov.title} • {prov.specialty}</p>
                    <p className="text-[10px] text-teal-700 dark:text-teal-300 mt-1">{prov.room} • ★ {prov.rating}</p>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Step 2: Date & Atomic Second-Level Time Slots */}
          <section className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                <Calendar className="w-5 h-5 text-teal-600" />
                2. التاريخ والتوقيت المقفل بالثانية (HH:MM:SS)
              </h2>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  min={cairoNow.date}
                  value={selectedDate}
                  onChange={(e) => {
                    setSelectedDate(e.target.value);
                    setSelectedTime('');
                  }}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold"
                />
                <button type="button" onClick={() => void loadSlots()} className="p-2 rounded-xl border border-slate-200 dark:border-slate-700">
                  <RefreshCw className={`w-4 h-4 text-teal-600 ${loadingSlots ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <div className="flex gap-2 overflow-x-auto pb-1">
              {calendarDays.map((d) => (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => {
                    setSelectedDate(d.date);
                    setSelectedTime('');
                  }}
                  className={`shrink-0 min-w-[70px] px-2.5 py-2 rounded-2xl border text-center transition ${
                    d.date === selectedDate
                      ? 'border-teal-700 bg-teal-700 text-white shadow-sm'
                      : !d.isWorking
                      ? 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900/60 text-slate-400'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/30 hover:border-teal-400'
                  }`}
                >
                  <span className="block text-[10px] font-bold">{d.dayName}</span>
                  <span className="block text-sm font-extrabold">{d.dayNum}</span>
                </button>
              ))}
            </div>

            {!isWorkingDay ? (
              <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 text-amber-800 dark:text-amber-200 text-xs font-bold">
                {holidayReason || 'هذا اليوم إجازة أو خارج دوام الطبيب.'}
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
                {slots.map((slot) => {
                  const avail = slot.state === 'available';
                  const active = selectedTime === slot.time;
                  return (
                    <button
                      key={slot.timeHms}
                      type="button"
                      disabled={!avail}
                      onClick={() => setSelectedTime(slot.time)}
                      title={slot.reason || slot.state}
                      className={`px-2 py-2 rounded-xl border text-[11px] font-bold transition flex flex-col items-center ${
                        active
                          ? 'bg-teal-700 text-white border-teal-700 shadow-sm'
                          : avail
                          ? 'border-teal-200 dark:border-teal-800 bg-teal-50/40 dark:bg-teal-950/20 text-teal-900 dark:text-teal-100 hover:bg-teal-100'
                          : slot.state === 'booked' || slot.state === 'locked'
                          ? 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-rose-500 line-through cursor-not-allowed'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900/50 text-slate-400 cursor-not-allowed'
                      }`}
                    >
                      <span>{slot.labelAr}</span>
                      {slot.state === 'booked' && <span className="text-[9px] no-underline">محجوز</span>}
                      {slot.state === 'locked' && <span className="text-[9px] no-underline">مقفل</span>}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                  دقة الثانية عند القفل الذري (اختياري)
                </label>
                <select
                  value={exactSeconds}
                  onChange={(e) => setExactSeconds(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono"
                >
                  <option value="00">:00 (بداية الدقيقة)</option>
                  <option value="15">:15 ثانية</option>
                  <option value="30">:30 ثانية</option>
                  <option value="45">:45 ثانية</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                  نوع تأكيد الحجز
                </label>
                <select
                  value={bookingType}
                  onChange={(e) => setBookingType(e.target.value as BookingConfirmationMode)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold"
                >
                  <option value="instant">حجز فوري ومؤكد (قفل نهائي)</option>
                  <option value="pending_confirmation">طلب حجز (بانتظار تأكيد الاستقبال)</option>
                </select>
              </div>
            </div>
          </section>

          {/* Step 3: Extended Patient/Pet Contact Details */}
          <section className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
            <h2 className="font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
              <User className="w-5 h-5 text-teal-600" />
              3. بيانات المراجع / المربي وقنوات التواصل المحمية
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold mb-1">الاسم بالكامل *</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">رقم الموبايل المصري *</label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
                  <input
                    type="tel"
                    required
                    dir="ltr"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="01012345678"
                    className={`w-full pr-9 pl-3 py-2 rounded-xl border bg-slate-50 dark:bg-slate-900 text-sm text-left ${
                      phoneValid ? 'border-slate-200 dark:border-slate-700' : 'border-rose-400'
                    }`}
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">رقم واتساب (إن اختلف)</label>
                <input
                  type="tel"
                  dir="ltr"
                  value={customerWhatsapp}
                  onChange={(e) => setCustomerWhatsapp(e.target.value)}
                  placeholder="01012345678"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-left"
                />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">البريد الإلكتروني</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
                  <input
                    type="email"
                    dir="ltr"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    className="w-full pr-9 pl-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-left"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">اسم جهة الطوارئ</label>
                <input
                  type="text"
                  value={emergencyContactName}
                  onChange={(e) => setEmergencyContactName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">هاتف الطوارئ</label>
                <input
                  type="tel"
                  dir="ltr"
                  value={emergencyContactPhone}
                  onChange={(e) => setEmergencyContactPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-left"
                />
              </div>
              {!isVet && (
                <>
                  <input
                    type="text"
                    value={patientAge}
                    onChange={(e) => setPatientAge(e.target.value)}
                    placeholder="العمر (اختياري)"
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  />
                  <select
                    value={patientGender}
                    onChange={(e) => setPatientGender(e.target.value)}
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  >
                    <option value="">النوع (اختياري)</option>
                    <option value="ذكر">ذكر</option>
                    <option value="أنثى">أنثى</option>
                  </select>
                </>
              )}
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold mb-1">العنوان (ضروري للزيارات المنزلية)</label>
                <input
                  type="text"
                  value={customerAddress}
                  onChange={(e) => setCustomerAddress(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold mb-1 flex items-center gap-1">
                  <ShieldAlert className="w-3.5 h-3.5 text-teal-600" />
                  ملاحظات طبية / أعراض محمية (تُحفظ مشفرة AES-256-GCM)
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                />
              </div>
            </div>

            {error && (
              <div className="flex items-start gap-2 p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 text-rose-700 dark:text-rose-200 text-xs font-bold">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !selectedTime || !isWorkingDay || providers.length === 0}
              className="w-full py-3.5 rounded-2xl bg-teal-700 hover:bg-teal-800 text-white font-extrabold text-sm shadow-md transition disabled:opacity-50"
            >
              {submitting ? 'جاري تثبيت القفل الذري بالثانية...' : 'تأكيد وحجز الموعد الآن'}
            </button>
          </section>
        </form>

        {/* Summary Card */}
        <aside className="xl:col-span-4 space-y-4 xl:sticky xl:top-20">
          <div className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 shadow-sm space-y-3 text-sm">
            <h3 className="font-bold border-b border-slate-100 dark:border-slate-800 pb-2">ملخص الحجز والقفل الذري</h3>
            <div className="flex justify-between"><span className="text-slate-500">القسم:</span><strong>{isVet ? 'بيطري' : 'بشري'}</strong></div>
            <div className="flex justify-between"><span className="text-slate-500">الخدمة:</span><strong className="truncate max-w-[160px]">{activeService?.name || '—'}</strong></div>
            <div className="flex justify-between"><span className="text-slate-500">الطبيب:</span><strong>{activeProvider?.name || '—'}</strong></div>
            <div className="flex justify-between"><span className="text-slate-500">التاريخ:</span><strong>{formatArabicDate(selectedDate)}</strong></div>
            <div className="flex justify-between">
              <span className="text-slate-500">التوقيت المقفل:</span>
              <strong className="font-mono text-teal-700 dark:text-teal-300" dir="ltr">{selectedTimeHms || '—'}</strong>
            </div>
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-between items-center">
              <span className="font-bold">الإجمالي</span>
              <span className="text-xl font-extrabold text-teal-700 dark:text-teal-300">{formatEgp(finalFeeEgp)}</span>
            </div>
          </div>

          <div className="p-4 rounded-3xl bg-teal-900 text-white text-xs space-y-2">
            <p className="font-bold flex items-center gap-1.5 text-teal-200"><Lock className="w-4 h-4" /> ضمان عدم التعارض الصارم</p>
            <p className="leading-relaxed text-teal-50/90">
              يُنشئ النظام قفلاً ذرياً على مستوى <strong>الطبيب + التاريخ + الساعة + الدقيقة + الثانية</strong> مع منع تداخل الفترات المتغيرة المدة.
            </p>
            <div className="pt-2 border-t border-teal-800 flex items-center gap-1.5 text-teal-200">
              <MapPin className="w-3.5 h-3.5 shrink-0" />
              <span>{config.facility.address}</span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
