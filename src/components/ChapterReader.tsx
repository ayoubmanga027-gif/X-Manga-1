import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Columns,
  Loader2,
  Maximize2,
  Minimize2,
  Rows,
} from 'lucide-react';
import { localizeChapter, localizeManga } from '../i18n/catalogTranslations';
import { useI18n } from '../i18n/I18nContext';
import { ChapterItem, MangaItem } from '../types';
import { hasChunkedPages, resolveChapterPages } from '../utils/chapterChunks';
import { SafeImage } from './SafeImage';

interface ChapterReaderProps {
  manga: MangaItem;
  chapter: ChapterItem;
  allChapters: ChapterItem[];
  initialPageIndex?: number;
  onClose: () => void;
  onSelectChapter: (chapter: ChapterItem) => void;
  onProgressChange?: (
    chapter: ChapterItem,
    pageIndex: number,
    totalPages: number,
    progressPct: number
  ) => void;
}

type WidthPreset = 'compact' | 'normal' | 'wide';

const WIDTH_CLASSES: Record<WidthPreset, string> = {
  compact: 'max-w-xl',
  normal: 'max-w-3xl',
  wide: 'max-w-5xl',
};

function WatermarkOverlay({ text }: { text: string }) {
  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute bottom-3 left-3 z-10 px-2.5 py-1 rounded-md bg-black/65 border border-white/15 text-[11px] font-display font-bold tracking-wider text-white/85"
      >
        {text}
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute inset-0 z-10 flex items-center justify-center opacity-[0.14]"
      >
        <span className="-rotate-12 font-display text-3xl sm:text-5xl font-extrabold tracking-widest text-white drop-shadow">
          {text}
        </span>
      </div>
    </>
  );
}

