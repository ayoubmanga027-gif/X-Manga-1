import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownAZ,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Columns,
  Eye,
  FileImage,
  GripVertical,
  Home,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  RefreshCw,
  Rows,
  Trash2,
  X,
} from 'lucide-react';
import { BLUEPRINT_LIMITS, isSafeMediaUrl, normalizeExternalUrl } from '../utils/security';
import { isLikelyImageFile, naturalCompareFilenames } from '../utils/storageUpload';
import {
  getPhotosPermissionBucket,
  isPhotosUploadAllowed,
  PERMISSIONS_CHANGED_EVENT,
  PermBucket,
  setPhotosPermissionBucket,
  setSpecificPhotosCount,
} from '../utils/appPermissions';
import { SafeImage } from './SafeImage';

export interface ScheduledPage {
  uid: string;
  url: string;
  name: string;
  file?: File;
  sizeBytes?: number;
}

interface ChapterPagesSchedulerProps {
  mangaId: string;
  chapterKey: string;
  pages: ScheduledPage[];
  onChange: (next: ScheduledPage[]) => void;
  onUploadingChange?: (uploading: boolean) => void;
  isArabic: boolean;
  isOwner?: boolean;
  onNotify: (type: 'ok' | 'err', text: string) => void;
}

function makePageUid(): string {
  return `pg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function estimatePageBytes(page: ScheduledPage): number {
  if (page.file instanceof File) return page.file.size;
  if (typeof page.sizeBytes === 'number' && page.sizeBytes > 0) return page.sizeBytes;
  if (page.url.startsWith('data:image/')) {
    const commaIdx = page.url.indexOf(',');
    if (commaIdx > 0) {
      return Math.max(0, Math.round(((page.url.length - commaIdx - 1) * 3) / 4));
    }
  }
  return 0;
}

export const ChapterPagesScheduler = memo(function ChapterPagesScheduler({
  mangaId,
  chapterKey,
  pages,
  onChange,
  onUploadingChange,
  isArabic,
  isOwner = false,
  onNotify,
}: ChapterPagesSchedulerProps) {
  const tr = (ar: string, en: string) => (isArabic ? ar : en);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const latestPagesRef = useRef<ScheduledPage[]>(pages);
  latestPagesRef.current = pages;

  const browserChannel = useMemo(
    () => `chb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    []
  );
  const maxPages = BLUEPRINT_LIMITS.pagesMax;
  const remainingSlots = Math.max(0, maxPages - pages.length);

  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [showBulkUrls, setShowBulkUrls] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [photosBucket, setPhotosBucket] = useState<PermBucket>(() => getPhotosPermissionBucket());
  const photosAllowed = photosBucket !== 'not_allowed';

  // Mini-browser state inside the upload box
  const defaultUploadUrl = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const qs = new URLSearchParams({
      embed: 'chapter-upload',
      channel: browserChannel,
      mangaId: mangaId || '',
      chapterKey: chapterKey || '',
      lang: isArabic ? 'ar' : 'en',
      max: String(maxPages),
      remaining: String(remainingSlots),
      allowed: photosAllowed ? '1' : '0',
    });
    return `${origin}/?${qs.toString()}`;
    // Keep initial iframe src stable so navigating or uploading never reloads the iframe
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [browserChannel, mangaId, chapterKey]);

  const [frameReloadKey, setFrameReloadKey] = useState(0);
  const [frameLoading, setFrameLoading] = useState(true);
  const [browserExpanded, setBrowserExpanded] = useState(false);

  // Viewer modal for already-uploaded / external URL pages only (no local file previews)
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewMode, setPreviewMode] = useState<'vertical' | 'single'>('vertical');
  const [previewIndex, setPreviewIndex] = useState(0);

  useEffect(() => {
    onUploadingChange?.(false);
  }, [onUploadingChange]);

  useEffect(() => {
    const onSync = () => setPhotosBucket(getPhotosPermissionBucket());
    window.addEventListener(PERMISSIONS_CHANGED_EVENT, onSync);
    return () => window.removeEventListener(PERMISSIONS_CHANGED_EVENT, onSync);
  }, []);

  const commitPages = useCallback(
    (next: ScheduledPage[]) => {
      latestPagesRef.current = next;
      onChange(next);
    },
    [onChange]
  );

  const summary = useMemo(() => {
    let rawFilesCount = 0;
    let remoteUrlsCount = 0;
    let totalBytes = 0;
    for (const p of pages) {
      if (p.file instanceof File) {
        rawFilesCount += 1;
      } else if (p.url) {
        remoteUrlsCount += 1;
      }
      totalBytes += estimatePageBytes(p);
    }
    return { rawFilesCount, remoteUrlsCount, totalBytes };
  }, [pages]);

  const remotePreviewPages = useMemo(
    () => pages.filter((p) => !(p.file instanceof File) && Boolean(p.url)),
    [pages]
  );

  const progressBadgeColor = useMemo(() => {
    if (pages.length >= maxPages) return 'border-blue-400 bg-blue-600/30 text-white';
    if (pages.length >= 40) return 'border-blue-500/60 bg-blue-600/20 text-blue-200';
    return 'border-zinc-800 bg-[#07090F] text-zinc-300';
  }, [pages.length, maxPages]);

  const handleQueueFiles = useCallback(
    (fileList: FileList | File[], fromSpecificPicker = false): number => {
      setUploadError(null);
      if (!isPhotosUploadAllowed()) {
        setUploadError(
          tr(
            'إذن السماح بالصور متوقف حالياً؛ فعّل إذن الصور من لوحة تحكم المالك أولاً.',
            'Photos permission is currently disabled; enable Allow Photos from Owner Dashboard first.'
          )
        );
        return 0;
      }

      const rawFiles = Array.from(fileList).filter((f) => isLikelyImageFile(f));
      if (rawFiles.length === 0) {
        setUploadError(tr('يرجى اختيار صور صالحة (JPG / PNG / WebP).', 'Please select valid image files.'));
        return 0;
      }

      if (fromSpecificPicker || getPhotosPermissionBucket() === 'limited') {
        setSpecificPhotosCount(rawFiles.length);
        if (fromSpecificPicker && getPhotosPermissionBucket() !== 'allowed') {
          setPhotosPermissionBucket('limited');
        }
      }

      const currentPages = latestPagesRef.current;
      const availSlots = Math.max(0, maxPages - currentPages.length);
      if (availSlots <= 0) {
        setUploadError(
          tr(`وصلت إلى الحد الأقصى (${maxPages} صفحة للفصل).`, `Maximum reached (${maxPages} pages).`)
        );
        return 0;
      }

      const sortedFiles = [...rawFiles]
        .sort((a, b) => naturalCompareFilenames(a.name || '', b.name || ''))
        .slice(0, availSlots);

      if (rawFiles.length > availSlots) {
        onNotify(
          'err',
          tr(
            `تم اختيار أول ${availSlots} صورة فقط للبقاء ضمن الحد الأقصى (${maxPages}).`,
            `Queued the first ${availSlots} images to stay within ${maxPages}.`
          )
        );
      }

      const queued: ScheduledPage[] = sortedFiles.map((file, idx) => ({
        uid: makePageUid(),
        url: '',
        name: file.name || `page_${currentPages.length + idx + 1}.jpg`,
        file,
        sizeBytes: file.size,
      }));

      const batchBytes = queued.reduce((sum, item) => sum + (item.sizeBytes || 0), 0);
      commitPages([...currentPages, ...queued]);
      onNotify(
        'ok',
        tr(
          `تمت إضافة ${queued.length} صورة (${formatByteSize(batchBytes) || '0 KB'}) للرفع المباشر — اضغط «نشر الفصل» لرفعها.`,
          `Queued ${queued.length} image(s) (${formatByteSize(batchBytes) || '0 KB'}) for direct cloud upload — click Publish Chapter.`
        )
      );
      return queued.length;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [commitPages, maxPages, isArabic, onNotify]
  );

  const postStateToBrowser = useCallback(() => {
    const targetWin = iframeRef.current?.contentWindow;
    if (!targetWin) return;
    try {
      targetWin.postMessage(
        {
          source: 'xmanga-upload-host',
          type: 'SYNC_STATE',
          channel: browserChannel,
          remainingSlots,
          maxPages,
          photosAllowed,
          isArabic,
        },
        window.location.origin
      );
    } catch {
      // Cross-origin page is currently loaded inside the mini-browser; ignore sync
    }
  }, [browserChannel, remainingSlots, maxPages, photosAllowed, isArabic]);

  // Keep the embedded site upload page synced with remaining slots & permissions
  useEffect(() => {
    postStateToBrowser();
  }, [postStateToBrowser]);

  // Receive selected phone files / URLs from the embedded site upload page
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as
        | {
            source?: string;
            type?: string;
            channel?: string;
            files?: File[];
            urls?: string[];
          }
        | undefined;
      if (!data || data.source !== 'xmanga-upload-browser') return;
      if (data.channel && data.channel !== browserChannel) return;

      const reply = (payload: Record<string, unknown>) => {
        try {
          iframeRef.current?.contentWindow?.postMessage(
            { source: 'xmanga-upload-host', channel: browserChannel, ...payload },
            window.location.origin
          );
        } catch {
          // ignore
        }
      };

      if (data.type === 'READY') {
        postStateToBrowser();
      } else if (data.type === 'UPLOAD_FILES' && Array.isArray(data.files)) {
        const added = handleQueueFiles(data.files, true);
        if (added > 0) {
          reply({ type: 'ACK_FILES', count: added });
        } else {
          reply({
            type: 'ERROR',
            message: tr(
              'تعذرت إضافة الصور (تحقق من إذن الصور أو الحد الأقصى للصفحات).',
              'Could not add images (check photo permission or max page limit).'
            ),
          });
        }
      } else if (data.type === 'UPLOAD_URLS' && Array.isArray(data.urls)) {
        const currentPages = latestPagesRef.current;
        const valid: ScheduledPage[] = [];
        for (const rawLine of data.urls) {
          if (currentPages.length + valid.length >= maxPages) break;
          const normalized = normalizeExternalUrl(rawLine);
          if (!isSafeMediaUrl(normalized)) continue;
          const tail =
            normalized.split('?')[0].split('/').pop() ||
            `page_${currentPages.length + valid.length + 1}`;
          valid.push({ uid: makePageUid(), url: normalized, name: tail });
        }
        if (valid.length > 0) {
          commitPages([...currentPages, ...valid]);
          onNotify('ok', tr(`تمت إضافة ${valid.length} رابط صورة بنجاح.`, `Added ${valid.length} image URL(s).`));
          reply({ type: 'ACK_URLS', count: valid.length });
        } else {
          reply({
            type: 'ERROR',
            message: tr('لم يتم العثور على روابط صور صالحة.', 'No valid image URLs found.'),
          });
        }
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [browserChannel, commitPages, handleQueueFiles, maxPages, onNotify, postStateToBrowser, isArabic]);

  const handleBrowserReload = () => {
    setFrameLoading(true);
    setFrameReloadKey((k) => k + 1);
  };

  const handleBrowserHome = () => {
    handleBrowserReload();
  };

  const handleImportBulkUrls = () => {
    setUploadError(null);
    const lines = bulkText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    const currentPages = latestPagesRef.current;
    const valid: ScheduledPage[] = [];
    let invalidCount = 0;

    for (const line of lines) {
      if (currentPages.length + valid.length >= maxPages) break;
      const normalized = normalizeExternalUrl(line);
      if (!isSafeMediaUrl(normalized)) {
        invalidCount++;
        continue;
      }
      const tail =
        normalized.split('?')[0].split('/').pop() || `page_${currentPages.length + valid.length + 1}`;
      valid.push({
        uid: makePageUid(),
        url: normalized,
        name: tail,
      });
    }

    if (valid.length > 0) {
      commitPages([...currentPages, ...valid]);
      setBulkText('');
      onNotify(
        'ok',
        tr(
          `تمت إضافة ${valid.length} رابط صورة بنجاح.`,
          `Added ${valid.length} image URL(s).`
        )
      );
    }
    if (invalidCount > 0) {
      setUploadError(
        tr(
          `تم تجاهل ${invalidCount} رابط غير صالح (يجب أن يبدأ بـ https:// أو يكون رابطاً آمناً).`,
          `Skipped ${invalidCount} invalid URL(s). Links must start with https://.`
        )
      );
    }
  };

  const movePage = (fromIndex: number, toIndex: number) => {
    const current = latestPagesRef.current;
    const target = Math.min(Math.max(0, toIndex), current.length - 1);
    if (fromIndex === target || fromIndex < 0 || fromIndex >= current.length) return;
    const next = [...current];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(target, 0, moved);
    commitPages(next);
  };

  const removePage = (uid: string) => {
    commitPages(latestPagesRef.current.filter((p) => p.uid !== uid));
  };

  const sortByNameNatural = () => {
    const sorted = [...latestPagesRef.current].sort((a, b) => naturalCompareFilenames(a.name, b.name));
    commitPages(sorted);
    onNotify('ok', tr('تم ترتيب الصفحات تلقائياً حسب الرقم والاسم.', 'Pages auto-sorted naturally.'));
  };

  const reverseOrder = () => {
    commitPages([...latestPagesRef.current].reverse());
    onNotify('ok', tr('تم عكس ترتيب الصفحات.', 'Page order reversed.'));
  };

  const openRemotePreview = (uid: string) => {
    const idx = remotePreviewPages.findIndex((p) => p.uid === uid);
    if (idx === -1) return;
    setPreviewIndex(idx);
    setPreviewOpen(true);
  };

  const activeRemotePage = remotePreviewPages[previewIndex];

  return (
    <div className="space-y-4">
      {/* Header Row & Count/Size Badge */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs sm:text-sm font-bold text-white">
            {tr(
              'رفع وجدولة صفحات الفصل (يدعم حتى 120 صفحة و 25MB+ مباشرة)',
              'Upload & Schedule Chapter Pages (up to 120 pages, 25MB+ direct upload)'
            )}
          </h4>
          <p className="text-[11px] text-zinc-400 mt-0.5">
            {tr(
              'يتم اختيار الصور وإضافتها للرفع المباشر فوراً دون تجهيز أو ضغط أو عرض محلي على الجهاز.',
              'Selected images queue immediately for direct cloud upload with no local preparation or preview.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {summary.totalBytes > 0 && (
            <span className="inline-flex items-center px-3 py-1 rounded-xl border border-blue-500/40 bg-[#0B1220] font-mono-num text-xs font-bold text-blue-200">
              {formatByteSize(summary.totalBytes)}
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl border font-mono-num text-xs font-bold ${progressBadgeColor}`}
          >
            <span>{pages.length}</span>
            <span>/</span>
            <span>{maxPages}</span>
            <span>{tr('صفحة', 'pages')}</span>
          </span>
        </div>
      </div>

      {/* Embedded Mini-Browser inside the Upload Box */}
      <div className="rounded-2xl border border-blue-500/50 bg-[#07090F] overflow-hidden shadow-lg shadow-black/40">
        {/* Mini-Browser Toolbar (URL hidden for moderator/admin protection) */}
        <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-2 bg-[#0B1220] border-b border-blue-500/30">
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled
              aria-label={tr('رجوع', 'Back')}
              title={tr('رجوع', 'Back')}
              className="p-1.5 rounded-lg bg-[#07090F] border border-zinc-800 text-zinc-200 disabled:opacity-35"
            >
              {isArabic ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              disabled
              aria-label={tr('تقدم', 'Forward')}
              title={tr('تقدم', 'Forward')}
              className="p-1.5 rounded-lg bg-[#07090F] border border-zinc-800 text-zinc-200 disabled:opacity-35"
            >
              {isArabic ? <ChevronLeft className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={handleBrowserReload}
              title={tr('إعادة تحميل', 'Reload')}
              className="p-1.5 rounded-lg bg-[#07090F] hover:bg-blue-950/70 border border-zinc-800 hover:border-blue-500/60 text-blue-300 hover:text-white cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${frameLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={handleBrowserHome}
              title={tr('صفحة رفع الموقع', 'Site Upload Page')}
              className="p-1.5 rounded-lg bg-[#07090F] hover:bg-blue-950/70 border border-zinc-800 hover:border-blue-500/60 text-blue-400 hover:text-white cursor-pointer"
            >
              <Home className="w-3.5 h-3.5" />
            </button>
          </div>

          <div
            role="status"
            aria-label={tr('صفحة رفع محمية — الرابط مخفي', 'Protected upload page — URL hidden')}
            className="flex-1 min-w-[140px] flex items-center justify-between gap-2 px-2.5 h-8 rounded-lg bg-[#07090F] border border-blue-500/30 select-none"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <Lock className="w-3 h-3 text-blue-400 shrink-0" />
              <span className="text-[11px] font-bold text-zinc-200 truncate">
                {tr('صفحة الرفع المحمية', 'Protected Upload Page')}
              </span>
            </div>
            <span className="hidden sm:inline-block text-[10px] font-mono text-zinc-500 tracking-widest shrink-0" aria-hidden="true">
              ••••••••••••
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setShowBulkUrls((v) => !v)}
              title={tr('استيراد روابط مباشرة دفعة واحدة', 'Bulk Import Direct URLs')}
              className={`p-1.5 rounded-lg border cursor-pointer ${
                showBulkUrls
                  ? 'bg-blue-600 border-blue-500 text-white'
                  : 'bg-[#07090F] hover:bg-blue-950/70 border-zinc-800 hover:border-blue-500/60 text-blue-300'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setBrowserExpanded((v) => !v)}
              title={browserExpanded ? tr('تصغير المتصفح', 'Compact browser') : tr('توسيع المتصفح', 'Expand browser')}
              className="p-1.5 rounded-lg bg-[#07090F] hover:bg-blue-950/70 border border-zinc-800 hover:border-blue-500/60 text-zinc-200 hover:text-white cursor-pointer"
            >
              {browserExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {!photosAllowed && (
          <div className="px-3 py-2 bg-[#101218] border-b border-blue-500/40 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-200">
            <span>{tr('إذن الوصول إلى الصور متوقف حالياً.', 'Photo access permission is paused.')}</span>
            {isOwner && (
              <button
                type="button"
                onClick={() => {
                  setPhotosPermissionBucket('allowed');
                  setPhotosBucket('allowed');
                  onNotify('ok', tr('تم السماح بالصور بنجاح.', 'Photos permission allowed.'));
                }}
                className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white font-bold cursor-pointer"
              >
                {tr('السماح بالصور الآن', 'Allow Photos Now')}
              </button>
            )}
          </div>
        )}

        {/* Live Protected Browser Frame */}
        <div
          className={`relative w-full bg-[#07090F] transition-all duration-200 ${
            browserExpanded ? 'h-[520px]' : 'h-[340px]'
          }`}
        >
          {frameLoading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#07090F]/80 pointer-events-none">
              <Loader2 className="w-6 h-6 text-blue-400 animate-spin" />
            </div>
          )}
          <iframe
            ref={iframeRef}
            key={`${defaultUploadUrl}__${frameReloadKey}`}
            src={defaultUploadUrl}
            title={tr('متصفح رفع فصول المانغا', 'Chapter Upload Mini-Browser')}
            referrerPolicy="no-referrer"
            onLoad={() => {
              setFrameLoading(false);
              postStateToBrowser();
            }}
            allow="clipboard-read; clipboard-write"
            className="w-full h-full border-0 bg-[#07090F]"
          />
        </div>
      </div>

      {uploadError && (
        <div className="rounded-xl bg-[#07090F] border border-blue-500/50 p-3.5 text-xs text-blue-200 leading-relaxed">
          {uploadError}
        </div>
      )}

      {/* Bulk Direct URLs Importer */}
      {showBulkUrls && (
        <div className="rounded-2xl bg-[#07090F] border border-zinc-800 p-4 space-y-3">
          <div className="text-xs font-bold text-blue-300">
            {tr(
              'الصق روابط صور الصفحات (رابط واحد في كل سطر — يقبل روابط فيسبوك والروابط المباشرة)',
              'Paste direct page image URLs (one URL per line — supports Facebook and direct links)'
            )}
          </div>
          <textarea
            rows={5}
            dir="ltr"
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={'https://example.com/ch1/page-01.jpg\nhttps://example.com/ch1/page-02.jpg\n...'}
            className="w-full p-3 rounded-xl bg-[#101218] border border-zinc-800 focus:border-blue-500 focus:outline-none text-xs font-mono text-zinc-100"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleImportBulkUrls}
              className="px-4 py-2 min-h-[38px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold transition-all cursor-pointer whitespace-nowrap"
            >
              {tr('إضافة الروابط', 'Add URLs')}
            </button>
            <button
              type="button"
              onClick={() => setShowBulkUrls(false)}
              className="px-3.5 py-2 min-h-[38px] rounded-xl bg-[#101218] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/60 text-zinc-300 text-xs font-semibold transition-all cursor-pointer"
            >
              {tr('إخفاء', 'Hide')}
            </button>
          </div>
        </div>
      )}

      {/* Upload Queue Summary Bar */}
      {pages.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 bg-[#0B1220] border border-blue-500/40 rounded-xl px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-2.5 text-xs text-blue-200 font-bold">
            <CheckCircle2 className="w-4 h-4 text-blue-400 shrink-0" />
            <span>
              {summary.rawFilesCount > 0 && summary.remoteUrlsCount > 0
                ? tr(
                    `${summary.rawFilesCount} ملف جاهز للرفع المباشر · ${summary.remoteUrlsCount} رابط محفوظ`,
                    `${summary.rawFilesCount} file(s) queued for upload · ${summary.remoteUrlsCount} saved URL(s)`
                  )
                : summary.rawFilesCount > 0
                ? tr(
                    `${summary.rawFilesCount} ملف جاهز للرفع المباشر عند الضغط على «نشر الفصل»`,
                    `${summary.rawFilesCount} file(s) queued for direct cloud upload on publish`
                  )
                : tr(
                    `${summary.remoteUrlsCount} صفحة مضافة وجاهزة للنشر`,
                    `${summary.remoteUrlsCount} page(s) ready to publish`
                  )}
            </span>
            {summary.totalBytes > 0 && (
              <span className="font-mono-num text-[11px] text-zinc-300" dir="ltr">
                ({formatByteSize(summary.totalBytes)})
              </span>
            )}
          </div>

          {remotePreviewPages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setPreviewIndex(0);
                setPreviewOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg bg-blue-600 hover:bg-blue-500 border border-blue-500 text-xs font-bold text-white transition-all cursor-pointer whitespace-nowrap"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>{tr('معاينة الروابط المحفوظة', 'Preview Saved Pages')}</span>
            </button>
          )}
        </div>
      )}

      {/* Scheduling Toolbar */}
      {pages.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#07090F] border border-zinc-800 rounded-xl p-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={sortByNameNatural}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg bg-[#101218] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-xs font-semibold text-zinc-100 transition-all cursor-pointer whitespace-nowrap"
            >
              <ArrowDownAZ className="w-3.5 h-3.5 text-blue-400" />
              <span>{tr('ترتيب تلقائي (1→N)', 'Auto-Sort (1→N)')}</span>
            </button>

            <button
              type="button"
              onClick={reverseOrder}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg bg-[#101218] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-xs font-semibold text-zinc-100 transition-all cursor-pointer whitespace-nowrap"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-blue-400" />
              <span>{tr('عكس الترتيب', 'Reverse')}</span>
            </button>

            {confirmClear ? (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    commitPages([]);
                    setConfirmClear(false);
                  }}
                  className="px-3 py-1.5 min-h-[36px] rounded-lg bg-blue-600 hover:bg-blue-500 border border-blue-500 text-xs font-bold text-white cursor-pointer"
                >
                  {tr('تأكيد المسح', 'Confirm Clear')}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="px-2.5 py-1.5 min-h-[36px] rounded-lg bg-[#101218] border border-zinc-800 text-xs font-semibold text-zinc-300 cursor-pointer"
                >
                  {tr('إلغاء', 'Cancel')}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg bg-[#101218] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-xs font-semibold text-blue-300 hover:text-white transition-all cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{tr('مسح الكل', 'Clear All')}</span>
              </button>
            )}
          </div>

          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded-lg border text-xs font-bold transition-all cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-blue-600 border-blue-500 text-white'
                  : 'bg-[#101218] border-zinc-800 text-zinc-300 hover:border-blue-500/60'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>{tr('شبكة', 'Grid')}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded-lg border text-xs font-bold transition-all cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-blue-600 border-blue-500 text-white'
                  : 'bg-[#101218] border-zinc-800 text-zinc-300 hover:border-blue-500/60'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>{tr('جدول', 'Schedule Table')}</span>
            </button>
          </div>
        </div>
      )}

      {/* Clean Upload Queue Grid or Table (No local image decoding/preview on raw files) */}
      {pages.length === 0 ? (
        <div className="rounded-xl bg-[#07090F] border border-zinc-800 p-6 text-center text-xs text-zinc-500">
          {tr(
            'لم تُضف أي صفحات لهذا الفصل بعد. اختر صور الفصل بالأعلى لإضافتها للرفع المباشر.',
            'No pages added yet. Select chapter images above to queue them for direct upload.'
          )}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 max-h-[520px] overflow-y-auto p-1">
          {pages.map((page, idx) => {
            const isQueuedFile = page.file instanceof File;
            const sizeLabel = formatByteSize(estimatePageBytes(page));
            return (
              <div
                key={page.uid}
                draggable
                onDragStart={() => setDragIndex(idx)}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverIndex(idx);
                }}
                onDragLeave={() => setDragOverIndex(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIndex !== null && dragIndex !== idx) {
                    movePage(dragIndex, idx);
                  }
                  setDragIndex(null);
                  setDragOverIndex(null);
                }}
                onDragEnd={() => {
                  setDragIndex(null);
                  setDragOverIndex(null);
                }}
                className={`rounded-xl bg-[#07090F] border p-2.5 space-y-2 transition-all cursor-grab active:cursor-grabbing ${
                  dragOverIndex === idx
                    ? 'border-blue-400 ring-2 ring-blue-500/40'
                    : 'border-zinc-800 hover:border-blue-500/60'
                }`}
              >
                {isQueuedFile ? (
                  <div className="relative aspect-[3/4] rounded-lg overflow-hidden bg-[#0B1220] border border-blue-500/30 flex flex-col items-center justify-center gap-2 p-2 text-center">
                    <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400">
                      <FileImage className="w-5 h-5" />
                    </div>
                    <span className="text-[10px] font-bold text-blue-200">
                      {tr('جاهز للرفع المباشر', 'Ready to Upload')}
                    </span>
                    {sizeLabel && (
                      <span className="font-mono-num text-[10px] text-zinc-400" dir="ltr">
                        {sizeLabel}
                      </span>
                    )}
                    <span className="absolute top-1.5 right-1.5 px-2 py-0.5 rounded-md bg-blue-600 text-white font-mono-num text-[11px] font-bold shadow">
                      #{idx + 1}
                    </span>
                    <span className="absolute top-1.5 left-1.5 p-1 rounded-md bg-black/70 text-zinc-200">
                      <GripVertical className="w-3.5 h-3.5" />
                    </span>
                  </div>
                ) : (
                  <div
                    onClick={() => openRemotePreview(page.uid)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openRemotePreview(page.uid);
                      }
                    }}
                    className="relative aspect-[3/4] rounded-lg overflow-hidden bg-zinc-950 border border-zinc-900 cursor-pointer group"
                  >
                    <SafeImage
                      src={page.url}
                      alt={page.name}
                      fallbackTitle={`#${idx + 1}`}
                      eager={idx < 8}
                      className="w-full h-full object-cover pointer-events-none"
                    />
                    <span className="absolute top-1.5 right-1.5 px-2 py-0.5 rounded-md bg-blue-600 text-white font-mono-num text-[11px] font-bold shadow">
                      #{idx + 1}
                    </span>
                    <span className="absolute top-1.5 left-1.5 p-1 rounded-md bg-black/70 text-zinc-200">
                      <GripVertical className="w-3.5 h-3.5" />
                    </span>
                    <span className="absolute bottom-1.5 left-1.5 p-1 rounded-md bg-black/75 text-blue-300 opacity-80 group-hover:opacity-100">
                      <Eye className="w-3 h-3" />
                    </span>
                  </div>
                )}

                <div className="text-[10px] text-zinc-300 truncate font-mono" dir="ltr" title={page.name}>
                  {page.name}
                </div>

                <div className="flex items-center justify-between gap-1">
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => movePage(idx, idx - 1)}
                      title={tr('تقديم', 'Move up')}
                      className="p-1.5 rounded-lg bg-[#101218] hover:bg-blue-950/70 border border-zinc-800 hover:border-blue-500/60 text-zinc-200 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="w-3 h-3 text-blue-400" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === pages.length - 1}
                      onClick={() => movePage(idx, idx + 1)}
                      title={tr('تأخير', 'Move down')}
                      className="p-1.5 rounded-lg bg-[#101218] hover:bg-blue-950/70 border border-zinc-800 hover:border-blue-500/60 text-zinc-200 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="w-3 h-3 text-blue-400" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => removePage(page.uid)}
                    title={tr('حذف الصفحة', 'Remove page')}
                    className="p-1.5 rounded-lg bg-[#101218] hover:bg-blue-950/70 border border-zinc-800 hover:border-blue-500/60 text-blue-300 hover:text-white cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl bg-[#07090F] border border-zinc-800 overflow-hidden max-h-[520px] overflow-y-auto">
          <table className="w-full text-xs text-start">
            <thead className="sticky top-0 z-10 bg-[#101218] border-b border-zinc-800 text-zinc-400">
              <tr>
                <th className="py-2.5 px-3 text-start font-bold">#</th>
                <th className="py-2.5 px-3 text-start font-bold">{tr('اسم الملف / المصدر', 'Filename / Source')}</th>
                <th className="py-2.5 px-3 text-start font-bold">{tr('الحجم', 'Size')}</th>
                <th className="py-2.5 px-3 text-start font-bold">{tr('الحالة', 'Status')}</th>
                <th className="py-2.5 px-3 text-start font-bold">{tr('نقل إلى رقم', 'Move To')}</th>
                <th className="py-2.5 px-3 text-end font-bold">{tr('إجراءات', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80">
              {pages.map((page, idx) => {
                const isQueuedFile = page.file instanceof File;
                const sizeLabel = formatByteSize(estimatePageBytes(page));
                return (
                  <tr key={page.uid} className="hover:bg-blue-950/25">
                    <td className="py-2 px-3 font-mono-num font-bold text-blue-400">#{idx + 1}</td>
                    <td className="py-2 px-3 max-w-[220px]">
                      <div className="truncate font-mono text-[11px] text-zinc-200" dir="ltr">
                        {page.name}
                      </div>
                    </td>
                    <td className="py-2 px-3 font-mono-num text-[11px] text-zinc-400 whitespace-nowrap" dir="ltr">
                      {sizeLabel || '—'}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-300">
                        <CheckCircle2 className="w-3.5 h-3.5 text-blue-400" />
                        <span>
                          {isQueuedFile
                            ? tr('جاهز للرفع المباشر', 'Ready to upload')
                            : tr('رابط محفوظ', 'Saved URL')}
                        </span>
                      </span>
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="number"
                        min={1}
                        max={pages.length}
                        defaultValue={idx + 1}
                        key={`${page.uid}-${idx}`}
                        onBlur={(e) => {
                          const target = Number(e.target.value);
                          if (!Number.isNaN(target) && target >= 1 && target <= pages.length && target - 1 !== idx) {
                            movePage(idx, target - 1);
                          } else {
                            e.target.value = String(idx + 1);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            (e.target as HTMLInputElement).blur();
                          }
                        }}
                        className="w-16 min-h-[32px] px-2 rounded-lg bg-[#101218] border border-zinc-700 focus:border-blue-500 focus:outline-none text-center font-mono text-white"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <div className="flex items-center justify-end gap-1">
                        {!isQueuedFile && page.url && (
                          <button
                            type="button"
                            onClick={() => openRemotePreview(page.uid)}
                            title={tr('معاينة الرابط', 'Preview URL')}
                            className="p-1.5 rounded-lg bg-[#101218] hover:bg-blue-950/70 border border-zinc-800 hover:border-blue-500/60 text-blue-300 hover:text-white cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => movePage(idx, idx - 1)}
                          className="p-1.5 rounded-lg bg-[#101218] hover:bg-blue-950/70 border border-zinc-800 hover:border-blue-500/60 text-zinc-200 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5 text-blue-400" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === pages.length - 1}
                          onClick={() => movePage(idx, idx + 1)}
                          className="p-1.5 rounded-lg bg-[#101218] hover:bg-blue-950/70 border border-zinc-800 hover:border-blue-500/60 text-zinc-200 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5 text-blue-400" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removePage(page.uid)}
                          className="p-1.5 rounded-lg bg-[#101218] hover:bg-blue-950/70 border border-zinc-800 hover:border-blue-500/60 text-blue-300 hover:text-white cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Viewer Modal for Saved / External URLs Only */}
      {previewOpen && remotePreviewPages.length > 0 && (
        <div
          className="fixed inset-0 z-50 bg-[#05060A]/98 flex flex-col"
          role="dialog"
          aria-modal="true"
          aria-label={tr('معاينة الصفحات المحفوظة', 'Saved chapter pages preview')}
        >
          <div className="shrink-0 bg-[#07090F] border-b border-zinc-800 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-600/20 border border-blue-500/50 text-xs font-bold text-blue-300 whitespace-nowrap">
                <Eye className="w-3.5 h-3.5" />
                <span>{tr('الصفحات المحفوظة', 'Saved Pages')}</span>
              </span>
              <span className="font-mono-num text-xs font-bold text-white whitespace-nowrap">
                {previewIndex + 1} / {remotePreviewPages.length}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewMode('vertical')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl border text-xs font-bold cursor-pointer ${
                  previewMode === 'vertical'
                    ? 'bg-blue-600 border-blue-500 text-white'
                    : 'bg-[#101218] border-zinc-800 text-zinc-300 hover:border-blue-500/60'
                }`}
              >
                <Rows className="w-3.5 h-3.5" />
                <span>{tr('عمودي', 'Vertical')}</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode('single')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl border text-xs font-bold cursor-pointer ${
                  previewMode === 'single'
                    ? 'bg-blue-600 border-blue-500 text-white'
                    : 'bg-[#101218] border-zinc-800 text-zinc-300 hover:border-blue-500/60'
                }`}
              >
                <Columns className="w-3.5 h-3.5" />
                <span>{tr('صفحة بصفحة', 'Single')}</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[36px] rounded-xl bg-[#101218] hover:bg-blue-950/70 border border-zinc-800 hover:border-blue-500/60 text-xs font-bold text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>{tr('إغلاق', 'Close')}</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4">
            {previewMode === 'vertical' ? (
              <div className="max-w-3xl mx-auto space-y-2">
                {remotePreviewPages.map((p, idx) => (
                  <div key={p.uid} className="bg-black rounded-xl overflow-hidden border border-zinc-800/80">
                    <SafeImage
                      src={p.url}
                      alt={p.name}
                      eager={idx < 4}
                      showSpinner
                      fallbackTitle={`#${idx + 1} - ${p.name}`}
                      className="w-full h-auto block"
                    />
                  </div>
                ))}
              </div>
            ) : (
              activeRemotePage && (
                <div className="max-w-3xl mx-auto rounded-xl overflow-hidden border border-zinc-800 bg-black">
                  <SafeImage
                    src={activeRemotePage.url}
                    alt={activeRemotePage.name}
                    eager
                    showSpinner
                    fallbackTitle={`#${previewIndex + 1} - ${activeRemotePage.name}`}
                    className="w-full h-auto block"
                  />
                </div>
              )
            )}
          </div>

          {previewMode === 'single' && (
            <div className="shrink-0 bg-[#07090F] border-t border-zinc-800 px-4 py-3 flex items-center justify-center gap-3">
              <button
                type="button"
                disabled={previewIndex === 0}
                onClick={() => setPreviewIndex((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-xs font-bold text-white disabled:opacity-40 cursor-pointer"
              >
                {isArabic ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
                <span>{tr('السابقة', 'Previous')}</span>
              </button>
              <span className="font-mono-num text-xs font-bold text-zinc-200 px-2">
                {previewIndex + 1} / {remotePreviewPages.length}
              </span>
              <button
                type="button"
                disabled={previewIndex >= remotePreviewPages.length - 1}
                onClick={() => setPreviewIndex((i) => Math.min(remotePreviewPages.length - 1, i + 1))}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-xs font-bold text-white disabled:opacity-40 cursor-pointer"
              >
                <span>{tr('التالية', 'Next')}</span>
                {isArabic ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
