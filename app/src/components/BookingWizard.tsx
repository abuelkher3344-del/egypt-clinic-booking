import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Lock,
  MapPin,
  MessageCircle,
  PawPrint,
  Phone,
  Printer,
  RefreshCw,
  Stethoscope,
  User,
} from 'lucide-react';
import { createAppointment, fetchAvailability } from '../lib/engine';
import {
  addDays,
  formatArabicDate,
  formatArabicTime12h,
  formatEgp,
  getArabicDayName,
  getCairoNow,
  getDayOfWeek,
  isValidEgyptPhone,
} from '../lib/egypt';
import type {
  AppointmentPublic,
  AuthUser,
  ClinicConfig,
  ProviderItem,
  ServiceItem,
  TimeSlotItem,
} from '../types';

interface BookingWizardProps {
  config: ClinicConfig;
  user: AuthUser | null;
  refreshTrigger: number;
  onBooked: () => void;
}

export function BookingWizard({ config, user, refreshTrigger, onBooked }: BookingWizardProps) {
  const mode = config.facility.mode;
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

  const [selectedServiceId, setSelectedServiceId] = useState<string>(services[0]?.id || '');
  const [selectedProviderId, setSelectedProviderId] = useState<string>(providers[0]?.id || '');
  const [selectedDate, setSelectedDate] = useState<string>(firstWorkingDate);
  const [selectedTime, setSelectedTime] = useState<string>('');
  const [animalType, setAnimalType] = useState<string>(config.vet.animalTypes[0] || 'قطط');
  const [petName, setPetName] = useState<string>('');
  const [customerName, setCustomerName] = useState<string>(user?.name || '');
  const [customerPhone, setCustomerPhone] = useState<string>(user?.phone || '');
  const [notes, setNotes] = useState<string>('');

  const [slots, setSlots] = useState<TimeSlotItem[]>([]);
  const [isWorkingDay, setIsWorkingDay] = useState<boolean>(true);
  const [loadingSlots, setLoadingSlots] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [confirmed, setConfirmed] = useState<AppointmentPublic | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  useEffect(() => {
    if (!services.some((s) => s.id === selectedServiceId)) {
      setSelectedServiceId(services[0]?.id || '');
    }
  }, [services, selectedServiceId]);

  useEffect(() => {
    if (!providers.some((p) => p.id === selectedProviderId)) {
      setSelectedProviderId(providers[0]?.id || '');
    }
  }, [providers, selectedProviderId]);

  useEffect(() => {
    if (user?.name && !customerName) setCustomerName(user.name);
    if (user?.phone && !customerPhone) setCustomerPhone(user.phone);
  }, [user]);

  async function loadSlots() {
    if (!selectedProviderId || !selectedDate) return;
    setLoadingSlots(true);
    setError('');
    try {
      const res = await fetchAvailability({
        date: selectedDate,
        providerId: selectedProviderId,
        serviceId: selectedServiceId,
        mode,
      });
      setSlots(res.slots);
      setIsWorkingDay(res.isWorkingDay);
      if (selectedTime) {
        const stillAvail = res.slots.some((s) => s.time === selectedTime && s.state === 'available');
        if (!stillAvail) setSelectedTime('');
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

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!selectedTime) {
      setError('يرجى اختيار ساعة متاحة من جدول المواعيد.');
      return;
    }
    if (!isValidEgyptPhone(customerPhone)) {
      setError('يرجى إدخال رقم هاتف مصري صحيح يبدأ بـ 010 أو 011 أو 012 أو 015.');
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
        customerName,
        customerPhone,
        notes,
        appointmentDate: selectedDate,
        startTime: selectedTime,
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
      <div className="max-w-2xl mx-auto p-6 sm:p-8 rounded-3xl bg-white dark:bg-[#13222A] border border-teal-200 dark:border-teal-800 shadow-lg space-y-6">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="w-16 h-16 rounded-full bg-emerald-100 dark:bg-emerald-900/50 flex items-center justify-center text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="w-10 h-10" />
          </div>
          <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">
            تم تأكيد وحجز الموعد بنجاح
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            تم إغلاق الساعة المختارة ومنع أي حجز متداخل تلقائياً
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
            onClick={() => copyRef(confirmed.referenceCode)}
            className="no-print inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-teal-200 dark:border-teal-700 text-xs font-bold text-teal-800 dark:text-teal-200 hover:bg-teal-100 transition"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
            {copied ? 'تم النسخ' : 'نسخ'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm bg-slate-50 dark:bg-slate-900/60 rounded-2xl p-4">
          <div>
            <span className="text-xs text-slate-500 block">اسم المراجع / المالك</span>
            <strong className="text-slate-900 dark:text-white">{confirmed.customerName}</strong>
          </div>
          <div>
            <span className="text-xs text-slate-500 block">رقم الهاتف المصري</span>
            <strong className="text-slate-900 dark:text-white" dir="ltr">
              {confirmed.customerPhone}
            </strong>
          </div>
          {confirmed.mode === 'vet' && confirmed.animalType && (
            <div>
              <span className="text-xs text-slate-500 block">نوع الحيوان</span>
              <strong className="text-slate-900 dark:text-white">
                {confirmed.animalType}
                {confirmed.petName ? ` (${confirmed.petName})` : ''}
              </strong>
            </div>
          )}
          <div>
            <span className="text-xs text-slate-500 block">الطبيب / المختص</span>
            <strong className="text-slate-900 dark:text-white">{confirmed.providerName}</strong>
          </div>
          <div>
            <span className="text-xs text-slate-500 block">نوع الزيارة / الخدمة</span>
            <strong className="text-slate-900 dark:text-white">
              {confirmed.serviceName} ({confirmed.durationMinutes} دقيقة)
            </strong>
          </div>
          <div>
            <span className="text-xs text-slate-500 block">اليوم والتاريخ</span>
            <strong className="text-slate-900 dark:text-white">
              {confirmed.dayNameAr} {confirmed.appointmentDate}
            </strong>
          </div>
          <div>
            <span className="text-xs text-slate-500 block">الساعة المحددة</span>
            <strong className="text-teal-700 dark:text-teal-300">
              {formatArabicTime12h(confirmed.startTime)} — {formatArabicTime12h(confirmed.endTime)}
            </strong>
          </div>
          <div>
            <span className="text-xs text-slate-500 block">الرسوم المقررة</span>
            <strong className="text-teal-800 dark:text-teal-200">{formatEgp(confirmed.priceEgp)}</strong>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <MapPin className="w-4 h-4 text-teal-600 shrink-0" />
          <span>{config.facility.address}</span>
        </div>

        <div className="no-print flex flex-wrap gap-3 pt-2">
          <a
            href={confirmed.whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-[#25D366] hover:bg-[#1ebe5c] text-white font-bold text-sm shadow-md transition"
          >
            <MessageCircle className="w-5 h-5" />
            تأكيد وإرسال التفاصيل عبر واتساب
          </a>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-2xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition"
          >
            <Printer className="w-4 h-4" />
            طباعة
          </button>
          <button
            type="button"
            onClick={() => setConfirmed(null)}
            className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-2xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-sm transition"
          >
            حجز موعد آخر
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Right Column: Selection Steps */}
      <form onSubmit={handleSubmit} className="lg:col-span-8 space-y-5">
        {/* Step 1: Service / Visit Type + Animal Type (if Vet) */}
        <section className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-base sm:text-lg text-slate-900 dark:text-white flex items-center gap-2">
              {isVet ? (
                <PawPrint className="w-5 h-5 text-emerald-600" />
              ) : (
                <Stethoscope className="w-5 h-5 text-teal-600" />
              )}
              {isVet ? '1. نوع الحيوان والخدمة البيطرية' : '1. نوع الزيارة والتخصص الطبي'}
            </h2>
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-teal-50 dark:bg-teal-950 text-teal-800 dark:text-teal-200">
              الأسعار بالجنيه المصري (EGP)
            </span>
          </div>

          {isVet && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-emerald-50/60 dark:bg-emerald-950/25 p-3.5 rounded-2xl border border-emerald-200/60 dark:border-emerald-900">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                  نوع الحيوان *
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {config.vet.animalTypes.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setAnimalType(t)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                        animalType === t
                          ? 'bg-emerald-700 text-white shadow-sm'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-emerald-200 dark:border-slate-700'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                  اسم الحيوان الأليف (اختياري)
                </label>
                <input
                  type="text"
                  value={petName}
                  onChange={(e) => setPetName(e.target.value)}
                  placeholder="مثال: لوزة / روكي"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>
          )}

          {/* Visit Types / Vet Services */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {services.map((srv) => {
              const selected = srv.id === selectedServiceId;
              return (
                <button
                  key={srv.id}
                  type="button"
                  onClick={() => setSelectedServiceId(srv.id)}
                  className={`text-right p-3.5 rounded-2xl border transition flex flex-col justify-between gap-2 ${
                    selected
                      ? 'border-teal-600 bg-teal-50/80 dark:bg-teal-950/50 ring-2 ring-teal-500/20'
                      : 'border-slate-200 dark:border-slate-700/80 hover:border-teal-400 bg-slate-50/50 dark:bg-slate-900/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-bold text-sm text-slate-900 dark:text-white">{srv.name}</span>
                    <span className="text-xs font-extrabold text-teal-700 dark:text-teal-300 whitespace-nowrap">
                      {formatEgp(srv.priceEgp)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">{srv.description}</p>
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-teal-600" />
                    مدة الجلسة: {srv.durationMinutes} دقيقة
                  </span>
                </button>
              );
            })}
          </div>

          {/* Providers / Doctors */}
          <div>
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-2">
              {isVet ? 'اختر الطبيب البيطري' : 'اختر الطبيب / التخصص'}
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {providers.map((prov) => {
                const selected = prov.id === selectedProviderId;
                return (
                  <button
                    key={prov.id}
                    type="button"
                    onClick={() => setSelectedProviderId(prov.id)}
                    className={`text-right p-3 rounded-2xl border transition ${
                      selected
                        ? 'border-teal-600 bg-teal-50/80 dark:bg-teal-950/50 ring-2 ring-teal-500/20'
                        : 'border-slate-200 dark:border-slate-700 hover:border-teal-400'
                    }`}
                  >
                    <p className="font-bold text-sm text-slate-900 dark:text-white">{prov.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{prov.specialty}</p>
                    <p className="text-[11px] text-teal-700 dark:text-teal-300 mt-1">{prov.room}</p>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Step 2: Date & Strict Anti-Overlap Time Slot Grid */}
        <section className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="font-bold text-base sm:text-lg text-slate-900 dark:text-white flex items-center gap-2">
              <Calendar className="w-5 h-5 text-teal-600" />
              2. اليوم والتاريخ والساعة الدقيقة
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
                className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold"
              />
              <button
                type="button"
                onClick={() => void loadSlots()}
                title="تحديث المواعيد المتاحة"
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`w-4 h-4 text-teal-600 ${loadingSlots ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* 14-day horizontal strip */}
          <div className="flex gap-2 overflow-x-auto pb-2">
            {calendarDays.map((d) => {
              const active = d.date === selectedDate;
              return (
                <button
                  key={d.date}
                  type="button"
                  disabled={!d.isWorking}
                  onClick={() => {
                    setSelectedDate(d.date);
                    setSelectedTime('');
                  }}
                  className={`shrink-0 min-w-[76px] px-3 py-2.5 rounded-2xl border text-center transition ${
                    !d.isWorking
                      ? 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900/50 text-slate-400 opacity-55 cursor-not-allowed'
                      : active
                      ? 'border-teal-600 bg-teal-700 text-white shadow-md'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 hover:border-teal-400'
                  }`}
                >
                  <span className="block text-[11px] font-semibold opacity-90">{d.dayName}</span>
                  <span className="block text-base font-extrabold mt-0.5">{d.dayNum}</span>
                  {!d.isWorking && <span className="block text-[10px]">إجازة</span>}
                </button>
              );
            })}
          </div>

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-4 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-teal-600" /> متاح للحجز
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500" /> محجوز ومغلق
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-slate-400" /> وقت منتهي / استراحة
            </span>
          </div>

          {!isWorkingDay ? (
            <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-sm font-semibold">
              هذا اليوم إجازة رسمية للعيادة. يرجى اختيار يوم عمل آخر.
            </div>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
              {slots.map((slot) => {
                const isAvail = slot.state === 'available';
                const isBooked = slot.state === 'booked';
                const isSelected = selectedTime === slot.time;

                return (
                  <button
                    key={slot.time}
                    type="button"
                    disabled={!isAvail}
                    onClick={() => setSelectedTime(slot.time)}
                    title={
                      isBooked
                        ? 'محجوز ومغلق تماماً'
                        : slot.state === 'past'
                        ? 'وقت منتهٍ'
                        : slot.state === 'break'
                        ? 'فترة استراحة'
                        : slot.state === 'insufficient_time'
                        ? 'المدة المتبقية لا تكفي'
                        : 'متاح للحجز'
                    }
                    className={`px-2 py-2.5 rounded-xl border text-xs font-bold transition flex flex-col items-center justify-center gap-0.5 ${
                      isSelected
                        ? 'border-teal-700 bg-teal-700 text-white shadow-md ring-2 ring-teal-500/30'
                        : isAvail
                        ? 'border-teal-200 dark:border-teal-800 bg-teal-50/40 dark:bg-teal-950/20 text-teal-900 dark:text-teal-100 hover:bg-teal-100 dark:hover:bg-teal-900/40'
                        : isBooked
                        ? 'border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 text-rose-500 dark:text-rose-400 cursor-not-allowed line-through'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900/50 text-slate-400 cursor-not-allowed opacity-60'
                    }`}
                  >
                    <span>{slot.labelAr}</span>
                    {isBooked && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] no-underline">
                        <Lock className="w-2.5 h-2.5" /> محجوز
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Step 3: Patient / Owner Details */}
        <section className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-4">
          <h2 className="font-bold text-base sm:text-lg text-slate-900 dark:text-white flex items-center gap-2">
            <User className="w-5 h-5 text-teal-600" />
            3. بيانات الحجز والتواصل (مصر)
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                {isVet ? 'اسم صاحب الحيوان *' : 'اسم المريض / المراجع بالكامل *'}
              </label>
              <input
                type="text"
                required
                minLength={3}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="مثال: محمود عبد الفتاح"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                رقم الموبايل المصري (010 / 011 / 012 / 015) *
              </label>
              <div className="relative">
                <Phone className="w-4 h-4 text-slate-400 absolute right-3 top-3" />
                <input
                  type="tel"
                  required
                  dir="ltr"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="01012345678"
                  className={`w-full pr-9 pl-3 py-2.5 rounded-xl border bg-slate-50 dark:bg-slate-900 text-sm text-left focus:outline-none focus:ring-2 ${
                    phoneValid
                      ? 'border-slate-200 dark:border-slate-700 focus:ring-teal-500'
                      : 'border-rose-400 focus:ring-rose-500'
                  }`}
                />
              </div>
              {!phoneValid && (
                <p className="text-[11px] text-rose-600 mt-1">
                  يجب إدخال رقم مصري صحيح من 11 رقماً يبدأ بـ 010 أو 011 أو 012 أو 015
                </p>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
              ملاحظات إضافية أو أعراض (اختياري — تُحفظ مشفرة)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={isVet ? 'أي ملاحظات عن حالة الحيوان أو التطعيمات السابقة...' : 'أي أعراض أو ملاحظات للطبيب...'}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          {error && (
            <div className="flex items-start gap-2 p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs font-bold">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !selectedTime || !isWorkingDay}
            className="w-full py-3.5 rounded-2xl bg-teal-700 hover:bg-teal-800 text-white font-extrabold text-sm sm:text-base shadow-md transition disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {submitting ? 'جاري تثبيت القفل وتأكيد الموعد...' : 'تأكيد وحجز الموعد الآن'}
          </button>
        </section>
      </form>

      {/* Left Column: Live Booking Summary & Clinic Card */}
      <aside className="lg:col-span-4 space-y-4 lg:sticky lg:top-24">
        <div className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-4">
          <h3 className="font-bold text-slate-900 dark:text-white border-b border-slate-100 dark:border-slate-800 pb-3">
            ملخص الموعد المختار
          </h3>

          <div className="space-y-2.5 text-sm">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">نظام التشغيل:</span>
              <span className="font-bold text-slate-900 dark:text-white">
                {isVet ? 'عيادة بيطرية' : 'عيادة / مستشفى بشري'}
              </span>
            </div>
            {isVet && (
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">نوع الحيوان:</span>
                <span className="font-bold text-slate-900 dark:text-white">{animalType}</span>
              </div>
            )}
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">الخدمة:</span>
              <span className="font-bold text-slate-900 dark:text-white">{activeService?.name || '—'}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">الطبيب:</span>
              <span className="font-bold text-slate-900 dark:text-white">{activeProvider?.name || '—'}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">اليوم والتاريخ:</span>
              <span className="font-bold text-slate-900 dark:text-white">{formatArabicDate(selectedDate)}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">الساعة:</span>
              <span className="font-extrabold text-teal-700 dark:text-teal-300">
                {selectedTime ? formatArabicTime12h(selectedTime) : 'اختر ساعة من الجدول'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">مدة الجلسة:</span>
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                {activeService?.durationMinutes || 15} دقيقة
              </span>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <span className="text-sm font-bold text-slate-700 dark:text-slate-200">الإجمالي المقرر</span>
            <span className="text-xl font-extrabold text-teal-700 dark:text-teal-300">
              {formatEgp(finalFeeEgp)}
            </span>
          </div>
        </div>

        <div className="p-5 rounded-3xl bg-teal-900 text-white space-y-3 shadow-sm">
          <div className="flex items-center gap-2 text-teal-200 text-xs font-bold">
            <Lock className="w-4 h-4" />
            <span>حماية صارمة ضد تداخل المواعيد</span>
          </div>
          <p className="text-xs leading-relaxed text-teal-50/90">
            أي موعد يتم تأكيده يُقفل فوراً باليوم والتاريخ والساعة والمدة الزمنية لمنع الحجز المكرر أو المتزامن نهائياً.
          </p>
          <div className="pt-2 border-t border-teal-800 text-xs space-y-1 text-teal-100">
            <div className="flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-teal-300 shrink-0" />
              <span>{config.facility.address}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <MessageCircle className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
              <span dir="ltr">WhatsApp: {config.facility.whatsappNumber}</span>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
