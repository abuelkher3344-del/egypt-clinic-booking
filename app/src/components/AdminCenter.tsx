import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  CheckCircle2,
  Download,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Server,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  UserCog,
  Users,
} from 'lucide-react';
import {
  APP_ID,
  DEMO_TENANT_ID,
  createTenantUser,
  deleteStaffMember,
  exportTenantBackup,
  fetchAdminAppointments,
  fetchAdminStats,
  fetchAuditLogs,
  fetchStaffMembers,
  fetchTenantUsers,
  getActiveTenantProfile,
  getClientApiAccessKey,
  getClientApiBaseUrl,
  importTenantBackup,
  isDemoEdition,
  listTenantProfiles,
  provisionClientTenant,
  resetDemoDataOnly,
  runCurrentIsolationCheck,
  saveStaffMember,
  setClientApiAccessKey,
  switchActiveTenant,
  testBackendConnection,
  updateAdminAppointmentStatus,
  updateClinicConfig,
  updateTenantApiBaseUrl,
  type EncryptedBackupEnvelope,
  type IsolationAuditReport,
} from '../lib/engine';
import { ARABIC_DAYS, EGYPT_GOVERNORATES, formatEgp } from '../lib/egypt';
import {
  ROLE_LABELS_AR,
  STATUS_LABELS_AR,
  type AdminStats,
  type AppointmentPublic,
  type AppointmentStatus,
  type AuditLogEntry,
  type AuthUser,
  type ClinicConfig,
  type ProviderItem,
  type StaffMember,
  type UserRole,
} from '../types';

interface AdminCenterProps {
  config: ClinicConfig;
  user: AuthUser | null;
  view: 'admin-overview' | 'admin-doctors' | 'admin-staff' | 'admin-accounts' | 'admin-audit' | 'admin-isolation';
  onConfigUpdated: (cfg: ClinicConfig) => void;
  onTenantSwitched: () => void;
  onOpenAuth: (view: 'login' | 'admin-setup') => void;
  onDataChanged: () => void;
}

