import { useState, type FormEvent } from 'react';
import { Lock, Phone, ShieldCheck, UserPlus, X } from 'lucide-react';
import {
  getApiBaseUrl,
  hasLocalAdminConfigured,
  loginUser,
  registerPatient,
  setupLocalAdmin,
} from '../lib/engine';
import type { AuthUser } from '../types';

interface AuthModalProps {
  isOpen: boolean;
  initialView?: 'login' | 'register' | 'admin-setup';
  onClose: () => void;
  onSuccess: (user: AuthUser) => void;
}

export function AuthModal({ isOpen, initialView = 'login', onClose, onSuccess }: AuthModalProps) {
  const isRemote = Boolean(getApiBaseUrl());
  const localAdminReady = hasLocalAdminConfigured();
  const [view, setView] = useState<'login' | 'register' | 'admin-setup'>(
    initialView === 'admin-setup' && !isRemote && !localAdminReady ? 'admin-setup' : initialView
  );

  const [name, setName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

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
          name: name || 'مدير العيادة',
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#13222A] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-teal-600 dark:text-teal-400" />
            <h2 className="font-bold text-slate-900 dark:text-white">
              {view === 'login' && 'تسجيل الدخول'}
              {view === 'register' && 'إنشاء حساب مراجع جديد'}
              {view === 'admin-setup' && 'تفعيل حساب الإدارة المحلي'}
            </h2>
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
          {/* Mode Tabs */}
          <div className="grid grid-cols-2 gap-2 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => {
                setView('login');
                setError('');
              }}
              className={`py-2 rounded-lg text-xs font-bold transition ${
                view === 'login'
                  ? 'bg-white dark:bg-teal-700 text-teal-800 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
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
                view === 'register'
                  ? 'bg-white dark:bg-teal-700 text-teal-800 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              حساب مراجع جديد
            </button>
          </div>

          {!isRemote && !localAdminReady && view !== 'admin-setup' && (
            <button
              type="button"
              onClick={() => {
                setView('admin-setup');
                setError('');
              }}
              className="w-full text-center text-xs font-semibold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 rounded-xl py-2 hover:bg-teal-100 transition"
            >
              أول مرة هنا؟ فعّل حساب الإدارة المحلي للمتصفح الآن
            </button>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs font-semibold">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {(view === 'register' || view === 'admin-setup') && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  {view === 'admin-setup' ? 'اسم المدير' : 'الاسم بالكامل'}
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={view === 'admin-setup' ? 'مدير العيادة' : 'مثال: محمد أحمد علي'}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
            )}

            {view === 'login' && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  رقم الهاتف المصري أو البريد الإلكتروني
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute right-3 top-3" />
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="01012345678 / admin@shifaclinic.eg"
                    className="w-full pr-9 pl-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-left focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
              </div>
            )}

            {view === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    رقم الهاتف المصري (010 / 011 / 012 / 015)
                  </label>
                  <input
                    type="tel"
                    required
                    dir="ltr"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="01012345678"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-left focus:outline-none focus:ring-2 focus:ring-teal-500"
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
                    placeholder="patient@example.com"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-left focus:outline-none focus:ring-2 focus:ring-teal-500"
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
                  placeholder="admin@clinic.eg"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-left focus:outline-none focus:ring-2 focus:ring-teal-500"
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
                  className="w-full pr-9 pl-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-left focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-sm transition disabled:opacity-60 inline-flex items-center justify-center gap-2"
            >
              <UserPlus className="w-4 h-4" />
              {loading
                ? 'جاري المعالجة...'
                : view === 'login'
                ? 'دخول'
                : view === 'register'
                ? 'إنشاء الحساب'
                : 'حفظ وتفعيل الإدارة'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
