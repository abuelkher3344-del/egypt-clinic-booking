import { useEffect, useState, type FormEvent } from 'react';
import { Lock, Phone, ShieldCheck, UserPlus, X } from 'lucide-react';
import {
  demoQuickLogin,
  getActiveTenantProfile,
  getClientApiBaseUrl,
  hasLocalAdminConfigured,
  isDemoEdition,
  loginUser,
  registerPatient,
  setupLocalAdmin,
} from '../lib/engine';
import { ROLE_LABELS_AR, type AuthUser, type UserRole } from '../types';

interface AuthModalProps {
  isOpen: boolean;
  initialView?: 'login' | 'register' | 'admin-setup';
  onClose: () => void;
  onSuccess: (user: AuthUser) => void;
}

const DEMO_ROLES: UserRole[] = [
  'super_admin',
  'page_supervisor',
  'clinic_admin',
  'doctor',
  'staff',
  'patient',
];

export function AuthModal({ isOpen, initialView = 'login', onClose, onSuccess }: AuthModalProps) {
  const isRemote = Boolean(getClientApiBaseUrl());
  const isDemo = isDemoEdition();
  const activeTenant = getActiveTenantProfile('egypt-clinic-booking');
  const localAdminReady = hasLocalAdminConfigured();

  const [view, setView] = useState<'login' | 'register' | 'admin-setup'>(initialView);
  const [name, setName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setView(initialView === 'admin-setup' && !isRemote && !localAdminReady ? 'admin-setup' : initialView);
      setError('');
    }
  }, [isOpen, initialView, isRemote, localAdminReady]);

  if (!isOpen) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (view === 'login') {
        const res = await loginUser({ identifier, password });
        onSuccess(res.user);
        onClose();
      } else if (view === 'register') {
        const res = await registerPatient({ name, phone, email: email || undefined, password });
        onSuccess(res.user);
        onClose();
      } else {
        const res = await setupLocalAdmin({
          name: name || 'مدير المركز',
          email: email || 'admin@clinic.eg',
          password,
        });
        onSuccess(res.user);
        onClose();
      }
    } catch (err) {
      setError((err as Error).message || 'حدث خطأ غير متوقع');
    } finally {
      setLoading(false);
    }
  }

  async function handleDemoRole(role: UserRole) {
    setError('');
    setLoading(true);
    try {
      const res = await demoQuickLogin(role);
      onSuccess(res.user);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-teal-600 dark:text-teal-400" />
              <h2 className="font-bold text-slate-900 dark:text-white text-sm sm:text-base">
                {view === 'login' && 'تسجيل الدخول الآمن'}
                {view === 'register' && 'إنشاء حساب مراجع / مالك حيوان'}
                {view === 'admin-setup' && 'تهيئة مدير المركز المعزول'}
              </h2>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5 font-mono" dir="ltr">
              Tenant: {activeTenant.tenantId} ({activeTenant.edition})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="grid grid-cols-2 gap-2 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => {
                setView('login');
                setError('');
              }}
              className={`py-2 rounded-lg text-xs font-bold transition ${
                view === 'login' ? 'bg-white dark:bg-teal-700 text-teal-800 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              تسجيل الدخول
            </button>
            <button
              type="button"
              onClick={() => {
                setView('register');
                setError('');
              }}
              className={`py-2 rounded-lg text-xs font-bold transition ${
                view === 'register' ? 'bg-white dark:bg-teal-700 text-teal-800 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              حساب مراجع جديد
            </button>
          </div>

          {!isRemote && !localAdminReady && !isDemo && view !== 'admin-setup' && (
            <button
              type="button"
              onClick={() => {
                setView('admin-setup');
                setError('');
              }}
              className="w-full text-center text-xs font-bold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 rounded-xl py-2.5"
            >
              مركز عميل جديد — أنشئ حساب مدير المركز الآن
            </button>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs font-semibold">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3">
            {(view === 'register' || view === 'admin-setup') && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  {view === 'admin-setup' ? 'اسم مدير المركز' : 'الاسم بالكامل'}
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                />
              </div>
            )}

            {view === 'login' && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  رقم الموبايل المصري أو البريد الإلكتروني
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute right-3 top-3" />
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="01012345678 / email@domain.eg"
                    className="w-full pr-9 pl-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-left"
                  />
                </div>
              </div>
            )}

            {view === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    رقم الموبايل المصري
                  </label>
                  <input
                    type="tel"
                    required
                    dir="ltr"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="01012345678"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    البريد الإلكتروني (اختياري)
                  </label>
                  <input
                    type="email"
                    dir="ltr"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-left"
                  />
                </div>
              </>
            )}

            {view === 'admin-setup' && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  البريد الإلكتروني للإدارة
                </label>
                <input
                  type="email"
                  required
                  dir="ltr"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@yourclinic.eg"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-left"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                كلمة المرور
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute right-3 top-3" />
                <input
                  type="password"
                  required
                  dir="ltr"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pr-9 pl-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-left"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-sm transition disabled:opacity-60 inline-flex items-center justify-center gap-2"
            >
              <UserPlus className="w-4 h-4" />
              {loading ? 'جاري التحقق...' : view === 'login' ? 'دخول' : view === 'register' ? 'إنشاء الحساب' : 'حفظ وتفعيل'}
            </button>
          </form>

          {/* HARD GUARD: Demo quick-login buttons appear ONLY inside demo_portal edition */}
          {isDemo && !isRemote && (
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <p className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                دخول تجريبي سريع (معزول لنسخة العرض Demo فقط — لا يظهر في نسخ العملاء):
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                {DEMO_ROLES.map((role) => (
                  <button
                    key={role}
                    type="button"
                    disabled={loading}
                    onClick={() => void handleDemoRole(role)}
                    className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 hover:border-teal-500 text-[11px] font-bold text-slate-700 dark:text-slate-200 transition"
                  >
                    {ROLE_LABELS_AR[role]}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
