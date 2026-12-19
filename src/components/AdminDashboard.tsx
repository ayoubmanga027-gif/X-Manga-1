import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  BarChart3,
  Bell,
  BookPlus,
  CheckCircle2,
  Database,
  Edit3,
  Flag,
  Flame,
  Heart,
  Layers,
  Link2,
  Loader2,
  Lock,
  MessageCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Star,
  ThumbsUp,
  Trash2,
  UploadCloud,
  UserCheck,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { auth, db, OperationType, reportFirestoreError } from '../firebase';
import { localizeManga } from '../i18n/catalogTranslations';
import { useI18n } from '../i18n/I18nContext';
import { ChapterPagesScheduler, ScheduledPage } from './ChapterPagesScheduler';
import {
  deleteChapterAndChunks,
  deleteChapterChunksOnly,
  resolveChapterPages,
  saveChapterWithChunks,
} from '../utils/chapterChunks';
import {
  getReadableStorageError,
  isLikelyImageFile,
  sanitizeStorageFileName,
  uploadCoverWithFallback,
  validateImageFile,
} from '../utils/storageUpload';
import {
  BUNDLED_ARTWORK,
  BUNDLED_COVER_OPTIONS,
  DEFAULT_BUTTON_SETTINGS,
  INITIAL_CHAPTERS,
  INITIAL_MANGAS,
} from '../data/seedCatalog';
import {
  AdSettings,
  AgeRating,
  ButtonSettings,
  ChapterItem,
  CommentReport,
  MangaComment,
  MangaItem,
  MangaLike,
  MangaRating,
  MangaStatus,
  NotificationType,
  ReportReason,
  UserProfile,
  WorkType,
} from '../types';
import {
  normalizeChapter,
  normalizeComment,
  normalizeReport,
  normalizeUserProfile,
} from '../utils/normalize';
import {
  ADMIN_ROOT_EMAIL,
  BLUEPRINT_LIMITS,
  clampText,
  generateSafeId,
  isOptionalSafeExternalUrl,
  isSafeChapterPageUrl,
  isSafeCoverUrl,
  isSafeMediaUrl,
  parseTagsInput,
} from '../utils/security';
import { AdButtonsBar } from './AdButtonsBar';
import { FacebookActionBar } from './FacebookActionBar';
import { SafeImage } from './SafeImage';
import { StarRating } from './StarRating';

type AdminSection = 'analytics' | 'reports' | 'mangas' | 'users' | 'buttons' | 'ads';

interface RealActivityRating extends MangaRating {
  mangaTitle: string;
}

interface RealActivityLike extends MangaLike {
  mangaTitle: string;
}

interface RealActivityComment extends MangaComment {
  mangaTitle: string;
}

const REPORT_REASON_LABELS: Record<ReportReason, { ar: string; en: string }> = {
  abuse: { ar: 'إساءة أو ألفاظ غير لائقة', en: 'Abuse or offensive language' },
  spoiler: { ar: 'حرق أحداث دون تنبيه', en: 'Unmarked spoilers' },
  spam: { ar: 'سبام أو روابط عشوائية', en: 'Spam or unwanted links' },
  inappropriate: { ar: 'محتوى غير مناسب', en: 'Inappropriate content' },
  other: { ar: 'سبب آخر', en: 'Other' },
};

const COVER_LABEL_EN_MAP: Record<string, string> = {
  'كسوف القرمزي (ساموراي)': 'Crimson Eclipse (Samurai)',
  'بروتوكول الشبح (غموض)': 'Phantom Protocol (Mystery)',
  'نصل الهاوية (فانتازيا)': 'Abyss Blade (Fantasy)',
  'الأكاديمية الصامتة (تحقيق)': 'Silent Academy (Mystery)',
  'غلاف البانر الرئيسي': 'Hero Banner Cover',
};

interface AdminDashboardProps {
  userProfile: UserProfile;
  mangas: MangaItem[];
  isSeedPreview: boolean;
  adSettings: AdSettings;
  buttonSettings: ButtonSettings;
  onRefreshMangas: () => Promise<void>;
  onAdSettingsSaved: (next: AdSettings) => void;
  onButtonSettingsSaved: (next: ButtonSettings) => void;
}

