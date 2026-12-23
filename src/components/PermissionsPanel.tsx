import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Check,
  ContactRound,
  HardDrive,
  Image as ImageIcon,
  Info,
  MapPin,
  MoreVertical,
  RefreshCw,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  clearOfflineContentCache,
  getOfflineCacheStats,
} from '../utils/offlineChapterCache';
import {
  getSpecificPhotosCount,
  PAUSE_UNUSED_KEY,
  PERMISSIONS_CHANGED_EVENT,
  PermBucket,
  PermKey,
  PermOverrides,
  readPermOverrides,
  setSpecificPhotosCount,
  writePermOverrides,
} from '../utils/appPermissions';

interface PermissionsPanelProps {
  isArabic: boolean;
  onNotify: (msg: string) => void;
  onBack?: () => void;
}

export function PermissionsPanel({ isArabic, onNotify, onBack }: PermissionsPanelProps) {
  const tr = (ar: string, en: string) => (isArabic ? ar : en);

  const [overrides, setOverrides] = useState<PermOverrides>(() =>
    typeof window !== 'undefined' ? readPermOverrides() : {}
  );
  const [pauseIfUnused, setPauseIfUnused] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem(PAUSE_UNUSED_KEY) === '1';
    } catch {
      return false;
    }
  });

  const [browserGeo, setBrowserGeo] = useState<'granted' | 'denied' | 'prompt' | 'unsupported'>('prompt');
  const [browserNotif, setBrowserNotif] = useState<'granted' | 'denied' | 'default' | 'unsupported'>('default');
  const [storagePersisted, setStoragePersisted] = useState<boolean>(false);
  const [contactsCount, setContactsCount] = useState<number | null>(null);
  const [specificPhotosCount, setSpecificPhotosState] = useState<number>(() =>
    typeof window !== 'undefined' ? getSpecificPhotosCount() : 0
  );
  const [cachedChapters, setCachedChapters] = useState(0);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [netLabel, setNetLabel] = useState('');
  const [activePermModal, setActivePermModal] = useState<PermKey | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const specificPhotoInputRef = useRef<HTMLInputElement | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshStatus = useCallback(async () => {
    if (!mountedRef.current) return;
    setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);

    if (typeof navigator !== 'undefined') {
      const conn = (navigator as Navigator & {
        connection?: { effectiveType?: string; saveData?: boolean };
      }).connection;
      if (conn) {
        const type = conn.effectiveType ? conn.effectiveType.toUpperCase() : '';
        const saver = conn.saveData ? (isArabic ? ' · توفير البيانات' : ' · Data Saver') : '';
        setNetLabel(`${type}${saver}`.trim());
      } else {
        setNetLabel('');
      }

      if (navigator.permissions?.query) {
        try {
          const geo = await navigator.permissions.query({ name: 'geolocation' });
          if (mountedRef.current) setBrowserGeo(geo.state);
        } catch {
          if (mountedRef.current) setBrowserGeo('prompt');
        }
      } else if ('geolocation' in navigator) {
        setBrowserGeo('prompt');
      } else {
        setBrowserGeo('unsupported');
      }

      if (typeof Notification !== 'undefined') {
        setBrowserNotif(Notification.permission);
      } else {
        setBrowserNotif('unsupported');
      }

      if (navigator.storage?.persisted) {
        try {
          const persisted = await navigator.storage.persisted();
          if (mountedRef.current) setStoragePersisted(persisted);
        } catch {
          if (mountedRef.current) setStoragePersisted(false);
        }
      }
    }

    const stats = await getOfflineCacheStats();
    if (mountedRef.current) {
      setCachedChapters(stats.cachedChapters);
    }
  }, [isArabic]);

  useEffect(() => {
    void refreshStatus();
    const onNet = () => void refreshStatus();
    const onPermSync = () => {
      if (mountedRef.current) {
        setOverrides(readPermOverrides());
        setSpecificPhotosState(getSpecificPhotosCount());
      }
      void refreshStatus();
    };
    window.addEventListener('online', onNet);
    window.addEventListener('offline', onNet);
    window.addEventListener(PERMISSIONS_CHANGED_EVENT, onPermSync);
    const conn =
      typeof navigator !== 'undefined'
        ? (
            navigator as Navigator & {
              connection?: {
                addEventListener?: (type: string, listener: () => void) => void;
                removeEventListener?: (type: string, listener: () => void) => void;
              };
            }
          ).connection
        : undefined;
    conn?.addEventListener?.('change', onNet);
    return () => {
      window.removeEventListener('online', onNet);
      window.removeEventListener('offline', onNet);
      window.removeEventListener(PERMISSIONS_CHANGED_EVENT, onPermSync);
      conn?.removeEventListener?.('change', onNet);
    };
  }, [refreshStatus]);

  const updateOverride = (key: PermKey, bucket: PermBucket) => {
    setOverrides((prev) => {
      const next = { ...prev, [key]: bucket };
      writePermOverrides(next);
      return next;
    });
  };

  // Effective bucket for each permission, matching the screenshot's default layout:
  // Allowed -> الإشعارات (Notifications), الصور والتخزين (when persisted/allowed)
  // Ask every time -> الموقع الجغرافي (Location)
  // Not allowed -> جهات الاتصال (Contacts)
  const getBucket = (key: PermKey): PermBucket => {
    if (overrides[key]) return overrides[key]!;
    if (key === 'notifications') {
      return browserNotif === 'denied' ? 'not_allowed' : 'allowed';
    }
    if (key === 'photos') {
      return 'allowed';
    }
    if (key === 'location') {
      if (browserGeo === 'granted') return 'allowed';
      if (browserGeo === 'denied') return 'not_allowed';
      return 'ask';
    }
    return contactsCount && contactsCount > 0 ? 'allowed' : 'not_allowed';
  };

  const handleApplyPermissionChoice = async (key: PermKey, choice: PermBucket) => {
    setBusyKey(key);
    try {
      if (key === 'notifications') {
        if (choice === 'allowed' && typeof Notification !== 'undefined' && Notification.permission === 'default') {
          try {
            const res = await Notification.requestPermission();
            if (mountedRef.current) setBrowserNotif(res);
            if (res === 'denied') {
              updateOverride('notifications', 'not_allowed');
              onNotify(tr('تم حظر الإشعارات من المتصفح.', 'Browser blocked notifications.'));
              return;
            }
          } catch {
            // Keep app notification preference even if Notification API prompt is unavailable in iframe
          }
        }
        updateOverride('notifications', choice);
        onNotify(
          choice === 'allowed'
            ? tr('تم السماح بإشعارات X-Manga.', 'Notifications allowed.')
            : tr('تم إيقاف أذونات الإشعارات.', 'Notifications set to not allowed.')
        );
      } else if (key === 'location') {
        if (choice === 'allowed' || choice === 'ask') {
          if (choice === 'allowed' && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
            await new Promise<void>((resolve) => {
              navigator.geolocation.getCurrentPosition(
                () => {
                  if (mountedRef.current) setBrowserGeo('granted');
                  updateOverride('location', 'allowed');
                  onNotify(tr('تم السماح بالموقع الجغرافي.', 'Location permission allowed.'));
                  resolve();
                },
                () => {
                  updateOverride('location', choice);
                  onNotify(
                    tr(
                      'تم ضبط الموقع الجغرافي على "الطلب في كل مرة".',
                      'Location set to ask every time.'
                    )
                  );
                  resolve();
                },
                { timeout: 6000 }
              );
            });
          } else {
            updateOverride('location', choice);
            onNotify(
              choice === 'ask'
                ? tr('تم ضبط الموقع الجغرافي على "الطلب في كل مرة".', 'Location set to ask every time.')
                : tr('تم السماح بالموقع الجغرافي.', 'Location allowed.')
            );
          }
        } else {
          updateOverride('location', 'not_allowed');
          onNotify(tr('تم منع الوصول إلى الموقع الجغرافي.', 'Location set to not allowed.'));
        }
      } else if (key === 'contacts') {
        if (choice === 'allowed') {
          const nav = navigator as Navigator & {
            contacts?: {
              select: (props: string[], opts?: { multiple?: boolean }) => Promise<unknown[]>;
            };
          };
          if (nav.contacts?.select) {
            try {
              const picked = await nav.contacts.select(['name'], { multiple: true });
              if (mountedRef.current) {
                setContactsCount(Array.isArray(picked) ? picked.length : 0);
                updateOverride('contacts', 'allowed');
                onNotify(
                  tr(
                    `تم السماح بالوصول إلى ${Array.isArray(picked) ? picked.length : 0} جهة اتصال.`,
                    `Contacts allowed (${Array.isArray(picked) ? picked.length : 0} selected).`
                  )
                );
              }
            } catch {
              updateOverride('contacts', 'not_allowed');
              onNotify(tr('تم إلغاء اختيار جهات الاتصال.', 'Contacts selection cancelled.'));
            }
          } else {
            updateOverride('contacts', 'allowed');
            onNotify(
              tr(
                'تم السماح بإذن جهات الاتصال داخل التطبيق.',
                'Contacts permission allowed in app.'
              )
            );
          }
        } else {
          updateOverride('contacts', choice);
          onNotify(
            choice === 'ask'
              ? tr('تم ضبط جهات الاتصال على "الطلب في كل مرة".', 'Contacts set to ask every time.')
              : tr('جهات الاتصال غير مسموح لها.', 'Contacts set to not allowed.')
          );
        }
      } else if (key === 'photos') {
        if ((choice === 'allowed' || choice === 'limited') && typeof navigator !== 'undefined' && navigator.storage?.persist) {
          try {
            const granted = await navigator.storage.persist();
            if (mountedRef.current) setStoragePersisted(granted);
          } catch {
            // ignore
          }
        }
        updateOverride('photos', choice);
        onNotify(
          choice === 'limited'
            ? tr(
                'تم تفعيل الوصول إلى صور محددة فقط.',
                'Limited access to selected photos enabled.'
              )
            : choice === 'allowed'
            ? tr('تم السماح بالوصول لجميع الصور والتخزين الدائم (*6).', 'Full photos & offline storage allowed.')
            : tr('تم تحديث إذن الصور والتخزين.', 'Photos permission updated.')
        );
      }
    } finally {
      if (mountedRef.current) {
        setBusyKey(null);
        setActivePermModal(null);
      }
    }
  };

  const handleTogglePauseUnused = async () => {
    const next = !pauseIfUnused;
    setPauseIfUnused(next);
    try {
      window.localStorage.setItem(PAUSE_UNUSED_KEY, next ? '1' : '0');
    } catch {
      // ignore storage errors
    }

    if (next) {
      updateOverride('notifications', 'not_allowed');
      updateOverride('location', 'not_allowed');
      updateOverride('contacts', 'not_allowed');
      onNotify(
        tr(
          'تم تفعيل إيقاف النشاط عند عدم الاستخدام وإيقاف الأذونات المؤقتة.',
          'Paused activity when unused and disabled temporary permissions.'
        )
      );
    } else {
      const resetState: PermOverrides = {
        notifications: 'allowed',
        photos: 'allowed',
        location: 'ask',
        contacts: 'not_allowed',
      };
      setOverrides(resetState);
      writePermOverrides(resetState);
      onNotify(
        tr(
          'تم إيقاف الإيقاف المؤقت واستعادة الأذونات الافتراضية.',
          'Resumed normal permissions.'
        )
      );
    }
  };

  const handleClearOfflineCache = async () => {
    setBusyKey('clear');
    try {
      await clearOfflineContentCache();
      if (!mountedRef.current) return;
      setCachedChapters(0);
      setMenuOpen(false);
      onNotify(tr('تم حذف الملفات المؤقتة للفصول بنجاح.', 'Cleared cached offline files.'));
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const handleAllowAllRecommended = async () => {
    setMenuOpen(false);
    setPauseIfUnused(false);
    try {
      window.localStorage.setItem(PAUSE_UNUSED_KEY, '0');
    } catch {
      // ignore
    }
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      try {
        const persisted = await navigator.storage.persist();
        if (mountedRef.current) setStoragePersisted(persisted);
      } catch {
        // ignore
      }
    }
    updateOverride('notifications', 'allowed');
    updateOverride('photos', 'allowed');
    onNotify(
      tr('تم تفعيل الإشعارات والصور والتخزين بدون نت (*6).', 'Enabled notifications & offline media storage.')
    );
  };

  const permissionItems: {
    key: PermKey;
    titleAr: string;
    titleEn: string;
    subAr?: string;
    subEn?: string;
    icon: typeof Bell;
  }[] = [
    {
      key: 'notifications',
      titleAr: 'الإشعارات',
      titleEn: 'Notifications',
      icon: Bell,
    },
    {
      key: 'photos',
      titleAr: 'الصور والملفات',
      titleEn: 'Photos & Media',
      subAr:
        getBucket('photos') === 'limited'
          ? specificPhotosCount > 0
            ? `وصول محدود لصور محددة (${specificPhotosCount})`
            : 'السماح بالوصول إلى صور محددة فقط'
          : storagePersisted
          ? 'السماح بالكل · محفوظ بدون نت (*6)'
          : 'السماح بالكل · جاهز للرفع والعرض',
      subEn:
        getBucket('photos') === 'limited'
          ? specificPhotosCount > 0
            ? `Limited access (${specificPhotosCount} selected)`
            : 'Limited access to selected photos'
          : storagePersisted
          ? 'Allow all · Offline storage active'
          : 'Allow all · Ready for upload & view',
      icon: ImageIcon,
    },
    {
      key: 'location',
      titleAr: 'الموقع الجغرافي',
      titleEn: 'Location',
      icon: MapPin,
    },
    {
      key: 'contacts',
      titleAr: 'جهات الاتصال',
      titleEn: 'Contacts',
      subAr: contactsCount !== null ? `تم اختيار ${contactsCount}` : undefined,
      subEn: contactsCount !== null ? `${contactsCount} selected` : undefined,
      icon: ContactRound,
    },
  ];

  const allowedItems = permissionItems.filter((p) => {
    const b = getBucket(p.key);
    return b === 'allowed' || (p.key === 'photos' && b === 'limited');
  });
  const askItems = permissionItems.filter((p) => getBucket(p.key) === 'ask');
  const notAllowedItems = permissionItems.filter((p) => getBucket(p.key) === 'not_allowed');

  const activeItem = activePermModal
    ? permissionItems.find((p) => p.key === activePermModal) || null
    : null;

  const renderPermissionList = (items: typeof permissionItems, emptyAr: string, emptyEn: string) => {
    if (items.length === 0) {
      return (
        <div className="px-2 py-2 text-xs text-zinc-500">
          {tr(emptyAr, emptyEn)}
        </div>
      );
    }
    return (
      <div className="space-y-1.5">
        {items.map((item) => {
          const Icon = item.icon;
          const subtitle = isArabic ? item.subAr : item.subEn;
          const photosBucketNow = getBucket('photos');
          return (
            <div key={item.key} className="space-y-2">
              <button
                type="button"
                onClick={() => setActivePermModal(item.key)}
                className="w-full flex items-center gap-3.5 px-2 py-3 rounded-xl hover:bg-blue-950/40 active:bg-blue-950/60 transition-colors cursor-pointer text-start"
              >
                <Icon className="w-5 h-5 text-zinc-300 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-white">
                    {tr(item.titleAr, item.titleEn)}
                  </div>
                  {subtitle && (
                    <div className="text-[11px] text-zinc-400 mt-0.5">{subtitle}</div>
                  )}
                </div>
              </button>

              {item.key === 'photos' && (
                <div className="mx-1 p-2.5 rounded-xl bg-[#0D111C] border border-blue-500/35 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-blue-300">
                      {tr('مستوى الوصول إلى الصور:', 'Photo Access Level:')}
                    </span>
                    <span className="text-zinc-400">
                      {photosBucketNow === 'limited'
                        ? specificPhotosCount > 0
                          ? tr(`${specificPhotosCount} صورة محددة`, `${specificPhotosCount} selected`)
                          : tr('صور محددة', 'Specific photos')
                        : photosBucketNow === 'not_allowed'
                        ? tr('متوقف', 'Disabled')
                        : tr('كل الصور', 'All photos')}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      disabled={busyKey === 'photos'}
                      onClick={() => void handleApplyPermissionChoice('photos', 'allowed')}
                      className={`py-2 px-2 rounded-lg border text-[11px] font-bold transition-all cursor-pointer ${
                        photosBucketNow === 'allowed'
                          ? 'bg-blue-600 border-blue-500 text-white'
                          : 'bg-[#07090F] hover:bg-blue-950/60 border-zinc-800 text-zinc-300 hover:text-white'
                      }`}
                    >
                      {tr('السماح بالكل', 'Allow all')}
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === 'photos'}
                      onClick={() => void handleApplyPermissionChoice('photos', 'limited')}
                      className={`py-2 px-2 rounded-lg border text-[11px] font-bold transition-all cursor-pointer ${
                        photosBucketNow === 'limited'
                          ? 'bg-blue-600 border-blue-500 text-white'
                          : 'bg-[#07090F] hover:bg-blue-950/60 border-zinc-800 text-blue-300 hover:text-white'
                      }`}
                    >
                      {tr('صور محددة فقط', 'Specific only')}
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === 'photos'}
                      onClick={() => void handleApplyPermissionChoice('photos', 'not_allowed')}
                      className={`py-2 px-2 rounded-lg border text-[11px] font-bold transition-all cursor-pointer ${
                        photosBucketNow === 'not_allowed'
                          ? 'bg-blue-600 border-blue-500 text-white'
                          : 'bg-[#07090F] hover:bg-blue-950/60 border-zinc-800 text-zinc-300 hover:text-white'
                      }`}
                    >
                      {tr('عدم السماح', "Don't allow")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <section
      dir={isArabic ? 'rtl' : 'ltr'}
      className="rounded-2xl bg-[#07090F] border border-zinc-800 overflow-hidden relative"
    >
      {/* Top Bar matching screenshot: Back arrow + 3-dots menu */}
      <div className="flex items-center justify-between px-4 pt-3 pb-1">
        <button
          type="button"
          onClick={() => {
            if (activePermModal) {
              setActivePermModal(null);
            } else if (onBack) {
              onBack();
            } else {
              void refreshStatus();
            }
          }}
          title={tr('رجوع', 'Back')}
          className="w-9 h-9 rounded-xl flex items-center justify-center text-zinc-200 hover:bg-blue-950/50 hover:text-white transition-colors cursor-pointer"
        >
          {isArabic ? <ArrowRight className="w-5 h-5" /> : <ArrowLeft className="w-5 h-5" />}
        </button>

        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            title={tr('خيارات الأذونات', 'Permission options')}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-zinc-200 hover:bg-blue-950/50 hover:text-white transition-colors cursor-pointer"
          >
            <MoreVertical className="w-5 h-5" />
          </button>

          {menuOpen && (
            <div
              className={`absolute top-10 ${
                isArabic ? 'left-0' : 'right-0'
              } z-20 w-56 rounded-xl bg-[#121218] border border-zinc-800 shadow-2xl p-1.5 space-y-1`}
            >
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void refreshStatus();
                  onNotify(tr('تم تحديث حالة الأذونات.', 'Permissions refreshed.'));
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-blue-950/50 text-xs font-semibold text-zinc-200 cursor-pointer text-start"
              >
                <RefreshCw className="w-3.5 h-3.5 text-blue-400" />
                <span>{tr('تحديث حالة الأذونات', 'Refresh permissions')}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleAllowAllRecommended()}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-blue-950/50 text-xs font-semibold text-zinc-200 cursor-pointer text-start"
              >
                <Check className="w-3.5 h-3.5 text-blue-400" />
                <span>{tr('تفعيل الإشعارات والعمل بدون نت', 'Enable notifications & offline')}</span>
              </button>

              {cachedChapters > 0 && (
                <button
                  type="button"
                  disabled={busyKey === 'clear'}
                  onClick={() => void handleClearOfflineCache()}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-blue-950/50 text-xs font-semibold text-blue-300 cursor-pointer text-start"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{tr('حذف الملفات المؤقتة', 'Delete temporary files')}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Screen Title + Centered App Icon + X-Manga */}
      <div className="px-5 pb-4">
        <div className="flex items-center justify-between gap-2 mb-4">
          <h3 className="text-xl font-black text-white tracking-tight">
            {tr('أذونات التطبيقات', 'App permissions')}
          </h3>
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-zinc-400">
            {isOnline ? (
              <Wifi className="w-3.5 h-3.5 text-blue-400" />
            ) : (
              <WifiOff className="w-3.5 h-3.5 text-zinc-500" />
            )}
            <span>
              {isOnline ? tr('متصل', 'Online') : tr('بدون نت', 'Offline')}
              {netLabel ? ` (${netLabel})` : ''}
            </span>
          </span>
        </div>

        <div className="flex flex-col items-center justify-center py-2">
          <img
            src="/pwa-192x192.png"
            alt="X-Manga"
            className="w-14 h-14 rounded-2xl border border-blue-500/40 bg-black object-cover shadow-lg shadow-blue-950/50"
          />
          <span className="mt-2.5 text-sm font-bold text-white tracking-wide">X-Manga</span>
        </div>
      </div>

      {/* Inline Permission Selector when user taps any permission row */}
      {activeItem && (
        <div className="mx-4 mb-4 p-4 rounded-2xl bg-[#121218] border border-blue-500/50 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <activeItem.icon className="w-4 h-4 text-blue-400" />
              <span className="text-sm font-bold text-white">
                {tr(activeItem.titleAr, activeItem.titleEn)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActivePermModal(null)}
              className="text-xs font-bold text-blue-300 hover:text-white cursor-pointer"
            >
              {tr('إغلاق', 'Close')}
            </button>
          </div>

          <div className="space-y-1.5">
            {(activeItem.key === 'photos'
              ? [
                  { val: 'allowed' as PermBucket, ar: 'السماح بالكل دائماً', en: 'Allow all photos' },
                  { val: 'limited' as PermBucket, ar: 'السماح بصور محددة فقط', en: 'Allow limited access to selected photos' },
                  { val: 'ask' as PermBucket, ar: 'الطلب في كل مرة', en: 'Ask every time' },
                  { val: 'not_allowed' as PermBucket, ar: 'عدم السماح', en: "Don't allow" },
                ]
              : [
                  { val: 'allowed' as PermBucket, ar: 'السماح', en: 'Allow' },
                  { val: 'ask' as PermBucket, ar: 'الطلب في كل مرة', en: 'Ask every time' },
                  { val: 'not_allowed' as PermBucket, ar: 'عدم السماح', en: "Don't allow" },
                ]
            ).map((opt) => {
              const selected = getBucket(activeItem.key) === opt.val;
              return (
                <button
                  key={opt.val}
                  type="button"
                  disabled={busyKey === activeItem.key}
                  onClick={() => void handleApplyPermissionChoice(activeItem.key, opt.val)}
                  className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                    selected
                      ? 'bg-blue-600 border-blue-500 text-white'
                      : 'bg-[#07090F] hover:bg-blue-950/50 border-zinc-800 text-zinc-200'
                  }`}
                >
                  <span>{tr(opt.ar, opt.en)}</span>
                  {selected && <Check className="w-4 h-4" />}
                </button>
              );
            })}
          </div>

          {activeItem.key === 'photos' && (
            <div className="pt-1">
              <input
                ref={specificPhotoInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => {
                  const pickedCount = e.target.files ? e.target.files.length : 0;
                  window.setTimeout(() => {
                    e.target.value = '';
                  }, 150);
                  if (pickedCount > 0) {
                    setSpecificPhotosCount(pickedCount);
                    setSpecificPhotosState(pickedCount);
                    updateOverride('photos', 'limited');
                    onNotify(
                      tr(
                        `تم منح الوصول إلى ${pickedCount} صورة محددة بنجاح.`,
                        `Granted access to ${pickedCount} selected photo(s).`
                      )
                    );
                    setActivePermModal(null);
                  }
                }}
                className="sr-only"
              />
              <button
                type="button"
                onClick={() => specificPhotoInputRef.current?.click()}
                className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-blue-500/50 text-xs font-bold text-blue-300 hover:text-white transition-all cursor-pointer"
              >
                <ImageIcon className="w-4 h-4" />
                <span>{tr('اختيار صور محددة الآن', 'Select Specific Photos Now')}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Exact 4-section Android Material Permissions List */}
      <div className="px-5 pb-4 space-y-5">
        {/* 1. Allowed */}
        <div className="space-y-1">
          <div className="text-xs font-bold text-blue-400">
            {tr('التطبيقات المسموح لها', 'Allowed')}
          </div>
          {renderPermissionList(allowedItems, 'لا توجد أذونات مسموحة', 'No allowed permissions')}
        </div>

        {/* 2. Ask every time */}
        <div className="space-y-1">
          <div className="text-xs font-bold text-blue-400">
            {tr('الطلب في كل مرة', 'Ask every time')}
          </div>
          {renderPermissionList(askItems, 'لا توجد أذونات عند الطلب', 'No ask-every-time permissions')}
        </div>

        {/* 3. Not allowed */}
        <div className="space-y-1">
          <div className="text-xs font-bold text-blue-400">
            {tr('التطبيقات غير المسموح لها', 'Not allowed')}
          </div>
          {renderPermissionList(
            notAllowedItems,
            'لا توجد أذونات محظورة',
            'No blocked permissions'
          )}
        </div>

        {/* 4. Unused app settings */}
        <div className="pt-2 border-t border-zinc-800/80 space-y-2.5">
          <div className="text-xs font-bold text-blue-400">
            {tr('إعدادات التطبيقات غير المُستخدمة', 'Unused app settings')}
          </div>

          <div className="flex items-center justify-between gap-3 py-1">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-white leading-snug">
                {tr(
                  'إيقاف نشاط التطبيق مؤقتاً عند عدم استخدامه',
                  'Pause app activity if unused'
                )}
              </div>
              <div className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                {tr(
                  'إزالة الأذونات وحذف الملفات المؤقتة وإيقاف الإشعارات',
                  'Remove permissions, delete temporary files, and turn off notifications'
                )}
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={pauseIfUnused}
              onClick={() => void handleTogglePauseUnused()}
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                pauseIfUnused
                  ? 'bg-blue-600 border-blue-500'
                  : 'bg-[#121218] border-zinc-600'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                  pauseIfUnused
                    ? isArabic
                      ? '-translate-x-6'
                      : 'translate-x-6'
                    : isArabic
                    ? '-translate-x-1'
                    : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Bottom Info Row (i) + Offline Cache Status */}
        <div className="pt-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setInfoOpen((v) => !v)}
            title={tr('معلومات الأذونات والتخزين', 'Permissions & storage info')}
            className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-blue-400 hover:bg-blue-950/40 transition-colors cursor-pointer"
          >
            <Info className="w-5 h-5" />
          </button>

          <div className="flex items-center gap-2 text-[11px] text-zinc-400">
            <HardDrive className="w-3.5 h-3.5 text-blue-400" />
            <span className="font-mono-num">
              {tr(`فصول بدون نت (*6): ${cachedChapters} / 12`, `Offline (*6): ${cachedChapters} / 12`)}
            </span>
          </div>
        </div>

        {infoOpen && (
          <div className="p-3 rounded-xl bg-[#121218] border border-zinc-800 space-y-2 text-[11px] text-zinc-300 leading-relaxed">
            <p>
              {tr(
                'اضغط على أي إذن أعلاه لتعديله بين السماح أو الطلب في كل مرة أو عدم السماح. الفصول المفتوحة تُحفظ محلياً لتعمل سريعاً بدون رصيد (*6).',
                'Tap any permission above to switch between Allow, Ask every time, or Not allowed. Opened chapters cache locally for *6 offline reading.'
              )}
            </p>
            {cachedChapters > 0 && (
              <button
                type="button"
                disabled={busyKey === 'clear'}
                onClick={() => void handleClearOfflineCache()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#07090F] hover:bg-blue-950/60 border border-blue-500/50 text-xs font-bold text-blue-300 hover:text-white cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{tr('حذف الملفات المؤقتة', 'Clear temporary cache')}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
