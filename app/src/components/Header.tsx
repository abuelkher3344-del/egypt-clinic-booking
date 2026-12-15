import {
  CalendarCheck,
  Download,
  LogIn,
  LogOut,
  Moon,
  PawPrint,
  Settings,
  Stethoscope,
  Sun,
  UserCheck,
} from 'lucide-react';
import type { AuthUser, ClinicConfig } from '../types';

export type ActiveTab = 'book' | 'my-bookings' | 'admin';

interface HeaderProps {
  config: ClinicConfig;
  user: AuthUser | null;
  activeTab: ActiveTab;
  onChangeTab: (tab: ActiveTab) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  canInstallPwa: boolean;
  onInstallPwa: () => void;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export function Header({
  config,
  user,
  activeTab,
  onChangeTab,
  theme,
  onToggleTheme,
  canInstallPwa,
  onInstallPwa,
  onOpenAuth,
  onLogout,
}: HeaderProps) {
  const isVet = config.facility.mode === 'vet';

  return (
    <header className="no-print sticky top-0 z-40 border-b border-teal-900/10 dark:border-teal-200/10 bg-white/85 dark:bg-[#0F1B22]/90 backdrop-blur-md">
      <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        {/* Facility Identity */}
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={config.facility.logoUrl || './icons/icon-192.png'}
            alt={config.facility.clinicName}
            className="w-11 h-11 rounded-2xl object-cover shadow-sm border border-teal-700/15 bg-teal-50 dark:bg-teal-950"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-50 truncate">
                {config.facility.clinicName}
              </h1>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                  isVet
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200'
                    : 'bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-200'
                }`}
              >
                {isVet ? <PawPrint className="w-3.5 h-3.5" /> : <Stethoscope className="w-3.5 h-3.5" />}
                {isVet ? 'الوضع البيطري' : 'عيادة / مستشفى بشري'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {config.facility.clinicSubtitle} • {config.facility.governorate}
            </p>
          </div>
        </div>

        {/* Navigation & Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          <nav className="flex items-center bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => onChangeTab('book')}
              className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition ${
                activeTab === 'book'
                  ? 'bg-white dark:bg-teal-700 text-teal-800 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-teal-700'
              }`}
            >
              حجز موعد
            </button>
            <button
              type="button"
              onClick={() => onChangeTab('my-bookings')}
              className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition inline-flex items-center gap-1 ${
                activeTab === 'my-bookings'
                  ? 'bg-white dark:bg-teal-700 text-teal-800 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-teal-700'
              }`}
            >
              <CalendarCheck className="w-4 h-4" />
              مواعيدي
            </button>
            <button
              type="button"
              onClick={() => onChangeTab('admin')}
              className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition inline-flex items-center gap-1 ${
                activeTab === 'admin'
                  ? 'bg-white dark:bg-teal-700 text-teal-800 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-teal-700'
              }`}
            >
              <Settings className="w-4 h-4" />
              الإدارة
            </button>
          </nav>

          {canInstallPwa && (
            <button
              type="button"
              onClick={onInstallPwa}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-teal-600 text-white hover:bg-teal-700 transition shadow-sm"
            >
              <Download className="w-4 h-4" />
              تثبيت التطبيق
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'الوضع الفاتح' : 'الوضع الداكن'}
            className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-amber-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {user ? (
            <div className="flex items-center gap-1.5 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 px-2.5 py-1.5 rounded-xl">
              <UserCheck className="w-4 h-4 text-teal-700 dark:text-teal-300" />
              <span className="text-xs font-semibold text-teal-900 dark:text-teal-100 max-w-[110px] truncate">
                {user.name}
              </span>
              <button
                type="button"
                onClick={onLogout}
                title="تسجيل الخروج"
                className="p-1 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold border border-teal-600/30 text-teal-800 dark:text-teal-200 bg-teal-50/70 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-900/60 transition"
            >
              <LogIn className="w-4 h-4" />
              دخول / حساب
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
