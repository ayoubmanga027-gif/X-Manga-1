import { useEffect, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDocs,
  getDocsFromCache,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { ArrowLeft, ArrowRight, BookOpen, CheckCircle2, Flag, Lock, Trash2 } from 'lucide-react';
import {
  db,
  isOfflineOrNetworkError,
  OperationType,
  reportFirestoreError,
} from '../firebase';
import { localizeChapter, localizeManga, translateTag } from '../i18n/catalogTranslations';
import { useI18n } from '../i18n/I18nContext';
import { INITIAL_CHAPTERS } from '../data/seedCatalog';
import {
  ButtonSettings,
  ChapterItem,
  MangaComment,
  MangaItem,
  ReactionType,
  ReportReason,
  UserProfile,
} from '../types';
import { normalizeChapter, normalizeComment } from '../utils/normalize';
import { ReadingHistoryEntry } from '../utils/readingHistory';
import { BLUEPRINT_LIMITS, clampText, generateSafeId, isOptionalSafeExternalUrl } from '../utils/security';
import { FacebookActionBar } from './FacebookActionBar';
import { SafeImage } from './SafeImage';
import { StarRating } from './StarRating';

interface MangaDetailViewProps {
  manga: MangaItem;
  userProfile: UserProfile | null;
  isAdmin: boolean;
  userReaction: ReactionType | null;
  userRating: number | null;
  isBookmarked: boolean;
  buttonSettings: ButtonSettings;
  focusCommentsInitially?: boolean;
  isSeedPreview: boolean;
  readingEntry?: ReadingHistoryEntry | null;
  onBack: () => void;
  onReadChapter: (chapter: ChapterItem, allChapters: ChapterItem[]) => void;
  onReact: (manga: MangaItem, reaction: ReactionType) => void;
  onRate: (manga: MangaItem, stars: number) => Promise<void>;
  onToggleBookmark: (manga: MangaItem) => void;
  onSignInPrompt: () => void;
}

const STATUS_LABELS: Record<MangaItem['status'], string> = {
  ongoing: 'مستمرة',
  completed: 'مكتملة',
  hiatus: 'متوقفة',
};

const WORK_TYPE_LABELS: Record<MangaItem['workType'], string> = {
  manga: 'مانغا',
  manhwa: 'مانهوا',
  manhua: 'مانها',
  oneshot: 'ون شوت',
};

export function MangaDetailView({
  manga: rawManga,
  userProfile,
  isAdmin,
  userReaction,
  userRating,
  isBookmarked,
  buttonSettings,
  focusCommentsInitially = false,
  isSeedPreview,
  readingEntry = null,
  onBack,
  onReadChapter,
  onReact,
  onRate,
  onToggleBookmark,
  onSignInPrompt,
}: MangaDetailViewProps) {
  const { lang, isArabic, t, translateGenre } = useI18n();
  const manga = localizeManga(rawManga, lang);
  const BackIcon = isArabic ? ArrowRight : ArrowLeft;
  const statusLabel = t.status[manga.status] ?? STATUS_LABELS[manga.status];
  const workTypeLabel = t.status[manga.workType] ?? WORK_TYPE_LABELS[manga.workType] ?? t.status.manga;
  const readHeroLabel =
    !isArabic && buttonSettings.heroReadBtnLabel === 'ابدأ القراءة الآن'
      ? 'Start Reading'
      : buttonSettings.heroReadBtnLabel;
  const readChapterBtnLabel =
    !isArabic && buttonSettings.readBtnLabel === 'قراءة' ? 'Read' : buttonSettings.readBtnLabel;

  const [chapters, setChapters] = useState<ChapterItem[]>([]);
  const [chaptersLoading, setChaptersLoading] = useState(true);
  const [chaptersError, setChaptersError] = useState<string | null>(null);
  const [comments, setComments] = useState<MangaComment[]>([]);
  const [commentsCount, setCommentsCount] = useState(0);
  const [commentsLoading, setCommentsLoading] = useState(true);
  const [ratingPending, setRatingPending] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [reportingCommentId, setReportingCommentId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState<ReportReason>('abuse');
  const [reportDetails, setReportDetails] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);
  const [reportedIds, setReportedIds] = useState<Record<string, boolean>>({});
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const commentsSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    async function loadDetails() {
      if (isSeedPreview) {
        const previewChapters = INITIAL_CHAPTERS.filter((c) => c.mangaId === manga.id).map(
          (c) => ({ ...c })
        );
        if (active) {
          setChapters(previewChapters);
          setChaptersLoading(false);
          setChaptersError(null);
          setComments([]);
          setCommentsCount(0);
          setCommentsLoading(false);
        }
        return;
      }

      setChaptersLoading(true);
      setChaptersError(null);
      setCommentsLoading(true);
      const chaptersPath = `mangas/${manga.id}/chapters`;
      const commentsPath = `mangas/${manga.id}/comments`;

      const chQuery = query(
        collection(db, chaptersPath),
        orderBy('number', 'asc'),
        limit(100)
      );
      try {
        const chSnap = await getDocs(chQuery);
        if (active) {
          setChapters(
            chSnap.docs.map((d) =>
              normalizeChapter(d.id, manga.id, d.data() as Record<string, unknown>)
            )
          );
        }
      } catch (err) {
        if (isOfflineOrNetworkError(err)) {
          try {
            const cachedCh = await getDocsFromCache(chQuery);
            if (active) {
              setChapters(
                cachedCh.docs.map((d) =>
                  normalizeChapter(d.id, manga.id, d.data() as Record<string, unknown>)
                )
              );
            }
          } catch {
            if (active) setChaptersError(reportFirestoreError(err, OperationType.LIST, chaptersPath, lang));
          }
        } else {
          const readable = reportFirestoreError(err, OperationType.LIST, chaptersPath, lang);
          if (active) setChaptersError(readable);
        }
      } finally {
        if (active) setChaptersLoading(false);
      }

      const cmQuery = query(
        collection(db, commentsPath),
        orderBy('createdAt', 'desc'),
        limit(40)
      );
      try {
        const [cmSnap, countSnap] = await Promise.all([
          getDocs(cmQuery),
          getCountFromServer(collection(db, commentsPath)),
        ]);
        if (active) {
          setComments(
            cmSnap.docs.map((d) =>
              normalizeComment(d.id, manga.id, d.data() as Record<string, unknown>)
            )
          );
          setCommentsCount(countSnap.data().count);
        }
      } catch (err) {
        if (isOfflineOrNetworkError(err)) {
          try {
            const cachedCm = await getDocsFromCache(cmQuery);
            if (active) {
              setComments(
                cachedCm.docs.map((d) =>
                  normalizeComment(d.id, manga.id, d.data() as Record<string, unknown>)
                )
              );
              setCommentsCount(cachedCm.docs.length);
            }
          } catch {
            // Keep silent while offline
          }
        } else {
          const readable = reportFirestoreError(err, OperationType.LIST, commentsPath, lang);
          if (active) setCommentError(readable);
        }
      } finally {
        if (active) setCommentsLoading(false);
      }
    }
    void loadDetails();
    return () => {
      active = false;
    };
  }, [manga.id, isSeedPreview]);

  useEffect(() => {
    if (focusCommentsInitially && commentsSectionRef.current) {
      commentsSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [focusCommentsInitially]);

  // Comments are permanently locked across all series

  const handleDeleteComment = async (commentId: string) => {
    if (!userProfile) return;
    setCommentError(null);
    const path = `mangas/${manga.id}/comments/${commentId}`;
    try {
      await deleteDoc(doc(db, 'mangas', manga.id, 'comments', commentId));
      setComments((prev) => prev.filter((c) => c.id !== commentId));
      setCommentsCount((c) => Math.max(0, c - 1));
    } catch (err) {
      setCommentError(reportFirestoreError(err, OperationType.DELETE, path, lang));
    }
  };

  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2000);
    } catch {
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2000);
    }
  };

  const handleOpenReport = (commentId: string) => {
    setCommentError(null);
    setReportNotice(null);
    if (!userProfile) {
      onSignInPrompt();
      return;
    }
    if (userProfile.status === 'banned') {
      setCommentError(
        isArabic
          ? 'حسابك محظور حالياً من إرسال البلاغات.'
          : 'Your account is currently banned from submitting reports.'
      );
      return;
    }
    if (isSeedPreview) {
      setCommentError(
        isArabic
          ? 'يجب تهيئة المكتبة من لوحة التحكم أولاً لتفعيل البلاغات.'
          : 'Please initialize the library from the dashboard first to enable reporting.'
      );
      return;
    }
    setReportingCommentId((prev) => (prev === commentId ? null : commentId));
    setReportReason('abuse');
    setReportDetails('');
  };

  const handleSubmitReport = async (cm: MangaComment) => {
    if (!userProfile || isSeedPreview) return;
    setCommentError(null);
    setSubmittingReport(true);
    const reportId = generateSafeId('rp');
    try {
      await setDoc(doc(db, 'reports', reportId), {
        id: reportId,
        targetType: 'comment',
        mangaId: manga.id,
        mangaTitle: clampText(rawManga.title, BLUEPRINT_LIMITS.titleMax) || 'Manga Series',
        commentId: cm.id,
        commentText: clampText(cm.text, BLUEPRINT_LIMITS.commentMax) || '...',
        commentAuthorId: cm.userId,
        commentAuthorName: clampText(cm.authorName, BLUEPRINT_LIMITS.displayNameMax) || 'Reader',
        reporterId: userProfile.uid,
        reporterName: clampText(userProfile.displayName, BLUEPRINT_LIMITS.displayNameMax) || 'Reader',
        reason: reportReason,
        details: clampText(reportDetails, BLUEPRINT_LIMITS.reportDetailsMax),
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setReportedIds((prev) => ({ ...prev, [cm.id]: true }));
      setReportingCommentId(null);
      setReportDetails('');
      setReportNotice(t.detail.reportSent);
    } catch (err) {
      setCommentError(reportFirestoreError(err, OperationType.CREATE, `reports/${reportId}`, lang));
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleStarRate = async (stars: number) => {
    setRatingPending(true);
    try {
      await onRate(manga, stars);
    } finally {
      setRatingPending(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      <div>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-zinc-100 hover:text-white text-sm font-semibold transition-all cursor-pointer"
        >
          <BackIcon className="w-4 h-4 text-blue-400" />
          <span>{t.detail.backToLibrary}</span>
        </button>
      </div>

      {/* Main Series Split Header */}
      <div className="bg-[#121216] border border-zinc-800 rounded-2xl overflow-hidden">
        <div className="grid grid-cols-1 md:grid-cols-[260px_1fr] gap-6 p-5 sm:p-7">
          <div className="relative aspect-[3/4] w-full max-w-[260px] mx-auto md:mx-0 rounded-xl overflow-hidden bg-zinc-950 border border-zinc-800">
            <SafeImage
              src={manga.coverUrl}
              alt={manga.title}
              fallbackTitle={manga.title}
              className="w-full h-full object-cover"
            />
            {manga.watermarkEnabled !== false && (
              <span
                aria-hidden="true"
                className="pointer-events-none select-none absolute top-2.5 left-2.5 px-2.5 py-1 rounded bg-black/70 border border-white/15 text-xs font-display font-bold text-white/90"
              >
                {manga.watermarkText || 'X-Manga'}
              </span>
            )}
          </div>

          <div className="flex flex-col justify-between space-y-5">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                <span>{workTypeLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{translateGenre(manga.genre)}</span>
                <span aria-hidden="true">·</span>
                <span>{statusLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-num">{manga.releaseYear}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {t.detail.ageGroup}:{' '}
                  {manga.ageRating === 'all' ? t.detail.allAges : manga.ageRating}
                </span>
              </div>

              <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white">
                {manga.title}
              </h1>

              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                <span>
                  {t.detail.author}: {manga.author}
                </span>
                {manga.studio && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {t.detail.studio}: {manga.studio}
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="font-mono-num">
                  {manga.viewsCount.toLocaleString('en-US')} {t.catalog.viewsShort}
                </span>
              </div>

              {/* Real 5-Star Rating Widget */}
              {buttonSettings.showRatings && manga.allowRatings && (
                <div className="pt-1">
                  <StarRating
                    ratingSum={manga.ratingSum || 0}
                    ratingCount={manga.ratingCount || 0}
                    userRating={userRating}
                    interactive
                    disabled={ratingPending}
                    canRate={Boolean(userProfile && userProfile.status !== 'banned')}
                    onRate={handleStarRate}
                    onRequireSignIn={userProfile?.status === 'banned' ? () => void handleStarRate(1) : onSignInPrompt}
                  />
                </div>
              )}

              <p className="text-sm sm:text-base text-zinc-300 leading-relaxed max-w-3xl">
                {manga.synopsis}
              </p>

              {manga.tags && manga.tags.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 pt-1">
                  <span>{t.detail.tags}:</span>
                  <span>{manga.tags.map((tag) => translateTag(tag, lang)).join(' · ')}</span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              {chapters.length > 0 && (() => {
                const resumeChapter = readingEntry
                  ? chapters.find((c) => c.id === readingEntry.chapterId) || chapters[0]
                  : chapters[0];
                const isResuming = Boolean(
                  readingEntry && resumeChapter.id === readingEntry.chapterId
                );
                return (
                  <button
                    type="button"
                    onClick={() => onReadChapter(resumeChapter, chapters)}
                    className="inline-flex items-center gap-2 px-6 py-3 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 border border-blue-500 text-white text-sm font-bold shadow-sm shadow-blue-950/50 transition-all cursor-pointer whitespace-nowrap"
                  >
                    <BookOpen className="w-4 h-4" />
                    <span>
                      {isResuming
                        ? isArabic
                          ? `متابعة الفصل ${resumeChapter.number}`
                          : `Continue Chapter ${resumeChapter.number}`
                        : `${readHeroLabel} — ${t.detail.chapterLabel} ${resumeChapter.number}`}
                    </span>
                  </button>
                );
              })()}
              {shareCopied && (
                <span className="text-xs font-medium text-blue-400">{t.detail.linkCopied}</span>
              )}
            </div>
          </div>
        </div>

        <FacebookActionBar
          likesCount={manga.likesCount}
          commentsCount={commentsCount}
          userReaction={userReaction}
          isBookmarked={isBookmarked}
          buttonSettings={buttonSettings}
          onReact={(reaction) => onReact(manga, reaction)}
          onOpenComments={() =>
            commentsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }
          onToggleBookmark={() => onToggleBookmark(manga)}
          onPrimaryAction={handleShare}
          primaryMode="share"
          shareCopied={shareCopied}
        />
      </div>

      {/* Chapters List */}
      <section className="bg-[#121216] border border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
          <h2 className="font-display text-lg font-bold text-white">
            {t.detail.availableChapters}
          </h2>
          <span className="font-mono-num text-xs text-zinc-400">
            {chapters.length} {t.detail.chapterSingle}
          </span>
        </div>

        {chaptersLoading ? (
          <div className="space-y-2">
            {[1, 2, 3].map((item) => (
              <div key={item} className="h-14 rounded-xl bg-zinc-900 animate-pulse" />
            ))}
          </div>
        ) : chaptersError ? (
          <div className="py-8 text-center text-sm text-rose-400">{chaptersError}</div>
        ) : chapters.length === 0 ? (
          <div className="py-10 text-center text-sm text-zinc-400">{t.detail.noChapters}</div>
        ) : (
          <div className="divide-y divide-zinc-800/80">
            {chapters.map((rawChapter) => {
              const chapter = localizeChapter(rawChapter, lang);
              const isRead = Boolean(readingEntry?.readChapterIds.includes(rawChapter.id));
              const isLastRead = readingEntry?.chapterId === rawChapter.id;
              return (
                <button
                  key={chapter.id}
                  type="button"
                  onClick={() => onReadChapter(rawChapter, chapters)}
                  className={`w-full flex items-center justify-between gap-4 py-3.5 px-3 min-h-[52px] rounded-xl transition-colors text-start cursor-pointer ${
                    isLastRead
                      ? 'bg-blue-950/35 hover:bg-blue-950/55 border border-blue-500/40 my-1'
                      : 'hover:bg-blue-950/40'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="font-mono-num text-sm font-bold text-blue-400 shrink-0">
                      #{chapter.number}
                    </span>
                    <span className="text-sm font-medium text-zinc-100 truncate">
                      {chapter.title}
                    </span>
                    {isRead && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-600/20 border border-blue-500/40 text-[10px] font-bold text-blue-300 shrink-0 whitespace-nowrap">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>
                          {isLastRead && readingEntry
                            ? isArabic
                              ? `آخر قراءة (${readingEntry.progressPct}%)`
                              : `Last (${readingEntry.progressPct}%)`
                            : isArabic
                            ? 'مقروء'
                            : 'Read'}
                        </span>
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 sm:gap-4 shrink-0 text-xs text-zinc-400">
                    <span className="font-mono-num hidden sm:inline">
                      {(chapter.viewsCount || 0).toLocaleString('en-US')} {t.catalog.viewsShort}
                    </span>
                    <span aria-hidden="true" className="hidden sm:inline">
                      ·
                    </span>
                    <span className="font-mono-num">
                      {chapter.pages.length} {t.detail.pageSingle}
                    </span>
                    <span className="text-blue-400 font-bold">
                      {isLastRead ? (isArabic ? 'متابعة' : 'Resume') : readChapterBtnLabel}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Comments Section (Permanently Locked) */}
      <section
        ref={commentsSectionRef}
        className="bg-[#121216] border border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-5"
      >
        <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-blue-400 shrink-0" />
            <h2 className="font-display text-lg font-bold text-white">{t.detail.readerComments}</h2>
          </div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#07090F] border border-blue-500/30 font-mono-num text-xs font-semibold text-blue-300">
            <Lock className="w-3 h-3" />
            <span>{isArabic ? 'التعليقات مقفولة' : 'Comments Locked'}</span>
          </span>
        </div>

        <div className="flex items-center gap-3 p-4 rounded-xl bg-[#07090F] border border-zinc-800 text-sm text-zinc-300">
          <Lock className="w-4 h-4 text-blue-400 shrink-0" />
          <span>
            {isArabic
              ? 'التعليقات مقفولة دائماً على جميع الأعمال.'
              : 'Comments are permanently locked on all series.'}
          </span>
        </div>
        {commentError && <p className="text-xs text-rose-400">{commentError}</p>}
        {reportNotice && <p className="text-xs text-blue-400">{reportNotice}</p>}

        {commentsLoading ? (
          <div className="space-y-2">
            {[1, 2].map((i) => (
              <div key={i} className="h-16 rounded-xl bg-zinc-900 animate-pulse" />
            ))}
          </div>
        ) : comments.length === 0 ? (
          <p className="text-sm text-zinc-500 py-4 text-center">{t.detail.noComments}</p>
        ) : (
          <div className="space-y-3">
            {comments.map((cm) => {
              const canDelete = isAdmin || (userProfile && userProfile.uid === cm.userId);
              const canReport = !isSeedPreview && (!userProfile || userProfile.uid !== cm.userId);
              const isReporting = reportingCommentId === cm.id;
              const alreadyReported = Boolean(reportedIds[cm.id]);
              return (
                <div
                  key={cm.id}
                  className="p-3.5 rounded-xl bg-zinc-900/70 border border-zinc-800 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="text-xs font-bold text-zinc-200">{cm.authorName}</div>
                      <p className="text-sm text-zinc-300 leading-relaxed break-words">{cm.text}</p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {canReport && (
                        <button
                          type="button"
                          disabled={alreadyReported}
                          onClick={() => handleOpenReport(cm.id)}
                          title={alreadyReported ? t.detail.reported : t.detail.report}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl border text-xs font-semibold transition-all cursor-pointer disabled:opacity-50 ${
                            isReporting
                              ? 'bg-blue-600 border-blue-500 text-white'
                              : alreadyReported
                              ? 'bg-blue-600/20 border-blue-500/40 text-blue-300'
                              : 'bg-[#07090F] border-zinc-800 hover:border-blue-500/60 text-zinc-300 hover:text-white'
                          }`}
                        >
                          <Flag className="w-3.5 h-3.5" />
                          <span>{alreadyReported ? t.detail.reported : t.detail.report}</span>
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDeleteComment(cm.id)}
                          title={t.detail.deleteComment}
                          className="p-2 min-w-[36px] min-h-[36px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/60 text-zinc-400 hover:text-blue-300 transition-all shrink-0 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isReporting && (
                    <div className="p-3 rounded-lg bg-zinc-950 border border-zinc-800 space-y-2.5">
                      <div className="text-xs font-semibold text-blue-300">
                        {t.detail.reportHeader}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <select
                          value={reportReason}
                          onChange={(e) => setReportReason(e.target.value as ReportReason)}
                          className="min-h-[38px] px-3 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white"
                        >
                          <option value="abuse">
                            {isArabic ? 'إساءة أو ألفاظ غير لائقة' : 'Abuse or offensive language'}
                          </option>
                          <option value="spoiler">
                            {isArabic ? 'حرق أحداث دون تنبيه' : 'Unmarked spoilers'}
                          </option>
                          <option value="spam">
                            {isArabic ? 'سبام أو روابط عشوائية' : 'Spam or unwanted links'}
                          </option>
                          <option value="inappropriate">
                            {isArabic ? 'محتوى غير مناسب' : 'Inappropriate content'}
                          </option>
                          <option value="other">{isArabic ? 'سبب آخر' : 'Other'}</option>
                        </select>
                        <input
                          type="text"
                          value={reportDetails}
                          onChange={(e) => setReportDetails(e.target.value)}
                          maxLength={BLUEPRINT_LIMITS.reportDetailsMax}
                          placeholder={t.detail.reportOptionalNote}
                          className="min-h-[38px] px-3 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={submittingReport}
                          onClick={() => handleSubmitReport(cm)}
                          className="px-4 py-1.5 min-h-[36px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold transition-all cursor-pointer disabled:opacity-60"
                        >
                          {submittingReport ? t.detail.sendingReport : t.detail.sendReport}
                        </button>
                        <button
                          type="button"
                          onClick={() => setReportingCommentId(null)}
                          className="px-3.5 py-1.5 min-h-[36px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/60 text-xs font-semibold text-zinc-300 hover:text-white transition-all cursor-pointer"
                        >
                          {t.detail.cancel}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
