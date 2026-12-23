import { useEffect, useRef, useState } from 'react';
import { BookOpen, Loader2, RefreshCw } from 'lucide-react';
import { sanitizeMediaSrc } from '../utils/security';

interface SafeImageProps {
  src: string | undefined | null;
  alt: string;
  className?: string;
  fallbackTitle?: string;
  eager?: boolean;
  showSpinner?: boolean;
  onRetry?: () => void;
  retryLabel?: string;
}

const DIRECT_DATA_URL_MAX_LEN = 260_000;

export function SafeImage({
  src,
  alt,
  className = '',
  fallbackTitle,
  eager = false,
  showSpinner = false,
  onRetry,
  retryLabel = 'إعادة المحاولة',
}: SafeImageProps) {
  const safeSrc = sanitizeMediaSrc(src);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const placeholderRef = useRef<HTMLDivElement | null>(null);

  const [inRange, setInRange] = useState<boolean>(
    () => eager || typeof IntersectionObserver === 'undefined'
  );
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(Boolean(safeSrc));
  const [blobEntry, setBlobEntry] = useState<{ source: string; objectUrl: string } | null>(null);
  const [usedRawDataFallback, setUsedRawDataFallback] = useState(false);
  const [retriedNoReferrer, setRetriedNoReferrer] = useState(false);

  const isDataUrl = Boolean(safeSrc && safeSrc.startsWith('data:image/'));
  const needsAsyncBlob = Boolean(isDataUrl && safeSrc && safeSrc.length > DIRECT_DATA_URL_MAX_LEN);
  const isExternalUrl = Boolean(
    safeSrc && (safeSrc.startsWith('https://') || safeSrc.startsWith('http://'))
  );

  // Progressive viewport activation (1100px preload margin): ensures 41+ manga pages
  // never decode simultaneously on mount while loading smoothly ahead of scroll.
  useEffect(() => {
    if (eager || inRange) return;
    const node = placeholderRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setInRange(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting || entry.intersectionRatio > 0) {
            setInRange(true);
            observer.disconnect();
            break;
          }
        }
      },
      { rootMargin: '1100px 0px' }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [eager, inRange]);

  // Reset image states when src changes
  useEffect(() => {
    setFailed(false);
    setUsedRawDataFallback(false);
    setRetriedNoReferrer(false);
    setLoading(Boolean(safeSrc));

    if (!inRange || !safeSrc || !needsAsyncBlob || typeof URL === 'undefined' || !URL.createObjectURL) {
      setBlobEntry(null);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;

    // Native off-main-thread Blob conversion for unusually large data URLs (zero JS atob loop)
    void fetch(safeSrc)
      .then((res) => res.blob())
      .then((blob) => {
        if (cancelled) return;
        createdUrl = URL.createObjectURL(blob);
        setBlobEntry({ source: safeSrc, objectUrl: createdUrl });
      })
      .catch(() => {
        if (!cancelled) setUsedRawDataFallback(true);
      });

    return () => {
      cancelled = true;
      if (createdUrl) {
        try {
          URL.revokeObjectURL(createdUrl);
        } catch {
          // ignore revoke errors
        }
      }
    };
  }, [safeSrc, needsAsyncBlob, inRange]);

  const activeBlobUrl =
    needsAsyncBlob && safeSrc && blobEntry && blobEntry.source === safeSrc
      ? blobEntry.objectUrl
      : null;

  const effectiveSrc = needsAsyncBlob
    ? usedRawDataFallback
      ? safeSrc
      : activeBlobUrl
    : safeSrc;

  // Clear loading spinner immediately if browser already decoded the image from cache
  useEffect(() => {
    const el = imgRef.current;
    if (inRange && el && effectiveSrc && el.complete && el.naturalWidth > 0) {
      setLoading(false);
    }
  }, [effectiveSrc, inRange]);

  if (!safeSrc || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-2.5 bg-gradient-to-br from-zinc-900 via-zinc-950 to-zinc-900 border border-zinc-800 text-zinc-500 p-6 min-h-[220px] text-center ${className}`}
        role="img"
        aria-label={alt}
      >
        <BookOpen className="w-8 h-8 text-zinc-600" />
        <span className="text-xs font-medium text-zinc-400 line-clamp-2">
          {fallbackTitle || alt}
        </span>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-xs font-bold text-white transition-all cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{retryLabel}</span>
          </button>
        )}
      </div>
    );
  }

  // Defer off-screen pages until near viewport so 41+ pages display without freezing Android/WebView
  if (!inRange || !effectiveSrc) {
    if (!showSpinner) {
      return (
        <div
          ref={placeholderRef}
          className={`bg-zinc-950 ${className}`}
          aria-label={alt}
        />
      );
    }
    return (
      <div
        ref={placeholderRef}
        className={`relative w-full min-h-[260px] bg-zinc-950 flex items-center justify-center ${className}`}
        aria-label={alt}
      >
        <div className="w-10 h-10 rounded-full bg-black/75 border border-blue-500/40 flex items-center justify-center shadow-lg">
          <Loader2 className="w-5 h-5 text-blue-400 animate-spin" />
        </div>
      </div>
    );
  }

  const imageEl = (
    <img
      ref={imgRef}
      src={effectiveSrc}
      alt={alt}
      referrerPolicy={isExternalUrl && !retriedNoReferrer ? 'no-referrer' : undefined}
      loading="eager"
      decoding="async"
      onLoad={() => setLoading(false)}
      onError={() => {
        if (needsAsyncBlob && activeBlobUrl && !usedRawDataFallback) {
          setUsedRawDataFallback(true);
          setLoading(true);
          return;
        }
        if (isExternalUrl && !retriedNoReferrer) {
          setRetriedNoReferrer(true);
          setLoading(true);
          return;
        }
        setLoading(false);
        setFailed(true);
      }}
      className={className}
    />
  );

  if (!showSpinner) {
    return imageEl;
  }

  return (
    <div className={`relative w-full ${loading ? 'min-h-[220px] bg-zinc-950' : ''}`}>
      {imageEl}
      {loading && (
        <div
          className="absolute inset-0 flex items-center justify-center bg-zinc-950/70 backdrop-blur-[1px] pointer-events-none"
          aria-hidden="true"
        >
          <div className="w-10 h-10 rounded-full bg-black/75 border border-blue-500/40 flex items-center justify-center shadow-lg">
            <Loader2 className="w-5 h-5 text-blue-400 animate-spin" />
          </div>
        </div>
      )}
    </div>
  );
}
