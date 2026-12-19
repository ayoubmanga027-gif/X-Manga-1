import { ChangeEvent, DragEvent, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownAZ,
  ArrowUp,
  ArrowUpDown,
  GripVertical,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { BLUEPRINT_LIMITS, isSafeMediaUrl } from '../utils/security';
import {
  getReadableStorageError,
  isLikelyImageFile,
  naturalCompareFilenames,
  sanitizeStorageFileName,
  uploadChapterPageWithFallback,
  validateImageFile,
} from '../utils/storageUpload';
import { SafeImage } from './SafeImage';

export interface ScheduledPage {
  uid: string;
  url: string;
  name: string;
}

interface ChapterPagesSchedulerProps {
  mangaId: string;
  chapterKey: string;
  pages: ScheduledPage[];
  onChange: (next: ScheduledPage[]) => void;
  isArabic: boolean;
  onNotify: (type: 'ok' | 'err', text: string) => void;
}

function makePageUid(): string {
  return `pg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function ChapterPagesScheduler({
  mangaId,
  chapterKey,
  pages,
  onChange,
  isArabic,
  onNotify,
}: ChapterPagesSchedulerProps) {
  const tr = (ar: string, en: string) => (isArabic ? ar : en);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadDone, setUploadDone] = useState(0);
  const [uploadTotal, setUploadTotal] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [showBulkUrls, setShowBulkUrls] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const maxPages = BLUEPRINT_LIMITS.pagesMax;
  const remainingSlots = Math.max(0, maxPages - pages.length);
  const uploadPct = uploadTotal > 0 ? Math.round((uploadDone / uploadTotal) * 100) : 0;

  const progressBadgeColor = useMemo(() => {
    if (pages.length >= maxPages) return 'border-blue-400 bg-blue-600/30 text-white';
    if (pages.length >= 40) return 'border-blue-500/60 bg-blue-600/20 text-blue-200';
    return 'border-zinc-800 bg-[#07090F] text-zinc-300';
  }, [pages.length, maxPages]);

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    setUploadError(null);
    const rawFiles = Array.from(fileList).filter((f) => isLikelyImageFile(f));
    if (rawFiles.length === 0) {
      setUploadError(tr('يرجى اختيار صور صالحة (JPG / PNG / WebP).', 'Please select valid image files.'));
      return;
    }

    if (remainingSlots <= 0) {
      setUploadError(
        tr(`وصلت إلى الحد الأقصى (${maxPages} صفحة للفصل).`, `Maximum reached (${maxPages} pages).`)
      );
      return;
    }

    // Sort naturally by filename so page_2 comes before page_10 when picking 40+ pages
    const sortedFiles = [...rawFiles]
      .sort((a, b) => naturalCompareFilenames(a.name, b.name))
      .slice(0, remainingSlots);

    if (rawFiles.length > remainingSlots) {
      onNotify(
        'err',
        tr(
          `سيتم رفع أول ${remainingSlots} صورة فقط لبلوغ الحد الأقصى (${maxPages}).`,
          `Only the first ${remainingSlots} images will be uploaded to stay within ${maxPages}.`
        )
      );
    }

    for (const f of sortedFiles) {
      const validationMsg = validateImageFile(f, isArabic);
      if (validationMsg) {
        setUploadError(validationMsg);
        return;
      }
    }

    setUploading(true);
    setUploadDone(0);
    setUploadTotal(sortedFiles.length);

    const MAX_CHAPTER_INLINE_BUDGET = 800000;
    let currentInlineChars = pages.reduce(
      (acc, p) => acc + (p.url.startsWith('data:') ? p.url.length : 0),
      0
    );

    const uploadedItems: ScheduledPage[] = [];
    let firstError: unknown = null;
    let usedFallbackAny = false;

    try {
      // Upload/process in small parallel batches (4 at a time) for speed with 40+ pages
      const batchSize = 4;
      for (let i = 0; i < sortedFiles.length; i += batchSize) {
        const slice = sortedFiles.slice(i, i + batchSize);
        const remainingFiles = sortedFiles.length - i;
        const remainingBudget = Math.max(0, MAX_CHAPTER_INLINE_BUDGET - currentInlineChars);
        const perPageBudget = Math.min(
          48000,
          Math.floor(remainingBudget / Math.max(1, remainingFiles))
        );

        const batchResults = await Promise.allSettled(
          slice.map(async (file, offset) => {
            const idx = i + offset + 1;
            const safeName = sanitizeStorageFileName(file.name);
            const path = `chapters/${mangaId}/${chapterKey}/${String(pages.length + idx).padStart(3, '0')}_${Date.now()}_${safeName}`;
            const result = await uploadChapterPageWithFallback(file, path, perPageBudget);
            return {
              page: {
                uid: makePageUid(),
                url: result.url,
                name: file.name,
              },
              usedFallback: result.usedLocalFallback,
            };
          })
        );

        let abortEarly = false;
        for (const res of batchResults) {
          if (res.status === 'fulfilled') {
            uploadedItems.push(res.value.page);
            if (res.value.usedFallback) {
              usedFallbackAny = true;
              currentInlineChars += res.value.page.url.length;
            }
            setUploadDone((c) => c + 1);
          } else {
            if (!firstError) firstError = res.reason;
            const msg = res.reason instanceof Error ? res.reason.message : '';
            if (msg.includes('chapter_budget_exceeded')) {
              abortEarly = true;
            }
          }
        }
        if (abortEarly) break;
      }

      if (uploadedItems.length > 0) {
        onChange([...pages, ...uploadedItems]);
        onNotify(
          'ok',
          usedFallbackAny
            ? tr(
                `تم ضغط وجدولة ${uploadedItems.length} صفحة من جهازك بنجاح.`,
                `Optimized and scheduled ${uploadedItems.length} page(s) from your device.`
              )
            : tr(
                `تم رفع وجدولة ${uploadedItems.length} صورة بنجاح.`,
                `Uploaded and scheduled ${uploadedItems.length} page(s).`
              )
        );
      }
      if (firstError) {
        const msg = getReadableStorageError(firstError, isArabic);
        setUploadError(msg);
        if (msg.includes('Storage') || msg.includes('روابط') || msg.includes('URLs')) {
          setShowBulkUrls(true);
        }
      }
    } finally {
      setUploading(false);
    }
  };

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void handleUploadFiles(e.target.files);
    }
    e.target.value = '';
  };

  const handleDropZone = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFiles(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleUploadFiles(e.dataTransfer.files);
    }
  };

  const handleImportBulkUrls = () => {
    setUploadError(null);
    const lines = bulkText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    const valid: ScheduledPage[] = [];
    let invalidCount = 0;

    for (const line of lines) {
      if (pages.length + valid.length >= maxPages) break;
      if (!isSafeMediaUrl(line)) {
        invalidCount++;
        continue;
      }
      const tail = line.split('?')[0].split('/').pop() || `page_${pages.length + valid.length + 1}`;
      valid.push({
        uid: makePageUid(),
        url: line,
        name: tail,
      });
    }

    if (valid.length > 0) {
      onChange([...pages, ...valid]);
      setBulkText('');
      onNotify(
        'ok',
        tr(
          `تمت إضافة ${valid.length} صفحة إلى جدول الترتيب.`,
          `Added ${valid.length} page(s) to the schedule.`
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
    const target = Math.min(Math.max(0, toIndex), pages.length - 1);
    if (fromIndex === target || fromIndex < 0 || fromIndex >= pages.length) return;
    const next = [...pages];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(target, 0, moved);
    onChange(next);
  };

  const removePage = (uid: string) => {
    onChange(pages.filter((p) => p.uid !== uid));
  };

  const sortByNameNatural = () => {
    const sorted = [...pages].sort((a, b) => naturalCompareFilenames(a.name, b.name));
    onChange(sorted);
    onNotify('ok', tr('تم ترتيب الصفحات تلقائياً حسب الرقم والاسم.', 'Pages auto-sorted naturally.'));
  };

  const reverseOrder = () => {
    onChange([...pages].reverse());
    onNotify('ok', tr('تم عكس ترتيب الصفحات.', 'Page order reversed.'));
  };

  return (
    <div className="space-y-4">
      {/* Header Row & Count Badge */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs sm:text-sm font-bold text-white">
            {tr(
              'رفع وجدولة صفحات الفصل (يدعم أكثر من 40 صورة حتى 120 صورة)',
              'Upload & Schedule Chapter Pages (40+ up to 120 images)'
            )}
          </h4>
          <p className="text-[11px] text-zinc-400 mt-0.5">
            {tr(
              'اسحب الصور لترتيبها أو اكتب رقم الموضع مباشرة لكل صفحة لتنظيم الفصول الطويلة بسرعة.',
              'Drag images to reorder or type a target slot number to schedule long chapters fast.'
            )}
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl border font-mono-num text-xs font-bold ${progressBadgeColor}`}
        >
          <span>{pages.length}</span>
          <span>/</span>
          <span>{maxPages}</span>
          <span>{tr('صفحة', 'pages')}</span>
        </span>
      </div>

      {/* Multi-File Drag & Drop Upload Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingFiles(true);
        }}
        onDragLeave={() => setIsDraggingFiles(false)}
        onDrop={handleDropZone}
        className={`rounded-2xl border-2 border-dashed p-5 sm:p-6 text-center transition-all ${
          isDraggingFiles
            ? 'border-blue-400 bg-blue-950/50'
            : 'border-blue-500/40 bg-[#07090F] hover:border-blue-400/80'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,.jpg,.jpeg,.png,.webp,.gif,.avif,.heic"
          multiple
          onChange={handleFileInput}
          className="hidden"
        />
        <div className="flex flex-col items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400">
            {uploading ? (
              <Loader2 className="w-6 h-6 animate-spin" />
            ) : (
              <UploadCloud className="w-6 h-6" />
            )}
          </div>
          <div className="space-y-1">
            <p className="text-sm font-bold text-white">
              {uploading
                ? tr(
                    `جاري رفع الصور: ${uploadDone} / ${uploadTotal} (${uploadPct}%)`,
                    `Uploading pages: ${uploadDone} / ${uploadTotal} (${uploadPct}%)`
                  )
                : tr(
                    'اسحب وأفلت 40+ صورة مانغا هنا أو اضغط لاختيارها من جهازك',
                    'Drag & drop 40+ manga images here or choose from device'
                  )}
            </p>
            <p className="text-[11px] text-zinc-400">
              {tr(
                'تُرتب تلقائياً حسب الأرقام (1، 2، 3... 10... 40) ويمكنك تعديل الجدولة بعد الرفع.',
                'Auto-sorted naturally (1, 2, 3... 10... 40). Reorder freely after upload.'
              )}
            </p>
          </div>

          {uploading && (
            <div className="w-full max-w-md h-2 rounded-full bg-zinc-900 overflow-hidden">
              <div
                className="h-full bg-blue-500 transition-all duration-200"
                style={{ width: `${uploadPct}%` }}
              />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={uploading || remainingSlots === 0}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 border border-blue-500 text-white text-xs font-bold shadow-sm shadow-blue-950/60 transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <UploadCloud className="w-4 h-4" />
              <span>
                {tr('رفع صور متعددة (40+)', 'Upload Multiple Images (40+)')}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowBulkUrls((v) => !v)}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl bg-[#0B101B] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-zinc-100 hover:text-white text-xs font-bold transition-all cursor-pointer whitespace-nowrap"
            >
              <Link2 className="w-4 h-4 text-blue-400" />
              <span>
                {tr('استيراد روابط مباشرة دفعة واحدة', 'Bulk Import Direct URLs')}
              </span>
            </button>
          </div>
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
              'الصق روابط صور الصفحات (رابط واحد في كل سطر — يبدأ بـ https://)',
              'Paste direct page image URLs (one URL per line — starting with https://)'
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
              {tr('إضافة الروابط للجدول', 'Add URLs to Schedule')}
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
                    onChange([]);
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

      {/* Visual Reorder Grid or Scheduler Table */}
      {pages.length === 0 ? (
        <div className="rounded-xl bg-[#07090F] border border-zinc-800 p-6 text-center text-xs text-zinc-500">
          {tr(
            'لم تُضف أي صفحات لهذا الفصل بعد. ارفع صور المانغا بالأعلى أو استورد روابطها لبدء الجدولة.',
            'No pages added yet. Upload manga images above or import URLs to start scheduling.'
          )}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 max-h-[480px] overflow-y-auto p-1">
          {pages.map((page, idx) => (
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
              className={`rounded-xl bg-[#07090F] border p-2 space-y-2 transition-all cursor-grab active:cursor-grabbing ${
                dragOverIndex === idx
                  ? 'border-blue-400 ring-2 ring-blue-500/40'
                  : 'border-zinc-800 hover:border-blue-500/60'
              }`}
            >
              <div className="relative aspect-[3/4] rounded-lg overflow-hidden bg-zinc-950 border border-zinc-900">
                <SafeImage
                  src={page.url}
                  alt={page.name}
                  fallbackTitle={`#${idx + 1}`}
                  className="w-full h-full object-cover pointer-events-none"
                />
                <span className="absolute top-1.5 right-1.5 px-2 py-0.5 rounded-md bg-blue-600 text-white font-mono-num text-[11px] font-bold shadow">
                  #{idx + 1}
                </span>
                <span className="absolute top-1.5 left-1.5 p-1 rounded-md bg-black/70 text-zinc-200">
                  <GripVertical className="w-3.5 h-3.5" />
                </span>
              </div>

              <div className="text-[10px] text-zinc-400 truncate font-mono" dir="ltr" title={page.name}>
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
          ))}
        </div>
      ) : (
        <div className="rounded-xl bg-[#07090F] border border-zinc-800 overflow-hidden max-h-[480px] overflow-y-auto">
          <table className="w-full text-xs text-start">
            <thead className="sticky top-0 z-10 bg-[#101218] border-b border-zinc-800 text-zinc-400">
              <tr>
                <th className="py-2.5 px-3 text-start font-bold">#</th>
                <th className="py-2.5 px-3 text-start font-bold">{tr('معاينة', 'Preview')}</th>
                <th className="py-2.5 px-3 text-start font-bold">{tr('اسم الملف / المصدر', 'Filename / Source')}</th>
                <th className="py-2.5 px-3 text-start font-bold">{tr('نقل إلى رقم', 'Move To')}</th>
                <th className="py-2.5 px-3 text-end font-bold">{tr('إجراءات', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80">
              {pages.map((page, idx) => (
                <tr key={page.uid} className="hover:bg-blue-950/25">
                  <td className="py-2 px-3 font-mono-num font-bold text-blue-400">#{idx + 1}</td>
                  <td className="py-2 px-3">
                    <div className="w-9 h-12 rounded-md overflow-hidden bg-zinc-950 border border-zinc-800">
                      <SafeImage src={page.url} alt={page.name} className="w-full h-full object-cover" />
                    </div>
                  </td>
                  <td className="py-2 px-3 max-w-[200px]">
                    <div className="truncate font-mono text-[11px] text-zinc-200" dir="ltr">
                      {page.name}
                    </div>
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
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
