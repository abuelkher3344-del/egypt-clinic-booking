import { useEffect, useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthModal } from './components/AuthModal';
import { BookingWizard } from './components/BookingWizard';
import { Header, type ActiveTab } from './components/Header';
import { MyBookingsView } from './components/MyBookingsView';
import { DEFAULT_CLINIC_CONFIG } from './defaultConfig';
import { fetchClinicConfig, getSavedSession, logoutUser } from './lib/engine';
import type { AuthUser, ClinicConfig } from './types';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export default function App() {
  const [config, setConfig] = useState<ClinicConfig>(DEFAULT_CLINIC_CONFIG);
  const [user, setUser] = useState<AuthUser | null>(() => getSavedSession().user);
  const [activeTab, setActiveTab] = useState<ActiveTab>('book');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('ecb_theme');
    if (saved === 'dark' || saved === 'light') return saved;
    return 'light';
  });
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialView, setAuthInitialView] = useState<'login' | 'register' | 'admin-setup'>('login');
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('ecb_theme', theme);
  }, [theme]);

  useEffect(() => {
    fetchClinicConfig()
      .then((cfg) => setConfig(cfg))
      .catch(() => {});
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
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F8F7] text-[#142322] dark:bg-[#0B141A] dark:text-[#E6F1EF] transition-colors">
      <Header
        config={config}
        user={user}
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        canInstallPwa={Boolean(deferredPrompt)}
        onInstallPwa={() => void handleInstallPwa()}
        onOpenAuth={() => {
          setAuthInitialView('login');
          setAuthModalOpen(true);
        }}
        onLogout={handleLogout}
      />

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-6">
        {activeTab === 'book' && (
          <BookingWizard
            config={config}
            user={user}
            refreshTrigger={refreshTrigger}
            onBooked={() => setRefreshTrigger((n) => n + 1)}
          />
        )}

        {activeTab === 'my-bookings' && (
          <MyBookingsView
            user={user}
            onOpenAuth={() => {
              setAuthInitialView('login');
              setAuthModalOpen(true);
            }}
            onChanged={() => setRefreshTrigger((n) => n + 1)}
          />
        )}

        {activeTab === 'admin' && (
          <AdminDashboard
            config={config}
            user={user}
            onConfigUpdated={(cfg) => setConfig(cfg)}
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
            {config.facility.clinicName} • جمهورية مصر العربية (EGP) • توقيت القاهرة
          </span>
          <a href="./privacy.html" className="text-teal-700 dark:text-teal-300 hover:underline font-semibold">
            سياسة الخصوصية وحماية البيانات
          </a>
        </div>
      </footer>

      <AuthModal
        isOpen={authModalOpen}
        initialView={authInitialView}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={(u) => setUser(u)}
      />
    </div>
  );
}
