import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

interface AppUpdateManagerProps {
  /** Defer automatic reload while user is actively reading or editing in dashboard */
  deferAutoReload: boolean;
}

const SW_UPDATE_CHECK_INTERVAL_MS = 20 * 60 * 1000;
const SW_RELOAD_GUARD_KEY = 'xmanga_sw_reloaded_at';
const SW_RELOAD_COOLDOWN_MS = 30 * 1000;

function canSafelyAutoReload(): boolean {
  try {
    const raw = sessionStorage.getItem(SW_RELOAD_GUARD_KEY);
    if (!raw) return true;
    const lastTs = Number(raw);
    if (!Number.isFinite(lastTs)) return true;
    return Date.now() - lastTs > SW_RELOAD_COOLDOWN_MS;
  } catch {
    return true;
  }
}

function markAutoReloaded(): void {
  try {
    sessionStorage.setItem(SW_RELOAD_GUARD_KEY, String(Date.now()));
  } catch {
    // Ignore storage access errors in restricted environments
  }
}

/**
 * Smooth, loop-safe PWA Service Worker auto-update manager.
 * Checks for new deployed builds on resume, reconnect, and periodic intervals.
 * Auto-applies seamlessly when idle; shows a compact prompt when reading/editing
 * so users never lose unsaved uploads or reading progress.
 */
export function AppUpdateManager({ deferAutoReload }: AppUpdateManagerProps) {
  const { isArabic } = useI18n();
  const [updateReady, setUpdateReady] = useState(false);
  const [applying, setApplying] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const updateSWRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const deferRef = useRef(deferAutoReload);
  deferRef.current = deferAutoReload;
  const applyingRef = useRef(false);

  const applyUpdate = useCallback(async () => {
    if (applyingRef.current || !updateSWRef.current) return;
    if (!canSafelyAutoReload()) {
      setUpdateReady(false);
      return;
    }
    applyingRef.current = true;
    setApplying(true);
    markAutoReloaded();
    try {
      await updateSWRef.current(true);
    } catch {
      applyingRef.current = false;
      setApplying(false);
    }
  }, []);

  useEffect(() => {
    if (!import.meta.env.PROD || typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }

    let cancelled = false;
    let checkIntervalId: number | null = null;
    let activeRegistration: ServiceWorkerRegistration | null = null;
    let lastCheckTs = 0;
    const hadController = Boolean(navigator.serviceWorker.controller);

    const triggerUpdateCheck = () => {
      if (!activeRegistration || navigator.onLine === false) return;
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastCheckTs < 10_000) return;
      lastCheckTs = now;
      void activeRegistration.update().catch(() => {
        // Ignore transient update-check errors while offline or throttled
      });
    };

    const handleControllerChange = () => {
      if (cancelled || applyingRef.current || !hadController) return;
      if (!deferRef.current && canSafelyAutoReload()) {
        markAutoReloaded();
        window.location.reload();
      }
    };

    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

    void import('virtual:pwa-register')
      .then(({ registerSW }) => {
        if (cancelled) return;
        const updateSW = registerSW({
          immediate: true,
          onRegisteredSW(_swUrl, registration) {
            if (cancelled || !registration) return;
            activeRegistration = registration;
            checkIntervalId = window.setInterval(triggerUpdateCheck, SW_UPDATE_CHECK_INTERVAL_MS);
          },
          onNeedRefresh() {
            if (cancelled) return;
            if (!deferRef.current && !canSafelyAutoReload()) return;
            setDismissed(false);
            setUpdateReady(true);
          },
          onRegisterError() {
            // Silently ignore registration errors in unsupported iframes/webviews
          },
        });
        updateSWRef.current = updateSW;
      })
      .catch(() => {
        // virtual:pwa-register is unavailable in non-PWA builds
      });

    window.addEventListener('online', triggerUpdateCheck);
    document.addEventListener('visibilitychange', triggerUpdateCheck);

    return () => {
      cancelled = true;
      if (checkIntervalId !== null) window.clearInterval(checkIntervalId);
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      window.removeEventListener('online', triggerUpdateCheck);
      document.removeEventListener('visibilitychange', triggerUpdateCheck);
    };
  }, []);

  // When a new build is ready and the user is NOT actively reading or editing,
  // auto-apply smoothly after a brief visual notice so they always run the latest version.
  useEffect(() => {
    if (!updateReady || deferAutoReload || applying) return;
    if (!canSafelyAutoReload()) return;
    const timer = window.setTimeout(() => {
      void applyUpdate();
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [updateReady, deferAutoReload, applying, applyUpdate]);

  if (!updateReady || dismissed) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed bottom-20 md:bottom-5 ${
        isArabic ? 'right-4 left-4 sm:left-auto' : 'left-4 right-4 sm:right-auto'
      } z-50 max-w-sm flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-[#07090F] border border-blue-500/70 text-white shadow-2xl shadow-blue-950/60`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <RefreshCw
          className={`w-4 h-4 text-blue-400 shrink-0 ${applying || !deferAutoReload ? 'animate-spin' : ''}`}
        />
        <span className="text-xs font-semibold text-zinc-100 leading-snug">
          {applying || !deferAutoReload
            ? isArabic
              ? 'جاري تطبيق التحديث الجديد تلقائياً...'
              : 'Applying the latest update...'
            : isArabic
            ? 'يتوفر تحديث جديد للتطبيق.'
            : 'A new app update is available.'}
        </span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {deferAutoReload && !applying && (
          <button
            type="button"
            onClick={() => void applyUpdate()}
            className="px-3 py-1.5 min-h-[32px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-[11px] font-bold text-white transition-all cursor-pointer whitespace-nowrap"
          >
            {isArabic ? 'تحديث الآن' : 'Update'}
          </button>
        )}
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label={isArabic ? 'إغلاق' : 'Close'}
          className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-blue-950/60 transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
