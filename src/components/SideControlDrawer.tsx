import { useEffect, useState } from 'react';
import {
  Award,
  Bookmark,
  CheckCircle2,
  Columns,
  Download,
  Eye,
  FileCode2,
  FileText,
  Globe,
  Hash,
  Home,
  Layers,
  LayoutGrid,
  LogOut,
  MapPin,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCcw,
  Rows,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  User as UserIcon,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  READER_ZOOM_MAX,
  READER_ZOOM_MIN,
  READER_ZOOM_STEP,
  UI_ZOOM_MAX,
  UI_ZOOM_MIN,
  UI_ZOOM_STEP,
  useI18n,
} from '../i18n/I18nContext';
import { UserProfile } from '../types';
import { GoogleIcon } from './GoogleIcon';
import { ActiveTab } from './Navbar';
import { PermissionsPanel } from './PermissionsPanel';
import { PWAInstallButton } from './PWAInstallButton';

interface SideControlDrawerProps {
  open: boolean;
  onClose: () => void;
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  userProfile: UserProfile | null;
  isAdmin: boolean;
  authLoading: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onNotify: (message: string) => void;
}

export function SideControlDrawer({
  open,
  onClose,
  activeTab,
  onSelectTab,
  userProfile,
  isAdmin,
  authLoading,
  onSignIn,
  onSignOut,
  onNotify,
}: SideControlDrawerProps) {
  const {
    lang,
    isArabic,
    t,
    preferences,
    updatePreferences,
    resetPreferences,
    ipGeo,
    ipLoading,
    refreshIpDetection,
    localeFileUrl,
    localeStatus,
    reloadTranslationFile,
    downloadTranslationFile,
  } = useI18n();
  const [drawerExpanded, setDrawerExpanded] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const navigateAndClose = (tab: ActiveTab) => {
    onSelectTab(tab);
    onClose();
  };

  const quickNavItems: {
    id: ActiveTab;
    label: string;
    icon: typeof Home;
    accent?: string;
  }[] = [
    { id: 'home', label: t.nav.home, icon: Home },
    { id: 'library', label: t.nav.library, icon: LayoutGrid },
    { id: 'topRated', label: t.nav.topRated, icon: Award },
    { id: 'bookmarks', label: t.nav.bookmarks, icon: Bookmark },
    { id: 'account', label: t.nav.account, icon: UserIcon },
    { id: 'terms', label: t.nav.terms, icon: FileText },
  ];

  if (isAdmin) {
    quickNavItems.push({
      id: 'admin',
      label: t.nav.admin,
      icon: ShieldCheck,
      accent: 'border-blue-500/50 bg-blue-950/50 text-blue-300 hover:bg-blue-600 hover:text-white',
    });
  }

  const handleRecheckIp = async () => {
    const resolved = await refreshIpDetection();
    onNotify(
      isArabic
        ? `تم فحص عنوان IP وتحديد اللغة (${resolved === 'ar' ? 'العربية' : 'الإنجليزية'}).`
        : `IP checked automatically (${resolved === 'ar' ? 'Arabic' : 'English'}).`
    );
  };

  const handleReloadLocale = async () => {
    const ok = await reloadTranslationFile();
    onNotify(
      ok
        ? isArabic
          ? `تم تحميل ملف الترجمة (${localeFileUrl}) بنجاح.`
          : `Translation file (${localeFileUrl}) loaded.`
        : isArabic
        ? 'تم تفعيل النسخة الاحتياطية لملف الترجمة.'
        : 'Using built-in translation fallback.'
    );
  };

  const handleDownloadLocale = () => {
    downloadTranslationFile();
    onNotify(
      isArabic
        ? `تم تنزيل ملف الترجمة (${lang}.json) بنجاح.`
        : `Downloaded translation file (x-manga-${lang}.json).`
    );
  };

  const handleResetAll = () => {
    resetPreferences();
    onNotify(isArabic ? 'تمت استعادة الإعدادات الافتراضية.' : 'All preferences reset to defaults.');
  };

  const sidePositionClass = isArabic
    ? 'right-0 border-l border-zinc-800'
    : 'left-0 border-r border-zinc-800';

  return (
    <div
      className="fixed inset-0 z-50 flex"
      role="dialog"
      aria-modal="true"
      aria-label={t.drawer.title}
    >
      {/* Half-screen backdrop */}
      <button
        type="button"
        aria-label={t.drawer.close}
        onClick={onClose}
        className="fixed inset-0 bg-black/65 backdrop-blur-sm cursor-pointer"
      />

      {/* Half-layer Side Panel (Expandable) */}
      <aside
        className={`fixed top-0 bottom-0 ${sidePositionClass} z-10 ${
          drawerExpanded ? 'w-[96vw] sm:w-[76vw] max-w-3xl' : 'w-[88vw] sm:w-[50vw] max-w-xl'
        } bg-[#0C0C10] shadow-2xl flex flex-col transition-[width,max-width] duration-200`}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between gap-3 bg-[#101015]">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Settings className="w-5 h-5 text-blue-400 shrink-0" />
              <h2 className="font-display text-base sm:text-lg font-extrabold text-white truncate">
                {t.drawer.title}
              </h2>
            </div>
            <p className="text-[11px] text-zinc-400 truncate mt-0.5">{t.drawer.subtitle}</p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setDrawerExpanded((prev) => !prev)}
              aria-label={drawerExpanded ? t.drawer.collapseDrawer : t.drawer.expandDrawer}
              title={drawerExpanded ? t.drawer.collapseDrawer : t.drawer.expandDrawer}
              className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-blue-400 hover:text-white transition-all cursor-pointer shrink-0"
            >
              {drawerExpanded ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t.drawer.close}
              className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-zinc-200 hover:text-white transition-all cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Live IP & Locale Strip */}
        <div className="px-5 py-2.5 bg-zinc-950/90 border-b border-zinc-800/80 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-zinc-300 min-w-0">
            <MapPin className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <span className="truncate">
              {ipLoading
                ? t.drawer.detectingIp
                : ipGeo
                ? `${ipGeo.countryName} (${ipGeo.countryCode}) · ${ipGeo.ip}`
                : t.drawer.unknownLocation}
            </span>
          </div>
          <span
            className={`px-2 py-0.5 rounded-md border text-[11px] font-bold shrink-0 ${
              preferences.languagePref === 'auto'
                ? 'bg-blue-500/15 border-blue-500/30 text-blue-300'
                : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
            }`}
          >
            {preferences.languagePref === 'auto' ? t.drawer.ipBadgeAuto : t.drawer.ipBadgeManual}
          </span>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {/* 1. THREE SHORT CONDITIONS FOR AUTOMATIC IP TRANSLATION */}
          <section className="rounded-2xl bg-[#121218] border border-zinc-800 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
                <Sparkles className="w-4 h-4 shrink-0" />
                <span>{t.drawer.conditionsTitle}</span>
              </div>
              <span className="font-mono-num text-[11px] text-emerald-400 font-semibold">
                {localeFileUrl}
              </span>
            </div>

            <div className="space-y-2">
              <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-zinc-950/70 border border-zinc-800/80">
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    ipGeo ? 'text-emerald-400' : 'text-zinc-500'
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-zinc-100">{t.drawer.condition1Title}</div>
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    {t.drawer.condition1Desc}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-zinc-950/70 border border-zinc-800/80">
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    localeStatus === 'loaded' ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-zinc-100">{t.drawer.condition2Title}</div>
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    {t.drawer.condition2Desc}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-zinc-950/70 border border-zinc-800/80">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-zinc-100">{t.drawer.condition3Title}</div>
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    {t.drawer.condition3Desc}
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* 2. QUICK NAVIGATION BUTTONS GRID */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-bold text-zinc-400 uppercase tracking-wider">
              {t.drawer.quickNavTitle}
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              {quickNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateAndClose(item.id)}
                    className={`flex items-center gap-2.5 px-3.5 py-2.5 min-h-[44px] rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                      active
                        ? 'bg-blue-600 border-blue-500 text-white shadow-sm shadow-blue-950/60'
                        : item.accent ||
                          'bg-[#07090F] hover:bg-blue-950/50 border-zinc-800 hover:border-blue-500/60 text-zinc-200 hover:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 3. IMPORTANT ORGANIZED SETTINGS */}
          <section className="space-y-4">
            <div className="flex items-center gap-2 border-b border-zinc-800 pb-2">
              <SlidersHorizontal className="w-4 h-4 text-blue-400" />
              <h3 className="font-display text-sm font-bold text-white">
                {t.drawer.settingsTitle}
              </h3>
            </div>

            {/* 3-0. App Layers Zoom In & Out (Featured at Top of Settings) */}
            <div className="rounded-2xl bg-[#121218] border border-blue-500/35 p-4 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-xs font-bold text-white">
                  <ZoomIn className="w-4 h-4 text-blue-400 shrink-0" />
                  <span>{t.drawer.zoomSectionLabel}</span>
                </span>
                {(preferences.uiZoom !== 100 ||
                  preferences.readerZoom !== 100 ||
                  preferences.layerScale !== 'normal') && (
                  <button
                    type="button"
                    onClick={() =>
                      updatePreferences({ uiZoom: 100, readerZoom: 100, layerScale: 'normal' })
                    }
                    className="px-2.5 py-1 rounded-lg bg-[#07090F] hover:bg-blue-950/60 border border-blue-500/50 text-[11px] font-bold text-blue-300 hover:text-white transition-all cursor-pointer whitespace-nowrap"
                  >
                    {t.drawer.zoomResetBtn}
                  </button>
                )}
              </div>

              {/* App Interface & All Layers Zoom */}
              <div className="space-y-2.5 rounded-xl bg-[#07090F] border border-zinc-800 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-zinc-100">{t.drawer.uiZoomLabel}</div>
                    <p className="text-[11px] text-zinc-400 leading-snug">{t.drawer.uiZoomDesc}</p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-blue-600/20 border border-blue-500/40 font-mono-num text-xs font-extrabold text-blue-300 shrink-0">
                    {preferences.uiZoom}%
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={preferences.uiZoom <= UI_ZOOM_MIN}
                    aria-label={`${t.drawer.zoomOutLabel} - ${t.drawer.uiZoomLabel}`}
                    onClick={() =>
                      updatePreferences({ uiZoom: preferences.uiZoom - UI_ZOOM_STEP })
                    }
                    className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-[#101218] hover:bg-blue-600 border border-zinc-700 hover:border-blue-500 text-zinc-100 hover:text-white disabled:opacity-40 transition-all cursor-pointer shrink-0"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>

                  <input
                    type="range"
                    min={UI_ZOOM_MIN}
                    max={UI_ZOOM_MAX}
                    step={UI_ZOOM_STEP}
                    value={preferences.uiZoom}
                    aria-label={t.drawer.uiZoomLabel}
                    onChange={(e) => updatePreferences({ uiZoom: Number(e.target.value) })}
                    className="flex-1 h-2 rounded-lg bg-zinc-800 accent-blue-500 cursor-pointer"
                  />

                  <button
                    type="button"
                    disabled={preferences.uiZoom >= UI_ZOOM_MAX}
                    aria-label={`${t.drawer.zoomInLabel} - ${t.drawer.uiZoomLabel}`}
                    onClick={() =>
                      updatePreferences({ uiZoom: preferences.uiZoom + UI_ZOOM_STEP })
                    }
                    className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white disabled:opacity-40 transition-all cursor-pointer shrink-0"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  {[80, 100, 115, 130].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => updatePreferences({ uiZoom: preset })}
                      className={`py-1.5 min-h-[34px] rounded-lg border font-mono-num text-[11px] font-bold transition-all cursor-pointer ${
                        preferences.uiZoom === preset
                          ? 'bg-blue-600 border-blue-500 text-white'
                          : 'bg-[#101218] border-zinc-800 hover:border-blue-500/60 text-zinc-300 hover:text-white'
                      }`}
                    >
                      {preset}%
                    </button>
                  ))}
                </div>
              </div>

              {/* Card & Grid Layer Size */}
              <div className="space-y-2.5 rounded-xl bg-[#07090F] border border-zinc-800 p-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-100">
                    <Layers className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                    <span>{t.drawer.layerScaleLabel}</span>
                  </div>
                  <p className="text-[11px] text-zinc-400 leading-snug mt-0.5">
                    {t.drawer.layerScaleDesc}
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'small', label: t.drawer.layerSmall, icon: ZoomOut },
                      { id: 'normal', label: t.drawer.layerNormal, icon: Layers },
                      { id: 'large', label: t.drawer.layerLarge, icon: ZoomIn },
                    ] as const
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const active = preferences.layerScale === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updatePreferences({ layerScale: opt.id })}
                        className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 min-h-[40px] rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                          active
                            ? 'bg-blue-600 border-blue-500 text-white shadow-sm shadow-blue-950/50'
                            : 'bg-[#101218] border-zinc-800 hover:border-blue-500/60 text-zinc-300 hover:text-white'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Manga Chapter Pages Zoom */}
              <div className="space-y-2.5 rounded-xl bg-[#07090F] border border-zinc-800 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-zinc-100">{t.drawer.readerZoomLabel}</div>
                    <p className="text-[11px] text-zinc-400 leading-snug">{t.drawer.readerZoomDesc}</p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-blue-600/20 border border-blue-500/40 font-mono-num text-xs font-extrabold text-blue-300 shrink-0">
                    {preferences.readerZoom}%
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={preferences.readerZoom <= READER_ZOOM_MIN}
                    aria-label={`${t.drawer.zoomOutLabel} - ${t.drawer.readerZoomLabel}`}
                    onClick={() =>
                      updatePreferences({ readerZoom: preferences.readerZoom - READER_ZOOM_STEP })
                    }
                    className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-[#101218] hover:bg-blue-600 border border-zinc-700 hover:border-blue-500 text-zinc-100 hover:text-white disabled:opacity-40 transition-all cursor-pointer shrink-0"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>

                  <input
                    type="range"
                    min={READER_ZOOM_MIN}
                    max={READER_ZOOM_MAX}
                    step={READER_ZOOM_STEP}
                    value={preferences.readerZoom}
                    aria-label={t.drawer.readerZoomLabel}
                    onChange={(e) => updatePreferences({ readerZoom: Number(e.target.value) })}
                    className="flex-1 h-2 rounded-lg bg-zinc-800 accent-blue-500 cursor-pointer"
                  />

                  <button
                    type="button"
                    disabled={preferences.readerZoom >= READER_ZOOM_MAX}
                    aria-label={`${t.drawer.zoomInLabel} - ${t.drawer.readerZoomLabel}`}
                    onClick={() =>
                      updatePreferences({ readerZoom: preferences.readerZoom + READER_ZOOM_STEP })
                    }
                    className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white disabled:opacity-40 transition-all cursor-pointer shrink-0"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  {[70, 100, 130, 160].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => updatePreferences({ readerZoom: preset })}
                      className={`py-1.5 min-h-[34px] rounded-lg border font-mono-num text-[11px] font-bold transition-all cursor-pointer ${
                        preferences.readerZoom === preset
                          ? 'bg-blue-600 border-blue-500 text-white'
                          : 'bg-[#101218] border-zinc-800 hover:border-blue-500/60 text-zinc-300 hover:text-white'
                      }`}
                    >
                      {preset}%
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* 3A. Language & Translation File Controls */}
            <div className="rounded-2xl bg-[#121218] border border-zinc-800 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-xs font-bold text-zinc-200">
                  <Globe className="w-4 h-4 text-blue-400" />
                  <span>{t.drawer.languageSection}</span>
                </span>
                <span className="font-mono-num text-[11px] text-zinc-400">
                  {lang.toUpperCase()}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => updatePreferences({ languagePref: 'auto' })}
                  className={`py-2 px-2 min-h-[40px] rounded-xl text-xs font-bold border cursor-pointer transition-all ${
                    preferences.languagePref === 'auto'
                      ? 'bg-blue-600 border-blue-500 text-white shadow-sm shadow-blue-950/50'
                      : 'bg-[#07090F] border-zinc-800 hover:border-blue-500/60 text-zinc-300 hover:text-white'
                  }`}
                >
                  {t.drawer.autoIpBtn}
                </button>
                <button
                  type="button"
                  onClick={() => updatePreferences({ languagePref: 'ar' })}
                  className={`py-2 px-2 min-h-[40px] rounded-xl text-xs font-bold border cursor-pointer transition-all ${
                    preferences.languagePref === 'ar'
                      ? 'bg-blue-600 border-blue-500 text-white shadow-sm shadow-blue-950/50'
                      : 'bg-[#07090F] border-zinc-800 hover:border-blue-500/60 text-zinc-300 hover:text-white'
                  }`}
                >
                  {t.drawer.arabicBtn}
                </button>
                <button
                  type="button"
                  onClick={() => updatePreferences({ languagePref: 'en' })}
                  className={`py-2 px-2 min-h-[40px] rounded-xl text-xs font-bold border cursor-pointer transition-all ${
                    preferences.languagePref === 'en'
                      ? 'bg-blue-600 border-blue-500 text-white shadow-sm shadow-blue-950/50'
                      : 'bg-[#07090F] border-zinc-800 hover:border-blue-500/60 text-zinc-300 hover:text-white'
                  }`}
                >
                  {t.drawer.englishBtn}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <button
                  type="button"
                  disabled={ipLoading}
                  onClick={() => void handleRecheckIp()}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-[11px] font-semibold text-zinc-200 hover:text-white transition-all cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-blue-400 ${ipLoading ? 'animate-spin' : ''}`} />
                  <span>{t.drawer.recheckIpBtn}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleReloadLocale()}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-[11px] font-semibold text-zinc-200 hover:text-white transition-all cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5 text-blue-400" />
                  <span>{t.drawer.reloadLocaleBtn}</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadLocale}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-[11px] font-bold text-white transition-all cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t.drawer.downloadLocaleBtn}</span>
                </button>
              </div>
            </div>

            {/* 3B. Reader & Display Controls */}
            <div className="rounded-2xl bg-[#121218] border border-zinc-800 p-4 space-y-4">
              <div className="flex items-center gap-2 text-xs font-bold text-zinc-200">
                <Eye className="w-4 h-4 text-blue-400" />
                <span>{t.drawer.readerSection}</span>
              </div>

              {/* Default Reading Mode */}
              <div className="space-y-1.5">
                <div className="text-[11px] text-zinc-400">{t.drawer.readModeLabel}</div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => updatePreferences({ defaultReadMode: 'vertical' })}
                    className={`inline-flex items-center justify-center gap-2 py-2 px-3 min-h-[40px] rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                      preferences.defaultReadMode === 'vertical'
                        ? 'bg-blue-600 border-blue-500 text-white'
                        : 'bg-[#07090F] border-zinc-800 hover:border-blue-500/60 text-zinc-300 hover:text-white'
                    }`}
                  >
                    <Rows className="w-3.5 h-3.5" />
                    <span>{t.drawer.verticalModeBtn}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => updatePreferences({ defaultReadMode: 'single' })}
                    className={`inline-flex items-center justify-center gap-2 py-2 px-3 min-h-[40px] rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                      preferences.defaultReadMode === 'single'
                        ? 'bg-blue-600 border-blue-500 text-white'
                        : 'bg-[#07090F] border-zinc-800 hover:border-blue-500/60 text-zinc-300 hover:text-white'
                    }`}
                  >
                    <Columns className="w-3.5 h-3.5" />
                    <span>{t.drawer.singleModeBtn}</span>
                  </button>
                </div>
              </div>

              {/* Eye Comfort / Brightness */}
              <div className="space-y-1.5">
                <div className="text-[11px] text-zinc-400">{t.drawer.toneLabel}</div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'standard', label: t.drawer.toneStandard },
                      { id: 'comfort', label: t.drawer.toneComfort },
                      { id: 'contrast', label: t.drawer.toneContrast },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updatePreferences({ readerTone: opt.id })}
                      className={`py-2 px-2 min-h-[40px] rounded-xl border text-[11px] font-bold transition-all cursor-pointer ${
                        preferences.readerTone === opt.id
                          ? 'bg-blue-600 border-blue-500 text-white'
                          : 'bg-[#07090F] border-zinc-800 hover:border-blue-500/60 text-zinc-300 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Page Numbers Toggle + Card Density */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    updatePreferences({ showPageNumbers: !preferences.showPageNumbers })
                  }
                  className={`flex items-center justify-between gap-2 px-3 py-2.5 min-h-[42px] rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                    preferences.showPageNumbers
                      ? 'bg-blue-600 border-blue-500 text-white'
                      : 'bg-[#07090F] border-zinc-800 hover:border-blue-500/60 text-zinc-300'
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <Hash className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{t.drawer.pageNumbersLabel}</span>
                  </span>
                  <span className="text-[11px] font-bold shrink-0">
                    {preferences.showPageNumbers ? t.drawer.enabled : t.drawer.disabled}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => updatePreferences({ compactCards: !preferences.compactCards })}
                  className="flex items-center justify-between gap-2 px-3 py-2.5 min-h-[42px] rounded-xl bg-[#07090F] hover:bg-blue-950/50 border border-zinc-800 hover:border-blue-500/60 text-xs font-semibold text-zinc-200 transition-all cursor-pointer"
                >
                  <span className="truncate">{t.drawer.cardDensityLabel}</span>
                  <span className="text-[11px] font-bold text-blue-400 shrink-0">
                    {preferences.compactCards ? t.drawer.compactCardsBtn : t.drawer.detailedCardsBtn}
                  </span>
                </button>
              </div>
            </div>

            {/* 3B. Device Permissions & Offline/*6 Storage */}
            <PermissionsPanel isArabic={lang === 'ar'} onNotify={onNotify} onBack={onClose} />

            {/* 3C. Account & System Controls */}
            <div className="rounded-2xl bg-[#121218] border border-zinc-800 p-4 space-y-2.5">
              <div className="text-xs font-bold text-zinc-300">{t.drawer.systemSection}</div>
              <PWAInstallButton fullWidth />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleResetAll}
                  className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[42px] rounded-xl bg-[#07090F] hover:bg-blue-950/50 border border-zinc-800 hover:border-blue-500/60 text-xs font-semibold text-zinc-200 hover:text-white transition-all cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-blue-400" />
                  <span>{t.drawer.resetPrefsBtn}</span>
                </button>

                {userProfile ? (
                  <button
                    type="button"
                    disabled={authLoading}
                    onClick={() => {
                      onSignOut();
                      onClose();
                    }}
                    className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[42px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-blue-500/50 text-xs font-bold text-blue-300 hover:text-white transition-all cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>{t.account.signOut}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={authLoading}
                    onClick={() => {
                      onSignIn();
                      onClose();
                    }}
                    className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-xs font-bold text-white transition-all cursor-pointer"
                  >
                    <GoogleIcon size="sm" />
                    <span>{t.nav.signIn}</span>
                  </button>
                )}
              </div>
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}