export function ChapterReader({
  manga: rawManga,
  chapter: rawChapter,
  allChapters,
  initialPageIndex = 0,
  onClose,
  onSelectChapter,
  onProgressChange,
}: ChapterReaderProps) {
  const { lang, isArabic, t, preferences } = useI18n();
  const manga = localizeManga(rawManga, lang);
  const chapter = localizeChapter(rawChapter, lang);
  const rawPages = useMemo(
    () => (Array.isArray(chapter.pages) ? chapter.pages : []),
    [chapter.pages]
  );
  const [resolvedPages, setResolvedPages] = useState<string[]>(() =>
    hasChunkedPages(rawPages) ? [] : rawPages
  );
  const [resolvingChunks, setResolvingChunks] = useState<boolean>(() =>
    hasChunkedPages(rawPages)
  );

  useEffect(() => {
    let active = true;
    if (!hasChunkedPages(rawPages)) {
      setResolvedPages(rawPages);
      setResolvingChunks(false);
      return;
    }
    setResolvingChunks(true);
    void resolveChapterPages(manga.id, rawChapter.id, rawPages)
      .then((loaded) => {
        if (active) {
          setResolvedPages(loaded);
          setResolvingChunks(false);
        }
      })
      .catch(() => {
        if (active) {
          setResolvedPages(rawPages);
          setResolvingChunks(false);
        }
      });
    return () => {
      active = false;
    };
  }, [manga.id, rawChapter.id, rawPages]);

  const pages = resolvedPages;

  const [readMode, setReadMode] = useState<'vertical' | 'single'>(preferences.defaultReadMode);
  const [widthPreset, setWidthPreset] = useState<WidthPreset>('normal');
  const [currentPageIndex, setCurrentPageIndex] = useState(() =>
    Math.min(Math.max(0, initialPageIndex), Math.max(0, rawPages.length - 1))
  );
  const [scrollPct, setScrollPct] = useState(0);
  const lastReportedPctRef = useRef(-1);
  const lastReportedPageRef = useRef(-1);
  const onProgressChangeRef = useRef(onProgressChange);
  onProgressChangeRef.current = onProgressChange;

  useEffect(() => {
    setReadMode(preferences.defaultReadMode);
  }, [preferences.defaultReadMode]);

  useEffect(() => {
    const safeStart = Math.min(Math.max(0, initialPageIndex), Math.max(0, pages.length - 1));
    setCurrentPageIndex(safeStart);
    setScrollPct(pages.length > 0 ? Math.round(((safeStart + 1) / pages.length) * 100) : 0);
    lastReportedPctRef.current = -1;
    lastReportedPageRef.current = -1;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [rawChapter.id, initialPageIndex, pages.length]);

  const safePageIndex = Math.min(currentPageIndex, Math.max(0, pages.length - 1));
  const singlePagePct =
    pages.length > 0 ? Math.round(((safePageIndex + 1) / pages.length) * 100) : 0;
  const activeProgressPct = readMode === 'vertical' ? scrollPct : singlePagePct;

  // Report reading progress cleanly (debounced / deduplicated)
  useEffect(() => {
    if (pages.length === 0) return;
    const estPage =
      readMode === 'single'
        ? safePageIndex
        : Math.min(
            pages.length - 1,
            Math.max(0, Math.floor((activeProgressPct / 100) * pages.length))
          );

    const pctChanged = Math.abs(activeProgressPct - lastReportedPctRef.current) >= 5;
    const pageChanged = estPage !== lastReportedPageRef.current;
    if (!pctChanged && !pageChanged) return;

    const timer = window.setTimeout(() => {
      lastReportedPctRef.current = activeProgressPct;
      lastReportedPageRef.current = estPage;
      onProgressChangeRef.current?.(rawChapter, estPage, pages.length, activeProgressPct);
    }, 350);

    return () => window.clearTimeout(timer);
  }, [activeProgressPct, pages.length, rawChapter, readMode, safePageIndex]);

  // Track vertical reading scroll progress
  useEffect(() => {
    if (readMode !== 'vertical') return;
    const handleScroll = () => {
      const doc = document.documentElement;
      const scrollTop = window.scrollY || doc.scrollTop;
      const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
      const pct = Math.min(100, Math.max(0, Math.round((scrollTop / maxScroll) * 100)));
      setScrollPct(pct);
    };
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleScroll);
    };
  }, [readMode, rawChapter.id, pages.length]);

  const goToPage = (nextIndex: number) => {
    const clamped = Math.min(Math.max(0, nextIndex), Math.max(0, pages.length - 1));
    setCurrentPageIndex(clamped);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Keyboard shortcuts for comfortable reading
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.key.toLowerCase() === 'm') {
        setReadMode((prev) => (prev === 'vertical' ? 'single' : 'vertical'));
        return;
      }
      if (readMode === 'single' && pages.length > 0) {
        if (e.key === 'ArrowRight') {
          if (isArabic) goToPage(safePageIndex - 1);
          else goToPage(safePageIndex + 1);
        } else if (e.key === 'ArrowLeft') {
          if (isArabic) goToPage(safePageIndex + 1);
          else goToPage(safePageIndex - 1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const currentIdx = allChapters.findIndex((c) => c.id === rawChapter.id);
  const prevChapter = currentIdx > 0 ? allChapters[currentIdx - 1] : null;
  const nextChapter =
    currentIdx >= 0 && currentIdx < allChapters.length - 1 ? allChapters[currentIdx + 1] : null;

  const showWatermark = manga.watermarkEnabled !== false;
  const watermarkLabel = manga.watermarkText?.trim() || 'X-Manga';

  const toneClass =
    preferences.readerTone === 'comfort'
      ? 'brightness-90 sepia-[0.12]'
      : preferences.readerTone === 'contrast'
      ? 'contrast-110 saturate-105'
      : '';

  const cycleWidth = () => {
    setWidthPreset((prev) =>
      prev === 'normal' ? 'wide' : prev === 'wide' ? 'compact' : 'normal'
    );
  };

  const widthLabel =
    widthPreset === 'compact'
      ? isArabic
        ? 'مضغوط'
        : 'Compact'
      : widthPreset === 'wide'
      ? isArabic
        ? 'واسع'
        : 'Wide'
      : isArabic
      ? 'قياسي'
      : 'Normal';

  const BackIcon = isArabic ? ArrowRight : ArrowLeft;
  const PrevChIcon = isArabic ? ChevronRight : ChevronLeft;
  const NextChIcon = isArabic ? ChevronLeft : ChevronRight;

  return (
    <div className="min-h-screen bg-[#050507] text-zinc-100 pb-24 md:pb-12">
      {/* Reader Sticky Control Bar */}
      <div className="sticky top-16 z-30 bg-[#09090B]/95 backdrop-blur-md border-b border-zinc-800">
        <div className="max-w-6xl mx-auto px-3 sm:px-4 py-2 sm:py-3 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-xs font-semibold text-zinc-100 hover:text-white transition-all cursor-pointer shrink-0 whitespace-nowrap"
            >
              <BackIcon className="w-4 h-4 text-blue-400" />
              <span className="hidden sm:inline">{t.reader.workDetails}</span>
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-xs sm:text-base font-bold text-white truncate">
                {manga.title}
              </h1>
              <p className="text-[11px] sm:text-xs text-zinc-400 truncate">
                {t.detail.chapterLabel}{' '}
                <span className="font-mono-num">{chapter.number}</span> · {chapter.title}
                <span className="hidden sm:inline text-zinc-600 mx-1.5">|</span>
                <span className="hidden sm:inline font-mono-num text-blue-400 font-semibold">
                  {activeProgressPct}%
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Quick Chapter Switcher */}
            {allChapters.length > 1 && (
              <select
                aria-label={isArabic ? 'اختيار الفصل' : 'Select chapter'}
                value={rawChapter.id}
                onChange={(e) => {
                  const target = allChapters.find((c) => c.id === e.target.value);
                  if (target) onSelectChapter(target);
                }}
                className="hidden md:block min-h-[40px] px-3 rounded-xl bg-[#07090F] hover:bg-blue-950/50 border border-zinc-800 focus:border-blue-500 focus:outline-none text-xs font-semibold text-zinc-100 cursor-pointer max-w-[160px]"
              >
                {allChapters.map((c) => {
                  const loc = localizeChapter(c, lang);
                  return (
                    <option key={c.id} value={c.id}>
                      #{loc.number} · {loc.title}
                    </option>
                  );
                })}
              </select>
            )}

            {/* Zoom / Width Preset */}
            <button
              type="button"
              onClick={cycleWidth}
              title={isArabic ? `عرض الصفحات: ${widthLabel}` : `Page width: ${widthLabel}`}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-xs font-semibold text-zinc-100 hover:text-white transition-all cursor-pointer whitespace-nowrap"
            >
              {widthPreset === 'wide' ? (
                <Minimize2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              )}
              <span>{widthLabel}</span>
            </button>

            <button
              type="button"
              onClick={() => setReadMode(readMode === 'vertical' ? 'single' : 'vertical')}
              title={readMode === 'vertical' ? t.reader.singlePage : t.reader.verticalScroll}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-xs font-semibold text-zinc-100 hover:text-white transition-all cursor-pointer whitespace-nowrap"
            >
              {readMode === 'vertical' ? (
                <>
                  <Columns className="w-4 h-4 text-blue-400 shrink-0" />
                  <span className="hidden lg:inline">{t.reader.singlePage}</span>
                </>
              ) : (
                <>
                  <Rows className="w-4 h-4 text-blue-400 shrink-0" />
                  <span className="hidden lg:inline">{t.reader.verticalScroll}</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={!prevChapter}
              onClick={() => prevChapter && onSelectChapter(prevChapter)}
              className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-xs font-semibold text-zinc-100 disabled:opacity-40 transition-all cursor-pointer whitespace-nowrap"
            >
              <PrevChIcon className="w-4 h-4 text-blue-400" />
              <span className="hidden sm:inline">{t.reader.prev}</span>
            </button>
            <button
              type="button"
              disabled={!nextChapter}
              onClick={() => nextChapter && onSelectChapter(nextChapter)}
              className="inline-flex items-center gap-1 px-3.5 py-2 min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 border border-blue-500 text-xs font-bold text-white disabled:opacity-40 transition-all cursor-pointer whitespace-nowrap"
            >
              <span className="hidden sm:inline">{t.reader.next}</span>
              <NextChIcon className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Live Reading Progress Bar */}
        <div className="h-[3px] w-full bg-zinc-900 overflow-hidden" aria-hidden="true">
          <div
            className="h-full bg-gradient-to-r from-blue-600 via-blue-500 to-sky-400 transition-all duration-150"
            style={{ width: `${activeProgressPct}%` }}
          />
        </div>
      </div>

      {/* Pages Viewport with Automatic Watermark */}
      <div className={`${WIDTH_CLASSES[widthPreset]} mx-auto px-2 sm:px-4 pt-5 transition-all ${toneClass}`}>
        {resolvingChunks ? (
          <div className="bg-[#121216] border border-zinc-800 rounded-2xl p-12 flex flex-col items-center justify-center gap-3 text-sm text-zinc-300">
            <Loader2 className="w-7 h-7 text-blue-400 animate-spin" />
            <span>
              {isArabic ? 'جاري تحميل صفحات الفصل...' : 'Loading chapter pages...'}
            </span>
          </div>
        ) : pages.length === 0 ? (
          <div className="bg-[#121216] border border-zinc-800 rounded-2xl p-10 text-center text-sm text-zinc-400">
            {t.reader.noPages}
          </div>
        ) : readMode === 'vertical' ? (
          <div className="space-y-3">
            {pages.map((pageUrl, idx) => (
              <div
                key={`${rawChapter.id}-v-${idx}`}
                className="relative bg-zinc-950 border border-zinc-900 rounded-lg overflow-hidden"
              >
                <SafeImage
                  src={pageUrl}
                  alt={`${manga.title} - ${t.detail.chapterLabel} ${chapter.number} ${t.reader.pageLabel} ${idx + 1}`}
                  fallbackTitle={`${t.reader.pageLabel} ${idx + 1}`}
                  className="w-full h-auto block"
                />
                {preferences.showPageNumbers && (
                  <span className="pointer-events-none select-none absolute top-3 right-3 z-10 px-2 py-0.5 rounded bg-black/70 border border-white/15 font-mono-num text-[11px] font-bold text-zinc-200">
                    {idx + 1} / {pages.length}
                  </span>
                )}
                {showWatermark && <WatermarkOverlay text={watermarkLabel} />}
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="relative bg-zinc-950 border border-zinc-800 rounded-xl overflow-hidden">
              <SafeImage
                key={`${rawChapter.id}-s-${safePageIndex}`}
                src={pages[safePageIndex]}
                alt={`${manga.title} - ${t.detail.chapterLabel} ${chapter.number} ${t.reader.pageLabel} ${safePageIndex + 1}`}
                fallbackTitle={`${t.reader.pageLabel} ${safePageIndex + 1}`}
                className="w-full h-auto block"
              />
              {preferences.showPageNumbers && (
                <span className="pointer-events-none select-none absolute top-3 right-3 z-10 px-2 py-0.5 rounded bg-black/70 border border-white/15 font-mono-num text-[11px] font-bold text-zinc-200">
                  {safePageIndex + 1} / {pages.length}
                </span>
              )}
              {showWatermark && <WatermarkOverlay text={watermarkLabel} />}
            </div>

            <div className="flex items-center justify-between gap-4 bg-[#121216] border border-zinc-800 rounded-xl p-3">
              <button
                type="button"
                disabled={safePageIndex <= 0}
                onClick={() => goToPage(Math.max(0, safePageIndex - 1))}
                className="px-4 py-2 min-h-[40px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-xs font-semibold text-zinc-100 disabled:opacity-40 transition-all cursor-pointer whitespace-nowrap"
              >
                {t.reader.prevPage}
              </button>
              <span className="font-mono-num text-xs text-zinc-300">
                {safePageIndex + 1} / {pages.length}
              </span>
              <button
                type="button"
                disabled={safePageIndex >= pages.length - 1}
                onClick={() => goToPage(Math.min(pages.length - 1, safePageIndex + 1))}
                className="px-4 py-2 min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 border border-blue-500 text-xs font-bold text-white disabled:opacity-40 transition-all cursor-pointer whitespace-nowrap"
              >
                {t.reader.nextPage}
              </button>
            </div>
          </div>
        )}

        {/* End-of-Chapter Navigation Card */}
        {pages.length > 0 && (
          <div className="mt-8 bg-[#0C101A] border border-blue-500/25 rounded-2xl p-5 sm:p-6 text-center space-y-4">
            <div className="inline-flex items-center gap-2 text-blue-400 text-xs font-bold">
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {isArabic
                  ? `وصلت إلى نهاية الفصل ${chapter.number}`
                  : `End of Chapter ${chapter.number}`}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3">
              {prevChapter && (
                <button
                  type="button"
                  onClick={() => onSelectChapter(prevChapter)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-xs font-bold text-zinc-100 hover:text-white transition-all cursor-pointer whitespace-nowrap"
                >
                  <PrevChIcon className="w-4 h-4 text-blue-400" />
                  <span>
                    {isArabic
                      ? `الفصل السابق (${prevChapter.number})`
                      : `Previous (${prevChapter.number})`}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-xs font-semibold text-zinc-200 hover:text-white transition-all cursor-pointer whitespace-nowrap"
              >
                <BackIcon className="w-4 h-4 text-blue-400" />
                <span>{t.reader.workDetails}</span>
              </button>

              {nextChapter && (
                <button
                  type="button"
                  onClick={() => onSelectChapter(nextChapter)}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 border border-blue-500 text-xs font-bold text-white shadow-sm shadow-blue-950/60 transition-all cursor-pointer whitespace-nowrap"
                >
                  <span>
                    {isArabic
                      ? `الفصل التالي (${nextChapter.number})`
                      : `Next Chapter (${nextChapter.number})`}
                  </span>
                  <NextChIcon className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
