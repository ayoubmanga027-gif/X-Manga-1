import { Bell, Globe, SlidersHorizontal, User } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { UserProfile } from '../types';
import { GoogleIcon } from './GoogleIcon';
import { PWAInstallButton } from './PWAInstallButton';

export type ActiveTab =
  | 'home'
  | 'library'
  | 'topRated'
  | 'bookmarks'
  | 'account'
  | 'terms'
  | 'admin';

interface NavbarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  userProfile: UserProfile | null;
  isAdmin: boolean;
  authLoading: boolean;
  onSignIn: () => void;
  onOpenSideDrawer: () => void;
  unreadNotificationsCount?: number;
  onOpenNotifications?: () => void;
}

export function Navbar({
  activeTab,
  onSelectTab,
  userProfile,
  isAdmin,
  authLoading,
  onSignIn,
  onOpenSideDrawer,
  unreadNotificationsCount = 0,
  onOpenNotifications,
}: NavbarProps) {
  const { lang, t, updatePreferences } = useI18n();

  const navLinks: { id: ActiveTab; label: string }[] = [
    { id: 'home', label: t.nav.home },
    { id: 'library', label: t.nav.library },
    { id: 'topRated', label: t.nav.topRated },
    { id: 'terms', label: t.nav.terms },
  ];

  if (isAdmin) {
    navLinks.push({ id: 'admin', label: t.nav.admin });
  }

  return (
    <header className="sticky top-0 z-40 bg-[#09090B]/98 border-b border-zinc-800/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-6">
        {/* Zone 1: Brand Wordmark + Half-Layer Side Drawer Trigger */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenSideDrawer}
            title={t.nav.menuSettings}
            aria-label={t.nav.menuSettings}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 active:scale-[0.97] border border-zinc-800 hover:border-blue-500/70 text-zinc-100 hover:text-white text-xs font-semibold transition-[transform,background-color,border-color,color] duration-75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 whitespace-nowrap cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4 text-blue-400 shrink-0" />
            <span className="hidden sm:inline">{t.nav.menuSettings}</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('home')}
            className="font-display text-xl font-extrabold tracking-tight text-white hover:text-blue-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            X-Manga
          </button>
        </div>

        {/* Zone 2: Clean Single-Line Text Navigation Links */}
        <nav className="hidden md:flex items-center gap-7" aria-label={t.nav.menuSettings}>
          {navLinks.map((link) => {
            const isActive = activeTab === link.id;
            return (
              <button
                key={link.id}
                type="button"
                onClick={() => onSelectTab(link.id)}
                className={`text-sm font-semibold transition-colors whitespace-nowrap shrink-0 pb-1 border-b-2 cursor-pointer ${
                  isActive
                    ? 'text-white border-blue-500'
                    : 'text-zinc-400 border-transparent hover:text-blue-300'
                }`}
              >
                {link.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Install App + Quick Language Switch + Account/Sign-in */}
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={() => updatePreferences({ languagePref: lang === 'ar' ? 'en' : 'ar' })}
            title={lang === 'ar' ? 'Switch to English' : 'التبديل إلى العربية'}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 active:scale-[0.97] border border-zinc-800 hover:border-blue-500/70 text-xs font-bold text-zinc-100 hover:text-white transition-[transform,background-color,border-color,color] duration-75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 whitespace-nowrap cursor-pointer"
          >
            <Globe className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <span className="font-mono-num">{lang === 'ar' ? 'EN' : 'AR'}</span>
          </button>

          {userProfile ? (
            <>
              {onOpenNotifications && (
                <button
                  type="button"
                  onClick={onOpenNotifications}
                  title={lang === 'ar' ? 'الإشعارات والإنذارات' : 'Notifications & Warnings'}
                  aria-label={lang === 'ar' ? 'الإشعارات والإنذارات' : 'Notifications & Warnings'}
                  className={`relative inline-flex items-center justify-center w-11 h-11 rounded-xl border transition-[transform,background-color,border-color,color] duration-75 active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 shrink-0 cursor-pointer ${
                    unreadNotificationsCount > 0
                      ? 'bg-blue-600 hover:bg-blue-500 border-blue-500 text-white shadow-sm shadow-blue-950/60'
                      : 'bg-[#07090F] hover:bg-blue-950/60 border-zinc-800 hover:border-blue-500/70 text-zinc-100'
                  }`}
                >
                  <Bell
                    className={`w-4 h-4 ${
                      unreadNotificationsCount > 0 ? 'text-white' : 'text-blue-400'
                    }`}
                  />
                  {unreadNotificationsCount > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-black border border-blue-400 text-[10px] font-mono-num font-bold text-white flex items-center justify-center">
                      {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
                    </span>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => onSelectTab('account')}
                disabled={authLoading}
                title={`${t.nav.account} (${userProfile.displayName})`}
                className={`inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl border text-xs font-bold transition-[transform,background-color,border-color,color] duration-75 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === 'account'
                    ? 'bg-blue-600 border-blue-500 text-white shadow-sm shadow-blue-950/60'
                    : 'bg-[#07090F] hover:bg-blue-950/60 border-zinc-800 hover:border-blue-500/70 text-zinc-100'
                }`}
              >
                <User className={`w-4 h-4 shrink-0 ${activeTab === 'account' ? 'text-white' : 'text-blue-400'}`} />
                <span className="max-w-[110px] truncate">{userProfile.displayName}</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              disabled={authLoading}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 active:scale-[0.97] border border-blue-500 text-white text-xs font-bold shadow-sm shadow-blue-950/50 transition-[transform,background-color,border-color,color] duration-75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <GoogleIcon size="sm" />
              <span>{authLoading ? t.nav.signingIn : t.nav.signIn}</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
