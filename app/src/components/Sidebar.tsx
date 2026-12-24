import { useState } from 'react';
import {
  Activity,
  Building2,
  Calendar,
  CalendarCheck,
  CalendarDays,
  CalendarPlus,
  ChevronDown,
  ChevronLeft,
  Clock,
  FileHeart,
  FileText,
  FlaskConical,
  Home,
  LayoutDashboard,
  Lock,
  Microscope,
  PawPrint,
  Pill,
  Scan,
  Scissors,
  ShieldCheck,
  Stethoscope,
  Syringe,
  UserCog,
  Users,
  UsersRound,
  X,
} from 'lucide-react';
import type { AppRoute, AuthUser } from '../types';

interface NavItem {
  route: AppRoute;
  label: string;
  icon: typeof Calendar;
}

interface NavGroup {
  id: string;
  label: string;
  icon: typeof Stethoscope;
  accent: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: 'booking',
    label: 'المواعيد والحجز',
    icon: CalendarPlus,
    accent: 'text-teal-700 dark:text-teal-300',
    items: [
      { route: 'book', label: 'حجز جديد (قفل بالثانية)', icon: CalendarPlus },
      { route: 'schedule-weekly', label: 'الجدول الأسبوعي', icon: CalendarDays },
      { route: 'schedule-monthly', label: 'الجدول الشهري', icon: Calendar },
      { route: 'schedule-locks', label: 'قفل الفترات والإجازات', icon: Lock },
      { route: 'waitlist', label: 'سجل الانتظار', icon: Clock },
      { route: 'my-bookings', label: 'مواعيدي والاستعلام', icon: CalendarCheck },
    ],
  },
  {
    id: 'human',
    label: 'القسم البشري',
    icon: Stethoscope,
    accent: 'text-sky-700 dark:text-sky-300',
    items: [
      { route: 'human-specialties', label: 'التخصصات الطبية', icon: Building2 },
      { route: 'human-doctors', label: 'الأطباء البشريون', icon: UsersRound },
      { route: 'human-radiology', label: 'أقسام الأشعة', icon: Scan },
      { route: 'human-lab', label: 'التحاليل والمختبر', icon: FlaskConical },
      { route: 'human-procedures', label: 'العمليات والإجراءات', icon: Activity },
      { route: 'human-records', label: 'الملف الطبي', icon: FileHeart },
      { route: 'human-prescriptions', label: 'الروشتات الرقمية', icon: Pill },
      { route: 'human-followups', label: 'المتابعات الطبية', icon: FileText },
    ],
  },
  {
    id: 'vet',
    label: 'القسم البيطري',
    icon: PawPrint,
    accent: 'text-emerald-700 dark:text-emerald-300',
    items: [
      { route: 'vet-categories', label: 'تخصصات الحيوانات', icon: PawPrint },
      { route: 'vet-doctors', label: 'الأطباء البيطريون', icon: UsersRound },
      { route: 'vet-vaccines', label: 'التطعيمات والتحصين', icon: Syringe },
      { route: 'vet-surgery', label: 'الجراحة البيطرية', icon: Scissors },
      { route: 'vet-diagnostics', label: 'التحاليل والسونار البيطري', icon: Microscope },
      { route: 'vet-home-visits', label: 'الزيارات المنزلية والمزارع', icon: Home },
      { route: 'vet-pets', label: 'سجل المربي والحيوان', icon: FileHeart },
    ],
  },
  {
    id: 'admin',
    label: 'الإدارة والموظفين',
    icon: LayoutDashboard,
    accent: 'text-amber-700 dark:text-amber-300',
    items: [
      { route: 'admin-overview', label: 'لوحة الإدارة الشاملة', icon: LayoutDashboard },
      { route: 'admin-doctors', label: 'إدارة ملفات الأطباء', icon: UserCog },
      { route: 'admin-staff', label: 'إدارة الموظفين والورديات', icon: Users },
      { route: 'admin-accounts', label: 'الحسابات والصلاحيات', icon: ShieldCheck },
      { route: 'admin-audit', label: 'سجل التدقيق الأمني', icon: FileText },
      { route: 'admin-isolation', label: 'عزل البيانات والعملاء', icon: Lock },
    ],
  },
];

