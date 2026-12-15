import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Activity,
  CheckCircle,
  MessageCircle,
  PawPrint,
  Plus,
  Save,
  Server,
  ShieldAlert,
  Stethoscope,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  fetchAdminAppointments,
  fetchAdminStats,
  getApiBaseUrl,
  hasLocalAdminConfigured,
  setApiBaseUrl,
  testBackendConnection,
  updateAdminAppointmentStatus,
  updateClinicConfig,
} from '../lib/engine';
import { ARABIC_DAYS, EGYPT_GOVERNORATES, formatArabicTime12h, formatEgp } from '../lib/egypt';
import type {
  AdminStats,
  AppointmentPublic,
  AppointmentStatus,
  AuthUser,
  BookingMode,
  ClinicConfig,
} from '../types';

interface AdminDashboardProps {
  config: ClinicConfig;
  user: AuthUser | null;
  onConfigUpdated: (cfg: ClinicConfig) => void;
  onOpenAuth: (view: 'login' | 'admin-setup') => void;
  onDataChanged: () => void;
}

export function AdminDashboard({
  config,
  user,
  onConfigUpdated,
  onOpenAuth,
  onDataChanged,
}: AdminDashboardProps) {
  const [draft, setDraft] = useState<ClinicConfig>(() => structuredClone(config));
  const [appointments, setAppointments] = useState<AppointmentPublic[]>([]);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [filterStatus, setFilterStatus] = useState<string>('');
  const [filterDate, setFilterDate] = useState<string>('');
  const [apiInput, setApiInput] = useState<string>(getApiBaseUrl());
  const [notice, setNotice] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);

  const isAdmin = user?.role === 'admin' || user?.role === 'staff';
  const isRemote = Boolean(getApiBaseUrl());
  const localAdminReady = hasLocalAdminConfigured();

  useEffect(() => {
    setDraft(structuredClone(config));
  }, [config]);

  async function loadAdminData() {
    if (!isAdmin) return;
    try {
      const [apts, st] = await Promise.all([
        fetchAdminAppointments({
          status: filterStatus || undefined,
          date: filterDate || undefined,
        }),
        fetchAdminStats(),
      ]);
      setAppointments(apts);
      setStats(st);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    void loadAdminData();
  }, [isAdmin, filterStatus, filterDate]);

  async function handleSaveConfig(e?: FormEvent) {
    if (e) e.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const saved = await updateClinicConfig(draft);
      onConfigUpdated(saved);
      onDataChanged();
      setNotice('تم حفظ الإعدادات وتحديث الواجهة فوراً.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function switchModeQuick(nextMode: BookingMode) {
    const nextCfg = structuredClone(draft);
    nextCfg.facility.mode = nextMode;
    setDraft(nextCfg);
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const saved = await updateClinicConfig(nextCfg);
      onConfigUpdated(saved);
      onDataChanged();
      setNotice(
        nextMode === 'vet'
          ? 'تم التحويل فوراً إلى وضع العيادة البيطرية.'
          : 'تم التحويل فوراً إلى وضع العيادة / المستشفى البشري.'
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function handleLogoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 400_000) {
      setError('يفضل أن يكون حجم الشعار أقل من 400 كيلوبايت.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      setDraft((prev) => ({
        ...prev,
        facility: { ...prev.facility, logoUrl: result },
      }));
    };
    reader.readAsDataURL(file);
  }

  async function handleStatusChange(id: string, status: AppointmentStatus) {
    setError('');
    try {
      await updateAdminAppointmentStatus(id, status);
      await loadAdminData();
      onDataChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleApplyApiUrl() {
    setError('');
    setNotice('');
    const clean = apiInput.trim().replace(/\/+$/, '');
    if (!clean) {
      setApiBaseUrl('');
      setNotice('تم التحويل إلى الوضع المستقل المحلي (بدون خادم خارجي).');
      onDataChanged();
      return;
    }
    try {
      await testBackendConnection(clean);
      setApiBaseUrl(clean);
      setNotice('تم الاتصال بالخادم بنجاح! يرجى تسجيل الدخول بحساب الإدارة من الخادم.');
      onDataChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (!isAdmin) {
    return (
      <div className="max-w-xl mx-auto p-6 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-700 shadow-sm text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-teal-50 dark:bg-teal-950 flex items-center justify-center text-teal-700 dark:text-teal-300">
          <ShieldAlert className="w-8 h-8" />
        </div>
        <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">لوحة إدارة العيادة والمواعيد</h2>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          هذه المنطقة مخصصة لإدارة المنشأة والطاقم الطبي لتعديل الاسم والشعار والأسعار بالجنيه المصري، والتبديل بين الوضع البشري والبيطري، وإدارة جدول الحجوزات.
        </p>

        <div className="flex flex-wrap justify-center gap-3 pt-2">
          {!isRemote && !localAdminReady ? (
            <button
              type="button"
              onClick={() => onOpenAuth('admin-setup')}
              className="px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-sm transition"
            >
              تفعيل حساب الإدارة المحلي الآن
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-sm transition"
            >
              تسجيل الدخول كمدير
            </button>
          )}
        </div>

        {/* Optional Server URL Box */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 text-right space-y-2">
          <label className="block text-xs font-bold text-slate-500">
            ربط بخادم Express + SQLite (اختياري — اتركه فارغاً للوضع المستقل)
          </label>
          <div className="flex gap-2">
            <input
              type="url"
              dir="ltr"
              value={apiInput}
              onChange={(e) => setApiInput(e.target.value)}
              placeholder="http://localhost:4100"
              className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-left"
            />
            <button
              type="button"
              onClick={handleApplyApiUrl}
              className="px-4 py-2 rounded-xl bg-slate-800 text-white text-xs font-bold hover:bg-slate-700"
            >
              ربط
            </button>
          </div>
          {notice && <p className="text-xs text-emerald-600 font-semibold">{notice}</p>}
          {error && <p className="text-xs text-rose-600 font-semibold">{error}</p>}
        </div>
      </div>
    );
  }

  const activeServices = draft.facility.mode === 'vet' ? draft.vet.services : draft.human.visitTypes;
  const activeProviders = draft.facility.mode === 'vet' ? draft.vet.providers : draft.human.providers;

  return (
    <div className="space-y-6">
      {/* Stats Row */}
      {stats && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800">
            <span className="text-xs text-slate-500">حجوزات اليوم ({stats.cairoDate})</span>
            <p className="text-2xl font-extrabold text-teal-700 dark:text-teal-300 mt-1">{stats.todayActive}</p>
          </div>
          <div className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800">
            <span className="text-xs text-slate-500">إجمالي الحجوزات النشطة</span>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">{stats.totalActive}</p>
          </div>
          <div className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800">
            <span className="text-xs text-slate-500">إيراد اليوم (EGP)</span>
            <p className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-300 mt-1">
              {formatEgp(stats.todayRevenueEgp)}
            </p>
          </div>
          <div className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800">
            <span className="text-xs text-slate-500">إجمالي الإيرادات</span>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
              {formatEgp(stats.totalRevenueEgp)}
            </p>
          </div>
        </div>
      )}

      {notice && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs font-bold flex items-center gap-2">
          <CheckCircle className="w-4 h-4" />
          {notice}
        </div>
      )}
      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs font-bold">
          {error}
        </div>
      )}

      {/* Quick Mode Switcher */}
      <section className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
        <h2 className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Activity className="w-5 h-5 text-teal-600" />
          تبديل وضع التشغيل الفوري
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => void switchModeQuick('human')}
            className={`p-4 rounded-2xl border text-right transition flex items-center gap-3 ${
              draft.facility.mode === 'human'
                ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 ring-2 ring-teal-500/20'
                : 'border-slate-200 dark:border-slate-700 hover:border-teal-400'
            }`}
          >
            <div className="p-3 rounded-xl bg-teal-600 text-white">
              <Stethoscope className="w-6 h-6" />
            </div>
            <div>
              <p className="font-extrabold text-sm text-slate-900 dark:text-white">
                وضع العيادة / المستشفى البشري
              </p>
              <p className="text-xs text-slate-500">كشف، استشارة، متابعة، إجراء طبي، وتخصصات الأطباء</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => void switchModeQuick('vet')}
            className={`p-4 rounded-2xl border text-right transition flex items-center gap-3 ${
              draft.facility.mode === 'vet'
                ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/60 ring-2 ring-emerald-500/20'
                : 'border-slate-200 dark:border-slate-700 hover:border-emerald-400'
            }`}
          >
            <div className="p-3 rounded-xl bg-emerald-600 text-white">
              <PawPrint className="w-6 h-6" />
            </div>
            <div>
              <p className="font-extrabold text-sm text-slate-900 dark:text-white">وضع العيادة البيطرية</p>
              <p className="text-xs text-slate-500">نوع الحيوان، الخدمات البيطرية، والأطباء البيطريون</p>
            </div>
          </button>
        </div>
      </section>

      {/* Facility Identity & Schedule Form */}
      <form
        onSubmit={handleSaveConfig}
        className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 shadow-sm space-y-5"
      >
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="font-bold text-slate-900 dark:text-white">تعديل هوية المنشأة، الشعار، الواتساب والأسعار</h2>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold transition shadow-sm"
          >
            <Save className="w-4 h-4" />
            {saving ? 'جاري الحفظ...' : 'حفظ جميع التعديلات'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          <div>
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">اسم العيادة / المستشفى</label>
            <input
              type="text"
              value={draft.facility.clinicName}
              onChange={(e) =>
                setDraft({ ...draft, facility: { ...draft.facility, clinicName: e.target.value } })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">الوصف المختصر</label>
            <input
              type="text"
              value={draft.facility.clinicSubtitle}
              onChange={(e) =>
                setDraft({ ...draft, facility: { ...draft.facility, clinicSubtitle: e.target.value } })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">رقم الواتساب المصري</label>
            <input
              type="tel"
              dir="ltr"
              value={draft.facility.whatsappNumber}
              onChange={(e) =>
                setDraft({ ...draft, facility: { ...draft.facility, whatsappNumber: e.target.value } })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-left"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">المحافظة</label>
            <select
              value={draft.facility.governorate}
              onChange={(e) =>
                setDraft({ ...draft, facility: { ...draft.facility, governorate: e.target.value } })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            >
              {EGYPT_GOVERNORATES.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">العنوان التفصيلي</label>
            <input
              type="text"
              value={draft.facility.address}
              onChange={(e) =>
                setDraft({ ...draft, facility: { ...draft.facility, address: e.target.value } })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
          </div>
        </div>

        {/* Logo Upload */}
        <div className="flex flex-wrap items-center gap-4 p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/50">
          <img
            src={draft.facility.logoUrl || './icons/icon-192.png'}
            alt="شعار العيادة"
            className="w-12 h-12 rounded-xl object-cover border border-slate-200 dark:border-slate-700"
          />
          <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold cursor-pointer hover:bg-slate-100">
            <Upload className="w-4 h-4 text-teal-600" />
            تغيير شعار المنشأة (صورة)
            <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
          </label>
        </div>

        {/* Working Days & Hours */}
        <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">أيام وساعات العمل الرسمية</h3>
          <div className="flex flex-wrap gap-2">
            {ARABIC_DAYS.map((day, idx) => {
              const active = draft.schedule.workingDays.includes(idx);
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => {
                    const nextDays = active
                      ? draft.schedule.workingDays.filter((d) => d !== idx)
                      : [...draft.schedule.workingDays, idx].sort((a, b) => a - b);
                    setDraft({ ...draft, schedule: { ...draft.schedule, workingDays: nextDays } });
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                    active
                      ? 'bg-teal-700 border-teal-700 text-white'
                      : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-500'
                  }`}
                >
                  {day}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs text-slate-500 mb-1">بداية العمل</label>
              <input
                type="time"
                value={draft.schedule.openTime}
                onChange={(e) =>
                  setDraft({ ...draft, schedule: { ...draft.schedule, openTime: e.target.value } })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">نهاية العمل</label>
              <input
                type="time"
                value={draft.schedule.closeTime}
                onChange={(e) =>
                  setDraft({ ...draft, schedule: { ...draft.schedule, closeTime: e.target.value } })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">بداية الاستراحة</label>
              <input
                type="time"
                value={draft.schedule.breakStart}
                onChange={(e) =>
                  setDraft({ ...draft, schedule: { ...draft.schedule, breakStart: e.target.value } })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">نهاية الاستراحة</label>
              <input
                type="time"
                value={draft.schedule.breakEnd}
                onChange={(e) =>
                  setDraft({ ...draft, schedule: { ...draft.schedule, breakEnd: e.target.value } })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              />
            </div>
          </div>
        </div>

        {/* Active Mode Services & Pricing (EGP) */}
        <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
              {draft.facility.mode === 'vet' ? 'الخدمات البيطرية والأسعار (EGP)' : 'أنواع الزيارات والأسعار (EGP)'}
            </h3>
            <button
              type="button"
              onClick={() => {
                const newSrv = {
                  id: `srv-${Date.now()}`,
                  name: 'خدمة جديدة',
                  description: 'وصف الخدمة الطبية',
                  durationMinutes: 20,
                  priceEgp: 250,
                  active: true,
                };
                if (draft.facility.mode === 'vet') {
                  setDraft({ ...draft, vet: { ...draft.vet, services: [...draft.vet.services, newSrv] } });
                } else {
                  setDraft({
                    ...draft,
                    human: { ...draft.human, visitTypes: [...draft.human.visitTypes, newSrv] },
                  });
                }
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-teal-50 dark:bg-teal-950 text-teal-800 dark:text-teal-200 text-xs font-bold"
            >
              <Plus className="w-3.5 h-3.5" /> إضافة خدمة
            </button>
          </div>

          <div className="space-y-2">
            {activeServices.map((srv, idx) => (
              <div
                key={srv.id}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60"
              >
                <input
                  type="text"
                  value={srv.name}
                  onChange={(e) => {
                    const copy = [...activeServices];
                    copy[idx] = { ...srv, name: e.target.value };
                    if (draft.facility.mode === 'vet') {
                      setDraft({ ...draft, vet: { ...draft.vet, services: copy } });
                    } else {
                      setDraft({ ...draft, human: { ...draft.human, visitTypes: copy } });
                    }
                  }}
                  className="sm:col-span-4 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
                <div className="sm:col-span-3 flex items-center gap-1">
                  <input
                    type="number"
                    min={0}
                    value={srv.priceEgp}
                    onChange={(e) => {
                      const copy = [...activeServices];
                      copy[idx] = { ...srv, priceEgp: Number(e.target.value) };
                      if (draft.facility.mode === 'vet') {
                        setDraft({ ...draft, vet: { ...draft.vet, services: copy } });
                      } else {
                        setDraft({ ...draft, human: { ...draft.human, visitTypes: copy } });
                      }
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  />
                  <span className="text-[11px] text-slate-500">ج.م</span>
                </div>
                <div className="sm:col-span-3 flex items-center gap-1">
                  <input
                    type="number"
                    min={5}
                    step={5}
                    value={srv.durationMinutes}
                    onChange={(e) => {
                      const copy = [...activeServices];
                      copy[idx] = { ...srv, durationMinutes: Number(e.target.value) };
                      if (draft.facility.mode === 'vet') {
                        setDraft({ ...draft, vet: { ...draft.vet, services: copy } });
                      } else {
                        setDraft({ ...draft, human: { ...draft.human, visitTypes: copy } });
                      }
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  />
                  <span className="text-[11px] text-slate-500">دقيقة</span>
                </div>
                <div className="sm:col-span-2 flex items-center justify-end gap-2">
                  <label className="text-[11px] flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={srv.active}
                      onChange={(e) => {
                        const copy = [...activeServices];
                        copy[idx] = { ...srv, active: e.target.checked };
                        if (draft.facility.mode === 'vet') {
                          setDraft({ ...draft, vet: { ...draft.vet, services: copy } });
                        } else {
                          setDraft({ ...draft, human: { ...draft.human, visitTypes: copy } });
                        }
                      }}
                    />
                    مفعل
                  </label>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Active Mode Providers */}
        <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">الأطباء والمختصون</h3>
            <button
              type="button"
              onClick={() => {
                const newProv = {
                  id: `prov-${Date.now()}`,
                  name: 'د. طبيب جديد',
                  specialty: 'تخصص عام',
                  room: 'عيادة 1',
                  feeOverrideEgp: null,
                  active: true,
                };
                if (draft.facility.mode === 'vet') {
                  setDraft({ ...draft, vet: { ...draft.vet, providers: [...draft.vet.providers, newProv] } });
                } else {
                  setDraft({
                    ...draft,
                    human: { ...draft.human, providers: [...draft.human.providers, newProv] },
                  });
                }
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-teal-50 dark:bg-teal-950 text-teal-800 dark:text-teal-200 text-xs font-bold"
            >
              <Plus className="w-3.5 h-3.5" /> إضافة طبيب
            </button>
          </div>
          <div className="space-y-2">
            {activeProviders.map((prov, idx) => (
              <div
                key={prov.id}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60"
              >
                <input
                  type="text"
                  value={prov.name}
                  onChange={(e) => {
                    const copy = [...activeProviders];
                    copy[idx] = { ...prov, name: e.target.value };
                    if (draft.facility.mode === 'vet') {
                      setDraft({ ...draft, vet: { ...draft.vet, providers: copy } });
                    } else {
                      setDraft({ ...draft, human: { ...draft.human, providers: copy } });
                    }
                  }}
                  className="sm:col-span-4 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
                <input
                  type="text"
                  value={prov.specialty}
                  onChange={(e) => {
                    const copy = [...activeProviders];
                    copy[idx] = { ...prov, specialty: e.target.value };
                    if (draft.facility.mode === 'vet') {
                      setDraft({ ...draft, vet: { ...draft.vet, providers: copy } });
                    } else {
                      setDraft({ ...draft, human: { ...draft.human, providers: copy } });
                    }
                  }}
                  className="sm:col-span-4 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
                <input
                  type="text"
                  value={prov.room}
                  onChange={(e) => {
                    const copy = [...activeProviders];
                    copy[idx] = { ...prov, room: e.target.value };
                    if (draft.facility.mode === 'vet') {
                      setDraft({ ...draft, vet: { ...draft.vet, providers: copy } });
                    } else {
                      setDraft({ ...draft, human: { ...draft.human, providers: copy } });
                    }
                  }}
                  className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
                <label className="sm:col-span-2 text-[11px] flex items-center justify-end gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prov.active}
                    onChange={(e) => {
                      const copy = [...activeProviders];
                      copy[idx] = { ...prov, active: e.target.checked };
                      if (draft.facility.mode === 'vet') {
                        setDraft({ ...draft, vet: { ...draft.vet, providers: copy } });
                      } else {
                        setDraft({ ...draft, human: { ...draft.human, providers: copy } });
                      }
                    }}
                  />
                  نشط
                </label>
              </div>
            ))}
          </div>
        </div>
      </form>

      {/* Appointments Schedule Management */}
      <section className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-bold text-slate-900 dark:text-white">جدول الحجوزات والمواعيد</h2>
          <div className="flex flex-wrap gap-2">
            <input
              type="date"
              value={filterDate}
              onChange={(e) => setFilterDate(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            />
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            >
              <option value="">كل الحالات</option>
              <option value="confirmed">مؤكد</option>
              <option value="completed">مكتمل</option>
              <option value="cancelled">ملغي</option>
            </select>
          </div>
        </div>

        {appointments.length === 0 ? (
          <p className="text-sm text-slate-500">لا توجد مواعيد مطابقة للفلتر الحالي.</p>
        ) : (
          <div className="space-y-2.5">
            {appointments.map((apt) => (
              <div
                key={apt.id}
                className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs font-bold text-teal-700 dark:text-teal-300">
                      {apt.referenceCode}
                    </span>
                    <span className="font-bold text-sm text-slate-900 dark:text-white">{apt.customerName}</span>
                    <span className="text-xs text-slate-500" dir="ltr">
                      {apt.customerPhone}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    {apt.dayNameAr} {apt.appointmentDate} • {formatArabicTime12h(apt.startTime)} • {apt.providerName} •{' '}
                    {apt.serviceName} ({formatEgp(apt.priceEgp)})
                    {apt.mode === 'vet' && apt.animalType ? ` • ${apt.animalType}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <a
                    href={apt.whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2 rounded-xl bg-[#25D366] text-white hover:bg-[#1ebe5c]"
                    title="واتساب"
                  >
                    <MessageCircle className="w-4 h-4" />
                  </a>
                  {apt.status === 'confirmed' && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleStatusChange(apt.id, 'completed')}
                        className="px-3 py-1.5 rounded-xl bg-teal-700 text-white text-xs font-bold hover:bg-teal-800"
                      >
                        تم الكشف
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleStatusChange(apt.id, 'cancelled')}
                        className="px-3 py-1.5 rounded-xl border border-rose-300 text-rose-700 dark:text-rose-300 text-xs font-bold hover:bg-rose-50 inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> إلغاء
                      </button>
                    </>
                  )}
                  {apt.status !== 'confirmed' && (
                    <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-slate-200 dark:bg-slate-800">
                      {apt.status === 'completed' ? 'مكتمل' : 'ملغي'}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Backend API Link */}
      <section className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-3">
        <Server className="w-5 h-5 text-teal-600 shrink-0" />
        <input
          type="url"
          dir="ltr"
          value={apiInput}
          onChange={(e) => setApiInput(e.target.value)}
          placeholder="رابط خادم API (اختياري: http://localhost:4100)"
          className="flex-1 min-w-[220px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-left"
        />
        <button
          type="button"
          onClick={handleApplyApiUrl}
          className="px-4 py-2 rounded-xl bg-slate-800 text-white text-xs font-bold hover:bg-slate-700"
        >
          تحديث الاتصال
        </button>
      </section>
    </div>
  );
}
