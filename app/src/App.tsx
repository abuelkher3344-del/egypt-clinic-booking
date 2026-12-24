import { useEffect, useState } from 'react';
import { AdminCenter } from './components/AdminCenter';
import { AuthModal } from './components/AuthModal';
import { BookingWizard } from './components/BookingWizard';
import { Header } from './components/Header';
import { HumanDivisionViews } from './components/HumanDivisionViews';
import { MyBookingsView } from './components/MyBookingsView';
import { ScheduleViews } from './components/ScheduleViews';
import { Sidebar } from './components/Sidebar';
import { VetDivisionViews } from './components/VetDivisionViews';
import { DEFAULT_CLINIC_CONFIG } from './defaultConfig';
import {
  APP_ID,
  ensureDemoPortalSeeded,
  fetchClinicConfig,
  getActiveTenantProfile,
  getSavedSession,
  logoutUser,
  onTenantSwitchPurge,
} from './lib/engine';
import type { AppRoute, AuthUser, BookingPrefill, ClinicConfig } from './types';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export default function App() {
  const [config, setConfig] = useState<ClinicConfig>(DEFAULT_CLINIC_CONFIG);
  const [tenantProfile, setTenantProfile] = useState(() => getActiveTenantProfile(APP_ID));
  const [user, setUser] = useState<AuthUser | null>(() => getSavedSession().user);
  const [activeRoute, setActiveRoute] = useState<AppRoute>('book');
  const [prefill, setPrefill] = useState<BookingPrefill | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('ecb_theme');
    return saved === 'dark' || saved === 'light' ? saved : 'light';
  });
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialView, setAuthInitialView] = useState<'login' | 'register' | 'admin-setup'>('login');
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem('ecb_theme', theme);
  }, [theme]);

  // Immediately clear all in-memory user & config state whenever tenant switches
  useEffect(() => {
    return onTenantSwitchPurge(() => {
      setUser(null);
      setPrefill(null);
    });
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      await ensureDemoPortalSeeded();
      const active = getActiveTenantProfile(APP_ID);
      if (mounted) setTenantProfile(active);
      const cfg = await fetchClinicConfig().catch(() => DEFAULT_CLINIC_CONFIG);
      if (mounted) setConfig(cfg);
      if (mounted) setUser(getSavedSession().user);
    })();
    return () => {
      mounted = false;
    };
  }, [refreshTrigger]);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  async function handleInstallPwa() {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    setDeferredPrompt(null);
  }

  function handleLogout() {
    logoutUser();
    setUser(null);
    setRefreshTrigger((n) => n + 1);
  }

  function handleBookPrefill(next: BookingPrefill) {
    setPrefill(next);
    setActiveRoute('book');
  }

  const isScheduleRoute =
    activeRoute === 'schedule-weekly' ||
    activeRoute === 'schedule-monthly' ||
    activeRoute === 'schedule-locks' ||
    activeRoute === 'waitlist';

  const isHumanRoute = activeRoute.startsWith('human-');
  const isVetRoute = activeRoute.startsWith('vet-');
  const isAdminRoute = activeRoute.startsWith('admin-');

  return (
    <div className="min-h-screen bg-[#F5F8F7] text-[#142322] dark:bg-[#0B141A] dark:text-[#E6F1EF] transition-colors">
      <Sidebar
        activeRoute={activeRoute}
        onSelectRoute={setActiveRoute}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        brandName={config.facility.brandName || 'بيان'}
        tenantId={tenantProfile.tenantId}
        edition={tenantProfile.edition}
        user={user}
      />

      {/* Main Content shifted left on desktop for RTL right sidebar */}
      <div className="lg:pr-72 min-h-screen flex flex-col">
        <Header
          config={config}
          user={user}
          edition={tenantProfile.edition}
          tenantId={tenantProfile.tenantId}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          onOpenMenu={() => setMobileMenuOpen(true)}
          canInstallPwa={Boolean(deferredPrompt)}
          onInstallPwa={() => void handleInstallPwa()}
          onOpenAuth={() => {
            setAuthInitialView('login');
            setAuthModalOpen(true);
          }}
          onOpenIsolation={() => setActiveRoute('admin-isolation')}
          onLogout={handleLogout}
        />

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-5">
          {activeRoute === 'book' && (
            <BookingWizard
              config={config}
              user={user}
              prefill={prefill}
              refreshTrigger={refreshTrigger}
              onBooked={() => setRefreshTrigger((n) => n + 1)}
            />
          )}

          {isScheduleRoute && (
            <ScheduleViews
              config={config}
              user={user}
              view={activeRoute as 'schedule-weekly' | 'schedule-monthly' | 'schedule-locks' | 'waitlist'}
              onBookPrefill={handleBookPrefill}
              onChanged={() => setRefreshTrigger((n) => n + 1)}
            />
          )}

          {activeRoute === 'my-bookings' && (
            <MyBookingsView
              user={user}
              onOpenAuth={() => {
                setAuthInitialView('login');
                setAuthModalOpen(true);
              }}
              onChanged={() => setRefreshTrigger((n) => n + 1)}
            />
          )}

          {isHumanRoute && (
            <HumanDivisionViews
              config={config}
              user={user}
              view={
                activeRoute as
                  | 'human-specialties'
                  | 'human-doctors'
                  | 'human-radiology'
                  | 'human-lab'
                  | 'human-procedures'
                  | 'human-records'
                  | 'human-prescriptions'
                  | 'human-followups'
              }
              onBookPrefill={handleBookPrefill}
            />
          )}

          {isVetRoute && (
            <VetDivisionViews
              config={config}
              user={user}
              view={
                activeRoute as
                  | 'vet-categories'
                  | 'vet-doctors'
                  | 'vet-vaccines'
                  | 'vet-surgery'
                  | 'vet-diagnostics'
                  | 'vet-home-visits'
                  | 'vet-pets'
              }
              onBookPrefill={handleBookPrefill}
            />
          )}

          {isAdminRoute && (
            <AdminCenter
              config={config}
              user={user}
              view={
                activeRoute as
                  | 'admin-overview'
                  | 'admin-doctors'
                  | 'admin-staff'
                  | 'admin-accounts'
                  | 'admin-audit'
                  | 'admin-isolation'
              }
              onConfigUpdated={(cfg) => setConfig(cfg)}
              onTenantSwitched={() => setRefreshTrigger((n) => n + 1)}
              onOpenAuth={(view) => {
                setAuthInitialView(view);
                setAuthModalOpen(true);
              }}
              onDataChanged={() => setRefreshTrigger((n) => n + 1)}
            />
          )}
        </main>

        <footer className="no-print border-t border-slate-200/70 dark:border-slate-800 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
          <div className="max-w-6xl mx-auto px-4 flex flex-wrap items-center justify-between gap-2">
            <span>
              بيان (EgyptClinicBooking v2.0.0) • منظومة أبو الخير للتقنية • عزل تام للبيانات (Zero Cross-Tenant Leakage)
            </span>
            <a href="./privacy.html" className="text-teal-700 dark:text-teal-300 hover:underline font-semibold">
              سياسة الخصوصية وعزل البيانات
            </a>
          </div>
        </footer>
      </div>

      <AuthModal
        isOpen={authModalOpen}
        initialView={authInitialView}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={(u) => {
          setUser(u);
          setRefreshTrigger((n) => n + 1);
        }}
      />
    </div>
  );
}