interface SidebarProps {
  activeRoute: AppRoute;
  onSelectRoute: (route: AppRoute) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  brandName: string;
  tenantId: string;
  edition: 'demo_portal' | 'client_online' | 'client_offline';
  user: AuthUser | null;
}

export function Sidebar({
  activeRoute,
  onSelectRoute,
  mobileOpen,
  onCloseMobile,
  brandName,
  tenantId,
  edition,
}: SidebarProps) {
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    booking: true,
    human: true,
    vet: false,
    admin: false,
  });

  function toggleGroup(id: string) {
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function handleSelect(route: AppRoute) {
    onSelectRoute(route);
    onCloseMobile();
  }

  const editionText =
    edition === 'demo_portal'
      ? 'عرض تجريبي معزول (Demo)'
      : edition === 'client_online'
      ? 'نسخة عميل أونلاين'
      : 'نسخة عميل أوفلاين مشفرة';

  const sidebarContent = (
    <div className="h-full flex flex-col bg-white dark:bg-[#0F1B22] border-l border-slate-200 dark:border-slate-800">
      {/* Top Brand */}
      <div className="flex items-center justify-between px-4 py-4 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="./icons/icon-192.png"
            alt="بيان"
            className="w-10 h-10 rounded-xl object-cover border border-teal-600/20 bg-teal-50 dark:bg-teal-950"
          />
          <div className="min-w-0">
            <p className="font-extrabold text-sm text-teal-800 dark:text-teal-200 truncate">{brandName || 'بيان'}</p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">EgyptClinicBooking v2.0</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-label="إغلاق القائمة"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Scrollable Accordion Menus */}
      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-2" aria-label="القائمة الجانبية">
        {NAV_GROUPS.map((group) => {
          const GroupIcon = group.icon;
          const isOpen = openGroups[group.id] || group.items.some((i) => i.route === activeRoute);
          return (
            <div
              key={group.id}
              className="rounded-2xl border border-slate-100 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-900/40 overflow-hidden"
            >
              <button
                type="button"
                onClick={() => toggleGroup(group.id)}
                className="w-full flex items-center justify-between px-3 py-2.5 text-right hover:bg-slate-100/70 dark:hover:bg-slate-800/60 transition"
              >
                <span className="flex items-center gap-2 font-bold text-xs text-slate-800 dark:text-slate-100">
                  <GroupIcon className={`w-4 h-4 ${group.accent}`} />
                  {group.label}
                </span>
                {isOpen ? (
                  <ChevronDown className="w-4 h-4 text-slate-400" />
                ) : (
                  <ChevronLeft className="w-4 h-4 text-slate-400" />
                )}
              </button>
              {isOpen && (
                <ul className="px-2 pb-2 space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = activeRoute === item.route;
                    return (
                      <li key={item.route}>
                        <button
                          type="button"
                          onClick={() => handleSelect(item.route)}
                          className={`w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold transition text-right ${
                            active
                              ? 'bg-teal-700 text-white shadow-sm'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </nav>

      {/* Bottom Isolation Stamp */}
      <div className="p-3 border-t border-slate-100 dark:border-slate-800 bg-teal-50/60 dark:bg-teal-950/30 space-y-1">
        <div className="flex items-center gap-1.5 text-[11px] font-bold text-teal-800 dark:text-teal-300">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{editionText}</span>
        </div>
        <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate" dir="ltr">
          tenant: {tenantId}
        </p>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop persistent right sidebar (RTL) */}
      <aside className="no-print hidden lg:block fixed top-0 right-0 bottom-0 w-72 z-30">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over right drawer */}
      {mobileOpen && (
        <div className="no-print lg:hidden fixed inset-0 z-50 flex">
          <div className="w-72 max-w-[85vw] h-full shadow-2xl">{sidebarContent}</div>
          <div className="flex-1 bg-slate-950/50 backdrop-blur-xs" onClick={onCloseMobile} />
        </div>
      )}
    </>
  );
}
