import {
  Download,
  LogIn,
  LogOut,
  Menu,
  Moon,
  ShieldCheck,
  Sun,
  UserCheck,
} from 'lucide-react';
import { ROLE_LABELS_AR, type AuthUser, type ClinicConfig, type DeploymentEdition } from '../types';

interface HeaderProps {
  config: ClinicConfig;
  user: AuthUser | null;
  edition: DeploymentEdition;
  tenantId: string;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenMenu: () => void;
  canInstallPwa: boolean;
  onInstallPwa: () => void;
  onOpenAuth: () => void;
  onOpenIsolation: () => void;
  onLogout: () => void;
}

export function Header({
  config,
  user,
  edition,
  tenantId,
  theme,
  onToggleTheme,
  onOpenMenu,
  canInstallPwa,
  onInstallPwa,
  onOpenAuth,
  onOpenIsolation,
  onLogout,
}: HeaderProps) {
  return (
    <header className="no-print sticky top-0 z-20 border-b border-teal-900/10 dark:border-teal-200/10 bg-white/90 dark:bg-[#0F1B22]/90 backdrop-blur-md">
      <div className="px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenMenu}
            aria-label="فتح القائمة الجانبية"
            className="lg:hidden p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white truncate">
                {config.facility.clinicName}
              </h1>
              <button
                type="button"
                onClick={onOpenIsolation}
                className={`hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold transition ${
                  edition === 'demo_portal'
                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200'
                    : edition === 'client_online'
                    ? 'bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-200'
                    : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200'
                }`}
                title={`المعزل النشط: ${tenantId}`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {edition === 'demo_portal'
                  ? 'عرض تجريبي معزول (Demo)'
                  : edition === 'client_online'
                  ? 'عميل أونلاين مستقل'
                  : 'عميل أوفلاين مشفّر'}
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {config.facility.clinicSubtitle} • {config.facility.governorate} • EGP
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {canInstallPwa && (
            <button
              type="button"
              onClick={onInstallPwa}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-teal-700 text-white hover:bg-teal-800 transition"
            >
              <Download className="w-4 h-4" />
              تثبيت
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'الوضع الفاتح' : 'الوضع الداكن'}
            className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-amber-300"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {user ? (
            <div className="flex items-center gap-2 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 px-2.5 py-1.5 rounded-xl">
              <UserCheck className="w-4 h-4 text-teal-700 dark:text-teal-300 shrink-0" />
              <div className="hidden md:block leading-tight">
                <p className="text-xs font-bold text-teal-900 dark:text-teal-100 max-w-[130px] truncate">
                  {user.name}
                </p>
                <p className="text-[10px] text-teal-700 dark:text-teal-300">{ROLE_LABELS_AR[user.role]}</p>
              </div>
              <button
                type="button"
                onClick={onLogout}
                title="تسجيل الخروج"
                className="p-1 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-teal-700 text-white hover:bg-teal-800 transition"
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
