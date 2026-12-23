import { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { AdSettings } from '../types';
import { sanitizeAdIdentifier, sanitizeExternalHref } from '../utils/security';

interface AdsterraBannerSlotProps {
  adSettings: AdSettings;
  contextKey?: string;
  previewMode?: boolean;
}

const PRECONNECTED_ORIGINS = new Set<string>();

function preconnectAdOrigin(scriptUrl: string): void {
  if (typeof document === 'undefined') return;
  try {
    const origin = new URL(scriptUrl).origin;
    if (PRECONNECTED_ORIGINS.has(origin)) return;
    PRECONNECTED_ORIGINS.add(origin);

    const dns = document.createElement('link');
    dns.rel = 'dns-prefetch';
    dns.href = origin;
    document.head.appendChild(dns);

    const pre = document.createElement('link');
    pre.rel = 'preconnect';
    pre.href = origin;
    pre.crossOrigin = 'anonymous';
    document.head.appendChild(pre);
  } catch {
    // Ignore malformed URLs
  }
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function hasVisibleAdContent(el: HTMLElement): boolean {
  const hasVisibleElement = Array.from(el.children).some((child) => {
    const tag = child.tagName;
    return tag !== 'STYLE' && tag !== 'SCRIPT';
  });
  if (hasVisibleElement) return true;
  if ((el.textContent || '').trim().length > 0) return true;
  return el.scrollHeight > 16;
}

function getBoxSizeClass(width: number, height: number, isNative: boolean): string {
  if (isNative || width === 0) {
    if (height >= 220) return 'w-full min-h-[160px]';
    if (height >= 150) return 'w-full min-h-[120px]';
    return 'w-full min-h-[90px]';
  }
  if (width >= 700) return 'w-full max-w-[728px] h-[90px]';
  if (width >= 450) return 'w-full max-w-[468px] h-[60px]';
  if (width <= 180 && height >= 400) return 'w-[160px] max-w-full h-[600px]';
  if (width <= 180 && height >= 260) return 'w-[160px] max-w-full h-[300px]';
  if (height >= 220) return 'w-[300px] max-w-full h-[250px]';
  if (height >= 90) return 'w-[320px] max-w-full h-[100px]';
  return 'w-[320px] max-w-full h-[50px]';
}

export function AdsterraBannerSlot({
  adSettings,
  contextKey = 'detail',
  previewMode = false,
}: AdsterraBannerSlotProps) {
  const { isArabic } = useI18n();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const nativeHostRef = useRef<HTMLDivElement | null>(null);
  const nativeSlotRef = useRef<HTMLDivElement | null>(null);

  const [frameLoaded, setFrameLoaded] = useState(false);
  const [nativeStatus, setNativeStatus] = useState<'loading' | 'loaded' | 'empty'>('loading');
  const [reloadNonce, setReloadNonce] = useState(0);

  const safeScriptUrl = sanitizeExternalHref(adSettings.detailBannerScriptUrl);
  const safeKey = sanitizeAdIdentifier(adSettings.detailBannerKey);
  const safeContainerId = sanitizeAdIdentifier(adSettings.detailBannerContainerId);

  const hasValidBanner = Boolean(safeScriptUrl);
  const isVisible = (adSettings.detailBannerEnabled && hasValidBanner) || previewMode;

  const width =
    adSettings.detailBannerWidth > 0 ? Math.min(1200, adSettings.detailBannerWidth) : 320;
  const height =
    adSettings.detailBannerHeight > 0 ? Math.min(600, adSettings.detailBannerHeight) : 110;
  const isNative = Boolean(safeContainerId);
  const boxSizeClass = getBoxSizeClass(adSettings.detailBannerWidth, height, isNative || width === 0);

  useEffect(() => {
    if (!hasValidBanner || !safeScriptUrl) return;
    preconnectAdOrigin(safeScriptUrl);
    setFrameLoaded(false);
  }, [hasValidBanner, safeScriptUrl, safeKey, safeContainerId, width, height, contextKey, reloadNonce]);

  // Automatically retry ad loading when a mobile user reconnects from offline/weak network
  useEffect(() => {
    if (!isVisible || !hasValidBanner) return;
    const handleOnline = () => {
      if (isNative && nativeSlotRef.current && hasVisibleAdContent(nativeSlotRef.current)) {
        return;
      }
      setReloadNonce((n) => n + 1);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [isVisible, hasValidBanner, isNative]);

  // Native Banners MUST run directly in the host document DOM (Website + Capacitor WebView)
  // so Adsterra can access real origin/referrer/cookies and populate #container-... cleanly.
  // Keep #container-... mounted even if collapsed so late-arriving responses still render!
  useEffect(() => {
    if (!isVisible || !hasValidBanner || !safeScriptUrl || !safeContainerId) return;
    const hostEl = nativeHostRef.current;
    const slotEl = nativeSlotRef.current;
    if (!hostEl || !slotEl) return;

    let cancelled = false;
    slotEl.innerHTML = '';
    setNativeStatus('loading');

    const markLoadedIfPopulated = () => {
      if (cancelled) return false;
      if (hasVisibleAdContent(slotEl)) {
        setNativeStatus('loaded');
        return true;
      }
      return false;
    };

    const observer = new MutationObserver(() => {
      markLoadedIfPopulated();
    });
    observer.observe(slotEl, { childList: true, subtree: true, characterData: true });

    let postLoadTimer: number | null = null;
    const maxTimeoutTimer = window.setTimeout(() => {
      if (cancelled) return;
      if (!markLoadedIfPopulated()) {
        setNativeStatus('empty');
      }
    }, 12000);

    const script = document.createElement('script');
    script.async = true;
    script.referrerPolicy = 'no-referrer-when-downgrade';
    script.setAttribute('data-cfasync', 'false');
    script.setAttribute('fetchpriority', 'high');
    script.src = safeScriptUrl;

    script.onload = () => {
      if (cancelled) return;
      if (markLoadedIfPopulated()) return;
      postLoadTimer = window.setTimeout(() => {
        if (cancelled) return;
        if (!markLoadedIfPopulated()) {
          setNativeStatus('empty');
        }
      }, 8000);
    };

    script.onerror = () => {
      if (cancelled) return;
      if (!markLoadedIfPopulated()) {
        setNativeStatus('empty');
      }
    };

    hostEl.appendChild(script);

    return () => {
      cancelled = true;
      observer.disconnect();
      window.clearTimeout(maxTimeoutTimer);
      if (postLoadTimer !== null) {
        window.clearTimeout(postLoadTimer);
      }
      if (script.parentNode) {
        script.parentNode.removeChild(script);
      }
      slotEl.innerHTML = '';
    };
  }, [isVisible, hasValidBanner, safeScriptUrl, safeContainerId, contextKey, reloadNonce]);

  const srcDoc = useMemo(() => {
    if (!safeScriptUrl || safeContainerId) return '';
    const escapedSrc = escapeHtmlAttr(safeScriptUrl);

    const optionsScript = safeKey
      ? `<script type="text/javascript">window.atOptions=${JSON.stringify({
          key: safeKey,
          format: 'iframe',
          height,
          width,
          params: {},
        })};</script>`
      : '';

    return [
      '<!doctype html>',
      '<html><head><meta charset="utf-8" />',
      '<meta name="viewport" content="width=device-width,initial-scale=1" />',
      '<base target="_blank" />',
      '<style>html,body{margin:0;padding:0;background:transparent;display:flex;align-items:center;justify-content:center;width:100%;height:100%;overflow:hidden;}</style>',
      '</head><body>',
      optionsScript,
      `<script async fetchpriority="high" data-cfasync="false" referrerpolicy="no-referrer-when-downgrade" type="text/javascript" src="${escapedSrc}"></script>`,
      '</body></html>',
    ].join('');
  }, [safeScriptUrl, safeKey, safeContainerId, width, height]);

  if (!isVisible) return null;

  const isCollapsedLiveNative =
    isNative && hasValidBanner && !previewMode && nativeStatus === 'empty';

  return (
    <section
      aria-label={isArabic ? 'إعلان مدعوم' : 'Sponsored Banner'}
      aria-hidden={isCollapsedLiveNative ? true : undefined}
      className={
        isCollapsedLiveNative
          ? 'h-0 overflow-hidden m-0 p-0 border-0 opacity-0 pointer-events-none'
          : 'bg-[#121216] border border-zinc-800 rounded-2xl px-4 py-3 sm:px-5 space-y-2.5'
      }
    >
      {!isCollapsedLiveNative && (
        <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
          <span className="inline-flex items-center gap-1.5 font-semibold text-blue-300">
            <Sparkles className="w-3.5 h-3.5 text-blue-400" />
            <span>{isArabic ? 'إعلان ممول' : 'Sponsored'}</span>
          </span>
          {previewMode && (
            <span className="text-[11px] text-zinc-500">
              {adSettings.detailBannerEnabled
                ? isArabic
                  ? 'مفعّل فوق التقييمات'
                  : 'Enabled above ratings'
                : isArabic
                ? 'معطّل حالياً'
                : 'Currently disabled'}
            </span>
          )}
        </div>
      )}

      {!hasValidBanner ? (
        <div
          className={`w-full mx-auto ${boxSizeClass} rounded-xl bg-[#07090F] border border-dashed border-zinc-800 flex items-center justify-center px-4 text-center text-xs text-zinc-500`}
        >
          {isArabic
            ? 'الصق كود بانر Adsterra أعلاه لعرض المعاينة فوق التقييمات.'
            : 'Paste your Adsterra banner code above to preview it here.'}
        </div>
      ) : isNative ? (
        <div ref={nativeHostRef} className="w-full">
          <div
            className={`relative ${
              isCollapsedLiveNative
                ? 'h-0 overflow-hidden'
                : nativeStatus === 'loaded'
                ? 'w-full min-h-[60px] rounded-xl bg-[#07090F] border border-zinc-800/80 overflow-hidden flex items-center justify-center p-2'
                : `${boxSizeClass} rounded-xl bg-[#07090F] border border-zinc-800/80 overflow-hidden flex items-center justify-center p-2`
            }`}
          >
            {nativeStatus === 'loading' && (
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-[#0B1220]/60 animate-pulse pointer-events-none"
              />
            )}

            <div ref={nativeSlotRef} id={safeContainerId} className="w-full" />

            {previewMode && nativeStatus === 'empty' && (
              <p className="text-center text-xs text-zinc-400 px-3 py-4 leading-relaxed">
                {isArabic
                  ? 'لم يُرجع السكربت إعلاناً حتى الآن (تأكد أن رابط الموقع المسجّل في حساب Adsterra مطابق لرابط التطبيق أو الموقع الحقيقي وأن مانع الإعلانات غير مفعّل).'
                  : 'Ad script returned no content yet (ensure the registered domain in Adsterra matches your real website/app domain and no adblocker is active).'}
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="w-full flex items-center justify-center overflow-hidden">
          <div
            className={`relative ${boxSizeClass} rounded-xl bg-[#07090F] border border-zinc-800/80 overflow-hidden flex items-center justify-center`}
          >
            {!frameLoaded && (
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-[#0B1220]/60 animate-pulse pointer-events-none"
              />
            )}
            {srcDoc && (
              <iframe
                ref={iframeRef}
                key={`${safeScriptUrl}_${safeKey}_${width}x${height}_${contextKey}_${reloadNonce}`}
                srcDoc={srcDoc}
                width={width}
                height={height}
                title={isArabic ? 'بانر Adsterra الإعلاني' : 'Adsterra Banner'}
                loading="eager"
                scrolling="no"
                sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation allow-forms"
                referrerPolicy="no-referrer-when-downgrade"
                onLoad={() => setFrameLoaded(true)}
                className={`w-full border-0 transition-opacity duration-150 ${
                  frameLoaded ? 'opacity-100' : 'opacity-0'
                }`}
              />
            )}
          </div>
        </div>
      )}
    </section>
  );
}
