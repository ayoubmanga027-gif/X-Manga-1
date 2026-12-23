import { Award, Home, LayoutGrid, User } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { ActiveTab } from './Navbar';

interface MobileBottomNavProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
}

export function MobileBottomNav({ activeTab, onSelectTab }: MobileBottomNavProps) {
  const { t } = useI18n();

  const items: { id: ActiveTab; label: string; icon: typeof Home }[] = [
    { id: 'home', label: t.nav.mobileHome, icon: Home },
    { id: 'library', label: t.nav.mobileLibrary, icon: LayoutGrid },
    { id: 'topRated', label: t.nav.mobileTopRated, icon: Award },
    { id: 'account', label: t.nav.mobileAccount, icon: User },
  ];

  return (
    <nav
      aria-label={t.nav.menuSettings}
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 min-h-16 pb-[env(safe-area-inset-bottom)] bg-[#0B1426]/98 border-t border-blue-500/40 shadow-2xl"
    >
      <div className="grid grid-cols-4 h-[68px] px-2 py-1.5 gap-2">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`flex flex-col items-center justify-center gap-1 rounded-xl min-h-[48px] transition-[transform,background-color,color] duration-75 active:scale-[0.96] cursor-pointer ${
                isActive
                  ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
                  : 'bg-blue-950/60 text-blue-300 hover:bg-blue-900/70 hover:text-white'
              }`}
            >
              <Icon className="w-5 h-5 shrink-0" />
              <span className="text-[11px] font-bold leading-none whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