export function AdminCenter({
  config,
  user,
  view,
  onConfigUpdated,
  onTenantSwitched,
  onOpenAuth,
  onDataChanged,
}: AdminCenterProps) {
  const [draft, setDraft] = useState<ClinicConfig>(() => structuredClone(config));
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [appointments, setAppointments] = useState<AppointmentPublic[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [accounts, setAccounts] = useState<AuthUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [isolationReport, setIsolationReport] = useState<IsolationAuditReport | null>(null);

  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Staff form
  const [stfName, setStfName] = useState('');
  const [stfTitle, setStfTitle] = useState('');
  const [stfDept, setStfDept] = useState('الاستقبال');
  const [stfShift, setStfShift] = useState<StaffMember['shift']>('morning');
  const [stfPhone, setStfPhone] = useState('');

  // Account form
  const [accName, setAccName] = useState('');
  const [accEmail, setAccEmail] = useState('');
  const [accPass, setAccPass] = useState('');
  const [accRole, setAccRole] = useState<UserRole>('staff');

  // Isolation & Backup state
  const [newTenantId, setNewTenantId] = useState('');
  const [newTenantName, setNewTenantName] = useState('');
  const [newTenantEdition, setNewTenantEdition] = useState<'client_offline' | 'client_online'>('client_offline');
  const [issuedKey, setIssuedKey] = useState('');
  const [switchTarget, setSwitchTarget] = useState('');
  const [switchKey, setSwitchKey] = useState('');
  const [backupPass, setBackupPass] = useState('');
  const [apiInput, setApiInput] = useState(getClientApiBaseUrl());
  const [apiKeyInput, setApiKeyInput] = useState(getClientApiAccessKey());

  const activeTenant = getActiveTenantProfile(APP_ID);
  const allTenants = listTenantProfiles(APP_ID);
  const isPrivileged = Boolean(user && ['super_admin', 'clinic_admin', 'page_supervisor'].includes(user.role));

  useEffect(() => {
    setDraft(structuredClone(config));
  }, [config]);

  async function loadViewData() {
    setError('');
    if (view === 'admin-isolation') {
      setIsolationReport(runCurrentIsolationCheck());
      return;
    }
    if (!isPrivileged) return;
    try {
      if (view === 'admin-overview') {
        const [st, apts] = await Promise.all([fetchAdminStats(), fetchAdminAppointments()]);
        setStats(st);
        setAppointments(apts);
      } else if (view === 'admin-staff') {
        setStaff(await fetchStaffMembers());
      } else if (view === 'admin-accounts') {
        setAccounts(await fetchTenantUsers());
      } else if (view === 'admin-audit') {
        setAuditLogs(await fetchAuditLogs());
      }
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    void loadViewData();
  }, [view, user]);

  // Allow Isolation Center even before login so buyers/evaluators can inspect & switch tenants cleanly
  if (!isPrivileged && view !== 'admin-isolation') {
    return (
      <div className="max-w-xl mx-auto p-6 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-700 text-center space-y-4">
        <ShieldAlert className="w-12 h-12 mx-auto text-teal-700 dark:text-teal-300" />
        <h2 className="text-lg font-extrabold">منطقة الإدارة والصلاحيات</h2>
        <p className="text-xs text-slate-600 dark:text-slate-300">
          يتطلب هذا القسم تسجيل الدخول بحساب مشرف التطبيق أو مدير المركز أو مشرف الصفحة داخل المساحة المعزولة الحالية ({activeTenant.tenantId}).
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" onClick={() => onOpenAuth('login')} className="px-5 py-2.5 rounded-xl bg-teal-700 text-white text-xs font-bold">
            تسجيل الدخول
          </button>
          {!isDemoEdition() && (
            <button type="button" onClick={() => onOpenAuth('admin-setup')} className="px-5 py-2.5 rounded-xl border border-teal-600 text-teal-700 text-xs font-bold">
              تهيئة مدير المركز
            </button>
          )}
        </div>
      </div>
    );
  }

  async function handleSaveConfig(e?: FormEvent) {
    if (e) e.preventDefault();
    setError('');
    setNotice('');
    try {
      const saved = await updateClinicConfig(draft);
      onConfigUpdated(saved);
      onDataChanged();
      setNotice('تم حفظ الإعدادات داخل مساحة هذا العميل فقط.');
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleAddDoctor(division: 'human' | 'vet') {
    const newDoc: ProviderItem = {
      id: `${division === 'vet' ? 'vet' : 'doc'}-${Date.now()}`,
      division,
      name: division === 'vet' ? 'د. طبيب بيطري جديد' : 'د. طبيب جديد',
      title: 'أخصائي',
      specialty: division === 'vet' ? 'طب الحيوانات الأليفة' : 'تخصص عام',
      subSpecialties: [],
      room: division === 'vet' ? 'غرفة فحص بيطري' : 'عيادة جديدة',
      degrees: 'بكالوريوس وماجستير',
      yearsExperience: 5,
      bio: 'ملف طبيب مستقل داخل المركز.',
      feeEgp: 300,
      followupFeeEgp: 150,
      feeOverrideEgp: null,
      rating: 5,
      reviewsCount: 0,
      photoUrl: '',
      phone: '',
      weeklySchedule: {
        0: { open: '10:00', close: '18:00' },
        1: { open: '10:00', close: '18:00' },
        2: { open: '10:00', close: '18:00' },
        3: { open: '10:00', close: '18:00' },
        4: { open: '10:00', close: '18:00' },
        5: { open: '10:00', close: '14:00', off: true },
        6: { open: '10:00', close: '18:00' },
      },
      acceptInstantBooking: true,
      active: true,
    };
    const next = structuredClone(draft);
    if (division === 'vet') next.vet.providers.push(newDoc);
    else next.human.providers.push(newDoc);
    setDraft(next);
  }

  async function handleProvisionTenant(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    setIssuedKey('');
    try {
      const res = await provisionClientTenant(APP_ID, {
        tenantId: newTenantId,
        displayName: newTenantName,
        edition: newTenantEdition,
      });
      setIssuedKey(res.rawAccessKey);
      setNewTenantId('');
      setNewTenantName('');
      setNotice(`تم إنشاء قاعدة بيانات مستقلة ومعزولة للعميل (${res.profile.tenantId}). احتفظ بمفتاح الوصول الآن!`);
      setIsolationReport(runCurrentIsolationCheck());
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleSwitchTenant(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await switchActiveTenant(APP_ID, switchTarget, switchKey);
      setSwitchKey('');
      setNotice('تم التبديل مع مسح فوري للجلسة والذاكرة المؤقتة.');
      onTenantSwitched();
      setIsolationReport(runCurrentIsolationCheck());
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleExportBackup() {
    setError('');
    setNotice('');
    try {
      const envelope = await exportTenantBackup(backupPass);
      const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `bayan-backup-${envelope.tenantId}-${new Date().toISOString().slice(0, 10)}.enc.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice('تم تصدير النسخة الاحتياطية المشفرة (AES-256-GCM + SHA-256) لهذا العميل فقط.');
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleImportBackup(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setNotice('');
    try {
      const text = await file.text();
      const envelope = JSON.parse(text) as EncryptedBackupEnvelope;
      const res = await importTenantBackup(envelope, backupPass);
      setNotice(`تم فك التشفير والاستعادة بنجاح داخل (${res.tenantId}).`);
      onTenantSwitched();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      e.target.value = '';
    }
  }

  async function handleResetDemo() {
    setError('');
    setNotice('');
    try {
      const removed = await resetDemoDataOnly();
      setNotice(`تم تصفير بيانات نسخة العرض التجريبية (Demo) فقط (${removed} مفتاحاً) دون المساس بأي عميل.`);
      onTenantSwitched();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleConnectApi() {
    setError('');
    setNotice('');
    try {
      const clean = apiInput.trim().replace(/\/+$/, '');
      if (clean) {
        const res = await testBackendConnection(clean, activeTenant.tenantId, apiKeyInput);
        setClientApiAccessKey(apiKeyInput);
        updateTenantApiBaseUrl(APP_ID, activeTenant.tenantId, clean);
        setNotice(`تم الاتصال بخادم بيان v${res.version} — العميل: ${res.tenantId}`);
      } else {
        setClientApiAccessKey('');
        updateTenantApiBaseUrl(APP_ID, activeTenant.tenantId, '');
        setNotice('تم التحويل إلى الوضع الأوفلاين المحلي المشفّر.');
      }
      onTenantSwitched();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="space-y-5">
      {notice && (
        <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 text-emerald-800 dark:text-emerald-200 text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {notice}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 text-rose-700 dark:text-rose-200 text-xs font-bold">
          {error}
        </div>
      )}

      {view === 'admin-overview' && (
        <div className="space-y-5">
          {stats && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800">
                <span className="text-xs text-slate-500">حجوزات اليوم</span>
                <p className="text-2xl font-extrabold text-teal-700 dark:text-teal-300">{stats.todayActive}</p>
              </div>
              <div className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800">
                <span className="text-xs text-slate-500">الحجوزات النشطة</span>
                <p className="text-2xl font-extrabold">{stats.totalActive}</p>
              </div>
              <div className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800">
                <span className="text-xs text-slate-500">إيراد اليوم (EGP)</span>
                <p className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-300">{formatEgp(stats.todayRevenueEgp)}</p>
              </div>
              <div className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800">
                <span className="text-xs text-slate-500">الموظفون / الانتظار</span>
                <p className="text-2xl font-extrabold">{stats.staffCount} / {stats.waitlistCount}</p>
              </div>
            </div>
          )}

          <form onSubmit={handleSaveConfig} className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex justify-between items-center flex-wrap gap-2">
              <h2 className="font-bold">إعدادات وهوية المركز الحالي</h2>
              <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-bold">
                <Save className="w-4 h-4" /> حفظ التعديلات
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input value={draft.facility.clinicName} onChange={(e) => setDraft({ ...draft, facility: { ...draft.facility, clinicName: e.target.value } })} placeholder="اسم المركز" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
              <input dir="ltr" value={draft.facility.whatsappNumber} onChange={(e) => setDraft({ ...draft, facility: { ...draft.facility, whatsappNumber: e.target.value } })} placeholder="01012345678" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-left" />
              <select value={draft.facility.governorate} onChange={(e) => setDraft({ ...draft, facility: { ...draft.facility, governorate: e.target.value } })} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs">
                {EGYPT_GOVERNORATES.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
              <input value={draft.facility.address} onChange={(e) => setDraft({ ...draft, facility: { ...draft.facility, address: e.target.value } })} placeholder="العنوان التفصيلي" className="sm:col-span-3 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ARABIC_DAYS.map((d, idx) => {
                const on = draft.schedule.workingDays.includes(idx);
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      const next = on ? draft.schedule.workingDays.filter((x) => x !== idx) : [...draft.schedule.workingDays, idx].sort();
                      setDraft({ ...draft, schedule: { ...draft.schedule, workingDays: next } });
                    }}
                    className={`px-3 py-1 rounded-xl text-xs font-bold border ${on ? 'bg-teal-700 text-white border-teal-700' : 'border-slate-200 dark:border-slate-700'}`}
                  >
                    {d}
                  </button>
                );
              })}
            </div>
          </form>

          <section className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-3">
            <h2 className="font-bold">جدول الحجوزات الحالية</h2>
            {appointments.length === 0 ? (
              <p className="text-xs text-slate-500">لا توجد حجوزات داخل هذا المركز بعد.</p>
            ) : (
              appointments.map((apt) => (
                <div key={apt.id} className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 flex flex-wrap justify-between items-center gap-2 text-xs">
                  <div>
                    <span className="font-mono font-bold text-teal-700">{apt.referenceCode}</span> • <strong>{apt.customerName}</strong> • {apt.providerName}
                    <p className="text-slate-500">{apt.appointmentDate} • <span className="font-mono">{apt.startTimeHms}</span> • {formatEgp(apt.priceEgp)}</p>
                  </div>
                  <select
                    value={apt.status}
                    onChange={(e) => void updateAdminAppointmentStatus(apt.id, e.target.value as AppointmentStatus).then(loadViewData)}
                    className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold"
                  >
                    {Object.entries(STATUS_LABELS_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </div>
              ))
            )}
          </section>
        </div>
      )}

      {view === 'admin-doctors' && (
        <div className="space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <h2 className="font-extrabold flex items-center gap-2"><UserCog className="w-5 h-5 text-teal-600" /> إدارة ملفات الأطباء المستقلة</h2>
            <div className="flex gap-2">
              <button type="button" onClick={() => void handleAddDoctor('human')} className="px-3 py-1.5 rounded-xl bg-teal-700 text-white text-xs font-bold inline-flex items-center gap-1"><Plus className="w-3.5 h-3.5" /> طبيب بشري</button>
              <button type="button" onClick={() => void handleAddDoctor('vet')} className="px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1"><Plus className="w-3.5 h-3.5" /> طبيب بيطري</button>
              <button type="button" onClick={() => void handleSaveConfig()} className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold inline-flex items-center gap-1"><Save className="w-3.5 h-3.5" /> حفظ الكل</button>
            </div>
          </div>

          {(['human', 'vet'] as const).map((div) => {
            const list = div === 'human' ? draft.human.providers : draft.vet.providers;
            return (
              <div key={div} className="space-y-2.5">
                <h3 className="font-bold text-sm">{div === 'human' ? 'الأطباء البشريون' : 'الأطباء البيطريون'} ({list.length})</h3>
                {list.map((p, idx) => (
                  <div key={p.id} className="p-4 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                    <input value={p.name} onChange={(e) => { const c = structuredClone(draft); (div === 'human' ? c.human.providers : c.vet.providers)[idx].name = e.target.value; setDraft(c); }} placeholder="اسم الطبيب" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900" />
                    <input value={p.specialty} onChange={(e) => { const c = structuredClone(draft); (div === 'human' ? c.human.providers : c.vet.providers)[idx].specialty = e.target.value; setDraft(c); }} placeholder="التخصص" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900" />
                    <input value={p.room} onChange={(e) => { const c = structuredClone(draft); (div === 'human' ? c.human.providers : c.vet.providers)[idx].room = e.target.value; setDraft(c); }} placeholder="الغرفة / العيادة" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900" />
                    <input value={p.degrees} onChange={(e) => { const c = structuredClone(draft); (div === 'human' ? c.human.providers : c.vet.providers)[idx].degrees = e.target.value; setDraft(c); }} placeholder="الشهادات والدرجة العلمية" className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900" />
                    <input type="number" value={p.feeOverrideEgp ?? p.feeEgp} onChange={(e) => { const c = structuredClone(draft); const t = (div === 'human' ? c.human.providers : c.vet.providers)[idx]; t.feeEgp = Number(e.target.value); t.feeOverrideEgp = Number(e.target.value); setDraft(c); }} placeholder="سعر الكشف" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900" />
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}

      {view === 'admin-staff' && (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await saveStaffMember({ fullName: stfName, jobTitle: stfTitle, department: stfDept, shift: stfShift, phone: stfPhone });
              setStfName(''); setStfTitle(''); setStfPhone('');
              setNotice('تم تسجيل الموظف بنجاح.');
              await loadViewData();
            }}
            className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-3"
          >
            <h2 className="font-bold flex items-center gap-2"><Users className="w-5 h-5 text-teal-600" /> تسجيل موظف جديد</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input required value={stfName} onChange={(e) => setStfName(e.target.value)} placeholder="الاسم الكامل" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
              <input required value={stfTitle} onChange={(e) => setStfTitle(e.target.value)} placeholder="المسمى الوظيفي" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
              <input value={stfDept} onChange={(e) => setStfDept(e.target.value)} placeholder="القسم" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
              <select value={stfShift} onChange={(e) => setStfShift(e.target.value as StaffMember['shift'])} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs">
                <option value="morning">صباحية</option>
                <option value="evening">مسائية</option>
                <option value="night">ليلية</option>
                <option value="rotating">متناوبة</option>
              </select>
              <input dir="ltr" value={stfPhone} onChange={(e) => setStfPhone(e.target.value)} placeholder="01012345678" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-left" />
              <button type="submit" className="px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-bold">حفظ الموظف</button>
            </div>
          </form>

          <div className="space-y-2">
            {staff.map((m) => (
              <div key={m.id} className="p-3.5 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 flex flex-wrap justify-between items-center gap-2 text-xs">
                <div>
                  <strong className="text-sm">{m.fullName}</strong> — {m.jobTitle} ({m.department})
                  <p className="text-slate-500">الوردية: {m.shiftHours} • {m.phone}</p>
                </div>
                <button type="button" onClick={() => void deleteStaffMember(m.id).then(loadViewData)} className="px-3 py-1.5 rounded-xl border border-rose-300 text-rose-700 font-bold inline-flex items-center gap-1">
                  <Trash2 className="w-3.5 h-3.5" /> حذف
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {view === 'admin-accounts' && (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await createTenantUser({ name: accName, email: accEmail, password: accPass, role: accRole });
                setAccName(''); setAccEmail(''); setAccPass('');
                setNotice('تم إنشاء الحساب وتحديد الصلاحية بنجاح.');
                await loadViewData();
              } catch (err) {
                setError((err as Error).message);
              }
            }}
            className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-3"
          >
            <h2 className="font-bold">إدارة الحسابات والصلاحيات (6 أدوار مستقلة)</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input required value={accName} onChange={(e) => setAccName(e.target.value)} placeholder="الاسم" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
              <input required type="email" dir="ltr" value={accEmail} onChange={(e) => setAccEmail(e.target.value)} placeholder="user@clinic.eg" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-left" />
              <input required type="password" dir="ltr" minLength={6} value={accPass} onChange={(e) => setAccPass(e.target.value)} placeholder="كلمة المرور" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-left" />
              <select value={accRole} onChange={(e) => setAccRole(e.target.value as UserRole)} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold">
                {(Object.keys(ROLE_LABELS_AR) as UserRole[]).map((r) => (
                  <option key={r} value={r}>{ROLE_LABELS_AR[r]}</option>
                ))}
              </select>
            </div>
            <button type="submit" className="px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-bold">إنشاء الحساب</button>
          </form>

          <div className="space-y-2">
            {accounts.map((u) => (
              <div key={u.id} className="p-3.5 rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 flex flex-wrap justify-between text-xs">
                <div><strong>{u.name}</strong> <span className="font-mono text-slate-500" dir="ltr">({u.email || u.phone})</span></div>
                <span className="px-2.5 py-0.5 rounded-full bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-200 font-bold">{ROLE_LABELS_AR[u.role]}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {view === 'admin-audit' && (
        <div className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex justify-between items-center">
            <h2 className="font-bold">سجل التدقيق الأمني (Audit Log) — معزول لكل عميل</h2>
            <button type="button" onClick={() => void loadViewData()} className="p-2 rounded-xl border"><RefreshCw className="w-4 h-4" /></button>
          </div>
          <div className="space-y-2 max-h-[520px] overflow-y-auto">
            {auditLogs.map((l) => (
              <div key={l.id} className={`p-3 rounded-xl border text-xs ${l.severity === 'security' ? 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900' : l.severity === 'warning' ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900' : 'bg-slate-50 dark:bg-slate-900/40 border-slate-200 dark:border-slate-800'}`}>
                <div className="flex justify-between gap-2 font-bold">
                  <span>{l.action} — {l.actorName} ({l.actorRole})</span>
                  <span className="font-mono text-[10px] text-slate-500">{l.createdAt.slice(0, 19).replace('T', ' ')}</span>
                </div>
                <p className="text-slate-600 dark:text-slate-300 mt-0.5">{l.summary}</p>
              </div>
            ))}
            {auditLogs.length === 0 && <p className="text-xs text-slate-500">لا توجد أحداث مسجلة بعد.</p>}
          </div>
        </div>
      )}

      {view === 'admin-isolation' && (
        <div className="space-y-5">
          {/* Active Tenant & Self Check */}
          <section className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-teal-200 dark:border-teal-800 space-y-4">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div>
                <h2 className="font-extrabold text-base flex items-center gap-2 text-teal-800 dark:text-teal-200">
                  <ShieldCheck className="w-5 h-5" /> مركز عزل البيانات وفصل الكود (core/tenant-isolation)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  المعزل النشط: <strong className="font-mono" dir="ltr">{activeTenant.tenantId}</strong> • {activeTenant.displayName}
                </p>
              </div>
              <button type="button" onClick={() => setIsolationReport(runCurrentIsolationCheck())} className="px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-bold">
                فحص العزل الآن
              </button>
            </div>

            {isolationReport && (
              <div className="space-y-2">
                <div className={`p-3 rounded-xl text-xs font-extrabold ${isolationReport.ok ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'}`}>
                  {isolationReport.ok ? '✓ تم التأكيد: صفر تسرب بيانات بين العملاء (Zero Cross-Tenant Leakage)' : 'تحذير: يوجد عدم تطابق يحتاج مراجعة!'}
                </div>
                {isolationReport.checks.map((c) => (
                  <div key={c.name} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 text-xs">
                    <p className="font-bold">{c.passed ? '✓' : '✕'} {c.name}</p>
                    <p className="text-slate-500 text-[11px]">{c.detail}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Provision New Isolated Client Tenant */}
          <form onSubmit={handleProvisionTenant} className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="font-bold text-sm flex items-center gap-2"><KeyRound className="w-4 h-4 text-teal-600" /> إنشاء مساحة عميل جديدة معزولة بالكامل</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input required dir="ltr" value={newTenantId} onChange={(e) => setNewTenantId(e.target.value)} placeholder="clinic-nile-eg" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-left font-mono" />
              <input required value={newTenantName} onChange={(e) => setNewTenantName(e.target.value)} placeholder="اسم المركز / العيادة" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
              <select value={newTenantEdition} onChange={(e) => setNewTenantEdition(e.target.value as 'client_offline' | 'client_online')} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold">
                <option value="client_offline">نسخة أوفلاين محلية مشفّرة</option>
                <option value="client_online">نسخة أونلاين مستقلة</option>
              </select>
            </div>
            <button type="submit" className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold">إنشاء وتوليد مفتاح وصول مستقل</button>
            {issuedKey && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs space-y-1">
                <p className="font-bold text-amber-900">مفتاح الوصول المستقل (يُعرض مرة واحدة فقط — احفظه للعميل):</p>
                <p className="font-mono font-extrabold text-sm text-amber-950 select-all" dir="ltr">{issuedKey}</p>
              </div>
            )}
          </form>

          {/* Switch Tenant */}
          <form onSubmit={handleSwitchTenant} className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="font-bold text-sm flex items-center gap-2"><Lock className="w-4 h-4 text-teal-600" /> التبديل بين المساحات المعزولة (يمسح الجلسة فوراً)</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <select value={switchTarget} onChange={(e) => setSwitchTarget(e.target.value)} required className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold">
                <option value="">اختر العميل / المساحة...</option>
                {allTenants.map((t) => <option key={t.tenantId} value={t.tenantId}>{t.displayName} ({t.tenantId})</option>)}
              </select>
              <input type="password" dir="ltr" value={switchKey} onChange={(e) => setSwitchKey(e.target.value)} placeholder="مفتاح الوصول (مطلوب لنسخ العملاء)" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-left font-mono" />
              <button type="submit" className="px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-bold">انتقال آمن</button>
            </div>
          </form>

          {/* Encrypted Backup & Demo Reset */}
          <div className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="font-bold text-sm">النسخ الاحتياطي المشفّر (AES-256-GCM + PBKDF2)</h3>
            <input type="password" dir="ltr" value={backupPass} onChange={(e) => setBackupPass(e.target.value)} placeholder="كلمة مرور التشفير (8 أحرف فأكثر)" className="w-full max-w-md px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-left" />
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void handleExportBackup()} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-bold">
                <Download className="w-4 h-4" /> تصدير نسخة مشفرة للعميل الحالي
              </button>
              <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-teal-600 text-teal-700 dark:text-teal-300 text-xs font-bold cursor-pointer">
                <Upload className="w-4 h-4" /> استيراد نسخة مشفرة
                <input type="file" accept=".json" onChange={handleImportBackup} className="hidden" />
              </label>
              {activeTenant.tenantId === DEMO_TENANT_ID && (
                <button type="button" onClick={() => void handleResetDemo()} className="px-4 py-2 rounded-xl border border-amber-400 text-amber-800 dark:text-amber-300 text-xs font-bold">
                  تصفير بيانات العرض (Demo فقط)
                </button>
              )}
            </div>
          </div>

          {/* Optional Online Server Connection */}
          <div className="p-5 rounded-3xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="font-bold text-sm flex items-center gap-2"><Server className="w-4 h-4 text-teal-600" /> ربط بخادم بيان الأونلاين (DB-per-Tenant API)</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input dir="ltr" value={apiInput} onChange={(e) => setApiInput(e.target.value)} placeholder="https://api.yourclinic.eg" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-left" />
              <input type="password" dir="ltr" value={apiKeyInput} onChange={(e) => setApiKeyInput(e.target.value)} placeholder="X-Tenant-Key" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-left" />
              <button type="button" onClick={() => void handleConnectApi()} className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold">ربط / فصل الخادم</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