export function AdminDashboard({
  userProfile,
  mangas,
  isSeedPreview,
  adSettings,
  buttonSettings,
  onRefreshMangas,
  onAdSettingsSaved,
  onButtonSettingsSaved,
}: AdminDashboardProps) {
  const { lang, isArabic, translateGenre } = useI18n();
  const tr = (ar: string, en: string) => (isArabic ? ar : en);
  const isExclusiveOwner =
    userProfile.email.trim().toLowerCase() === ADMIN_ROOT_EMAIL.toLowerCase();
  const isActiveModerator =
    !isExclusiveOwner && userProfile.role === 'moderator' && userProfile.status === 'active';
  const canAccessPanel = isExclusiveOwner || isActiveModerator;

  const [section, setSection] = useState<AdminSection>(() =>
    isExclusiveOwner ? 'analytics' : 'mangas'
  );
  const [statusNotice, setStatusNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  useEffect(() => {
    if (!isExclusiveOwner && section !== 'mangas' && section !== 'users') {
      setSection('mangas');
    }
  }, [isExclusiveOwner, section]);

  // Analytics state
  const [usersCount, setUsersCount] = useState<number>(0);
  const [totalChaptersReal, setTotalChaptersReal] = useState<number>(0);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);

  // Advanced Manga form state
  const [editingMangaId, setEditingMangaId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [studio, setStudio] = useState('');
  const [genre, setGenre] = useState('أكشن');
  const [workType, setWorkType] = useState<WorkType>('manga');
  const [releaseYear, setReleaseYear] = useState<string>('2026');
  const [ageRating, setAgeRating] = useState<AgeRating>('13+');
  const [tagsText, setTagsText] = useState('');
  const [status, setStatus] = useState<MangaStatus>('ongoing');
  const [featured, setFeatured] = useState(false);
  const [allowRatings, setAllowRatings] = useState(true);
  const [watermarkEnabled, setWatermarkEnabled] = useState(true);
  const [watermarkText, setWatermarkText] = useState('X-Manga');
  const [coverUrl, setCoverUrl] = useState<string>(BUNDLED_ARTWORK.coverCrimsonEclipse);
  const [synopsis, setSynopsis] = useState('');
  const [savingManga, setSavingManga] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [coverUploadPct, setCoverUploadPct] = useState(0);
  const [coverUploadError, setCoverUploadError] = useState<string | null>(null);
  const [justPublishedManga, setJustPublishedManga] = useState<MangaItem | null>(null);
  const [confirmDeleteMangaId, setConfirmDeleteMangaId] = useState<string | null>(null);
  const [deletingMangaId, setDeletingMangaId] = useState<string | null>(null);
  const [seriesSearch, setSeriesSearch] = useState('');

  // Chapter manager state
  const [selectedMangaForChapters, setSelectedMangaForChapters] = useState<MangaItem | null>(null);
  const [chaptersList, setChaptersList] = useState<ChapterItem[]>([]);
  const [chaptersLoading, setChaptersLoading] = useState(false);
  const [editingChapterId, setEditingChapterId] = useState<string | null>(null);
  const [confirmDeleteChapterId, setConfirmDeleteChapterId] = useState<string | null>(null);
  const [chapterNumber, setChapterNumber] = useState('1');
  const [chapterTitle, setChapterTitle] = useState('');
  const [scheduledPages, setScheduledPages] = useState<ScheduledPage[]>([]);
  const [savingChapter, setSavingChapter] = useState(false);
  const [uploadingChapterPages, setUploadingChapterPages] = useState(false);
  const [chapterFormError, setChapterFormError] = useState<string | null>(null);
  const [chapterFormSuccess, setChapterFormSuccess] = useState<string | null>(null);
  const [chapterUploadProgress, setChapterUploadProgress] = useState<{ done: number; total: number } | null>(null);

  const coverFileInputRef = useRef<HTMLInputElement | null>(null);
  const mangaFormRef = useRef<HTMLDivElement | null>(null);
  const publishedSeriesRef = useRef<HTMLDivElement | null>(null);
  const chapterManagerRef = useRef<HTMLDivElement | null>(null);

  // Users management state
  const [usersList, setUsersList] = useState<UserProfile[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [updatingRoleUid, setUpdatingRoleUid] = useState<string | null>(null);
  const [notifyTarget, setNotifyTarget] = useState<UserProfile | null>(null);
  const [notifyType, setNotifyType] = useState<NotificationType>('warning');
  const [notifyTitle, setNotifyTitle] = useState('');
  const [notifyMessage, setNotifyMessage] = useState('');
  const [sendingNotification, setSendingNotification] = useState(false);

  // Button settings form state
  const [btnForm, setBtnForm] = useState<ButtonSettings>(buttonSettings);
  const [savingButtons, setSavingButtons] = useState(false);

  // Ad settings form state
  const [adForm, setAdForm] = useState<AdSettings>(adSettings);
  const [savingAds, setSavingAds] = useState(false);

  // Reports & Real Activity state
  const [reportsList, setReportsList] = useState<CommentReport[]>([]);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [reportActionId, setReportActionId] = useState<string | null>(null);
  const [realComments, setRealComments] = useState<RealActivityComment[]>([]);
  const [realRatings, setRealRatings] = useState<RealActivityRating[]>([]);
  const [realLikes, setRealLikes] = useState<RealActivityLike[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activitySubTab, setActivitySubTab] = useState<'comments' | 'ratings' | 'likes'>('comments');
  const [syncingStats, setSyncingStats] = useState(false);
  const [confirmResetViews, setConfirmResetViews] = useState(false);

  useEffect(() => {
    setAdForm(adSettings);
  }, [adSettings]);

  useEffect(() => {
    setBtnForm(buttonSettings);
  }, [buttonSettings]);

  const showNotice = (type: 'ok' | 'err', text: string) => {
    setStatusNotice({ type, text });
    setTimeout(() => {
      setStatusNotice((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  };

  // Load real analytics aggregations
  useEffect(() => {
    if (!isExclusiveOwner) return;
    let active = true;
    async function loadAnalytics() {
      setAnalyticsLoading(true);
      try {
        const usersSnap = await getCountFromServer(collection(db, 'users'));
        const chapterSum = mangas.reduce((sum, m) => sum + (m.chaptersCount || 0), 0);
        if (active) {
          setUsersCount(usersSnap.data().count);
          setTotalChaptersReal(chapterSum);
        }
      } catch (err) {
        const readable = reportFirestoreError(err, OperationType.LIST, 'users', lang);
        if (active) showNotice('err', readable);
      } finally {
        if (active) setAnalyticsLoading(false);
      }
    }
    void loadAnalytics();
    return () => {
      active = false;
    };
  }, [mangas, isExclusiveOwner, lang]);

  // Load users when Users tab is opened
  useEffect(() => {
    if (!canAccessPanel || section !== 'users') return;
    let active = true;
    async function loadUsers() {
      setUsersLoading(true);
      try {
        const q = query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(80));
        const snap = await getDocs(q);
        if (active) {
          setUsersList(
            snap.docs.map((d) =>
              normalizeUserProfile(d.id, d.data() as Record<string, unknown>)
            )
          );
        }
      } catch (err) {
        const readable = reportFirestoreError(err, OperationType.LIST, 'users', lang);
        if (active) showNotice('err', readable);
      } finally {
        if (active) setUsersLoading(false);
      }
    }
    void loadUsers();
    return () => {
      active = false;
    };
  }, [section, canAccessPanel, lang]);

  const loadReportsAndActivity = async () => {
    if (!isExclusiveOwner) return;
    setReportsLoading(true);
    setActivityLoading(true);
    try {
      const rpSnap = await getDocs(
        query(collection(db, 'reports'), orderBy('createdAt', 'desc'), limit(80))
      );
      setReportsList(
        rpSnap.docs.map((d) => normalizeReport(d.id, d.data() as Record<string, unknown>))
      );
    } catch (err) {
      showNotice('err', reportFirestoreError(err, OperationType.LIST, 'reports', lang));
    } finally {
      setReportsLoading(false);
    }

    if (isSeedPreview || mangas.length === 0) {
      setRealComments([]);
      setRealRatings([]);
      setRealLikes([]);
      setActivityLoading(false);
      return;
    }

    try {
      const targetMangas = mangas.slice(0, 20);
      const chunks = await Promise.all(
        targetMangas.map(async (m) => {
          const localizedTitle = localizeManga(m, lang).title;
          const [cmSnap, rtSnap, lkSnap] = await Promise.all([
            getDocs(
              query(collection(db, 'mangas', m.id, 'comments'), orderBy('createdAt', 'desc'), limit(15))
            ),
            getDocs(query(collection(db, 'mangas', m.id, 'ratings'), limit(25))),
            getDocs(query(collection(db, 'mangas', m.id, 'likes'), limit(25))),
          ]);

          return {
            comments: cmSnap.docs.map((d) => ({
              ...normalizeComment(d.id, m.id, d.data() as Record<string, unknown>),
              mangaTitle: localizedTitle,
            })),
            ratings: rtSnap.docs.map((d) => {
              const raw = d.data() as MangaRating;
              return {
                userId: raw.userId || d.id,
                mangaId: raw.mangaId || m.id,
                rating: typeof raw.rating === 'number' ? raw.rating : 0,
                createdAt: raw.createdAt,
                updatedAt: raw.updatedAt,
                mangaTitle: localizedTitle,
              };
            }),
            likes: lkSnap.docs.map((d) => {
              const raw = d.data() as MangaLike;
              return {
                userId: raw.userId || d.id,
                mangaId: raw.mangaId || m.id,
                reaction: raw.reaction || 'like',
                createdAt: raw.createdAt,
                mangaTitle: localizedTitle,
              };
            }),
          };
        })
      );

      setRealComments(chunks.flatMap((c) => c.comments));
      setRealRatings(chunks.flatMap((c) => c.ratings));
      setRealLikes(chunks.flatMap((c) => c.likes));
    } catch (err) {
      showNotice('err', reportFirestoreError(err, OperationType.LIST, 'mangas/activity', lang));
    } finally {
      setActivityLoading(false);
    }
  };

  useEffect(() => {
    if (isExclusiveOwner && section === 'reports') {
      void loadReportsAndActivity();
    }
  }, [section, isSeedPreview, isExclusiveOwner, lang]);

  useEffect(() => {
    if (!isExclusiveOwner) return;
    let active = true;
    async function loadPendingReportsBadge() {
      try {
        const rpSnap = await getDocs(
          query(collection(db, 'reports'), orderBy('createdAt', 'desc'), limit(40))
        );
        if (active) {
          setReportsList(
            rpSnap.docs.map((d) => normalizeReport(d.id, d.data() as Record<string, unknown>))
          );
        }
      } catch {
        // Silent badge pre-fetch
      }
    }
    void loadPendingReportsBadge();
    return () => {
      active = false;
    };
  }, [isExclusiveOwner]);

  const handleRecalculateRealStats = async (resetFakeViews: boolean) => {
    if (isSeedPreview || mangas.length === 0) return;
    setSyncingStats(true);
    try {
      for (const m of mangas) {
        const [rtSnap, lkCountSnap, cmCountSnap, chSnap] = await Promise.all([
          getDocs(collection(db, 'mangas', m.id, 'ratings')),
          getCountFromServer(collection(db, 'mangas', m.id, 'likes')),
          getCountFromServer(collection(db, 'mangas', m.id, 'comments')),
          getDocs(collection(db, 'mangas', m.id, 'chapters')),
        ]);

        let realRatingSum = 0;
        let realRatingCount = 0;
        rtSnap.docs.forEach((d) => {
          const val = d.data()?.rating;
          if (typeof val === 'number' && Number.isFinite(val) && val >= 1 && val <= 5) {
            realRatingSum += Math.trunc(val);
            realRatingCount += 1;
          }
        });

        await updateDoc(doc(db, 'mangas', m.id), {
          allowComments: false,
          ratingSum: realRatingSum,
          ratingCount: realRatingCount,
          likesCount: lkCountSnap.data().count,
          commentsCount: cmCountSnap.data().count,
          chaptersCount: chSnap.size,
          ...(resetFakeViews ? { viewsCount: 0 } : {}),
          updatedAt: serverTimestamp(),
        });

        if (resetFakeViews && !chSnap.empty) {
          const chBatch = writeBatch(db);
          chSnap.docs.forEach((chDoc) => {
            chBatch.update(chDoc.ref, {
              viewsCount: 0,
              updatedAt: serverTimestamp(),
            });
          });
          await chBatch.commit();
        }
      }

      setConfirmResetViews(false);
      await onRefreshMangas();
      showNotice(
        'ok',
        resetFakeViews
          ? tr(
              'تم تصفير المشاهدات الوهمية السابقة ومزامنة التقييمات والتفاعلات الحقيقية بنجاح.',
              'Previous inflated views were reset and real ratings & reactions synced successfully.'
            )
          : tr(
              'تمت مزامنة التقييمات والتفاعلات الحقيقية من قاعدة البيانات بنجاح.',
              'Real ratings and reactions synced from Firestore successfully.'
            )
      );
    } catch (err) {
      showNotice('err', reportFirestoreError(err, OperationType.UPDATE, 'mangas', lang));
    } finally {
      setSyncingStats(false);
    }
  };

  const handleRemoveReportedComment = async (report: CommentReport) => {
    setReportActionId(report.id);
    try {
      try {
        await deleteDoc(doc(db, 'mangas', report.mangaId, 'comments', report.commentId));
      } catch (err) {
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (!msg.includes('not-found')) {
          throw err;
        }
      }
      await updateDoc(doc(db, 'reports', report.id), {
        status: 'comment_removed',
        updatedAt: serverTimestamp(),
      });
      const cmCountSnap = await getCountFromServer(
        collection(db, 'mangas', report.mangaId, 'comments')
      );
      await updateDoc(doc(db, 'mangas', report.mangaId), {
        commentsCount: cmCountSnap.data().count,
        updatedAt: serverTimestamp(),
      });
      setReportsList((prev) =>
        prev.map((r) => (r.id === report.id ? { ...r, status: 'comment_removed' } : r))
      );
      setRealComments((prev) => prev.filter((c) => c.id !== report.commentId));
      await onRefreshMangas();
      showNotice(
        'ok',
        tr(
          'تمت إزالة التعليق المبلّغ عنه فقط دون المساس بحساب القارئ.',
          'The reported comment was removed only without affecting the reader account.'
        )
      );
    } catch (err) {
      showNotice(
        'err',
        reportFirestoreError(err, OperationType.DELETE, `reports/${report.id}`, lang)
      );
    } finally {
      setReportActionId(null);
    }
  };

  const handleDismissReport = async (reportId: string) => {
    setReportActionId(reportId);
    try {
      await updateDoc(doc(db, 'reports', reportId), {
        status: 'dismissed',
        updatedAt: serverTimestamp(),
      });
      setReportsList((prev) =>
        prev.map((r) => (r.id === reportId ? { ...r, status: 'dismissed' } : r))
      );
      showNotice('ok', tr('تم تجاهل البلاغ وإبقاء التعليق.', 'Report dismissed and comment kept.'));
    } catch (err) {
      showNotice(
        'err',
        reportFirestoreError(err, OperationType.UPDATE, `reports/${reportId}`, lang)
      );
    } finally {
      setReportActionId(null);
    }
  };

  const handleDeleteReportRecord = async (reportId: string) => {
    setReportActionId(reportId);
    try {
      await deleteDoc(doc(db, 'reports', reportId));
      setReportsList((prev) => prev.filter((r) => r.id !== reportId));
      showNotice('ok', tr('تم حذف سجل البلاغ.', 'Report record deleted.'));
    } catch (err) {
      showNotice(
        'err',
        reportFirestoreError(err, OperationType.DELETE, `reports/${reportId}`, lang)
      );
    } finally {
      setReportActionId(null);
    }
  };

  const handleAdminDeleteCommentOnly = async (mangaId: string, commentId: string) => {
    setReportActionId(commentId);
    try {
      await deleteDoc(doc(db, 'mangas', mangaId, 'comments', commentId));
      const cmCountSnap = await getCountFromServer(
        collection(db, 'mangas', mangaId, 'comments')
      );
      await updateDoc(doc(db, 'mangas', mangaId), {
        commentsCount: cmCountSnap.data().count,
        updatedAt: serverTimestamp(),
      });
      setRealComments((prev) => prev.filter((c) => c.id !== commentId));
      await onRefreshMangas();
      showNotice(
        'ok',
        tr('تمت إزالة التعليق فقط من قاعدة البيانات.', 'Comment removed from the database.')
      );
    } catch (err) {
      showNotice(
        'err',
        reportFirestoreError(
          err,
          OperationType.DELETE,
          `mangas/${mangaId}/comments/${commentId}`,
          lang
        )
      );
    } finally {
      setReportActionId(null);
    }
  };

  const pendingReportsCount = useMemo(
    () => reportsList.filter((r) => r.status === 'pending').length,
    [reportsList]
  );

  const totalViews = useMemo(
    () => mangas.reduce((sum, m) => sum + (m.viewsCount || 0), 0),
    [mangas]
  );
  const totalLikes = useMemo(
    () => mangas.reduce((sum, m) => sum + (m.likesCount || 0), 0),
    [mangas]
  );
  const overallAvgRating = useMemo(() => {
    const sum = mangas.reduce((s, m) => s + (m.ratingSum || 0), 0);
    const cnt = mangas.reduce((s, m) => s + (m.ratingCount || 0), 0);
    return cnt > 0 ? (sum / cnt).toFixed(1) : '—';
  }, [mangas]);

  const handleSeedInitialCatalog = async () => {
    setSeeding(true);
    try {
      const batch = writeBatch(db);
      for (const m of INITIAL_MANGAS) {
        const mangaRef = doc(db, 'mangas', m.id);
        batch.set(mangaRef, {
          ...m,
          createdBy: userProfile.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      for (const c of INITIAL_CHAPTERS) {
        const chRef = doc(db, 'mangas', c.mangaId, 'chapters', c.id);
        batch.set(chRef, {
          ...c,
          createdBy: userProfile.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      await onRefreshMangas();
      showNotice(
        'ok',
        tr(
          'تم نشر المكتبة الأولية والفصول في قاعدة بيانات Firebase بنجاح.',
          'Starter library and chapters published to Firebase successfully.'
        )
      );
    } catch (err) {
      showNotice('err', reportFirestoreError(err, OperationType.WRITE, 'mangas', lang));
    } finally {
      setSeeding(false);
    }
  };

  const resetMangaForm = () => {
    setEditingMangaId(null);
    setTitle('');
    setAuthor('');
    setStudio('');
    setGenre('أكشن');
    setWorkType('manga');
    setReleaseYear('2026');
    setAgeRating('13+');
    setTagsText('');
    setStatus('ongoing');
    setFeatured(false);
    setAllowRatings(true);
    setWatermarkEnabled(true);
    setWatermarkText('X-Manga');
    setCoverUrl(BUNDLED_ARTWORK.coverCrimsonEclipse);
    setSynopsis('');
  };

  const quickTemplates = useMemo(
    () => [
      {
        id: 'samurai',
        label: tr('قالب: ساموراي وأكشن', 'Preset: Samurai Action'),
        title: tr('نصل القمر القرمزي', 'Crimson Moon Blade'),
        author: tr('كينجي تاكاهاشي', 'Kenji Takahashi'),
        studio: tr('استوديو X-Manga', 'X-Manga Studio'),
        genre: 'أكشن',
        workType: 'manga' as WorkType,
        ageRating: '16+' as AgeRating,
        tags: tr('ساموراي، قتال، مظلم', 'Samurai, Action, Dark'),
        coverUrl: BUNDLED_ARTWORK.coverCrimsonEclipse,
        synopsis: tr(
          'سياف رحّال يواجه تحالف الظلال لحماية القرى المنسية واستعادة السيف المفقود.',
          'A wandering swordsman battles the Shadow Syndicate to protect forgotten villages and reclaim a lost blade.'
        ),
      },
      {
        id: 'cyber',
        label: tr('قالب: خيال علمي وتجسس', 'Preset: Cyberpunk Sci-Fi'),
        title: tr('بروتوكول الصفر', 'Zero Protocol'),
        author: tr('هيروتو ساتو', 'Hiroto Sato'),
        studio: tr('نيو طوكيو للنشر', 'Neo Tokyo Press'),
        genre: 'خيال علمي',
        workType: 'manhwa' as WorkType,
        ageRating: '13+' as AgeRating,
        tags: tr('سايبربانك، تجسس، إثارة', 'Cyberpunk, Espionage, Thriller'),
        coverUrl: BUNDLED_ARTWORK.coverPhantomProtocol,
        synopsis: tr(
          'عميل شبكات مخفي يتسلل إلى برج الشركات العملاقة لكشف مؤامرة تغيّر مصير المدينة.',
          'An underground data courier infiltrates corporate megatowers to uncover a conspiracy gripping the neon city.'
        ),
      },
      {
        id: 'fantasy',
        label: tr('قالب: فانتازيا مظلمة', 'Preset: Dark Fantasy'),
        title: tr('أصداء الهاوية', 'Echoes of the Abyss'),
        author: tr('رين ياماموتو', 'Ren Yamamoto'),
        studio: tr('فجر الفانتازيا', 'Fantasy Dawn'),
        genre: 'فانتازيا مظلمة',
        workType: 'manga' as WorkType,
        ageRating: '16+' as AgeRating,
        tags: tr('سيوف، سحر، انتقام', 'Swords, Magic, Revenge'),
        coverUrl: BUNDLED_ARTWORK.coverAbyssBlade,
        synopsis: tr(
          'محارب يحمل سلاحاً من عصر منسي يخوض معركة مصيرية ضد أسياد السحر المحظور.',
          'A lone warrior wielding a relic weapon confronts the lords of forbidden magic across fractured realms.'
        ),
      },
      {
        id: 'mystery',
        label: tr('قالب: غموض وتحقيق', 'Preset: Academy Mystery'),
        title: tr('أسرار الجناح الصامت', 'Secrets of the Silent Wing'),
        author: tr('أوي موريتا', 'Aoi Morita'),
        studio: tr('دار القمر', 'Moonlight House'),
        genre: 'غموض',
        workType: 'manga' as WorkType,
        ageRating: '13+' as AgeRating,
        tags: tr('تحقيق، مدرسة، نفسي', 'Mystery, Academy, Psychological'),
        coverUrl: BUNDLED_ARTWORK.coverSilentAcademy,
        synopsis: tr(
          'محقق شاب يفك رموز سلسلة اختفاءات غامضة داخل أكاديمية معزولة بعد منتصف الليل.',
          'A young investigator decodes mysterious disappearances inside an isolated gothic academy after midnight.'
        ),
      },
    ],
    [isArabic]
  );

  const applyQuickTemplate = (tpl: (typeof quickTemplates)[number]) => {
    setEditingMangaId(null);
    setTitle(tpl.title);
    setAuthor(tpl.author);
    setStudio(tpl.studio);
    setGenre(tpl.genre);
    setWorkType(tpl.workType);
    setReleaseYear('2026');
    setAgeRating(tpl.ageRating);
    setTagsText(tpl.tags);
    setStatus('ongoing');
    setAllowRatings(true);
    setWatermarkEnabled(true);
    setWatermarkText('X-Manga');
    setCoverUrl(tpl.coverUrl);
    setSynopsis(tpl.synopsis);
    showNotice('ok', tr(`تم تجهيز ${tpl.label} — يمكنك التعديل أو النشر مباشرة.`, `${tpl.label} loaded — edit or publish immediately.`));
  };

  const startEditManga = (m: MangaItem) => {
    setEditingMangaId(m.id);
    setTitle(m.title);
    setAuthor(m.author);
    setStudio(m.studio || '');
    setGenre(m.genre);
    setWorkType(m.workType || 'manga');
    setReleaseYear(String(m.releaseYear || 2026));
    setAgeRating(m.ageRating || '13+');
    setTagsText((m.tags || []).join('، '));
    setStatus(m.status);
    setFeatured(m.featured);
    setAllowRatings(m.allowRatings ?? true);
    setWatermarkEnabled(m.watermarkEnabled ?? true);
    setWatermarkText(m.watermarkText || 'X-Manga');
    setCoverUrl(m.coverUrl);
    setSynopsis(m.synopsis);
    setSelectedMangaForChapters(null);
    setTimeout(() => {
      mangaFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const handleSaveManga = async (e: FormEvent) => {
    e.preventDefault();
    const cleanTitle = clampText(title, BLUEPRINT_LIMITS.titleMax);
    const cleanAuthor = clampText(author, BLUEPRINT_LIMITS.authorMax);
    const cleanStudio = clampText(studio, BLUEPRINT_LIMITS.studioMax);
    const cleanGenre = clampText(genre, BLUEPRINT_LIMITS.genreMax);
    const cleanSynopsis = clampText(synopsis, BLUEPRINT_LIMITS.synopsisMax);
    const cleanCover = coverUrl.trim();
    const parsedYear = Math.trunc(Number(releaseYear));
    const parsedTags = parseTagsInput(tagsText);

    if (!cleanTitle || !cleanAuthor || !cleanSynopsis) {
      showNotice(
        'err',
        tr('يرجى تعبئة العنوان واسم المؤلف والقصة.', 'Please fill in title, author, and synopsis.')
      );
      return;
    }
    if (Number.isNaN(parsedYear) || parsedYear < 1950 || parsedYear > 2035) {
      showNotice(
        'err',
        tr('سنة الإصدار يجب أن تكون بين 1950 و 2035.', 'Release year must be between 1950 and 2035.')
      );
      return;
    }
    if (!isSafeCoverUrl(cleanCover)) {
      showNotice(
        'err',
        tr(
          'رابط الغلاف غير صالح؛ ارفع صورة من الجهاز أو أدخل رابطاً يبدأ بـ https:// أو اختر من أغلفة المنصة.',
          'Invalid cover; upload an image from your device, enter an https:// URL, or pick a bundled cover.'
        )
      );
      return;
    }

    setSavingManga(true);
    try {
      if (editingMangaId && !isSeedPreview) {
        const ref = doc(db, 'mangas', editingMangaId);
        await updateDoc(ref, {
          title: cleanTitle,
          author: cleanAuthor,
          studio: cleanStudio,
          genre: cleanGenre,
          workType,
          releaseYear: parsedYear,
          ageRating,
          tags: parsedTags,
          status,
          featured,
          allowComments: false,
          allowRatings,
          watermarkEnabled,
          watermarkText: clampText(watermarkText, 40) || 'X-Manga',
          coverUrl: cleanCover,
          synopsis: cleanSynopsis,
          updatedAt: serverTimestamp(),
        });
        showNotice(
          'ok',
          tr('تم تحديث بيانات المانغا والميزات المتقدمة بنجاح.', 'Manga details updated successfully.')
        );
      } else {
        const mangaId = editingMangaId || generateSafeId('mg');
        const ref = doc(db, 'mangas', mangaId);
        const newPayload: MangaItem = {
          id: mangaId,
          title: cleanTitle,
          author: cleanAuthor,
          studio: cleanStudio,
          genre: cleanGenre,
          workType,
          releaseYear: parsedYear,
          ageRating,
          tags: parsedTags,
          status,
          featured,
          allowComments: false,
          allowRatings,
          watermarkEnabled,
          watermarkText: clampText(watermarkText, 40) || 'X-Manga',
          coverUrl: cleanCover,
          synopsis: cleanSynopsis,
          viewsCount: 0,
          likesCount: 0,
          commentsCount: 0,
          chaptersCount: 0,
          ratingSum: 0,
          ratingCount: 0,
          createdBy: userProfile.uid,
        };
        await setDoc(ref, {
          ...newPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setJustPublishedManga(newPayload);
        showNotice(
          'ok',
          tr(
            'تم نشر المانغا! اضغط زر "إضافة فصول مانغا" بالأعلى لرفع 40+ صورة وجدولتها.',
            'Series published! Click "Add Manga Chapters" above to upload & schedule 40+ pages.'
          )
        );
      }
      resetMangaForm();
      await onRefreshMangas();
    } catch (err) {
      showNotice('err', reportFirestoreError(err, OperationType.WRITE, 'mangas', lang));
    } finally {
      setSavingManga(false);
    }
  };

  const handleUploadCoverFile = async (file: File) => {
    setCoverUploadError(null);
    const validationMsg = validateImageFile(file, isArabic);
    if (validationMsg) {
      setCoverUploadError(validationMsg);
      return;
    }

    setUploadingCover(true);
    setCoverUploadPct(15);
    try {
      const safeName = sanitizeStorageFileName(file.name || 'cover.jpg');
      const storagePath = `covers/${Date.now()}_${safeName}`;
      const result = await uploadCoverWithFallback(file, storagePath, setCoverUploadPct);
      setCoverUrl(result.url);
      showNotice(
        'ok',
        result.usedLocalFallback
          ? tr('تم تجهيز وضغط صورة الغلاف من جهازك بنجاح.', 'Cover image optimized and attached from your device.')
          : tr('تم رفع صورة الغلاف بنجاح.', 'Cover image uploaded successfully.')
      );
    } catch (err) {
      setCoverUploadError(getReadableStorageError(err, isArabic));
    } finally {
      setUploadingCover(false);
    }
  };

  const handleCoverFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleUploadCoverFile(file);
    }
    e.target.value = '';
  };

  const deleteSubcollectionDocs = async (mangaId: string, subcol: string) => {
    const subRef = collection(db, 'mangas', mangaId, subcol);
    const snap = await getDocs(query(subRef, limit(250)));
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  };

  const handleDeleteManga = async (mangaId: string) => {
    if (isSeedPreview) return;
    setDeletingMangaId(mangaId);
    try {
      const chSnap = await getDocs(query(collection(db, 'mangas', mangaId, 'chapters'), limit(250)));
      await Promise.all(chSnap.docs.map((d) => deleteChapterChunksOnly(mangaId, d.id)));
      await Promise.all([
        deleteSubcollectionDocs(mangaId, 'chapters'),
        deleteSubcollectionDocs(mangaId, 'comments'),
        deleteSubcollectionDocs(mangaId, 'likes'),
        deleteSubcollectionDocs(mangaId, 'ratings'),
      ]);
      await deleteDoc(doc(db, 'mangas', mangaId));
      if (selectedMangaForChapters?.id === mangaId) {
        setSelectedMangaForChapters(null);
      }
      setConfirmDeleteMangaId(null);
      await onRefreshMangas();
      showNotice(
        'ok',
        tr(
          'تم حذف المانغا وكافة بياناتها المرتبطة من قاعدة البيانات.',
          'Manga and all associated records deleted.'
        )
      );
    } catch (err) {
      showNotice('err', reportFirestoreError(err, OperationType.DELETE, `mangas/${mangaId}`, lang));
    } finally {
      setDeletingMangaId(null);
    }
  };

  const openChapterManager = async (m: MangaItem) => {
    setSelectedMangaForChapters(m);
    setEditingChapterId(null);
    setConfirmDeleteChapterId(null);
    setChapterNumber(String((m.chaptersCount || 0) + 1));
    setChapterTitle('');
    setScheduledPages([]);
    setChapterFormError(null);
    setChapterFormSuccess(null);
    setChapterUploadProgress(null);
    setTimeout(() => {
      chapterManagerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);

    if (isSeedPreview) {
      setChaptersList([]);
      return;
    }

    setChaptersLoading(true);
    try {
      const q = query(
        collection(db, 'mangas', m.id, 'chapters'),
        orderBy('number', 'asc'),
        limit(100)
      );
      const snap = await getDocs(q);
      setChaptersList(
        snap.docs.map((d) =>
          normalizeChapter(d.id, m.id, d.data() as Record<string, unknown>)
        )
      );
    } catch (err) {
      showNotice(
        'err',
        reportFirestoreError(err, OperationType.LIST, `mangas/${m.id}/chapters`, lang)
      );
    } finally {
      setChaptersLoading(false);
    }
  };

  const syncExactChaptersCount = async (mangaId: string): Promise<number> => {
    let exactCount = chaptersList.length;
    try {
      const countSnap = await getCountFromServer(collection(db, 'mangas', mangaId, 'chapters'));
      exactCount = countSnap.data().count;
    } catch {
      const snap = await getDocs(query(collection(db, 'mangas', mangaId, 'chapters'), limit(200)));
      exactCount = snap.size;
    }
    await updateDoc(doc(db, 'mangas', mangaId), {
      chaptersCount: exactCount,
      updatedAt: serverTimestamp(),
    });
    return exactCount;
  };

  const handleSaveChapter = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedMangaForChapters) return;
    setChapterFormError(null);
    setChapterFormSuccess(null);

    if (isSeedPreview) {
      const msg = tr(
        'يرجى الضغط على "تفعيل المكتبة الآن" أعلاه لحفظ المانغا في قاعدة البيانات قبل نشر الفصول.',
        'Please publish the starter library to Firebase before adding chapters.'
      );
      setChapterFormError(msg);
      showNotice('err', msg);
      return;
    }

    if (uploadingChapterPages) {
      const msg = tr(
        'انتظر لحظة حتى يكتمل تجهيز وضغط جميع الصور ثم أعد المحاولة.',
        'Please wait until all images finish optimizing before publishing.'
      );
      setChapterFormError(msg);
      return;
    }

    const rawNumText = chapterNumber.trim();
    const num = rawNumText === '' ? NaN : Number(rawNumText);
    const rawLines = scheduledPages.map((p) => p.url.trim()).filter(Boolean);

    if (!Number.isFinite(num) || num < 0 || num > 99999) {
      const msg = tr('رقم الفصل غير صالح (أدخل رقماً مثل 1 أو 2).', 'Invalid chapter number.');
      setChapterFormError(msg);
      showNotice('err', msg);
      return;
    }

    const fallbackTitle = tr(`الفصل ${num}`, `Chapter ${num}`);
    const cleanTitle = clampText(chapterTitle, BLUEPRINT_LIMITS.titleMax) || fallbackTitle;

    if (rawLines.length === 0 || rawLines.length > BLUEPRINT_LIMITS.pagesMax) {
      const msg = tr(
        `يرجى رفع صورة واحدة على الأقل (الحد الأقصى ${BLUEPRINT_LIMITS.pagesMax} صفحة للفصل).`,
        `Please upload between 1 and ${BLUEPRINT_LIMITS.pagesMax} pages.`
      );
      setChapterFormError(msg);
      showNotice('err', msg);
      return;
    }
    const invalidPage = rawLines.find((u) => !isSafeChapterPageUrl(u));
    if (invalidPage) {
      const msg = tr(
        'إحدى الصور غير صالحة أو حجمها أكبر من الحد المسموح؛ أزلها وأعد رفعها من الجهاز.',
        'One of the page URLs is invalid or exceeds allowed size.'
      );
      setChapterFormError(msg);
      showNotice('err', msg);
      return;
    }

    const actorUid = auth.currentUser?.uid || userProfile.uid;
    if (!actorUid) {
      const msg = tr(
        'يرجى تسجيل الدخول بحساب المالك مرة أخرى ثم إعادة المحاولة.',
        'Please sign in again with the owner account and retry.'
      );
      setChapterFormError(msg);
      showNotice('err', msg);
      return;
    }

    setSavingChapter(true);
    setChapterUploadProgress(null);
    const mangaId = selectedMangaForChapters.id;
    const wasEdit = Boolean(editingChapterId);
    try {
      if (editingChapterId) {
        await saveChapterWithChunks({
          mangaId,
          chapterId: editingChapterId,
          isEdit: true,
          number: num,
          title: cleanTitle,
          rawPages: rawLines,
          uid: actorUid,
          onProgress: (done, total) => setChapterUploadProgress({ done, total }),
        });
      } else {
        const chId = generateSafeId('ch');
        await saveChapterWithChunks({
          mangaId,
          chapterId: chId,
          isEdit: false,
          number: num,
          title: cleanTitle,
          rawPages: rawLines,
          uid: actorUid,
          onProgress: (done, total) => setChapterUploadProgress({ done, total }),
        });
        try {
          const exactCount = await syncExactChaptersCount(mangaId);
          setSelectedMangaForChapters((prev) =>
            prev && prev.id === mangaId ? { ...prev, chaptersCount: exactCount } : prev
          );
        } catch {
          // Chapter itself is already safely published; counter refresh is best-effort
        }
      }

      setEditingChapterId(null);
      setChapterFormError(null);
      await openChapterManager(selectedMangaForChapters);
      const okMsg = wasEdit
        ? tr(`تم تحديث الفصل (${rawLines.length} صفحة) بنجاح.`, `Chapter updated (${rawLines.length} pages).`)
        : tr(`تم نشر الفصل #${num} (${rawLines.length} صفحة) بنجاح!`, `Chapter #${num} published (${rawLines.length} pages)!`);
      setChapterFormSuccess(okMsg);
      showNotice('ok', okMsg);
      await onRefreshMangas();
    } catch (err) {
      const exactPath =
        err instanceof Error && 'firestorePath' in err && typeof (err as { firestorePath?: unknown }).firestorePath === 'string'
          ? ((err as { firestorePath?: string }).firestorePath as string)
          : `mangas/${mangaId}/chapters`;
      const readable = reportFirestoreError(err, OperationType.WRITE, exactPath, lang);
      setChapterFormError(readable);
      showNotice('err', readable);
    } finally {
      setSavingChapter(false);
      setChapterUploadProgress(null);
    }
  };

  const handleDeleteChapter = async (chId: string) => {
    if (!selectedMangaForChapters || isSeedPreview) return;
    const mangaId = selectedMangaForChapters.id;
    try {
      await deleteChapterAndChunks(mangaId, chId);
      const exactCount = await syncExactChaptersCount(mangaId);
      setSelectedMangaForChapters((prev) =>
        prev && prev.id === mangaId ? { ...prev, chaptersCount: exactCount } : prev
      );
      setConfirmDeleteChapterId(null);
      await openChapterManager(selectedMangaForChapters);
      await onRefreshMangas();
      showNotice('ok', tr('تم حذف الفصل.', 'Chapter deleted.'));
    } catch (err) {
      showNotice(
        'err',
        reportFirestoreError(err, OperationType.DELETE, `mangas/${mangaId}/chapters/${chId}`, lang)
      );
    }
  };

  const handleToggleUserBan = async (target: UserProfile) => {
    if (target.email.trim().toLowerCase() === ADMIN_ROOT_EMAIL.toLowerCase()) {
      showNotice(
        'err',
        tr('لا يمكن حظر حساب المالك الرئيسي.', 'Cannot ban the exclusive owner account.')
      );
      return;
    }
    if (!isExclusiveOwner && target.role !== 'reader') {
      showNotice(
        'err',
        tr(
          'يمكن للمشرف حظر أو فك حظر القرّاء العاديين فقط.',
          'Moderators can only ban or unban normal reader accounts.'
        )
      );
      return;
    }
    const nextStatus = target.status === 'active' ? 'banned' : 'active';
    try {
      await updateDoc(doc(db, 'users', target.uid), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      setUsersList((prev) =>
        prev.map((u) => (u.uid === target.uid ? { ...u, status: nextStatus } : u))
      );
      showNotice(
        'ok',
        nextStatus === 'banned'
          ? tr('تم حظر المستخدم بنجاح.', 'User banned successfully.')
          : tr('تم تفعيل حساب المستخدم.', 'User account restored.')
      );
    } catch (err) {
      showNotice('err', reportFirestoreError(err, OperationType.UPDATE, `users/${target.uid}`, lang));
    }
  };

  const handleToggleModeratorRole = async (target: UserProfile) => {
    if (!isExclusiveOwner) return;
    if (target.email.trim().toLowerCase() === ADMIN_ROOT_EMAIL.toLowerCase()) {
      showNotice(
        'err',
        tr('لا يمكن تعديل دور المالك الرئيسي.', 'Cannot modify the exclusive owner role.')
      );
      return;
    }
    const nextRole = target.role === 'moderator' ? 'reader' : 'moderator';
    setUpdatingRoleUid(target.uid);
    try {
      await updateDoc(doc(db, 'users', target.uid), {
        role: nextRole,
        updatedAt: serverTimestamp(),
      });
      setUsersList((prev) =>
        prev.map((u) => (u.uid === target.uid ? { ...u, role: nextRole } : u))
      );
      showNotice(
        'ok',
        nextRole === 'moderator'
          ? tr(
              `تم منح ${target.displayName} صلاحية مشرف (نشر مانغا وحظر فقط).`,
              `Granted ${target.displayName} moderator role (publish manga & ban only).`
            )
          : tr(
              `تمت إزالة صلاحية الإشراف عن ${target.displayName}.`,
              `Revoked moderator role from ${target.displayName}.`
            )
      );
    } catch (err) {
      showNotice('err', reportFirestoreError(err, OperationType.UPDATE, `users/${target.uid}`, lang));
    } finally {
      setUpdatingRoleUid(null);
    }
  };

  const openNotificationComposer = (target: UserProfile, defaultType: NotificationType = 'warning') => {
    if (!isExclusiveOwner) return;
    setNotifyTarget(target);
    setNotifyType(defaultType);
    if (defaultType === 'warning') {
      setNotifyTitle(tr('إنذار إداري', 'Administrative Warning'));
      setNotifyMessage(
        tr(
          'يرجى الالتزام بقوانين منصة X-Manga لتجنب تقييد أو حظر حسابك.',
          'Please follow X-Manga platform guidelines to avoid account restriction or suspension.'
        )
      );
    } else {
      setNotifyTitle(tr('إشعار من الإدارة', 'Notice from Admin'));
      setNotifyMessage('');
    }
  };

  const handleSendUserNotification = async (e: FormEvent) => {
    e.preventDefault();
    if (!isExclusiveOwner || !notifyTarget) return;

    const cleanTitle = clampText(notifyTitle, BLUEPRINT_LIMITS.notificationTitleMax);
    const cleanMessage = clampText(notifyMessage, BLUEPRINT_LIMITS.notificationMessageMax);
    if (!cleanTitle || !cleanMessage) {
      showNotice(
        'err',
        tr('يرجى كتابة عنوان ونص الإشعار أو الإنذار.', 'Please enter both title and message.')
      );
      return;
    }

    const actorUid = auth.currentUser?.uid || userProfile.uid;
    const senderName =
      clampText(userProfile.displayName || 'إدارة X-Manga', BLUEPRINT_LIMITS.displayNameMax) ||
      'إدارة X-Manga';
    const notifId = generateSafeId('ntf');

    setSendingNotification(true);
    try {
      await setDoc(doc(db, 'users', notifyTarget.uid, 'notifications', notifId), {
        id: notifId,
        userId: notifyTarget.uid,
        type: notifyType,
        title: cleanTitle,
        message: cleanMessage,
        read: false,
        senderId: actorUid,
        senderName,
        createdAt: serverTimestamp(),
      });
      showNotice(
        'ok',
        notifyType === 'warning'
          ? tr(`تم إرسال الإنذار إلى ${notifyTarget.displayName} بنجاح.`, `Warning sent to ${notifyTarget.displayName}.`)
          : tr(`تم إرسال الإشعار إلى ${notifyTarget.displayName} بنجاح.`, `Notification sent to ${notifyTarget.displayName}.`)
      );
      setNotifyTarget(null);
      setNotifyTitle('');
      setNotifyMessage('');
    } catch (err) {
      showNotice(
        'err',
        reportFirestoreError(
          err,
          OperationType.WRITE,
          `users/${notifyTarget.uid}/notifications/${notifId}`,
          lang
        )
      );
    } finally {
      setSendingNotification(false);
    }
  };

  const handleSaveButtonSettings = async (e: FormEvent) => {
    e.preventDefault();
    const payload: ButtonSettings = {
      showLikeBtn: btnForm.showLikeBtn,
      likeBtnLabel: clampText(btnForm.likeBtnLabel, BLUEPRINT_LIMITS.btnLabelMax) || 'أعجبني',
      showCommentBtn: btnForm.showCommentBtn,
      commentBtnLabel: clampText(btnForm.commentBtnLabel, BLUEPRINT_LIMITS.btnLabelMax) || 'تعليق',
      showBookmarkBtn: btnForm.showBookmarkBtn,
      bookmarkBtnLabel: clampText(btnForm.bookmarkBtnLabel, BLUEPRINT_LIMITS.btnLabelMax) || 'حفظ',
      showReadShareBtn: btnForm.showReadShareBtn,
      readBtnLabel: clampText(btnForm.readBtnLabel, BLUEPRINT_LIMITS.btnLabelMax) || 'قراءة',
      shareBtnLabel: clampText(btnForm.shareBtnLabel, BLUEPRINT_LIMITS.btnLabelMax) || 'مشاركة',
      heroReadBtnLabel:
        clampText(btnForm.heroReadBtnLabel, BLUEPRINT_LIMITS.heroBtnLabelMax) || 'ابدأ القراءة الآن',
      heroDetailsBtnLabel:
        clampText(btnForm.heroDetailsBtnLabel, BLUEPRINT_LIMITS.heroBtnLabelMax) || 'عرض التفاصيل',
      showRatings: btnForm.showRatings,
      updatedBy: userProfile.uid,
    };

    setSavingButtons(true);
    try {
      await setDoc(doc(db, 'settings', 'buttons'), {
        ...payload,
        updatedAt: serverTimestamp(),
      });
      onButtonSettingsSaved(payload);
      showNotice(
        'ok',
        tr(
          'تم حفظ إعدادات جميع الأزرار والتقييمات في Firebase بنجاح.',
          'All button & rating settings saved to Firebase.'
        )
      );
    } catch (err) {
      showNotice('err', reportFirestoreError(err, OperationType.WRITE, 'settings/buttons', lang));
    } finally {
      setSavingButtons(false);
    }
  };

  const handleSaveAdSettings = async (e: FormEvent) => {
    e.preventDefault();

    const urlsToCheck = [
      adForm.primaryAdUrl,
      adForm.btn1Url,
      adForm.btn2Url,
      adForm.btn3Url,
      adForm.btn4Url,
    ];
    for (const u of urlsToCheck) {
      if (!isOptionalSafeExternalUrl(u)) {
        showNotice(
          'err',
          tr(
            'جميع روابط الإعلانات يجب أن تكون روابط آمنة تبدأ بـ https:// أو http://',
            'All ad URLs must safely start with https:// or http://'
          )
        );
        return;
      }
    }

    const payload: AdSettings = {
      enabled: adForm.enabled,
      primaryAdUrl: adForm.primaryAdUrl.trim(),
      btn1Label: clampText(adForm.btn1Label, BLUEPRINT_LIMITS.adLabelMax) || 'الزر الأول',
      btn1Url: adForm.btn1Url.trim(),
      btn2Label: clampText(adForm.btn2Label, BLUEPRINT_LIMITS.adLabelMax) || 'الزر الثاني',
      btn2Url: adForm.btn2Url.trim(),
      btn3Label: clampText(adForm.btn3Label, BLUEPRINT_LIMITS.adLabelMax) || 'الزر الثالث',
      btn3Url: adForm.btn3Url.trim(),
      btn4Label: clampText(adForm.btn4Label, BLUEPRINT_LIMITS.adLabelMax) || 'الزر الرابع',
      btn4Url: adForm.btn4Url.trim(),
      updatedBy: userProfile.uid,
    };

    setSavingAds(true);
    try {
      await setDoc(doc(db, 'settings', 'ads'), {
        ...payload,
        updatedAt: serverTimestamp(),
      });
      onAdSettingsSaved(payload);
      showNotice(
        'ok',
        tr(
          'تم حفظ رابط الإعلان والأزرار الأربعة السفلية في Firebase بنجاح.',
          'Ad link and 4 bottom buttons saved to Firebase successfully.'
        )
      );
    } catch (err) {
      showNotice('err', reportFirestoreError(err, OperationType.WRITE, 'settings/ads', lang));
    } finally {
      setSavingAds(false);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return usersList;
    return usersList.filter(
      (u) => u.displayName.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
    );
  }, [usersList, userSearch]);

  const filteredSeriesList = useMemo(() => {
    const q = seriesSearch.trim().toLowerCase();
    if (!q) return mangas;
    return mangas.filter((m) => {
      const loc = localizeManga(m, lang);
      return (
        loc.title.toLowerCase().includes(q) ||
        m.title.toLowerCase().includes(q) ||
        m.author.toLowerCase().includes(q) ||
        m.genre.toLowerCase().includes(q)
      );
    });
  }, [mangas, seriesSearch, lang]);

  const allNavItems: { id: AdminSection; label: string; icon: typeof BarChart3; badge?: number }[] = [
    { id: 'analytics', label: tr('الإحصائيات الحقيقية', 'Real Analytics'), icon: BarChart3 },
    {
      id: 'reports',
      label: tr('البلاغات والتفاعل الحقيقي', 'Reports & Real Activity'),
      icon: Flag,
      badge: pendingReportsCount,
    },
    { id: 'mangas', label: tr('نشر وإدارة المانغا', 'Publish & Manage Manga'), icon: BookPlus },
    { id: 'users', label: tr('إدارة المستخدمين', 'User Management'), icon: Users },
    { id: 'buttons', label: tr('التحكم بجميع الأزرار', 'Button Controls'), icon: Sliders },
    { id: 'ads', label: tr('رابط الإعلان (4 أزرار)', 'Ad Link (4 Buttons)'), icon: Link2 },
  ];

  const navItems = isExclusiveOwner
    ? allNavItems
    : allNavItems.filter((item) => item.id === 'mangas' || item.id === 'users');

  if (!canAccessPanel) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <div className="bg-[#121216] border border-rose-500/40 rounded-2xl p-6 text-center space-y-3">
          <ShieldAlert className="w-10 h-10 text-rose-400 mx-auto" />
          <h2 className="font-display text-lg font-bold text-white">
            {tr('لوحة التحكم مقيدة للمالك والمشرفين المصرح لهم', 'Restricted Control Panel')}
          </h2>
          <p className="text-sm text-zinc-400">
            {tr(
              `هذه اللوحة مخصصة لحساب المالك (${ADMIN_ROOT_EMAIL}) أو المشرفين النشطين.`,
              `This panel is restricted to the owner (${ADMIN_ROOT_EMAIL}) or active moderators.`
            )}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
      <div className="flex flex-col lg:flex-row gap-6">
        {/* Sidebar Navigation */}
        <aside className="w-full lg:w-64 shrink-0 space-y-4">
          <div className="bg-[#121216] border border-zinc-800 rounded-2xl p-4 space-y-3">
            <div className="border-b border-zinc-800 pb-3 space-y-1">
              <div className="font-display text-base font-bold text-white">
                {isExclusiveOwner
                  ? tr('مركز قيادة X-Manga', 'X-Manga Command Center')
                  : tr('لوحة المشرف', 'Moderator Panel')}
              </div>
              <div className="text-xs text-zinc-400 truncate">{userProfile.email}</div>
              {!isExclusiveOwner && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-950/60 border border-blue-500/40 text-[11px] font-bold text-blue-300">
                  <UserCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>{tr('مشرف: نشر مانغا وحظر فقط', 'Mod: Publish & Ban Only')}</span>
                </div>
              )}
            </div>

            <nav className="space-y-1.5">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 min-h-[44px] rounded-xl border text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-blue-600 border-blue-500 text-white shadow-sm shadow-blue-950/60'
                        : 'bg-[#07090F] border-zinc-800/90 text-zinc-200 hover:bg-blue-950/50 hover:border-blue-500/60 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-blue-400'}`} />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {typeof item.badge === 'number' && item.badge > 0 && (
                      <span
                        className={`font-mono-num text-[11px] font-bold px-2 py-0.5 rounded-lg border ${
                          active
                            ? 'bg-white/20 border-white/25 text-white'
                            : 'bg-blue-950 border-blue-500/40 text-blue-300'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {isExclusiveOwner && isSeedPreview && (
            <div className="bg-[#101218] border border-blue-500/40 rounded-2xl p-4 space-y-3">
              <div className="text-xs font-bold text-blue-300">
                {tr('قاعدة البيانات فارغة حالياً', 'Database is currently empty')}
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                {tr(
                  'انشر الأعمال الافتراضية الأربعة في Firestore بضغطة واحدة لتفعيل التعديل والتقييم بالنجوم.',
                  'Publish the 4 starter series to Firestore with one click to enable editing and star ratings.'
                )}
              </p>
              <button
                type="button"
                onClick={handleSeedInitialCatalog}
                disabled={seeding}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold transition-all cursor-pointer disabled:opacity-60"
              >
                <Database className="w-4 h-4" />
                <span>
                  {seeding
                    ? tr('جاري النشر...', 'Publishing...')
                    : tr('نشر المكتبة الأولية في Firebase', 'Publish Starter Library to Firebase')}
                </span>
              </button>
            </div>
          )}
        </aside>

        {/* Main Workspace */}
        <main className="flex-1 min-w-0 space-y-6">
          {/* Ready Quick-Command Header */}
          <div className="bg-[#101218] border border-zinc-800/90 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <Zap className="w-4 h-4 text-blue-400 shrink-0" />
                  <span className="font-display text-sm sm:text-base font-extrabold text-white">
                    {tr('إجراءات سريعة وجاهزة', 'Ready Quick Actions')}
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  {isExclusiveOwner
                    ? tr(
                        'كل أدوات النشر وإدارة الفصول والإعلانات ومزامنة الإحصائيات جاهزة بنقرة واحدة — التعليقات مقفولة دائماً.',
                        'Publishing, chapters, ad links, and real stats sync ready in one click — comments are permanently locked.'
                      )
                    : tr(
                        'صلاحيات المشرف: يمكنك نشر المانغا والفصول وحظر القرّاء المخالفين فقط.',
                        'Moderator permissions: you can publish manga/chapters and ban normal reader accounts only.'
                      )}
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#07090F] border border-blue-500/40 text-xs font-bold text-blue-300 whitespace-nowrap">
                <Lock className="w-3.5 h-3.5" />
                <span>
                  {isExclusiveOwner
                    ? tr('التعليقات مقفولة دائماً', 'Comments Permanently Locked')
                    : tr('صلاحية مشرف محدودة', 'Scoped Moderator Access')}
                </span>
              </span>
            </div>

            {isExclusiveOwner ? (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    resetMangaForm();
                    setSection('mangas');
                    setTimeout(() => mangaFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
                  }}
                  className="inline-flex items-center justify-center gap-2 px-3 py-2.5 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold transition-all cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>{tr('نشر عمل جديد', 'New Series')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSection('mangas');
                    setTimeout(() => publishedSeriesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
                  }}
                  className="inline-flex items-center justify-center gap-2 px-3 py-2.5 min-h-[42px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-zinc-100 hover:text-white text-xs font-semibold transition-all cursor-pointer whitespace-nowrap"
                >
                  <Layers className="w-4 h-4 text-blue-400 shrink-0" />
                  <span>{tr('إدارة الفصول', 'Chapters')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSection('reports')}
                  className="inline-flex items-center justify-center gap-2 px-3 py-2.5 min-h-[42px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-zinc-100 hover:text-white text-xs font-semibold transition-all cursor-pointer whitespace-nowrap"
                >
                  <Flag className="w-4 h-4 text-blue-400 shrink-0" />
                  <span>
                    {tr('البلاغات', 'Reports')} ({pendingReportsCount})
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSection('ads')}
                  className="inline-flex items-center justify-center gap-2 px-3 py-2.5 min-h-[42px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-zinc-100 hover:text-white text-xs font-semibold transition-all cursor-pointer whitespace-nowrap"
                >
                  <Link2 className="w-4 h-4 text-blue-400 shrink-0" />
                  <span>{tr('الإعلانات والأزرار', 'Ads & Buttons')}</span>
                </button>

                <button
                  type="button"
                  disabled={syncingStats || isSeedPreview}
                  onClick={() => void handleRecalculateRealStats(false)}
                  className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-2 px-3 py-2.5 min-h-[42px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-zinc-100 hover:text-white text-xs font-semibold transition-all cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 text-blue-400 shrink-0 ${syncingStats ? 'animate-spin' : ''}`} />
                  <span>{tr('مزامنة سريعة', 'Quick Sync')}</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    resetMangaForm();
                    setSection('mangas');
                    setTimeout(() => mangaFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
                  }}
                  className="inline-flex items-center justify-center gap-2 px-3 py-2.5 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold transition-all cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>{tr('نشر عمل جديد', 'New Series')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSection('mangas');
                    setTimeout(() => publishedSeriesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
                  }}
                  className="inline-flex items-center justify-center gap-2 px-3 py-2.5 min-h-[42px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-zinc-100 hover:text-white text-xs font-semibold transition-all cursor-pointer whitespace-nowrap"
                >
                  <Layers className="w-4 h-4 text-blue-400 shrink-0" />
                  <span>{tr('إدارة الفصول', 'Chapters')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSection('users')}
                  className="inline-flex items-center justify-center gap-2 px-3 py-2.5 min-h-[42px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-zinc-100 hover:text-white text-xs font-semibold transition-all cursor-pointer whitespace-nowrap"
                >
                  <Users className="w-4 h-4 text-blue-400 shrink-0" />
                  <span>{tr('حظر المستخدمين', 'Ban Users')}</span>
                </button>
              </div>
            )}
          </div>

          {statusNotice && (
            <div
              className={`flex items-center gap-2.5 px-4 py-3 rounded-xl border text-sm font-medium ${
                statusNotice.type === 'ok'
                  ? 'bg-blue-950/60 border-blue-500/50 text-blue-200'
                  : 'bg-zinc-950 border-rose-700/60 text-rose-300'
              }`}
            >
              {statusNotice.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 text-blue-400 shrink-0" />
              ) : (
                <ShieldAlert className="w-4 h-4 shrink-0" />
              )}
              <span>{statusNotice.text}</span>
            </div>
          )}

          {/* 1. REAL ANALYTICS */}
          {section === 'analytics' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="font-display text-xl sm:text-2xl font-extrabold text-white">
                  {tr('الإحصائيات الحقيقية من قاعدة البيانات', 'Real Database Analytics')}
                </h1>
                {!isSeedPreview && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={syncingStats}
                      onClick={() => handleRecalculateRealStats(false)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncingStats ? 'animate-spin' : ''}`} />
                      <span>
                        {syncingStats
                          ? tr('جاري المزامنة...', 'Syncing...')
                          : tr('مزامنة التقييمات والتفاعلات الحقيقية', 'Sync Real Ratings & Reactions')}
                      </span>
                    </button>
                    {confirmResetViews ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={syncingStats}
                          onClick={() => handleRecalculateRealStats(true)}
                          className="px-3.5 py-2 min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold transition-all cursor-pointer whitespace-nowrap"
                        >
                          {tr('تأكيد تصفير المشاهدات الوهمية', 'Confirm Reset Views')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmResetViews(false)}
                          className="px-3.5 py-2 min-h-[40px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/60 text-zinc-200 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap"
                        >
                          {tr('إلغاء', 'Cancel')}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmResetViews(true)}
                        className="px-4 py-2 min-h-[40px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-zinc-200 hover:text-white text-xs font-semibold transition-all cursor-pointer whitespace-nowrap"
                      >
                        {tr('تصفير المشاهدات السابقة', 'Reset Previous Views')}
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-[#101218] border border-zinc-800/90 rounded-2xl p-5 space-y-1.5">
                  <div className="text-xs text-zinc-400">
                    {tr('السلاسل / الفصول', 'Series / Chapters')}
                  </div>
                  <div className="font-mono-num text-2xl font-bold text-white">
                    {isSeedPreview ? 0 : mangas.length} / {isSeedPreview ? 0 : totalChaptersReal}
                  </div>
                </div>
                <div className="bg-[#101218] border border-zinc-800/90 rounded-2xl p-5 space-y-1.5">
                  <div className="text-xs text-zinc-400">
                    {tr('المستخدمون المسجلون', 'Registered Users')}
                  </div>
                  <div className="font-mono-num text-2xl font-bold text-white">
                    {analyticsLoading ? '...' : usersCount}
                  </div>
                </div>
                <div className="bg-[#101218] border border-zinc-800/90 rounded-2xl p-5 space-y-1.5">
                  <div className="text-xs text-zinc-400">
                    {tr('المشاهدات / التفاعلات الحقيقية', 'Real Views / Reactions')}
                  </div>
                  <div className="font-mono-num text-2xl font-bold text-blue-400">
                    {totalViews.toLocaleString('en-US')} / {totalLikes.toLocaleString('en-US')}
                  </div>
                </div>
                <div className="bg-[#101218] border border-zinc-800/90 rounded-2xl p-5 space-y-1.5">
                  <div className="text-xs text-zinc-400">
                    {tr('متوسط التقييم الحقيقي', 'Real Average Rating')}
                  </div>
                  <div className="flex items-center gap-1.5 font-mono-num text-2xl font-bold text-white">
                    <Star
                      className={`w-5 h-5 shrink-0 ${
                        overallAvgRating === '—' ? 'text-zinc-600' : 'text-blue-400 fill-blue-400'
                      }`}
                    />
                    <span>{overallAvgRating}</span>
                  </div>
                </div>
              </div>

              <div className="bg-[#121216] border border-zinc-800 rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
                  <h2 className="font-display text-base font-bold text-white">
                    {tr('أداء الأعمال والتقييمات', 'Series Performance & Ratings')}
                  </h2>
                  <span className="font-mono-num text-xs text-zinc-400">
                    {mangas.length} {tr('عمل', 'series')}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-start">
                    <thead className="bg-zinc-900/70 text-xs text-zinc-400 border-b border-zinc-800">
                      <tr>
                        <th className="py-3 px-4 font-semibold text-start">{tr('العنوان', 'Title')}</th>
                        <th className="py-3 px-4 font-semibold text-start">{tr('التصنيف', 'Genre')}</th>
                        <th className="py-3 px-4 font-semibold text-start">{tr('التقييم (5 نجوم)', 'Rating (5 Stars)')}</th>
                        <th className="py-3 px-4 font-semibold text-end">{tr('الفصول', 'Chapters')}</th>
                        <th className="py-3 px-4 font-semibold text-end">{tr('المشاهدات', 'Views')}</th>
                        <th className="py-3 px-4 font-semibold text-end">{tr('التفاعلات', 'Reactions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/80">
                      {mangas.map((rawM) => {
                        const m = localizeManga(rawM, lang);
                        return (
                          <tr key={m.id} className="hover:bg-zinc-900/40">
                            <td className="py-3 px-4 font-semibold text-zinc-100">{m.title}</td>
                            <td className="py-3 px-4 text-zinc-400">{translateGenre(m.genre)}</td>
                            <td className="py-3 px-4">
                              <StarRating
                                ratingSum={m.ratingSum || 0}
                                ratingCount={m.ratingCount || 0}
                                compact
                              />
                            </td>
                            <td className="py-3 px-4 text-end font-mono-num text-zinc-200">
                              {m.chaptersCount}
                            </td>
                            <td className="py-3 px-4 text-end font-mono-num text-zinc-200">
                              {m.viewsCount.toLocaleString('en-US')}
                            </td>
                            <td className="py-3 px-4 text-end font-mono-num text-blue-400">
                              {m.likesCount.toLocaleString('en-US')}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 1B. REPORTS & REAL ACTIVITY */}
          {section === 'reports' && (
            <div className="space-y-6">
              {/* Reports Inbox Card */}
              <div className="bg-[#121216] border border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4">
                  <div className="space-y-1">
                    <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                      <Flag className="w-5 h-5 text-amber-400" />
                      <span>{tr('قراءة البلاغات وإدارة التعليقات', 'Read Reports & Manage Comments')}</span>
                    </h2>
                    <p className="text-xs text-zinc-400">
                      {tr(
                        'راجع بلاغات القرّاء وأزل التعليق المخالف فقط دون حظر حساب المستخدم.',
                        'Review reader reports and remove only the offending comment without banning the user.'
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={reportsLoading || activityLoading}
                    onClick={() => void loadReportsAndActivity()}
                    className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-xs font-bold text-zinc-100 hover:text-white transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`w-4 h-4 text-blue-400 ${reportsLoading || activityLoading ? 'animate-spin' : ''}`}
                    />
                    <span>{tr('تحديث مباشر', 'Live Refresh')}</span>
                  </button>
                </div>

                {reportsLoading ? (
                  <div className="py-10 text-center text-sm text-zinc-400">
                    {tr('جاري قراءة البلاغات من قاعدة البيانات...', 'Loading reports from database...')}
                  </div>
                ) : reportsList.length === 0 ? (
                  <div className="py-10 text-center rounded-xl bg-zinc-950/60 border border-zinc-800/80 text-sm text-zinc-400">
                    {tr('لا توجد بلاغات مسجلة حالياً.', 'No reports recorded yet.')}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {reportsList.map((rp) => {
                      const isWorking = reportActionId === rp.id;
                      const statusBadge =
                        rp.status === 'pending'
                          ? {
                              label: tr('بلاغ قيد المراجعة', 'Pending Review'),
                              cls: 'bg-blue-500/15 border-blue-500/40 text-blue-300',
                            }
                          : rp.status === 'comment_removed'
                          ? {
                              label: tr('تمت إزالة التعليق فقط', 'Comment Removed Only'),
                              cls: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
                            }
                          : {
                              label: tr('تم التجاهل', 'Dismissed'),
                              cls: 'bg-zinc-800 border-zinc-700 text-zinc-300',
                            };

                      return (
                        <div
                          key={rp.id}
                          className="rounded-2xl bg-zinc-950/80 border border-zinc-800 p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span
                                className={`px-2.5 py-1 rounded-lg border font-bold ${statusBadge.cls}`}
                              >
                                {statusBadge.label}
                              </span>
                              <span className="px-2.5 py-1 rounded-lg bg-blue-950/60 border border-blue-500/30 text-blue-300 font-semibold">
                                {REPORT_REASON_LABELS[rp.reason]?.[lang] || rp.reason}
                              </span>
                              <span className="text-zinc-300 font-semibold">{rp.mangaTitle}</span>
                            </div>
                            <span className="text-xs text-zinc-400">
                              {tr('المبلّغ:', 'Reporter:')}{' '}
                              <strong className="text-zinc-200">{rp.reporterName}</strong>
                            </span>
                          </div>

                          <div className="rounded-xl bg-[#121216] border border-zinc-800/90 p-3.5 space-y-1.5">
                            <div className="text-xs text-zinc-400">
                              {tr('التعليق المبلّغ عنه بقلم', 'Reported comment by')}{' '}
                              <span className="text-white font-semibold">
                                {rp.commentAuthorName}
                              </span>
                            </div>
                            <p className="text-sm text-zinc-100 leading-relaxed break-words">
                              {rp.commentText}
                            </p>
                            {rp.details && (
                              <div className="pt-2 border-t border-zinc-800/80 text-xs text-blue-300/90">
                                {tr('ملاحظة المبلّغ:', 'Reporter note:')} {rp.details}
                              </div>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {rp.status === 'pending' && (
                              <>
                                <button
                                  type="button"
                                  disabled={isWorking}
                                  onClick={() => void handleRemoveReportedComment(rp)}
                                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>
                                    {isWorking
                                      ? tr('جاري التنفيذ...', 'Processing...')
                                      : tr('إزالة التعليق فقط', 'Remove Comment Only')}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isWorking}
                                  onClick={() => void handleDismissReport(rp.id)}
                                  className="px-4 py-2 min-h-[38px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-zinc-100 hover:text-white text-xs font-semibold transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                                >
                                  {tr('تجاهل البلاغ', 'Dismiss Report')}
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              disabled={isWorking}
                              onClick={() => void handleDeleteReportRecord(rp.id)}
                              className="px-3.5 py-2 min-h-[38px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-zinc-300 hover:text-white text-xs font-semibold transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                            >
                              {tr('حذف سجل البلاغ', 'Delete Report Record')}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Real Activity Inspector Card */}
              <div className="bg-[#121216] border border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4">
                  <div className="space-y-1">
                    <h2 className="font-display text-lg font-bold text-white">
                      {tr('سجل التفاعلات والتقييمات الحقيقية', 'Real Activity & Ratings Log')}
                    </h2>
                    <p className="text-xs text-zinc-400">
                      {tr(
                        'مراقبة مباشرة لكل تعليق وتقييم بالنجوم وإعجاب مسجل فعلياً في Firestore.',
                        'Live monitoring of every verified comment, star rating, and reaction recorded in Firestore.'
                      )}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setActivitySubTab('comments')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl text-xs font-bold border cursor-pointer transition-all whitespace-nowrap ${
                        activitySubTab === 'comments'
                          ? 'bg-blue-600 border-blue-500 text-white'
                          : 'bg-[#07090F] border-zinc-800 hover:border-blue-500/60 text-zinc-300 hover:text-white'
                      }`}
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>
                        {tr('التعليقات', 'Comments')} ({realComments.length})
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActivitySubTab('ratings')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl text-xs font-bold border cursor-pointer transition-all whitespace-nowrap ${
                        activitySubTab === 'ratings'
                          ? 'bg-blue-600 border-blue-500 text-white'
                          : 'bg-[#07090F] border-zinc-800 hover:border-blue-500/60 text-zinc-300 hover:text-white'
                      }`}
                    >
                      <Star className="w-3.5 h-3.5" />
                      <span>
                        {tr('التقييمات', 'Ratings')} ({realRatings.length})
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActivitySubTab('likes')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl text-xs font-bold border cursor-pointer transition-all whitespace-nowrap ${
                        activitySubTab === 'likes'
                          ? 'bg-blue-600 border-blue-500 text-white'
                          : 'bg-[#07090F] border-zinc-800 hover:border-blue-500/60 text-zinc-300 hover:text-white'
                      }`}
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      <span>
                        {tr('التفاعلات', 'Reactions')} ({realLikes.length})
                      </span>
                    </button>
                  </div>
                </div>

                {activityLoading ? (
                  <div className="py-10 text-center text-sm text-zinc-400">
                    {tr('جاري جلب التفاعلات الحقيقية من قاعدة البيانات...', 'Fetching real activity...')}
                  </div>
                ) : activitySubTab === 'comments' ? (
                  realComments.length === 0 ? (
                    <div className="py-8 text-center text-sm text-zinc-400">
                      {tr('لا توجد تعليقات حقيقية مسجلة حتى الآن.', 'No real comments recorded yet.')}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {realComments.map((cm) => (
                        <div
                          key={`${cm.mangaId}-${cm.id}`}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-zinc-950/70 border border-zinc-800"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-bold text-white">{cm.authorName}</span>
                              <span className="text-zinc-500">•</span>
                              <span className="text-blue-400 font-semibold">{cm.mangaTitle}</span>
                            </div>
                            <p className="text-sm text-zinc-200 leading-relaxed break-words">
                              {cm.text}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={reportActionId === cm.id}
                            onClick={() => void handleAdminDeleteCommentOnly(cm.mangaId, cm.id)}
                            className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl bg-[#07090F] hover:bg-blue-600 border border-zinc-800 hover:border-blue-500 text-blue-300 hover:text-white text-xs font-bold transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{tr('إزالة التعليق', 'Remove Comment')}</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )
                ) : activitySubTab === 'ratings' ? (
                  realRatings.length === 0 ? (
                    <div className="py-8 text-center text-sm text-zinc-400">
                      {tr('لا توجد تقييمات حقيقية بالنجوم مسجلة حتى الآن.', 'No star ratings recorded yet.')}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {realRatings.map((rt) => (
                        <div
                          key={`${rt.mangaId}-${rt.userId}`}
                          className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-zinc-950/70 border border-zinc-800"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-white truncate">
                              {rt.mangaTitle}
                            </div>
                            <div className="font-mono-num text-[11px] text-zinc-400 truncate mt-0.5">
                              {tr('معرف القارئ:', 'Reader ID:')} {rt.userId}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0 px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30">
                            <Star className="w-4 h-4 text-amber-400 fill-amber-400" />
                            <span className="font-mono-num text-xs font-bold text-amber-300">
                              {rt.rating} / 5
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                ) : realLikes.length === 0 ? (
                  <div className="py-8 text-center text-sm text-zinc-400">
                    {tr('لا توجد تفاعلات حقيقية مسجلة حتى الآن.', 'No reactions recorded yet.')}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {realLikes.map((lk) => (
                      <div
                        key={`${lk.mangaId}-${lk.userId}`}
                        className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-zinc-950/70 border border-zinc-800"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-white truncate">
                            {lk.mangaTitle}
                          </div>
                          <div className="font-mono-num text-[11px] text-zinc-400 truncate mt-0.5">
                            {tr('معرف القارئ:', 'Reader ID:')} {lk.userId}
                          </div>
                        </div>
                        <div className="inline-flex items-center gap-1.5 shrink-0 px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-700 text-xs font-semibold text-zinc-200">
                          {lk.reaction === 'love' ? (
                            <>
                              <Heart className="w-3.5 h-3.5 text-rose-400 fill-rose-400" />
                              <span>{tr('أحببته', 'Love')}</span>
                            </>
                          ) : lk.reaction === 'fire' ? (
                            <>
                              <Flame className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                              <span>{tr('أسطوري', 'Fire')}</span>
                            </>
                          ) : (
                            <>
                              <ThumbsUp className="w-3.5 h-3.5 text-blue-400" />
                              <span>{tr('أعجبني', 'Like')}</span>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2. ADVANCED MANGA & CHAPTER PUBLISHING */}
          {section === 'mangas' && (
            <div className="space-y-6">
              {/* Post-Publish Quick Action: Add Manga Chapters Immediately */}
              {justPublishedManga && (
                <div className="bg-[#0B1220] border border-blue-500/60 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4 shadow-lg shadow-blue-950/30">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-12 h-16 rounded-lg overflow-hidden bg-zinc-950 border border-blue-500/40 shrink-0">
                      <SafeImage
                        src={justPublishedManga.coverUrl}
                        alt={justPublishedManga.title}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-300">
                        <CheckCircle2 className="w-4 h-4 text-blue-400" />
                        <span>{tr('تم نشر العمل بنجاح!', 'Series Published Successfully!')}</span>
                      </div>
                      <h3 className="font-display text-base font-extrabold text-white truncate">
                        {justPublishedManga.title}
                      </h3>
                      <p className="text-xs text-zinc-400">
                        {tr(
                          'اضغط الزر التالي لرفع أكثر من 40 صورة مانغا وجدولتها كفصول لهذا العمل فوراً.',
                          'Click the button to upload 40+ manga images and schedule chapters now.'
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        void openChapterManager(justPublishedManga);
                        setJustPublishedManga(null);
                      }}
                      className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-sm font-bold shadow-sm shadow-blue-950/60 transition-all cursor-pointer whitespace-nowrap"
                    >
                      <Layers className="w-4 h-4" />
                      <span>{tr('إضافة فصول مانغا (40+ صورة)', 'Add Manga Chapters (40+ Pages)')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setJustPublishedManga(null)}
                      className="px-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/60 text-xs font-semibold text-zinc-300 hover:text-white transition-all cursor-pointer"
                    >
                      {tr('إغلاق', 'Dismiss')}
                    </button>
                  </div>
                </div>
              )}

              <div
                ref={mangaFormRef}
                className="bg-[#101218] border border-zinc-800/90 rounded-2xl p-5 sm:p-6 space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-3">
                  <div>
                    <h2 className="font-display text-lg font-bold text-white">
                      {editingMangaId
                        ? tr('تعديل المانغا / الأنمي ومعلومات الغلاف', 'Edit Series & Cover Details')
                        : tr('نشر عمل مانغا / أنمي جديد مع رفع الغلاف', 'Publish New Series & Upload Cover')}
                    </h2>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {tr(
                        'ارفع صورة الغلاف وأكمل معلومات العمل، وبعد النشر سيظهر لك زر إضافة الفصول لرفع 40+ صورة.',
                        'Upload cover artwork and fill metadata. After publishing, add chapters with 40+ images.'
                      )}
                    </p>
                  </div>
                  {editingMangaId && (
                    <button
                      type="button"
                      onClick={resetMangaForm}
                      className="px-3.5 py-2 min-h-[36px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-xs font-semibold text-zinc-200 hover:text-white transition-all cursor-pointer"
                    >
                      {tr('إلغاء التعديل', 'Cancel Edit')}
                    </button>
                  )}
                </div>

                {/* Ready-to-Use Series Quick-Fill Presets */}
                <div className="space-y-2">
                  <div className="text-xs font-bold text-blue-300">
                    {tr('قوالب نشر سريعة جاهزة (تعبئة فورية):', 'Ready Quick-Fill Templates (1-Click):')}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                    {quickTemplates.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => applyQuickTemplate(tpl)}
                        className="px-3 py-2.5 min-h-[40px] rounded-xl bg-[#07090F] hover:bg-blue-600 border border-zinc-800 hover:border-blue-500 text-zinc-200 hover:text-white text-xs font-bold transition-all cursor-pointer text-start truncate"
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                </div>

                <form onSubmit={handleSaveManga} className="space-y-5">
                  <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-6 items-start">
                    {/* Dedicated Cover Upload & Live Preview Column */}
                    <div
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const f = e.dataTransfer.files?.[0];
                        if (f) void handleUploadCoverFile(f);
                      }}
                      onPaste={(e) => {
                        const file = Array.from(e.clipboardData.files || []).find((f) =>
                          isLikelyImageFile(f)
                        );
                        if (file) {
                          e.preventDefault();
                          void handleUploadCoverFile(file);
                        }
                      }}
                      className="rounded-2xl bg-[#07090F] border border-zinc-800 p-4 space-y-3"
                    >
                      <div className="text-xs font-bold text-blue-300">
                        {tr('غلاف العمل (معاينة مباشرة)', 'Series Cover (Live Preview)')}
                      </div>

                      <div className="relative aspect-[3/4] w-full rounded-xl overflow-hidden bg-zinc-950 border border-zinc-800">
                        <SafeImage
                          src={coverUrl}
                          alt={title || tr('معاينة الغلاف', 'Cover preview')}
                          fallbackTitle={title || 'X-Manga'}
                          className="w-full h-full object-cover"
                        />
                        {watermarkEnabled && (
                          <span className="pointer-events-none select-none absolute top-2 left-2 px-2 py-0.5 rounded bg-black/75 border border-white/15 text-[10px] font-display font-bold text-white/90">
                            {watermarkText || 'X-Manga'}
                          </span>
                        )}
                        {uploadingCover && (
                          <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-2 p-3">
                            <Loader2 className="w-6 h-6 text-blue-400 animate-spin" />
                            <span className="text-xs font-bold text-white font-mono-num">
                              {coverUploadPct}%
                            </span>
                          </div>
                        )}
                      </div>

                      <input
                        ref={coverFileInputRef}
                        type="file"
                        accept="image/*,.jpg,.jpeg,.png,.webp,.gif,.avif,.heic"
                        onChange={handleCoverFileInput}
                        className="hidden"
                      />

                      <button
                        type="button"
                        disabled={uploadingCover}
                        onClick={() => coverFileInputRef.current?.click()}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold transition-all cursor-pointer disabled:opacity-60"
                      >
                        <UploadCloud className="w-4 h-4" />
                        <span>
                          {uploadingCover
                            ? tr(`جاري التجهيز ${coverUploadPct}%`, `Preparing ${coverUploadPct}%`)
                            : tr('رفع غلاف من الجهاز', 'Upload Cover Image')}
                        </span>
                      </button>

                      {coverUploadError && (
                        <p className="text-[11px] text-blue-300 leading-relaxed bg-[#101218] border border-blue-500/40 rounded-lg p-2">
                          {coverUploadError}
                        </p>
                      )}

                      {coverUrl.startsWith('data:image/') ? (
                        <div className="rounded-xl bg-[#101218] border border-blue-500/40 p-2.5 space-y-2">
                          <div className="flex items-center gap-1.5 text-[11px] font-bold text-blue-300">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              {tr('تم تجهيز غلاف مرفوع من الجهاز', 'Device cover image ready')}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setCoverUrl(BUNDLED_ARTWORK.coverCrimsonEclipse)}
                            className="w-full px-3 py-1.5 rounded-lg bg-black hover:bg-zinc-900 border border-zinc-800 text-[11px] font-semibold text-zinc-200 transition-all cursor-pointer"
                          >
                            {tr('إلغاء واستخدام رابط URL', 'Clear & switch to URL')}
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-zinc-400">
                            {tr('أو رابط الغلاف المباشر', 'Or direct cover URL')}
                          </label>
                          <input
                            type="text"
                            required
                            maxLength={BLUEPRINT_LIMITS.urlMax}
                            value={coverUrl}
                            onChange={(e) => setCoverUrl(e.target.value)}
                            dir="ltr"
                            className="w-full min-h-[38px] px-3 rounded-xl bg-[#101218] border border-zinc-800 focus:border-blue-500 focus:outline-none text-[11px] font-mono text-zinc-100"
                          />
                        </div>
                      )}

                      <div className="flex flex-wrap gap-1.5">
                        {BUNDLED_COVER_OPTIONS.map((opt) => (
                          <button
                            key={opt.url}
                            type="button"
                            onClick={() => setCoverUrl(opt.url)}
                            className={`px-2.5 py-1.5 rounded-lg text-[10px] font-semibold border transition-all cursor-pointer ${
                              coverUrl === opt.url
                                ? 'bg-blue-600 border-blue-500 text-white'
                                : 'bg-[#101218] border-zinc-800 hover:border-blue-500/60 text-zinc-300 hover:text-white'
                            }`}
                          >
                            {isArabic ? opt.label : COVER_LABEL_EN_MAP[opt.label] || opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Organized Anime / Manga Metadata Column */}
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-300">
                        {tr('اسم العمل', 'Series Title')}
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={BLUEPRINT_LIMITS.titleMax}
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder={tr('مثال: كسوف الدم القرمزي', 'e.g. Crimson Blood Eclipse')}
                        className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm text-white"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-300">
                        {tr('المؤلف / الرسام', 'Author / Artist')}
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={BLUEPRINT_LIMITS.authorMax}
                        value={author}
                        onChange={(e) => setAuthor(e.target.value)}
                        placeholder={tr('اسم المؤلف', 'Author name')}
                        className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm text-white"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-300">
                        {tr('الاستوديو / فريق الترجمة', 'Studio / Scanlation Team')}
                      </label>
                      <input
                        type="text"
                        maxLength={BLUEPRINT_LIMITS.studioMax}
                        value={studio}
                        onChange={(e) => setStudio(e.target.value)}
                        placeholder={tr('مثال: استوديو X-Manga', 'e.g. X-Manga Studio')}
                        className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm text-white"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-300">
                        {tr('نوع العمل', 'Work Type')}
                      </label>
                      <select
                        value={workType}
                        onChange={(e) => setWorkType(e.target.value as WorkType)}
                        className="w-full min-h-[42px] px-3 rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm text-white"
                      >
                        <option value="manga">{tr('مانغا', 'Manga')}</option>
                        <option value="manhwa">{tr('مانهوا', 'Manhwa')}</option>
                        <option value="manhua">{tr('مانها', 'Manhua')}</option>
                        <option value="oneshot">{tr('ون شوت', 'One-shot')}</option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-300">
                        {tr('التصنيف الرئيسي', 'Main Genre')}
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={BLUEPRINT_LIMITS.genreMax}
                        value={genre}
                        onChange={(e) => setGenre(e.target.value)}
                        className="w-full min-h-[42px] px-3 rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm text-white"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-300">
                        {tr('الحالة', 'Status')}
                      </label>
                      <select
                        value={status}
                        onChange={(e) => setStatus(e.target.value as MangaStatus)}
                        className="w-full min-h-[42px] px-3 rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm text-white"
                      >
                        <option value="ongoing">{tr('مستمرة', 'Ongoing')}</option>
                        <option value="completed">{tr('مكتملة', 'Completed')}</option>
                        <option value="hiatus">{tr('متوقفة', 'Hiatus')}</option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-300">
                        {tr('سنة الإصدار', 'Release Year')}
                      </label>
                      <input
                        type="number"
                        min={1950}
                        max={2035}
                        required
                        value={releaseYear}
                        onChange={(e) => setReleaseYear(e.target.value)}
                        className="w-full min-h-[42px] px-3 rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm font-mono text-white"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-300">
                        {tr('الفئة العمرية', 'Age Rating')}
                      </label>
                      <select
                        value={ageRating}
                        onChange={(e) => setAgeRating(e.target.value as AgeRating)}
                        className="w-full min-h-[42px] px-3 rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm text-white"
                      >
                        <option value="all">{tr('للجميع', 'All Ages')}</option>
                        <option value="13+">+13</option>
                        <option value="16+">+16</option>
                        <option value="18+">+18</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-zinc-300">
                      {tr(
                        'الوسوم (افصل بينها بفاصلة — بحد أقصى 6 وسوم)',
                        'Tags (comma separated — max 6)'
                      )}
                    </label>
                    <input
                      type="text"
                      value={tagsText}
                      onChange={(e) => setTagsText(e.target.value)}
                      placeholder={tr('مثال: ساموراي، قتال، غموض، انتقام', 'e.g. Samurai, Action, Mystery')}
                      className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm text-white"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                    <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#07090F] border border-zinc-800 cursor-pointer text-xs font-semibold text-zinc-200">
                      <input
                        type="checkbox"
                        checked={featured}
                        onChange={(e) => setFeatured(e.target.checked)}
                        className="w-4 h-4 accent-blue-600 rounded"
                      />
                      <span>{tr('تثبيت في الواجهة الرئيسية', 'Pin to Hero Spotlight')}</span>
                    </label>
                    <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#07090F] border border-zinc-800 cursor-pointer text-xs font-semibold text-zinc-200">
                      <input
                        type="checkbox"
                        checked={allowRatings}
                        onChange={(e) => setAllowRatings(e.target.checked)}
                        className="w-4 h-4 accent-blue-600 rounded"
                      />
                      <span>{tr('تفعيل تقييم الـ 5 نجوم', 'Enable 5-Star Ratings')}</span>
                    </label>
                    <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#07090F] border border-zinc-800 cursor-pointer text-xs font-semibold text-blue-300">
                      <input
                        type="checkbox"
                        checked={watermarkEnabled}
                        onChange={(e) => setWatermarkEnabled(e.target.checked)}
                        className="w-4 h-4 accent-blue-600 rounded"
                      />
                      <span>{tr('علامة مائية تلقائية', 'Auto Watermark')}</span>
                    </label>
                    <div className="flex items-center gap-2 p-3 rounded-xl bg-[#07090F] border border-blue-500/30 text-xs font-bold text-blue-300">
                      <Lock className="w-4 h-4 shrink-0" />
                      <span>{tr('التعليقات مقفولة دائماً', 'Comments Permanently Locked')}</span>
                    </div>
                  </div>

                  {watermarkEnabled && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-300">
                        {tr(
                          'نص العلامة المائية التلقائية (تُضاف تلقائياً للغلاف وجميع صفحات الفصول)',
                          'Watermark text (applied automatically to cover and chapter pages)'
                        )}
                      </label>
                      <input
                        type="text"
                        maxLength={40}
                        value={watermarkText}
                        onChange={(e) => setWatermarkText(e.target.value)}
                        placeholder="X-Manga"
                        className="w-full min-h-[40px] px-3.5 rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm text-white"
                      />
                    </div>
                  )}

                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold text-zinc-300">
                          {tr('القصة / الوصف', 'Synopsis')}
                        </label>
                        <textarea
                          required
                          rows={4}
                          maxLength={BLUEPRINT_LIMITS.synopsisMax}
                          value={synopsis}
                          onChange={(e) => setSynopsis(e.target.value)}
                          placeholder={tr('نبذة مشوقة عن قصة المانغا أو الأنمي...', 'Engaging story summary...')}
                          className="w-full p-3.5 rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm text-white"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <button
                          type="submit"
                          disabled={savingManga || uploadingCover}
                          className="inline-flex items-center gap-2 px-6 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 border border-blue-500 text-white text-sm font-bold shadow-sm shadow-blue-950/60 transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                        >
                          <Plus className="w-4 h-4" />
                          <span>
                            {savingManga
                              ? tr('جاري الحفظ...', 'Saving...')
                              : editingMangaId
                              ? tr('حفظ التعديلات', 'Save Changes')
                              : tr('نشر المانغا الآن', 'Publish Series Now')}
                          </span>
                        </button>
                        {editingMangaId && !isSeedPreview && (
                          <button
                            type="button"
                            onClick={() => {
                              const current = mangas.find((m) => m.id === editingMangaId);
                              if (current) void openChapterManager(current);
                            }}
                            className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-blue-500/60 text-blue-300 hover:text-white text-sm font-bold transition-all cursor-pointer whitespace-nowrap"
                          >
                            <Layers className="w-4 h-4" />
                            <span>{tr('إضافة فصول مانغا (40+)', 'Add Chapters (40+)')}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </form>
              </div>

              {/* Existing Mangas List + Chapter Management */}
              <div
                ref={publishedSeriesRef}
                className="bg-[#101218] border border-zinc-800/90 rounded-2xl p-5 sm:p-6 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-3">
                  <h2 className="font-display text-lg font-bold text-white">
                    {tr('الأعمال المنشورة', 'Published Series')} ({isSeedPreview ? 0 : mangas.length})
                  </h2>
                  <div className="relative w-full sm:w-64">
                    <Search
                      className={`w-4 h-4 text-zinc-500 absolute ${
                        isArabic ? 'right-3' : 'left-3'
                      } top-1/2 -translate-y-1/2 pointer-events-none`}
                    />
                    <input
                      type="search"
                      value={seriesSearch}
                      onChange={(e) => setSeriesSearch(e.target.value)}
                      placeholder={tr('بحث في الأعمال المنشورة...', 'Filter series...')}
                      className={`w-full min-h-[38px] ${
                        isArabic ? 'pr-9 pl-3' : 'pl-9 pr-3'
                      } rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-xs text-white`}
                    />
                  </div>
                </div>

                {isSeedPreview ? (
                  <p className="text-sm text-zinc-400 py-4">
                    {tr(
                      'قاعدة البيانات فارغة حالياً. استخدم زر النشر أعلاه أو أنشئ عملاً جديداً من النموذج.',
                      'Database is currently empty. Use the publish starter button or create a new series above.'
                    )}
                  </p>
                ) : filteredSeriesList.length === 0 ? (
                  <p className="text-sm text-zinc-400 py-4">
                    {tr('لا توجد أعمال مطابقة للبحث.', 'No matching series found.')}
                  </p>
                ) : (
                  <div className="divide-y divide-zinc-800">
                    {filteredSeriesList.map((rawM) => {
                      const m = localizeManga(rawM, lang);
                      return (
                        <div
                          key={m.id}
                          className="py-3.5 flex flex-wrap items-center justify-between gap-4"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-12 h-16 rounded-lg overflow-hidden bg-zinc-950 border border-zinc-800 shrink-0">
                              <SafeImage
                                src={m.coverUrl}
                                alt={m.title}
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <div className="min-w-0 space-y-0.5">
                              <div className="font-semibold text-sm text-white truncate">{m.title}</div>
                              <div className="flex items-center gap-2 text-xs text-zinc-400">
                                <span>{translateGenre(m.genre)}</span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono-num">
                                  {m.chaptersCount} {tr('فصول', 'chapters')}
                                </span>
                                <span aria-hidden="true">·</span>
                                <StarRating
                                  ratingSum={m.ratingSum || 0}
                                  ratingCount={m.ratingCount || 0}
                                  compact
                                />
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => openChapterManager(rawM)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-xs font-bold text-white transition-all cursor-pointer whitespace-nowrap"
                            >
                              <Layers className="w-3.5 h-3.5" />
                              <span>{tr('إضافة / إدارة الفصول', 'Add / Manage Chapters')}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => startEditManga(rawM)}
                              className="p-2 min-w-[38px] min-h-[38px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-zinc-200 hover:text-white transition-all cursor-pointer"
                              title={tr('تعديل', 'Edit')}
                            >
                              <Edit3 className="w-4 h-4 text-blue-400" />
                            </button>
                            {isExclusiveOwner && (
                              confirmDeleteMangaId === m.id ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={deletingMangaId === m.id}
                                    onClick={() => handleDeleteManga(m.id)}
                                    className="px-3 py-1.5 min-h-[38px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-xs font-bold text-white transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                                  >
                                    {deletingMangaId === m.id
                                      ? tr('جاري الحذف...', 'Deleting...')
                                      : tr('تأكيد الحذف', 'Confirm Delete')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteMangaId(null)}
                                    className="px-3 py-1.5 min-h-[38px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/60 text-xs font-semibold text-zinc-200 transition-all cursor-pointer whitespace-nowrap"
                                  >
                                    {tr('إلغاء', 'Cancel')}
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteMangaId(m.id)}
                                  className="p-2 min-w-[38px] min-h-[38px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-zinc-300 hover:text-blue-300 transition-all cursor-pointer"
                                  title={tr('حذف', 'Delete')}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Chapter Manager Panel */}
              {selectedMangaForChapters && (
                <div
                  ref={chapterManagerRef}
                  className="bg-[#101218] border border-blue-500/40 rounded-2xl p-5 sm:p-6 space-y-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-3">
                    <h3 className="font-display text-base font-bold text-white">
                      {tr('فصول:', 'Chapters:')}{' '}
                      {localizeManga(selectedMangaForChapters, lang).title}
                    </h3>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const nextNum = Number(chapterNumber) || (chaptersList.length + 1);
                          setChapterTitle(
                            tr(`الفصل ${nextNum}: بداية المواجهة`, `Chapter ${nextNum}: New Confrontation`)
                          );
                          setScheduledPages([
                            {
                              uid: `sample_1_${Date.now()}`,
                              url: BUNDLED_ARTWORK.sampleMangaPage,
                              name: 'page_01.jpg',
                            },
                            {
                              uid: `sample_2_${Date.now()}`,
                              url: BUNDLED_ARTWORK.heroFeatured,
                              name: 'page_02.jpg',
                            },
                          ]);
                        }}
                        className="px-3 py-1.5 min-h-[36px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-blue-500/50 text-xs font-bold text-blue-300 hover:text-white transition-all cursor-pointer whitespace-nowrap"
                      >
                        {tr('تعبئة فصل جاهز', 'Fill Ready Chapter')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedMangaForChapters(null)}
                        className="px-3 py-1.5 min-h-[36px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/60 text-xs font-semibold text-zinc-200 hover:text-white transition-all cursor-pointer whitespace-nowrap"
                      >
                        {tr('إغلاق', 'Close')}
                      </button>
                    </div>
                  </div>

                  <form onSubmit={handleSaveChapter} noValidate className="space-y-5">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold text-zinc-300">
                          {tr('رقم الفصل', 'Chapter Number')}
                        </label>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={chapterNumber}
                          onChange={(e) => {
                            setChapterNumber(e.target.value);
                            setChapterFormError(null);
                          }}
                          className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm font-mono text-white"
                        />
                      </div>
                      <div className="sm:col-span-2 space-y-1.5">
                        <label className="text-xs font-semibold text-zinc-300">
                          {tr('عنوان الفصل (اختياري)', 'Chapter Title (optional)')}
                        </label>
                        <input
                          type="text"
                          maxLength={BLUEPRINT_LIMITS.titleMax}
                          value={chapterTitle}
                          onChange={(e) => {
                            setChapterTitle(e.target.value);
                            setChapterFormError(null);
                          }}
                          placeholder={tr('مثال: المواجهة الحاسمة (أو يُترك فارغاً للاسم التلقائي)', 'e.g. The Final Clash (auto-filled if empty)')}
                          className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm text-white"
                        />
                      </div>
                    </div>

                    {isSeedPreview && (
                      <div className="rounded-xl bg-blue-950/40 border border-blue-500/50 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-blue-200">
                        <span>
                          {tr(
                            'هذه المانغا في وضع المعاينة الأولية. انشر المكتبة في قاعدة البيانات أولاً لتفعيل رفع الفصول.',
                            'This series is in starter preview mode. Publish the starter library first to save chapters.'
                          )}
                        </span>
                        <button
                          type="button"
                          disabled={seeding}
                          onClick={() => void handleSeedInitialCatalog()}
                          className="px-3.5 py-1.5 min-h-[34px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white font-bold transition-all cursor-pointer disabled:opacity-60"
                        >
                          {seeding
                            ? tr('جاري التفعيل...', 'Publishing...')
                            : tr('تفعيل المكتبة الآن', 'Enable Library Now')}
                        </button>
                      </div>
                    )}

                    <ChapterPagesScheduler
                      mangaId={selectedMangaForChapters.id}
                      chapterKey={editingChapterId || `ch_${chapterNumber.replace(/[^0-9a-zA-Z_-]/g, '_') || 'new'}`}
                      pages={scheduledPages}
                      onChange={(next) => {
                        setScheduledPages(next);
                        setChapterFormError(null);
                        setChapterFormSuccess(null);
                      }}
                      onUploadingChange={setUploadingChapterPages}
                      isArabic={isArabic}
                      onNotify={showNotice}
                    />

                    {chapterFormSuccess && (
                      <div
                        role="status"
                        className="rounded-xl bg-emerald-950/40 border border-emerald-500/50 px-4 py-3 text-xs font-semibold text-emerald-200"
                      >
                        {chapterFormSuccess}
                      </div>
                    )}

                    {chapterFormError && (
                      <div
                        role="alert"
                        className="rounded-xl bg-red-950/40 border border-red-500/50 px-4 py-3 text-xs font-semibold text-red-200"
                      >
                        {chapterFormError}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={savingChapter || uploadingChapterPages}
                      className="inline-flex items-center gap-2 px-6 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-sm font-bold shadow-sm shadow-blue-950/60 transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                    >
                      {savingChapter || uploadingChapterPages ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Plus className="w-4 h-4" />
                      )}
                      <span>
                        {uploadingChapterPages
                          ? tr('جاري تجهيز الصور...', 'Optimizing images...')
                          : savingChapter
                          ? chapterUploadProgress && chapterUploadProgress.total > 0
                            ? tr(
                                `جاري رفع الفصل (${chapterUploadProgress.done}/${chapterUploadProgress.total})...`,
                                `Uploading chapter (${chapterUploadProgress.done}/${chapterUploadProgress.total})...`
                              )
                            : tr('جاري الحفظ...', 'Saving...')
                          : editingChapterId
                          ? tr(
                              `حفظ تعديل الفصل (${scheduledPages.length} صفحة)`,
                              `Save Chapter (${scheduledPages.length} pages)`
                            )
                          : tr(
                              `نشر الفصل (${scheduledPages.length} صفحة)`,
                              `Publish Chapter (${scheduledPages.length} pages)`
                            )}
                      </span>
                    </button>
                  </form>

                  <div className="divide-y divide-zinc-800 pt-2">
                    {chaptersLoading ? (
                      <div className="py-4 text-xs text-zinc-400">
                        {tr('جاري تحميل الفصول...', 'Loading chapters...')}
                      </div>
                    ) : chaptersList.length === 0 ? (
                      <div className="py-4 text-xs text-zinc-500">
                        {tr('لا توجد فصول منشورة بعد.', 'No published chapters yet.')}
                      </div>
                    ) : (
                      chaptersList.map((ch) => (
                        <div
                          key={ch.id}
                          className="py-2.5 flex items-center justify-between gap-3 text-sm"
                        >
                          <div className="truncate flex items-center gap-2.5">
                            <span className="font-mono-num text-blue-400 font-bold">
                              #{ch.number}
                            </span>
                            <span className="text-zinc-200 truncate">{ch.title}</span>
                            <span className="px-2 py-0.5 rounded-md bg-[#07090F] border border-blue-500/30 font-mono-num text-[10px] font-bold text-blue-300 shrink-0">
                              {ch.pages.length} {tr('صفحة', 'pages')}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                void (async () => {
                                  setEditingChapterId(ch.id);
                                  setChapterNumber(String(ch.number));
                                  setChapterTitle(ch.title);
                                  chapterManagerRef.current?.scrollIntoView({
                                    behavior: 'smooth',
                                    block: 'start',
                                  });
                                  try {
                                    const resolved = await resolveChapterPages(
                                      selectedMangaForChapters.id,
                                      ch.id,
                                      ch.pages
                                    );
                                    setScheduledPages(
                                      resolved.map((url, idx) => ({
                                        uid: `edit_${ch.id}_${idx}`,
                                        url,
                                        name:
                                          url.startsWith('data:') || url.startsWith('chunk://')
                                            ? `page_${String(idx + 1).padStart(2, '0')}.jpg`
                                            : url.split('?')[0].split('/').pop() ||
                                              `page_${String(idx + 1).padStart(2, '0')}.jpg`,
                                      }))
                                    );
                                  } catch {
                                    showNotice(
                                      'err',
                                      tr('تعذر تحميل صفحات هذا الفصل.', 'Could not load chapter pages.')
                                    );
                                  }
                                })();
                              }}
                              className="px-3 py-1.5 min-h-[34px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-xs font-semibold text-zinc-200 hover:text-white transition-all cursor-pointer"
                            >
                              {tr('تعديل', 'Edit')}
                            </button>
                            {confirmDeleteChapterId === ch.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteChapter(ch.id)}
                                  className="px-3 py-1.5 min-h-[34px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-xs font-bold text-white transition-all cursor-pointer"
                                >
                                  {tr('تأكيد', 'Confirm')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteChapterId(null)}
                                  className="px-3 py-1.5 min-h-[34px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/60 text-xs font-semibold text-zinc-300 transition-all cursor-pointer"
                                >
                                  {tr('إلغاء', 'Cancel')}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteChapterId(ch.id)}
                                className="px-3 py-1.5 min-h-[34px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-xs font-semibold text-blue-300 hover:text-white transition-all cursor-pointer"
                              >
                                {tr('حذف', 'Delete')}
                              </button>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 3. USER MANAGEMENT */}
          {section === 'users' && (
            <div className="bg-[#101218] border border-zinc-800/90 rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4">
                <div>
                  <h2 className="font-display text-lg font-bold text-white">
                    {tr('إدارة المستخدمين', 'User Management')}
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    {isExclusiveOwner
                      ? tr(
                          'حظر/فك حظر الحسابات، منح أو سحب إشراف (نشر مانغا وحظر فقط)، وإرسال إنذارات أو إشعارات مباشرة للمستخدمين.',
                          'Ban/unban accounts, grant/revoke moderator role (publish manga & ban only), and send direct warnings or notifications.'
                        )
                      : tr(
                          'صلاحية المشرف: يمكنك حظر أو فك حظر حسابات القرّاء العاديين المخالفين فقط.',
                          'Moderator permissions: you can ban or unban normal reader accounts only.'
                        )}
                  </p>
                </div>
                <input
                  type="search"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder={tr('بحث بالاسم أو البريد...', 'Search by name or email...')}
                  className="min-h-[40px] px-3.5 rounded-xl bg-[#07090F] border border-zinc-800 text-sm text-white w-full sm:w-64 focus:border-blue-500 focus:outline-none"
                />
              </div>

              {/* Owner-only Direct Warning / Notification Composer Modal */}
              {isExclusiveOwner && notifyTarget && (
                <div className="rounded-2xl bg-[#07090F] border border-blue-500/60 p-4 sm:p-5 space-y-4">
                  <div className="flex items-center justify-between gap-3 border-b border-zinc-800 pb-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm font-bold text-white">
                        <Bell className="w-4 h-4 text-blue-400 shrink-0" />
                        <span className="truncate">
                          {tr('إرسال إشعار / إنذار إلى:', 'Send Notice / Warning to:')}{' '}
                          <span className="text-blue-400">{notifyTarget.displayName}</span>
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-zinc-400 truncate mt-0.5">
                        {notifyTarget.email}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setNotifyTarget(null)}
                      aria-label={tr('إغلاق', 'Close')}
                      className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-[#101218] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/60 text-zinc-300 hover:text-white cursor-pointer shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <form onSubmit={handleSendUserNotification} className="space-y-3.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setNotifyType('warning')}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                          notifyType === 'warning'
                            ? 'bg-blue-600 border-blue-500 text-white'
                            : 'bg-[#101218] border-zinc-800 text-zinc-300 hover:border-blue-500/60'
                        }`}
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        <span>{tr('إنذار رسمي', 'Warning')}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setNotifyType('notice')}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                          notifyType === 'notice'
                            ? 'bg-blue-600 border-blue-500 text-white'
                            : 'bg-[#101218] border-zinc-800 text-zinc-300 hover:border-blue-500/60'
                        }`}
                      >
                        <Bell className="w-3.5 h-3.5" />
                        <span>{tr('إشعار إداري', 'Notice')}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setNotifyType('warning');
                          setNotifyTitle(tr('تحذير أخير قبل الحظر', 'Final Warning Before Ban'));
                          setNotifyMessage(
                            tr(
                              'لقد رصدنا مخالفة لقوانين المنصة. تكرار المخالفة سيؤدي إلى حظر حسابك نهائياً.',
                              'We detected a violation of platform rules. Repeating it will result in a permanent ban.'
                            )
                          );
                        }}
                        className="px-3 py-2 min-h-[38px] rounded-xl bg-[#101218] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/60 text-[11px] font-semibold text-blue-300 hover:text-white transition-all cursor-pointer"
                      >
                        {tr('قالب: تحذير أخير', 'Preset: Final Warning')}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setNotifyType('notice');
                          setNotifyTitle(tr('منح صلاحية مشرف', 'Moderator Role Granted'));
                          setNotifyMessage(
                            tr(
                              'تم منحك صلاحية مشرف في X-Manga (نشر المانغا والفصول وحظر المستخدمين المخالفين فقط).',
                              'You have been granted Moderator access on X-Manga (publish manga/chapters & ban violators only).'
                            )
                          );
                        }}
                        className="px-3 py-2 min-h-[38px] rounded-xl bg-[#101218] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/60 text-[11px] font-semibold text-blue-300 hover:text-white transition-all cursor-pointer"
                      >
                        {tr('قالب: إشعار ترقية مشرف', 'Preset: Moderator Notice')}
                      </button>
                    </div>

                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.notificationTitleMax}
                      value={notifyTitle}
                      onChange={(e) => setNotifyTitle(e.target.value)}
                      placeholder={tr('عنوان الإشعار أو الإنذار...', 'Notification or warning title...')}
                      className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#101218] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm text-white"
                    />

                    <textarea
                      required
                      rows={3}
                      maxLength={BLUEPRINT_LIMITS.notificationMessageMax}
                      value={notifyMessage}
                      onChange={(e) => setNotifyMessage(e.target.value)}
                      placeholder={tr('اكتب نص الإنذار أو الإشعار الذي سيصل للمستخدم...', 'Write the warning or notice message for this user...')}
                      className="w-full p-3.5 rounded-xl bg-[#101218] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm text-white"
                    />

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setNotifyTarget(null)}
                        className="px-4 py-2 min-h-[40px] rounded-xl bg-[#101218] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/60 text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer"
                      >
                        {tr('إلغاء', 'Cancel')}
                      </button>
                      <button
                        type="submit"
                        disabled={sendingNotification}
                        className="inline-flex items-center gap-2 px-5 py-2 min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-xs font-bold text-white transition-all cursor-pointer disabled:opacity-60"
                      >
                        {sendingNotification ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Send className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {sendingNotification
                            ? tr('جاري الإرسال...', 'Sending...')
                            : notifyType === 'warning'
                            ? tr('إرسال الإنذار الآن', 'Send Warning Now')
                            : tr('إرسال الإشعار الآن', 'Send Notification Now')}
                        </span>
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {usersLoading ? (
                <div className="py-8 text-center text-sm text-zinc-400">
                  {tr('جاري تحميل المستخدمين...', 'Loading users...')}
                </div>
              ) : filteredUsers.length === 0 ? (
                <div className="py-8 text-center text-sm text-zinc-500">
                  {tr('لا يوجد مستخدمون مطابقون.', 'No matching users found.')}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-start">
                    <thead className="bg-zinc-900/70 text-xs text-zinc-400 border-b border-zinc-800">
                      <tr>
                        <th className="py-3 px-4 font-semibold text-start">{tr('المستخدم', 'User')}</th>
                        <th className="py-3 px-4 font-semibold text-start">{tr('البريد الإلكتروني', 'Email')}</th>
                        <th className="py-3 px-4 font-semibold text-start">{tr('الدور', 'Role')}</th>
                        <th className="py-3 px-4 font-semibold text-start">{tr('الحالة', 'Status')}</th>
                        <th className="py-3 px-4 font-semibold text-end">{tr('الإجراءات', 'Actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800">
                      {filteredUsers.map((u) => {
                        const isRoot =
                          u.email.trim().toLowerCase() === ADMIN_ROOT_EMAIL.toLowerCase();
                        const isMod = !isRoot && u.role === 'moderator';
                        const canModBan = isExclusiveOwner || (!isRoot && u.role === 'reader');
                        return (
                          <tr key={u.uid} className="hover:bg-zinc-900/40">
                            <td className="py-3 px-4 font-semibold text-white">{u.displayName}</td>
                            <td className="py-3 px-4 text-xs font-mono text-zinc-300">{u.email}</td>
                            <td className="py-3 px-4 text-xs">
                              {isRoot ? (
                                <span className="inline-flex items-center gap-1 text-blue-400 font-semibold">
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                  {tr('المالك الحصري', 'Exclusive Owner')}
                                </span>
                              ) : isMod ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-blue-950/60 border border-blue-500/40 text-blue-300 font-semibold">
                                  <UserCheck className="w-3.5 h-3.5" />
                                  {tr('مشرف (نشر + حظر)', 'Mod (Publish + Ban)')}
                                </span>
                              ) : (
                                <span className="text-zinc-400">{tr('قارئ', 'Reader')}</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-xs">
                              {u.status === 'active' ? (
                                <span className="text-blue-400 font-semibold">
                                  {tr('نشط', 'Active')}
                                </span>
                              ) : (
                                <span className="text-zinc-400 font-semibold">
                                  {tr('محظور', 'Banned')}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-end">
                              {isRoot ? (
                                <span className="text-xs text-zinc-500">
                                  {tr('الحساب الرئيسي محمي', 'Protected Owner Account')}
                                </span>
                              ) : (
                                <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                  {isExclusiveOwner && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={updatingRoleUid === u.uid}
                                        onClick={() => void handleToggleModeratorRole(u)}
                                        className={`inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded-xl border text-xs font-bold transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                                          isMod
                                            ? 'bg-blue-600 hover:bg-blue-500 border-blue-500 text-white'
                                            : 'bg-[#07090F] hover:bg-blue-950/60 border-blue-500/50 text-blue-300 hover:text-white'
                                        }`}
                                      >
                                        <UserCheck className="w-3.5 h-3.5" />
                                        <span>
                                          {isMod
                                            ? tr('إزالة الإشراف', 'Revoke Mod')
                                            : tr('إعطاء مشرف', 'Make Mod')}
                                        </span>
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() => openNotificationComposer(u, 'warning')}
                                        className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-blue-500/50 text-blue-300 hover:text-white text-xs font-bold transition-all cursor-pointer whitespace-nowrap"
                                      >
                                        <Bell className="w-3.5 h-3.5" />
                                        <span>{tr('إرسال إنذار / إشعار', 'Warn / Notify')}</span>
                                      </button>
                                    </>
                                  )}

                                  {canModBan ? (
                                    <button
                                      type="button"
                                      onClick={() => void handleToggleUserBan(u)}
                                      className={`px-3.5 py-1.5 min-h-[36px] rounded-xl border text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                                        u.status === 'active'
                                          ? 'bg-[#07090F] hover:bg-blue-950/60 border-blue-500/50 text-blue-300 hover:text-white'
                                          : 'bg-blue-600 hover:bg-blue-500 border-blue-500 text-white'
                                      }`}
                                    >
                                      {u.status === 'active' ? tr('حظر', 'Ban') : tr('فك الحظر', 'Unban')}
                                    </button>
                                  ) : (
                                    <span className="text-xs text-zinc-500">
                                      {tr('مشرف محمي', 'Protected Mod')}
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 4. FULL CONTROL OVER ALL BUTTONS */}
          {section === 'buttons' && (
            <div className="space-y-6">
              <div className="bg-[#101218] border border-zinc-800/90 rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4">
                  <div>
                    <h2 className="font-display text-lg font-bold text-white">
                      {tr('التحكم بجميع أزرار التطبيق والتقييمات', 'Control All App Buttons & Ratings')}
                    </h2>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {tr(
                        'أظهر أو أخفِ أو غيّر نصوص جميع أزرار التفاعل وأزرار البطل ونظام النجوم.',
                        'Show, hide, or customize labels for interactive buttons, hero CTAs, and 5-star ratings.'
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setBtnForm({ ...DEFAULT_BUTTON_SETTINGS, updatedBy: userProfile.uid })
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-xs font-semibold text-zinc-100 hover:text-white transition-all cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-blue-400" />
                    <span>{tr('استعادة الافتراضي', 'Restore Defaults')}</span>
                  </button>
                </div>

                <form onSubmit={handleSaveButtonSettings} className="space-y-6">
                  {/* Action Bar Buttons Control */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-4 rounded-xl bg-[#07090F] border border-zinc-800 space-y-3">
                      <label className="flex items-center justify-between text-xs font-bold text-white cursor-pointer">
                        <span>{tr('1. زر الإعجاب والتفاعل', '1. Like & Reactions Button')}</span>
                        <input
                          type="checkbox"
                          checked={btnForm.showLikeBtn}
                          onChange={(e) =>
                            setBtnForm((p) => ({ ...p, showLikeBtn: e.target.checked }))
                          }
                          className="w-4 h-4 accent-blue-600 rounded"
                        />
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={BLUEPRINT_LIMITS.btnLabelMax}
                        value={btnForm.likeBtnLabel}
                        onChange={(e) =>
                          setBtnForm((p) => ({ ...p, likeBtnLabel: e.target.value }))
                        }
                        className="w-full min-h-[40px] px-3 rounded-lg bg-zinc-950 border border-zinc-700 focus:border-blue-500 focus:outline-none text-sm text-white"
                      />
                    </div>

                    <div className="p-4 rounded-xl bg-[#07090F] border border-zinc-800 space-y-3">
                      <label className="flex items-center justify-between text-xs font-bold text-white cursor-pointer">
                        <span>{tr('2. زر التعليقات', '2. Comments Button')}</span>
                        <input
                          type="checkbox"
                          checked={btnForm.showCommentBtn}
                          onChange={(e) =>
                            setBtnForm((p) => ({ ...p, showCommentBtn: e.target.checked }))
                          }
                          className="w-4 h-4 accent-blue-600 rounded"
                        />
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={BLUEPRINT_LIMITS.btnLabelMax}
                        value={btnForm.commentBtnLabel}
                        onChange={(e) =>
                          setBtnForm((p) => ({ ...p, commentBtnLabel: e.target.value }))
                        }
                        className="w-full min-h-[40px] px-3 rounded-lg bg-zinc-950 border border-zinc-700 focus:border-blue-500 focus:outline-none text-sm text-white"
                      />
                    </div>

                    <div className="p-4 rounded-xl bg-[#07090F] border border-zinc-800 space-y-3">
                      <label className="flex items-center justify-between text-xs font-bold text-white cursor-pointer">
                        <span>{tr('3. زر الحفظ / المفضلة', '3. Save / Bookmark Button')}</span>
                        <input
                          type="checkbox"
                          checked={btnForm.showBookmarkBtn}
                          onChange={(e) =>
                            setBtnForm((p) => ({ ...p, showBookmarkBtn: e.target.checked }))
                          }
                          className="w-4 h-4 accent-blue-600 rounded"
                        />
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={BLUEPRINT_LIMITS.btnLabelMax}
                        value={btnForm.bookmarkBtnLabel}
                        onChange={(e) =>
                          setBtnForm((p) => ({ ...p, bookmarkBtnLabel: e.target.value }))
                        }
                        className="w-full min-h-[40px] px-3 rounded-lg bg-zinc-950 border border-zinc-700 focus:border-blue-500 focus:outline-none text-sm text-white"
                      />
                    </div>

                    <div className="p-4 rounded-xl bg-[#07090F] border border-zinc-800 space-y-3">
                      <label className="flex items-center justify-between text-xs font-bold text-white cursor-pointer">
                        <span>{tr('4. زر القراءة / المشاركة', '4. Read / Share Button')}</span>
                        <input
                          type="checkbox"
                          checked={btnForm.showReadShareBtn}
                          onChange={(e) =>
                            setBtnForm((p) => ({ ...p, showReadShareBtn: e.target.checked }))
                          }
                          className="w-4 h-4 accent-blue-600 rounded"
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          required
                          maxLength={BLUEPRINT_LIMITS.btnLabelMax}
                          value={btnForm.readBtnLabel}
                          onChange={(e) =>
                            setBtnForm((p) => ({ ...p, readBtnLabel: e.target.value }))
                          }
                          placeholder={tr('نص زر القراءة', 'Read button label')}
                          className="w-full min-h-[40px] px-3 rounded-lg bg-zinc-950 border border-zinc-700 focus:border-blue-500 focus:outline-none text-sm text-white"
                        />
                        <input
                          type="text"
                          required
                          maxLength={BLUEPRINT_LIMITS.btnLabelMax}
                          value={btnForm.shareBtnLabel}
                          onChange={(e) =>
                            setBtnForm((p) => ({ ...p, shareBtnLabel: e.target.value }))
                          }
                          placeholder={tr('نص زر المشاركة', 'Share button label')}
                          className="w-full min-h-[40px] px-3 rounded-lg bg-zinc-950 border border-zinc-700 focus:border-blue-500 focus:outline-none text-sm text-white"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Hero Buttons & 5-Star Visibility */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-zinc-800">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-300">
                        {tr('نص زر القراءة الرئيسي (Hero)', 'Hero Start Reading Label')}
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={BLUEPRINT_LIMITS.heroBtnLabelMax}
                        value={btnForm.heroReadBtnLabel}
                        onChange={(e) =>
                          setBtnForm((p) => ({ ...p, heroReadBtnLabel: e.target.value }))
                        }
                        className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm text-white"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-300">
                        {tr('نص زر التفاصيل الرئيسي (Hero)', 'Hero View Details Label')}
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={BLUEPRINT_LIMITS.heroBtnLabelMax}
                        value={btnForm.heroDetailsBtnLabel}
                        onChange={(e) =>
                          setBtnForm((p) => ({ ...p, heroDetailsBtnLabel: e.target.value }))
                        }
                        className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm text-white"
                      />
                    </div>
                    <div className="flex items-end">
                      <label className="w-full flex items-center justify-between gap-2 p-3 min-h-[42px] rounded-xl bg-[#07090F] border border-zinc-800 cursor-pointer text-xs font-bold text-blue-300">
                        <span>{tr('عرض نظام تقييم الـ 5 نجوم', 'Show 5-Star Rating System')}</span>
                        <input
                          type="checkbox"
                          checked={btnForm.showRatings}
                          onChange={(e) =>
                            setBtnForm((p) => ({ ...p, showRatings: e.target.checked }))
                          }
                          className="w-4 h-4 accent-blue-600 rounded"
                        />
                      </label>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={savingButtons}
                    className="inline-flex items-center gap-2 px-6 py-3 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 border border-blue-500 text-white text-sm font-bold shadow-sm shadow-blue-950/60 transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {savingButtons
                        ? tr('جاري الحفظ...', 'Saving...')
                        : tr('حفظ إعدادات الأزرار', 'Save Button Settings')}
                    </span>
                  </button>
                </form>
              </div>

              {/* Live Preview of Facebook Action Bar */}
              <div className="bg-[#101218] border border-zinc-800/90 rounded-2xl overflow-hidden">
                <div className="px-4 py-3 text-xs font-semibold text-zinc-400">
                  {tr('معاينة مباشرة لشريط الأزرار التفاعلي:', 'Live Preview of Action Bar:')}
                </div>
                <FacebookActionBar
                  likesCount={128}
                  commentsCount={24}
                  userReaction="like"
                  isBookmarked={false}
                  buttonSettings={btnForm}
                  onReact={() => {}}
                  onOpenComments={() => {}}
                  onToggleBookmark={() => {}}
                  onPrimaryAction={() => {}}
                />
              </div>
            </div>
          )}

          {/* 5. LONG AD URL INPUT -> 4 ORGANIZED BOTTOM BUTTONS */}
          {section === 'ads' && (
            <div className="space-y-6">
              <div className="bg-[#101218] border border-zinc-800/90 rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4">
                  <div>
                    <h2 className="font-display text-lg font-bold text-white">
                      {tr(
                        'إعداد رابط الإعلان والأزرار الأربعة السفلية',
                        'Configure Ad Link & 4 Bottom Buttons'
                      )}
                    </h2>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {tr(
                        'ضع رابط الإعلان في الخانة الطويلة بالأسفل ليظهر تلقائياً في أربعة أزرار مرتبة أسفل التطبيق.',
                        'Paste your sponsor link below to populate 4 organized buttons at the bottom of the app.'
                      )}
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2.5 text-sm font-semibold text-zinc-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={adForm.enabled}
                      onChange={(e) => setAdForm((prev) => ({ ...prev, enabled: e.target.checked }))}
                      className="w-4 h-4 accent-blue-600 rounded"
                    />
                    <span>{tr('تفعيل شريط الإعلان', 'Enable Ad Bar')}</span>
                  </label>
                </div>

                <form onSubmit={handleSaveAdSettings} className="space-y-5">
                  <div className="space-y-2">
                    <label htmlFor="primary-ad-url" className="block text-sm font-bold text-white">
                      {tr('رابط الإعلان الرئيسي (خانة طويلة)', 'Primary Ad URL (Long Input)')}
                    </label>
                    <input
                      id="primary-ad-url"
                      type="url"
                      dir="ltr"
                      maxLength={BLUEPRINT_LIMITS.urlMax}
                      value={adForm.primaryAdUrl}
                      onChange={(e) =>
                        setAdForm((prev) => ({ ...prev, primaryAdUrl: e.target.value }))
                      }
                      placeholder="https://your-sponsor-link.com/campaign?ref=xmanga"
                      className="w-full min-h-[50px] px-4 py-3 rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm font-mono text-zinc-100 placeholder:text-zinc-600"
                    />
                    <p className="text-xs text-zinc-400">
                      {tr(
                        'يُستخدم هذا الرابط تلقائياً لجميع الأزرار الأربعة ما لم تحدد رابطاً مخصصاً لأحد الأزرار.',
                        'This URL applies to all 4 buttons automatically unless a custom URL is set per slot.'
                      )}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                    {(
                      [
                        { idx: 1, labelKey: 'btn1Label', urlKey: 'btn1Url' },
                        { idx: 2, labelKey: 'btn2Label', urlKey: 'btn2Url' },
                        { idx: 3, labelKey: 'btn3Label', urlKey: 'btn3Url' },
                        { idx: 4, labelKey: 'btn4Label', urlKey: 'btn4Url' },
                      ] as const
                    ).map((slot) => (
                      <div
                        key={slot.idx}
                        className="p-4 rounded-xl bg-[#07090F] border border-zinc-800 space-y-3"
                      >
                        <div className="text-xs font-bold text-blue-300">
                          {tr(`الزر رقم ${slot.idx}`, `Button #${slot.idx}`)}
                        </div>
                        <input
                          type="text"
                          required
                          maxLength={BLUEPRINT_LIMITS.adLabelMax}
                          value={adForm[slot.labelKey]}
                          onChange={(e) =>
                            setAdForm((prev) => ({ ...prev, [slot.labelKey]: e.target.value }))
                          }
                          placeholder={tr(`عنوان الزر ${slot.idx}`, `Button ${slot.idx} Label`)}
                          className="w-full min-h-[40px] px-3 rounded-lg bg-zinc-950 border border-zinc-700 focus:border-blue-500 focus:outline-none text-sm text-white"
                        />
                        <input
                          type="url"
                          dir="ltr"
                          maxLength={BLUEPRINT_LIMITS.urlMax}
                          value={adForm[slot.urlKey]}
                          onChange={(e) =>
                            setAdForm((prev) => ({ ...prev, [slot.urlKey]: e.target.value }))
                          }
                          placeholder={tr(
                            'رابط مخصص (اختياري — يعتمد الرابط الرئيسي إذا ترك فارغاً)',
                            'Custom URL (optional — uses primary URL if left empty)'
                          )}
                          className="w-full min-h-[38px] px-3 rounded-lg bg-zinc-950 border border-zinc-800 focus:border-blue-500 focus:outline-none text-xs font-mono text-zinc-300 placeholder:text-zinc-600"
                        />
                      </div>
                    ))}
                  </div>

                  <button
                    type="submit"
                    disabled={savingAds}
                    className="inline-flex items-center gap-2 px-6 py-3 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 border border-blue-500 text-white text-sm font-bold shadow-sm shadow-blue-950/60 transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {savingAds
                        ? tr('جاري الحفظ...', 'Saving...')
                        : tr('حفظ وتحديث شريط الإعلانات', 'Save & Update Ad Bar')}
                    </span>
                  </button>
                </form>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-zinc-400 px-1">
                  {tr(
                    'معاينة مباشرة للأزرار الأربعة أسفل التطبيق:',
                    'Live Preview of Bottom 4 Buttons:'
                  )}
                </div>
                <AdButtonsBar adSettings={adForm} previewMode />
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
