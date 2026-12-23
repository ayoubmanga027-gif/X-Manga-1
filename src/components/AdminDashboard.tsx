import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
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
  HardDrive,
  Heart,
  Image as ImageIcon,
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
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import { auth, db, OperationType, reportFirestoreError } from '../firebase';
import { localizeManga } from '../i18n/catalogTranslations';
import { useI18n } from '../i18n/I18nContext';
import { ChapterPagesScheduler, ScheduledPage } from './ChapterPagesScheduler';
import {
  buildCleanMangaDocument,
  checkChapterHasStoredChunks,
  deleteChapterAndChunks,
  deleteMangaDeep,
  fetchAdminReports,
  fetchAdminUsers,
  fetchMangaChapters,
  hasChunkedPages,
  publishStarterCatalog,
  repairAndSyncDatabase,
  resolveChapterPages,
  saveChapterWithChunks,
  saveSettingsAds,
  saveSettingsButtons,
  toMillis,
  updateMangaMetadata,
} from '../services/database';
import {
  getPhotosPermissionBucket,
  getSpecificPhotosCount,
  isPhotosUploadAllowed,
  PERMISSIONS_CHANGED_EVENT,
  PermBucket,
  setPhotosPermissionBucket,
} from '../utils/appPermissions';
import {
  getReadableStorageError,
  isLikelyImageFile,
  sanitizeStorageFileName,
  uploadCoverWithFallback,
  validateImageFile,
} from '../utils/storageUpload';
import {
  getCurrentNetworkHealth,
  NetworkHealthSnapshot,
  probeLiveNetworkHealth,
  subscribeNetworkHealth,
} from '../utils/networkHealth';
import {
  runSystemAccessDiagnostics,
  SystemAccessDiagnostics,
} from '../utils/systemDiagnostics';
import { parseAdsterraSnippet } from '../utils/adsterraParser';
import { AdsterraBannerSlot } from './AdsterraBannerSlot';
import {
  BUNDLED_ARTWORK,
  BUNDLED_COVER_OPTIONS,
  DEFAULT_BUTTON_SETTINGS,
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
import { normalizeComment } from '../utils/normalize';
import {
  ADMIN_ROOT_EMAIL,
  BLUEPRINT_LIMITS,
  clampText,
  generateSafeId,
  isFacebookUrl,
  isSafeChapterPageUrl,
  isSafeCoverUrl,
  normalizeExternalUrl,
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

  const [section, setSection] = useState<AdminSection>(() => {
    try {
      const saved = window.sessionStorage.getItem('xmanga_admin_section');
      if (saved === 'mangas' || saved === 'analytics' || saved === 'reports' || saved === 'users' || saved === 'buttons' || saved === 'ads') {
        return isExclusiveOwner || saved === 'mangas' || saved === 'users' ? saved : 'mangas';
      }
    } catch {
      // ignore storage access errors
    }
    return isExclusiveOwner ? 'analytics' : 'mangas';
  });
  const [statusNotice, setStatusNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [ownerPhotosBucket, setOwnerPhotosBucket] = useState<PermBucket>(() => getPhotosPermissionBucket());
  const ownerPhotosAllowed = ownerPhotosBucket !== 'not_allowed';
  const [ownerSpecificCount, setOwnerSpecificCount] = useState<number>(() => getSpecificPhotosCount());
  const [networkHealth, setNetworkHealth] = useState<NetworkHealthSnapshot>(() =>
    getCurrentNetworkHealth()
  );
  const [probingNetwork, setProbingNetwork] = useState(false);

  useEffect(() => {
    const syncPerms = () => {
      setOwnerPhotosBucket(getPhotosPermissionBucket());
      setOwnerSpecificCount(getSpecificPhotosCount());
    };
    window.addEventListener(PERMISSIONS_CHANGED_EVENT, syncPerms);
    const unsubNet = subscribeNetworkHealth(setNetworkHealth);
    return () => {
      window.removeEventListener(PERMISSIONS_CHANGED_EVENT, syncPerms);
      unsubNet();
    };
  }, []);

  useEffect(() => {
    try {
      window.sessionStorage.setItem('xmanga_admin_section', section);
    } catch {
      // ignore storage access errors
    }
  }, [section]);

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
  const [diagnostics, setDiagnostics] = useState<SystemAccessDiagnostics | null>(null);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);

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
  const [missingChunkChapterIds, setMissingChunkChapterIds] = useState<Record<string, boolean>>({});
  const [editingChapterId, setEditingChapterId] = useState<string | null>(null);
  const [confirmDeleteChapterId, setConfirmDeleteChapterId] = useState<string | null>(null);
  const [chapterNumber, setChapterNumber] = useState('1');
  const [chapterTitle, setChapterTitle] = useState('');
  const [scheduledPages, setScheduledPages] = useState<ScheduledPage[]>([]);
  const [savingChapter, setSavingChapter] = useState(false);
  const [uploadingChapterPages, setUploadingChapterPages] = useState(false);
  const [chapterFormError, setChapterFormError] = useState<string | null>(null);
  const [chapterFormSuccess, setChapterFormSuccess] = useState<string | null>(null);
  const [chapterUploadProgress, setChapterUploadProgress] = useState<{
    done: number;
    total: number;
    network?: NetworkHealthSnapshot;
    uploadedBytes?: number;
    totalBytes?: number;
  } | null>(null);

  const coverFileInputRef = useRef<HTMLInputElement | null>(null);
  const mangaFormRef = useRef<HTMLDivElement | null>(null);
  const publishedSeriesRef = useRef<HTMLDivElement | null>(null);
  const chapterManagerRef = useRef<HTMLDivElement | null>(null);
  const restoredMangaIdRef = useRef<string | null>(null);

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
  const [adSnippetPaste, setAdSnippetPaste] = useState('');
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

  const handleRunDiagnostics = async (notify = false) => {
    if (!isExclusiveOwner || diagnosticsLoading) return;
    setDiagnosticsLoading(true);
    try {
      const result = await runSystemAccessDiagnostics(mangas);
      setDiagnostics(result);
      if (notify) {
        showNotice(
          result.firestore.reachable ? 'ok' : 'err',
          result.firestore.reachable
            ? tr(
                `تم الفحص الحقيقي بنجاح — Firestore يعمل (${result.firestore.latencyMs ?? '--'}ms).`,
                `Live diagnostics complete — Firestore reachable (${result.firestore.latencyMs ?? '--'}ms).`
              )
            : tr(
                'تعذر الوصول المباشر إلى قاعدة البيانات حالياً. تحقق من الشبكة.',
                'Could not reach Firestore directly right now. Check connection.'
              )
        );
      }
    } catch {
      if (notify) {
        showNotice(
          'err',
          tr('تعذر إتمام فحص قاعدة البيانات والتخزين.', 'Could not finish diagnostics check.')
        );
      }
    } finally {
      setDiagnosticsLoading(false);
    }
  };

  useEffect(() => {
    if (!isExclusiveOwner || section !== 'analytics' || diagnostics) return;
    void handleRunDiagnostics(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isExclusiveOwner, section]);

  // Load users when Users tab is opened
  useEffect(() => {
    if (!canAccessPanel || section !== 'users') return;
    let active = true;
    async function loadUsers() {
      setUsersLoading(true);
      try {
        const users = await fetchAdminUsers(120);
        if (active) {
          setUsersList(users);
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
      const reports = await fetchAdminReports(100);
      setReportsList(reports);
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
            getDocs(query(collection(db, 'mangas', m.id, 'comments'), limit(20))),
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

      setRealComments(
        chunks
          .flatMap((c) => c.comments)
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))
      );
      setRealRatings(
        chunks
          .flatMap((c) => c.ratings)
          .sort((a, b) => toMillis(b.updatedAt || b.createdAt) - toMillis(a.updatedAt || a.createdAt))
      );
      setRealLikes(
        chunks
          .flatMap((c) => c.likes)
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))
      );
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
        const reports = await fetchAdminReports(40);
        if (active) {
          setReportsList(reports);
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
      const summary = await repairAndSyncDatabase({
        resetViews: resetFakeViews,
        fallbackUid: userProfile.uid,
      });

      setConfirmResetViews(false);
      await onRefreshMangas();
      showNotice(
        'ok',
        resetFakeViews
          ? tr(
              `تم تنظيم وإصلاح قاعدة البيانات وتصفير المشاهدات السابقة (${summary.mangasRepaired} عمل، ${summary.chaptersRepaired} فصل، ${summary.ratingsSynced} تقييم).`,
              `Database organized & views reset (${summary.mangasRepaired} series, ${summary.chaptersRepaired} chapters, ${summary.ratingsSynced} ratings).`
            )
          : tr(
              `تم تنظيم وإصلاح قاعدة البيانات ومزامنة الإحصائيات الحقيقية (${summary.mangasRepaired} عمل، ${summary.chaptersRepaired} فصل، ${summary.ratingsSynced} تقييم).`,
              `Database organized & synced (${summary.mangasRepaired} series, ${summary.chaptersRepaired} chapters, ${summary.ratingsSynced} ratings).`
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
      const result = await publishStarterCatalog(userProfile.uid);
      await onRefreshMangas();
      showNotice(
        'ok',
        tr(
          `تم نشر وتنظيم المكتبة الأولية في Firebase بنجاح (${result.mangasCreated} عمل جديد، ${result.chaptersCreated} فصل جديد).`,
          `Starter library organized & published to Firebase (${result.mangasCreated} new series, ${result.chaptersCreated} new chapters).`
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
    const cleanGenre = clampText(genre, BLUEPRINT_LIMITS.genreMax) || 'أكشن';
    const cleanSynopsis = clampText(synopsis, BLUEPRINT_LIMITS.synopsisMax);
    const cleanWatermarkText = clampText(watermarkText, 40) || 'X-Manga';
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
        await updateMangaMetadata(editingMangaId, {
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
          allowRatings,
          watermarkEnabled,
          watermarkText: cleanWatermarkText,
          coverUrl: cleanCover,
          synopsis: cleanSynopsis,
        });
        showNotice(
          'ok',
          tr('تم تحديث بيانات المانغا والميزات المتقدمة بنجاح.', 'Manga details updated successfully.')
        );
      } else {
        const mangaId = editingMangaId || generateSafeId('mg');
        const ref = doc(db, 'mangas', mangaId);
        const actorUid = auth.currentUser?.uid || userProfile.uid;
        if (!actorUid) {
          showNotice(
            'err',
            tr('يرجى تسجيل الدخول بحساب المالك أولاً.', 'Please sign in with the owner account first.')
          );
          return;
        }
        const newPayload = buildCleanMangaDocument({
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
          allowRatings,
          watermarkEnabled,
          watermarkText: cleanWatermarkText,
          coverUrl: cleanCover,
          synopsis: cleanSynopsis,
          viewsCount: 0,
          likesCount: 0,
          commentsCount: 0,
          chaptersCount: 0,
          ratingSum: 0,
          ratingCount: 0,
          createdBy: actorUid,
        });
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
    if (!isPhotosUploadAllowed()) {
      setCoverUploadError(
        tr(
          'إذن السماح بالصور متوقف؛ فعّل السماح بالصور في لوحة التحكم أولاً.',
          'Photos permission is disabled; enable Allow Photos in the Owner panel first.'
        )
      );
      return;
    }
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
          ? tr('تم إرفاق صورة الغلاف بنجاح.', 'Cover image attached successfully.')
          : tr('تم رفع صورة الغلاف بنجاح إلى التخزين السحابي.', 'Cover image uploaded to cloud storage.')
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

  const handleDeleteManga = async (mangaId: string) => {
    if (isSeedPreview) return;
    setDeletingMangaId(mangaId);
    try {
      await deleteMangaDeep(mangaId);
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

  useEffect(() => {
    if (section !== 'mangas' || selectedMangaForChapters || mangas.length === 0) return;
    try {
      const savedMangaId = window.sessionStorage.getItem('xmanga_admin_chapter_manga_id');
      if (!savedMangaId || restoredMangaIdRef.current === savedMangaId) return;
      const found = mangas.find((item) => item.id === savedMangaId);
      if (found) {
        restoredMangaIdRef.current = savedMangaId;
        void openChapterManager(found);
      }
    } catch {
      // ignore storage access errors
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, mangas, selectedMangaForChapters]);

  useEffect(() => {
    try {
      if (selectedMangaForChapters) {
        window.sessionStorage.setItem('xmanga_admin_chapter_manga_id', selectedMangaForChapters.id);
      }
    } catch {
      // ignore storage access errors
    }
  }, [selectedMangaForChapters]);

  const openChapterManager = async (m: MangaItem) => {
    setSelectedMangaForChapters(m);
    try {
      window.sessionStorage.setItem('xmanga_admin_chapter_manga_id', m.id);
    } catch {
      // ignore
    }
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
    setMissingChunkChapterIds({});
    void probeLiveNetworkHealth();
    try {
      const list = await fetchMangaChapters(m.id, 200, true);
      setChaptersList(list);
      const recentChunked = list.filter((ch) => hasChunkedPages(ch.pages)).slice(-8);
      void (async () => {
        const missing: Record<string, boolean> = {};
        for (let i = 0; i < recentChunked.length; i += 2) {
          const pair = recentChunked.slice(i, i + 2);
          const results = await Promise.all(
            pair.map(async (ch) => ({
              id: ch.id,
              ok: await checkChapterHasStoredChunks(m.id, ch.id, ch.pages),
            }))
          );
          results.forEach((r) => {
            if (!r.ok) missing[r.id] = true;
          });
        }
        setMissingChunkChapterIds(missing);
      })().catch(() => {});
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
        'انتظر لحظة حتى يكتمل رفع الصفحات ثم أعد المحاولة.',
        'Please wait until the current page operation completes.'
      );
      setChapterFormError(msg);
      return;
    }

    const rawNumText = chapterNumber.trim();
    const num = rawNumText === '' ? NaN : Number(rawNumText);
    const activeEntries = scheduledPages.filter(
      (p) => p.file instanceof File || p.url.trim().length > 0
    );
    const rawLines = activeEntries.map((p) => (p.file instanceof File ? '' : p.url.trim()));
    const pageFiles = activeEntries.map((p) => (p.file instanceof File ? p.file : null));

    if (!Number.isFinite(num) || num < 0 || num > 99999) {
      const msg = tr('رقم الفصل غير صالح (أدخل رقماً مثل 1 أو 2).', 'Invalid chapter number.');
      setChapterFormError(msg);
      showNotice('err', msg);
      return;
    }

    const fallbackTitle = tr(`الفصل ${num}`, `Chapter ${num}`);
    const cleanTitle = clampText(chapterTitle, BLUEPRINT_LIMITS.titleMax) || fallbackTitle;

    if (activeEntries.length === 0 || activeEntries.length > BLUEPRINT_LIMITS.pagesMax) {
      const msg = tr(
        `يرجى اختيار صورة واحدة على الأقل (الحد الأقصى ${BLUEPRINT_LIMITS.pagesMax} صفحة للفصل).`,
        `Please select between 1 and ${BLUEPRINT_LIMITS.pagesMax} pages.`
      );
      setChapterFormError(msg);
      showNotice('err', msg);
      return;
    }

    const invalidPage = activeEntries.find(
      (p) => !(p.file instanceof File) && !isSafeChapterPageUrl(p.url.trim())
    );
    if (invalidPage) {
      const msg = tr(
        'إحدى روابط الصور غير صالحة أو يتجاوز حجمها الحد المسموح؛ أزلها وأعد اختيار الصورة من الجهاز.',
        'One of the page URLs is invalid or exceeds the allowed size; remove and re-select the image.'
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
          pageFiles,
          uid: actorUid,
          onProgress: (done, total, net, uploadedBytes, totalBytes) => {
            setChapterUploadProgress({ done, total, network: net, uploadedBytes, totalBytes });
            if (net) setNetworkHealth(net);
          },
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
          pageFiles,
          uid: actorUid,
          onProgress: (done, total, net, uploadedBytes, totalBytes) => {
            setChapterUploadProgress({ done, total, network: net, uploadedBytes, totalBytes });
            if (net) setNetworkHealth(net);
          },
        });
      }

      try {
        const exactCount = await syncExactChaptersCount(mangaId);
        setSelectedMangaForChapters((prev) =>
          prev && prev.id === mangaId ? { ...prev, chaptersCount: exactCount } : prev
        );
      } catch {
        // Chapter itself is already safely published; counter refresh is best-effort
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
    const { updatedBy: _u, updatedAt: _t, ...rest } = btnForm;
    setSavingButtons(true);
    try {
      const payload = await saveSettingsButtons(
        {
          showLikeBtn: rest.showLikeBtn,
          likeBtnLabel: clampText(rest.likeBtnLabel, BLUEPRINT_LIMITS.btnLabelMax) || 'أعجبني',
          showCommentBtn: rest.showCommentBtn,
          commentBtnLabel: clampText(rest.commentBtnLabel, BLUEPRINT_LIMITS.btnLabelMax) || 'تعليق',
          showBookmarkBtn: rest.showBookmarkBtn,
          bookmarkBtnLabel: clampText(rest.bookmarkBtnLabel, BLUEPRINT_LIMITS.btnLabelMax) || 'حفظ',
          showReadShareBtn: rest.showReadShareBtn,
          readBtnLabel: clampText(rest.readBtnLabel, BLUEPRINT_LIMITS.btnLabelMax) || 'قراءة',
          shareBtnLabel: clampText(rest.shareBtnLabel, BLUEPRINT_LIMITS.btnLabelMax) || 'مشاركة',
          heroReadBtnLabel:
            clampText(rest.heroReadBtnLabel, BLUEPRINT_LIMITS.heroBtnLabelMax) || 'ابدأ القراءة الآن',
          heroDetailsBtnLabel:
            clampText(rest.heroDetailsBtnLabel, BLUEPRINT_LIMITS.heroBtnLabelMax) || 'عرض التفاصيل',
          showRatings: rest.showRatings,
        },
        userProfile.uid
      );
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
    setSavingAds(true);
    try {
      const normalizedPrimary = normalizeExternalUrl(adForm.primaryAdUrl);
      const normalizedBtn1 = normalizeExternalUrl(adForm.btn1Url);
      const normalizedBtn2 = normalizeExternalUrl(adForm.btn2Url);
      const normalizedBtn3 = normalizeExternalUrl(adForm.btn3Url);
      const normalizedBtn4 = normalizeExternalUrl(adForm.btn4Url);
      const normalizedBannerScript = normalizeExternalUrl(adForm.detailBannerScriptUrl);
      const payload = await saveSettingsAds(
        {
          enabled: adForm.enabled,
          primaryAdUrl: normalizedPrimary,
          btn1Label: adForm.btn1Label,
          btn1Url: normalizedBtn1,
          btn2Label: adForm.btn2Label,
          btn2Url: normalizedBtn2,
          btn3Label: adForm.btn3Label,
          btn3Url: normalizedBtn3,
          btn4Label: adForm.btn4Label,
          btn4Url: normalizedBtn4,
          detailBannerEnabled: adForm.detailBannerEnabled,
          detailBannerScriptUrl: normalizedBannerScript,
          detailBannerKey: adForm.detailBannerKey,
          detailBannerContainerId: adForm.detailBannerContainerId,
          detailBannerWidth: Number(adForm.detailBannerWidth) || 0,
          detailBannerHeight: Number(adForm.detailBannerHeight) || 0,
        },
        userProfile.uid
      );
      setAdForm((prev) => ({
        ...prev,
        primaryAdUrl: payload.primaryAdUrl,
        btn1Url: payload.btn1Url,
        btn2Url: payload.btn2Url,
        btn3Url: payload.btn3Url,
        btn4Url: payload.btn4Url,
        detailBannerEnabled: payload.detailBannerEnabled,
        detailBannerScriptUrl: payload.detailBannerScriptUrl,
        detailBannerKey: payload.detailBannerKey,
        detailBannerContainerId: payload.detailBannerContainerId,
        detailBannerWidth: payload.detailBannerWidth,
        detailBannerHeight: payload.detailBannerHeight,
      }));
      onAdSettingsSaved(payload);
      showNotice(
        'ok',
        tr(
          'تم حفظ روابط الإعلان وبانر Adsterra فوق التقييمات والأزرار الأربعة بنجاح.',
          'Ad links, Adsterra banner above ratings, and 4 bottom buttons saved successfully.'
        )
      );
    } catch (err) {
      if (err instanceof Error && err.message === 'invalid-url') {
        showNotice(
          'err',
          tr(
            'أدخل رابطاً صالحاً يبدأ بـ https:// (تحقق من رابط السكربت أو الروابط المخصصة).',
            'Enter valid https:// URLs (check your Adsterra script URL or sponsor links).'
          )
        );
      } else {
        showNotice('err', reportFirestoreError(err, OperationType.WRITE, 'settings/ads', lang));
      }
    } finally {
      setSavingAds(false);
    }
  };

  const handleParseAdsterraCode = (rawText: string) => {
    setAdSnippetPaste(rawText);
    const parsed = parseAdsterraSnippet(rawText);
    if (!parsed.ok) {
      if (rawText.trim().length > 12) {
        showNotice(
          'err',
          tr(
            'تعذر العثور على رابط سكربت Adsterra صالح داخل النص. تأكد من نسخ الكود الكامل.',
            'Could not find a valid Adsterra script URL in the pasted snippet.'
          )
        );
      }
      return;
    }
    setAdForm((prev) => ({
      ...prev,
      detailBannerEnabled: true,
      detailBannerScriptUrl: parsed.scriptUrl,
      detailBannerKey: parsed.containerId ? '' : parsed.key || prev.detailBannerKey,
      detailBannerContainerId: parsed.containerId,
      detailBannerWidth: parsed.width,
      detailBannerHeight: parsed.height,
    }));
    showNotice(
      'ok',
      tr(
        parsed.containerId
          ? 'تم التعرف على Native Banner تلقائياً! اضغط «حفظ وتحديث» لتفعيله فوق التقييمات.'
          : `تم استخراج بانر Adsterra (${parsed.width}×${parsed.height}) تلقائياً! اضغط «حفظ وتحديث» لتفعيله.`,
        parsed.containerId
          ? 'Native Banner detected! Click Save & Update to publish above ratings.'
          : `Adsterra banner (${parsed.width}×${parsed.height}) extracted! Click Save & Update to publish.`
      )
    );
  };

  const handleClearAdsterraBanner = () => {
    setAdSnippetPaste('');
    setAdForm((prev) => ({
      ...prev,
      detailBannerEnabled: false,
      detailBannerScriptUrl: '',
      detailBannerKey: '',
      detailBannerContainerId: '',
      detailBannerWidth: 320,
      detailBannerHeight: 50,
    }));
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
                  <span>{tr('تنظيم وإصلاح القاعدة', 'Organize & Repair DB')}</span>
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
                          ? tr('جاري التنظيم والإصلاح...', 'Organizing & repairing...')
                          : tr('تنظيم وإصلاح قاعدة البيانات', 'Organize & Repair DB')}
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

              {/* Real Live Database & Storage Access Diagnostics */}
              <div className="bg-[#0B1220] border border-blue-500/45 rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <h2 className="font-display text-base sm:text-lg font-extrabold text-white flex items-center gap-2">
                      <Database className="w-5 h-5 text-blue-400 shrink-0" />
                      <span>
                        {tr(
                          'إحصائيات الوصول إلى قاعدة البيانات والتخزين (حقيقي)',
                          'Real Database & Storage Access Statistics'
                        )}
                      </span>
                    </h2>
                    <p className="text-xs text-zinc-400">
                      {tr(
                        'فحص مباشر حقيقي لحالة الاتصال بـ Firestore ومساحة Storage وتخزين الجهاز المحلي.',
                        'Live real-time check for Cloud Firestore, Firebase Storage, and device local storage.'
                      )}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={diagnosticsLoading}
                    onClick={() => void handleRunDiagnostics(true)}
                    className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${diagnosticsLoading ? 'animate-spin' : ''}`} />
                    <span>
                      {diagnosticsLoading
                        ? tr('جاري الفحص الحقيقي...', 'Running Live Check...')
                        : tr('فحص حقيقي الآن', 'Run Live Check')}
                    </span>
                  </button>
                </div>

                {!diagnostics && diagnosticsLoading ? (
                  <div className="py-6 text-center text-xs text-blue-200 flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
                    <span>{tr('جاري قياس الاتصال الفعلي وقراءة الإحصائيات...', 'Measuring live access & stats...')}</span>
                  </div>
                ) : diagnostics ? (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {/* Card 1: Cloud Firestore DB */}
                    <div className="rounded-xl bg-[#07090F] border border-blue-500/35 p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-300">
                          <Database className="w-4 h-4 text-blue-400" />
                          <span>Firestore DB</span>
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[11px] font-bold ${
                            diagnostics.firestore.reachable
                              ? 'bg-blue-600/20 border-blue-400/60 text-blue-200'
                              : 'bg-zinc-900 border-zinc-700 text-zinc-300'
                          }`}
                        >
                          {diagnostics.firestore.reachable
                            ? tr('يعمل ومُتصل', 'Reachable')
                            : tr('تعذر الوصول', 'Unreachable')}
                        </span>
                      </div>
                      <div className="space-y-1.5 text-xs text-zinc-300">
                        <div className="flex justify-between gap-2">
                          <span className="text-zinc-500">{tr('زمن الاستجابة', 'Latency')}</span>
                          <span className="font-mono-num font-bold text-white" dir="ltr">
                            {diagnostics.firestore.latencyMs !== null
                              ? `${diagnostics.firestore.latencyMs} ms`
                              : '—'}
                            {diagnostics.firestore.httpStatus
                              ? ` (HTTP ${diagnostics.firestore.httpStatus})`
                              : ''}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-zinc-500">{tr('الأعمال / الفصول', 'Series / Chapters')}</span>
                          <span className="font-mono-num font-bold text-white" dir="ltr">
                            {diagnostics.firestore.mangasCount} / {diagnostics.firestore.chaptersCount}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-zinc-500">{tr('المستخدمون / البلاغات', 'Users / Reports')}</span>
                          <span className="font-mono-num font-bold text-white" dir="ltr">
                            {diagnostics.firestore.usersCount} / {diagnostics.firestore.reportsCount}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-zinc-500">{tr('حزم الصور في القاعدة', 'Image Chunks')}</span>
                          <span className="font-mono-num font-bold text-blue-300" dir="ltr">
                            {diagnostics.firestore.chunkDocsCount} (~
                            {diagnostics.firestore.estimatedDbMediaKb >= 1024
                              ? `${(diagnostics.firestore.estimatedDbMediaKb / 1024).toFixed(1)} MB`
                              : `${diagnostics.firestore.estimatedDbMediaKb} KB`}
                            )
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Card 2: Firebase Storage Bucket */}
                    <div className="rounded-xl bg-[#07090F] border border-blue-500/35 p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-300">
                          <UploadCloud className="w-4 h-4 text-blue-400" />
                          <span>Firebase Storage</span>
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[11px] font-bold ${
                            diagnostics.storage.state === 'ready'
                              ? 'bg-blue-600/20 border-blue-400/60 text-blue-200'
                              : 'bg-zinc-900 border-blue-500/40 text-blue-300'
                          }`}
                        >
                          {diagnostics.storage.state === 'ready'
                            ? tr('يعمل', 'Active')
                            : diagnostics.storage.state === 'restricted'
                            ? tr('متصل ومقيد بالصلاحيات', 'Reachable (Rules)')
                            : diagnostics.storage.state === 'missing_bucket'
                            ? tr('غير مفعّل في Console', 'Not Enabled (404)')
                            : diagnostics.storage.state === 'offline'
                            ? tr('غير متصل', 'Offline')
                            : tr('غير متاح', 'Unreachable')}
                        </span>
                      </div>
                      <div className="space-y-1.5 text-xs text-zinc-300">
                        <div className="flex justify-between gap-2">
                          <span className="text-zinc-500">{tr('زمن الاستجابة', 'Latency')}</span>
                          <span className="font-mono-num font-bold text-white" dir="ltr">
                            {diagnostics.storage.latencyMs !== null
                              ? `${diagnostics.storage.latencyMs} ms`
                              : '—'}
                            {diagnostics.storage.httpStatus
                              ? ` (HTTP ${diagnostics.storage.httpStatus})`
                              : ''}
                          </span>
                        </div>
                        <div className="text-[11px] text-zinc-400 truncate font-mono" dir="ltr" title={diagnostics.storage.bucket}>
                          {diagnostics.storage.bucket || '—'}
                        </div>
                        <p className="text-[11px] text-blue-200/90 leading-relaxed pt-1">
                          {diagnostics.storage.state === 'missing_bucket'
                            ? tr(
                                'مساحة Storage غير مفعّلة حالياً في Firebase، لذلك يحفظ التطبيق جميع صور الفصول بأمان داخل Firestore Chunks.',
                                'Storage bucket is not initialized yet, so chapter images are stored safely inside Firestore Chunks.'
                              )
                            : diagnostics.storage.state === 'ready'
                            ? tr(
                                'مساحة التخزين السحابية مستجيبة وتعمل بشكل طبيعي.',
                                'Cloud Storage bucket is active and responding normally.'
                              )
                            : diagnostics.storage.state === 'restricted'
                            ? tr(
                                'الخادم متصل ولكن القواعد تقيد الوصول العام — صور الفصول محفوظة داخل Firestore Chunks.',
                                'Bucket is reachable with restricted rules — chapters are safely served via Firestore Chunks.'
                              )
                            : tr(
                                'تعذر الوصول لمساحة Storage حالياً — يعتمد التطبيق تلقائياً على Firestore Chunks.',
                                'Storage unreachable right now — app uses Firestore Chunks automatically.'
                              )}
                        </p>
                      </div>
                    </div>

                    {/* Card 3: Local Device Offline Cache & Auth */}
                    <div className="rounded-xl bg-[#07090F] border border-blue-500/35 p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-300">
                          <HardDrive className="w-4 h-4 text-blue-400" />
                          <span>{tr('تخزين الجهاز المحلي', 'Local Storage')}</span>
                        </span>
                        <span className="px-2 py-0.5 rounded-md border border-blue-500/40 bg-blue-950/60 text-[11px] font-bold text-blue-200">
                          {diagnostics.local.photosPermission === 'allowed'
                            ? tr('صور: الكل', 'Photos: All')
                            : diagnostics.local.photosPermission === 'limited'
                            ? tr('صور: محددة', 'Photos: Limited')
                            : tr('صور: متوقف', 'Photos: Off')}
                        </span>
                      </div>
                      <div className="space-y-1.5 text-xs text-zinc-300">
                        <div className="flex justify-between gap-2">
                          <span className="text-zinc-500">{tr('فصول محفوظة أوفلاين', 'Offline Chapters')}</span>
                          <span className="font-mono-num font-bold text-white">
                            {diagnostics.local.cachedChapters}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-zinc-500">{tr('المساحة المستخدمة', 'Device Quota')}</span>
                          <span className="font-mono-num font-bold text-white" dir="ltr">
                            {diagnostics.local.usedMb !== null
                              ? `${diagnostics.local.usedMb} MB`
                              : '—'}
                            {diagnostics.local.quotaMb !== null
                              ? ` / ${diagnostics.local.quotaMb} MB`
                              : ''}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-zinc-500">{tr('حالة الدخول', 'Auth Session')}</span>
                          <span className="font-bold text-blue-300">
                            {diagnostics.auth.signedIn && diagnostics.auth.emailVerified
                              ? tr('موثّق', 'Verified')
                              : diagnostics.auth.signedIn
                              ? tr('غير موثّق', 'Unverified')
                              : tr('زائر', 'Signed out')}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-zinc-500">{tr('حفظ دائم بالمتصفح', 'Persistent Storage')}</span>
                          <span className="font-bold text-white">
                            {diagnostics.local.persisted === true
                              ? tr('مفعّل', 'Yes')
                              : diagnostics.local.persisted === false
                              ? tr('غير مفعّل', 'No')
                              : '—'}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : null}

                {diagnostics && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500 pt-1 border-t border-zinc-800/80">
                    <span className="font-mono" dir="ltr">
                      DB: {diagnostics.firestore.databaseId}
                    </span>
                    <span className="font-mono-num">
                      {tr('آخر فحص:', 'Last check:')}{' '}
                      {new Date(diagnostics.checkedAt).toLocaleTimeString(isArabic ? 'ar-MA' : 'en-US')}
                    </span>
                  </div>
                )}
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
              {/* Owner-Only Photos & Upload Permissions Card */}
              {isExclusiveOwner && (
                <div className="bg-[#0B1220] border border-blue-500/45 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-blue-300">
                      <ImageIcon className="w-4 h-4 text-blue-400 shrink-0" />
                      <span>
                        {tr(
                          'أذونات السماح بالصور والرفع (خاص بالمالك فقط)',
                          'Photos & Upload Permissions (Owner Only)'
                        )}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400">
                      {tr(
                        'تحكم خاص بك فقط في السماح بالكل أو صور محددة فقط أو إيقاف الصور.',
                        'Owner-only control for Full Photo access, Specific Photos only, or disabling Photos.'
                      )}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPhotosPermissionBucket('allowed');
                        setOwnerPhotosBucket('allowed');
                        if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
                          void navigator.storage.persist().catch(() => {});
                        }
                        showNotice(
                          'ok',
                          tr('تم السماح بالوصول إلى جميع الصور.', 'Full photo gallery access enabled.')
                        );
                      }}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl border text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                        ownerPhotosBucket === 'allowed' || ownerPhotosBucket === 'ask'
                          ? 'bg-blue-600 hover:bg-blue-500 border-blue-500 text-white shadow-sm shadow-blue-950/60'
                          : 'bg-[#07090F] hover:bg-blue-950/60 border-zinc-800 hover:border-blue-500/70 text-zinc-200 hover:text-white'
                      }`}
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      <span>{tr('السماح بالكل', 'Allow All')}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setPhotosPermissionBucket('limited');
                        setOwnerPhotosBucket('limited');
                        if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
                          void navigator.storage.persist().catch(() => {});
                        }
                        showNotice(
                          'ok',
                          tr(
                            'تم تفعيل الوصول المحدود إلى صور محددة فقط.',
                            'Limited access to selected photos enabled.'
                          )
                        );
                      }}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl border text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                        ownerPhotosBucket === 'limited'
                          ? 'bg-blue-600 hover:bg-blue-500 border-blue-500 text-white shadow-sm shadow-blue-950/60'
                          : 'bg-[#07090F] hover:bg-blue-950/60 border-zinc-800 hover:border-blue-500/70 text-blue-300 hover:text-white'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {ownerSpecificCount > 0
                          ? tr(`صور محددة فقط (${ownerSpecificCount})`, `Specific Photos (${ownerSpecificCount})`)
                          : tr('صور محددة فقط', 'Specific Photos')}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setPhotosPermissionBucket('not_allowed');
                        setOwnerPhotosBucket('not_allowed');
                        showNotice(
                          'ok',
                          tr('تم إيقاف إذن السماح بالصور مؤقتاً.', 'Allow Photos permission paused.')
                        );
                      }}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl border text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                        ownerPhotosBucket === 'not_allowed'
                          ? 'bg-blue-600 hover:bg-blue-500 border-blue-500 text-white shadow-sm shadow-blue-950/60'
                          : 'bg-[#07090F] hover:bg-blue-950/60 border-zinc-800 hover:border-blue-500/70 text-zinc-300 hover:text-white'
                      }`}
                    >
                      <span>{tr('إيقاف الصور', 'Disable Photos')}</span>
                    </button>
                  </div>
                </div>
              )}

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
                        accept="image/*"
                        disabled={uploadingCover || !ownerPhotosAllowed}
                        onChange={handleCoverFileInput}
                        className="sr-only"
                      />

                      <button
                        type="button"
                        disabled={uploadingCover || !ownerPhotosAllowed}
                        onClick={() => coverFileInputRef.current?.click()}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold transition-all cursor-pointer disabled:opacity-60"
                      >
                        <UploadCloud className="w-4 h-4" />
                        <span>
                          {uploadingCover
                            ? tr(`جاري الرفع ${coverUploadPct}%`, `Uploading ${coverUploadPct}%`)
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
                              {tr('تم إرفاق صورة الغلاف بنجاح', 'Cover image attached')}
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
                        onClick={() => {
                          setSelectedMangaForChapters(null);
                          try {
                            window.sessionStorage.removeItem('xmanga_admin_chapter_manga_id');
                          } catch {
                            // ignore
                          }
                        }}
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
                      isOwner={isExclusiveOwner}
                      onNotify={showNotice}
                    />

                    {/* Active Network & VPN Tunnel Detector Bar */}
                    <div className="rounded-xl bg-[#07090F] border border-blue-500/40 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-2 text-blue-200">
                        <Wifi className="w-4 h-4 text-blue-400 shrink-0" />
                        <span className="font-bold">
                          {tr('حالة الشبكة:', 'Network:')}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-blue-950/70 border border-blue-500/40 font-bold text-white">
                          {networkHealth.tier === 'offline'
                            ? tr('غير متصل', 'Offline')
                            : networkHealth.tier === 'critical'
                            ? tr('مضغوط / بطيء جداً (صفحة بصفحة)', 'Throttled / Slow (1-by-1 safe mode)')
                            : networkHealth.tier === 'vpn_slow'
                            ? tr('شبكة مكيّفة تلقائياً (صفحة بصفحة)', 'Auto-Adaptive (1-by-1 paced)')
                            : networkHealth.tier === 'steady'
                            ? tr('مستقر (حزم خفيفة)', 'Steady (Light chunks)')
                            : tr('سريع', 'Fast')}
                        </span>
                        {networkHealth.rttMs !== null && (
                          <span className="font-mono-num text-[11px] text-zinc-400" dir="ltr">
                            {networkHealth.rttMs}ms
                          </span>
                        )}
                        {networkHealth.uploadKbps !== null && (
                          <span className="font-mono-num text-[11px] text-blue-300" dir="ltr">
                            {networkHealth.uploadKbps >= 1000
                              ? `${(networkHealth.uploadKbps / 1000).toFixed(1)} Mbps`
                              : `${networkHealth.uploadKbps} Kbps`}
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={probingNetwork || savingChapter}
                        onClick={() => {
                          setProbingNetwork(true);
                          void probeLiveNetworkHealth(true)
                            .then((snap) => {
                              setNetworkHealth(snap);
                              showNotice(
                                'ok',
                                snap.online
                                  ? tr(
                                      `تم فحص الشبكة (${snap.rttMs ?? '--'}ms) وضبط الرفع تلقائياً.`,
                                      `Network checked (${snap.rttMs ?? '--'}ms) — upload pacing adjusted.`
                                    )
                                  : tr('لا يوجد اتصال بالإنترنت حالياً.', 'Currently offline.')
                              );
                            })
                            .finally(() => setProbingNetwork(false));
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[32px] rounded-lg bg-[#101218] hover:bg-blue-950/70 border border-blue-500/40 text-[11px] font-bold text-blue-300 hover:text-white transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <RefreshCw className={`w-3 h-3 ${probingNetwork ? 'animate-spin' : ''}`} />
                        <span>{tr('فحص الشبكة الآن', 'Check Network')}</span>
                      </button>
                    </div>

                    {savingChapter && chapterUploadProgress && chapterUploadProgress.total > 0 && (
                      <div className="rounded-xl bg-[#0B1220] border border-blue-500/50 p-3.5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-bold text-white">
                            {tr(
                              `جاري الرفع المباشر (${chapterUploadProgress.done} / ${chapterUploadProgress.total} صفحة)`,
                              `Direct cloud upload (${chapterUploadProgress.done} / ${chapterUploadProgress.total} pages)`
                            )}
                          </span>
                          <span className="font-mono-num text-[11px] text-blue-300" dir="ltr">
                            {Math.round(
                              (chapterUploadProgress.done / chapterUploadProgress.total) * 100
                            )}
                            %
                            {chapterUploadProgress.totalBytes && chapterUploadProgress.totalBytes > 0
                              ? ` · ${(
                                  (chapterUploadProgress.uploadedBytes || 0) /
                                  (1024 * 1024)
                                ).toFixed(1)} / ${(
                                  chapterUploadProgress.totalBytes /
                                  (1024 * 1024)
                                ).toFixed(1)} MB`
                              : ''}
                            {chapterUploadProgress.network?.uploadKbps
                              ? ` · ${chapterUploadProgress.network.uploadKbps} Kbps`
                              : ''}
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-zinc-900 overflow-hidden">
                          <div
                            className="h-full bg-blue-500 transition-all duration-200"
                            style={{
                              width: `${Math.min(
                                100,
                                Math.round(
                                  (chapterUploadProgress.done / chapterUploadProgress.total) * 100
                                )
                              )}%`,
                            }}
                          />
                        </div>
                      </div>
                    )}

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
                          ? tr('جاري الانتظار...', 'Please wait...')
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
                      chaptersList.map((ch) => {
                        const isMissingImages = Boolean(missingChunkChapterIds[ch.id]);
                        return (
                        <div
                          key={ch.id}
                          className={`py-2.5 flex items-center justify-between gap-3 text-sm ${
                            isMissingImages ? 'px-2.5 rounded-xl bg-blue-950/25 border border-blue-500/40 my-1' : ''
                          }`}
                        >
                          <div className="truncate flex items-center gap-2.5 flex-wrap">
                            <span className="font-mono-num text-blue-400 font-bold">
                              #{ch.number}
                            </span>
                            <span className="text-zinc-200 truncate">{ch.title}</span>
                            <span className="px-2 py-0.5 rounded-md bg-[#07090F] border border-blue-500/30 font-mono-num text-[10px] font-bold text-blue-300 shrink-0">
                              {ch.pages.length} {tr('صفحة', 'pages')}
                            </span>
                            {isMissingImages && (
                              <span className="px-2 py-0.5 rounded-md bg-[#07090F] border border-blue-400/60 text-[10px] font-bold text-white shrink-0">
                                {tr('صور غير مرفوعة — أعد الرفع', 'Images missing — re-upload')}
                              </span>
                            )}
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
                                    const validEntries = resolved
                                      .map((url, idx) => ({ url, idx }))
                                      .filter((item) => item.url.trim().length > 0);
                                    const missingCount = resolved.length - validEntries.length;
                                    if (validEntries.length === 0 && resolved.length > 0) {
                                      const warnMsg = tr(
                                        'هذا الفصل لم تكتمل صوره سابقاً (0 صور محفوظة). ارفع الصور أدناه ثم اضغط "حفظ تعديل الفصل".',
                                        'This chapter has 0 saved images from an interrupted upload. Upload its pages below, then click Save Chapter.'
                                      );
                                      setChapterFormError(warnMsg);
                                      showNotice('err', warnMsg);
                                    } else if (missingCount > 0) {
                                      const warnMsg = tr(
                                        `تعذر تحميل ${missingCount} من صفحات هذا الفصل؛ لا تحفظ التعديل قبل التأكد من الاتصال أو إعادة رفع الصفحات المفقودة.`,
                                        `Could not load ${missingCount} page(s) of this chapter; do not save before checking your connection or re-uploading missing pages.`
                                      );
                                      setChapterFormError(warnMsg);
                                      showNotice('err', warnMsg);
                                    } else {
                                      setChapterFormError(null);
                                    }
                                    setScheduledPages(
                                      validEntries.map(({ url, idx }) => ({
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
                              className={`px-3 py-1.5 min-h-[34px] rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                                isMissingImages
                                  ? 'bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white'
                                  : 'bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-zinc-200 hover:text-white'
                              }`}
                            >
                              {isMissingImages ? tr('إعادة رفع', 'Re-upload') : tr('تعديل', 'Edit')}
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
                        );
                      })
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
                    <label htmlFor="primary-ad-url" className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-white">
                      <span>{tr('رابط الإعلان الرئيسي أو فيسبوك (خانة طويلة)', 'Primary Ad or Facebook URL')}</span>
                      {isFacebookUrl(adForm.primaryAdUrl) && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-600/20 border border-blue-500/50 text-[11px] font-bold text-blue-300">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>{tr('رابط فيسبوك معتمد', 'Facebook link approved')}</span>
                        </span>
                      )}
                    </label>
                    <input
                      id="primary-ad-url"
                      type="text"
                      inputMode="url"
                      dir="ltr"
                      maxLength={BLUEPRINT_LIMITS.urlMax}
                      value={adForm.primaryAdUrl}
                      onChange={(e) =>
                        setAdForm((prev) => ({ ...prev, primaryAdUrl: e.target.value }))
                      }
                      placeholder="https://facebook.com/yourpage أو https://your-sponsor-link.com"
                      className="w-full min-h-[50px] px-4 py-3 rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm font-mono text-zinc-100 placeholder:text-zinc-600"
                    />
                    <p className="text-xs text-zinc-400">
                      {tr(
                        'روابط فيسبوك (facebook.com / fb.com / fb.watch) والروابط الخارجية معتمدة بالكامل — تتم إضافة https:// تلقائياً عند الحفظ.',
                        'Facebook (facebook.com / fb.com / fb.watch) and external links are fully approved — https:// is added automatically.'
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
                        <div className="flex items-center justify-between gap-2 text-xs font-bold text-blue-300">
                          <span>{tr(`الزر رقم ${slot.idx}`, `Button #${slot.idx}`)}</span>
                          {isFacebookUrl(adForm[slot.urlKey]) && (
                            <span className="inline-flex items-center gap-1 text-[10px] text-blue-200">
                              <CheckCircle2 className="w-3 h-3 text-blue-400" />
                              <span>{tr('فيسبوك معتمد', 'Facebook OK')}</span>
                            </span>
                          )}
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
                          type="text"
                          inputMode="url"
                          dir="ltr"
                          maxLength={BLUEPRINT_LIMITS.urlMax}
                          value={adForm[slot.urlKey]}
                          onChange={(e) =>
                            setAdForm((prev) => ({ ...prev, [slot.urlKey]: e.target.value }))
                          }
                          placeholder={tr(
                            'رابط مخصص أو فيسبوك (اختياري — يعتمد الرئيسي إذا ترك فارغاً)',
                            'Custom or Facebook URL (optional — uses primary if empty)'
                          )}
                          className="w-full min-h-[38px] px-3 rounded-lg bg-zinc-950 border border-zinc-800 focus:border-blue-500 focus:outline-none text-xs font-mono text-zinc-300 placeholder:text-zinc-600"
                        />
                      </div>
                    ))}
                  </div>

                  {/* Adsterra Detail Banner (Only Above Ratings) */}
                  <div className="p-4 sm:p-5 rounded-2xl bg-[#07090F] border border-blue-500/40 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-3">
                      <div>
                        <h3 className="font-display text-base font-bold text-white">
                          {tr(
                            'بانر Adsterra فوق التقييمات (صفحة معلومات العمل فقط)',
                            'Adsterra Banner Above Ratings (Series Details Only)'
                          )}
                        </h3>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          {tr(
                            'يظهر هذا البانر بسرعة عالية وبتحميل معزول فوق قسم تقييمات القراء داخل صفحة معلومات الأنمي/المانغا فقط.',
                            'Loads lazily in an isolated fast frame right above reader ratings on the series details view only.'
                          )}
                        </p>
                      </div>
                      <label className="inline-flex items-center gap-2 text-sm font-bold text-blue-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={adForm.detailBannerEnabled}
                          onChange={(e) =>
                            setAdForm((prev) => ({
                              ...prev,
                              detailBannerEnabled: e.target.checked,
                            }))
                          }
                          className="w-4 h-4 accent-blue-600 rounded"
                        />
                        <span>{tr('تفعيل البانر فوق التقييمات', 'Enable Banner Above Ratings')}</span>
                      </label>
                    </div>

                    <div className="space-y-2">
                      <label
                        htmlFor="adsterra-snippet-paste"
                        className="block text-xs font-bold text-blue-300"
                      >
                        {tr(
                          'الصق كود Adsterra الكامل هنا للاستخراج التلقائي (Banner 320×50 / 728×90 / 300×250 أو Native Banner):',
                          'Paste your full Adsterra snippet here to auto-extract fields:'
                        )}
                      </label>
                      <textarea
                        id="adsterra-snippet-paste"
                        rows={3}
                        dir="ltr"
                        value={adSnippetPaste}
                        onChange={(e) => handleParseAdsterraCode(e.target.value)}
                        placeholder={'<script type="text/javascript">atOptions = { \'key\': \'...\', \'format\': \'iframe\', \'height\': 50, \'width\': 320, \'params\': {} };</script><script type="text/javascript" src="https://.../invoke.js"></script>'}
                        className="w-full p-3 rounded-xl bg-[#101218] border border-zinc-800 focus:border-blue-500 focus:outline-none text-xs font-mono text-zinc-100 placeholder:text-zinc-600"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-bold text-zinc-400">
                          {tr('مقاسات سريعة:', 'Quick Sizes:')}
                        </span>
                        {[
                          { label: tr('320×50 موبايل', '320×50 Mobile'), w: 320, h: 50 },
                          { label: tr('300×250 مربع', '300×250 Box'), w: 300, h: 250 },
                          { label: tr('728×90 عريض', '728×90 Wide'), w: 728, h: 90 },
                          { label: tr('Native تلقائي', 'Native Auto'), w: 0, h: 110 },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() =>
                              setAdForm((prev) => ({
                                ...prev,
                                detailBannerWidth: preset.w,
                                detailBannerHeight: preset.h,
                              }))
                            }
                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                              adForm.detailBannerWidth === preset.w &&
                              adForm.detailBannerHeight === preset.h
                                ? 'bg-blue-600 border-blue-500 text-white'
                                : 'bg-[#101218] border-zinc-800 hover:border-blue-500/60 text-zinc-300'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-2">
                        {adForm.detailBannerScriptUrl && (
                          <span className="px-2 py-0.5 rounded-md bg-blue-600/20 border border-blue-500/40 text-[10px] font-bold text-blue-200 whitespace-nowrap">
                            {adForm.detailBannerContainerId
                              ? 'Native Banner'
                              : `${adForm.detailBannerWidth || 320}×${adForm.detailBannerHeight || 50}`}
                          </span>
                        )}
                        {(adForm.detailBannerScriptUrl || adSnippetPaste) && (
                          <button
                            type="button"
                            onClick={handleClearAdsterraBanner}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#101218] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/60 text-[11px] font-semibold text-zinc-300 hover:text-white cursor-pointer whitespace-nowrap"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>{tr('مسح البانر', 'Clear')}</span>
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-[11px] text-zinc-400">
                      {tr(
                        'لأفضل سرعة واستجابة على الهواتف وتطبيق أندرويد (APK)، يُنصح بمقاس 320×50 أو Native Banner.',
                        'For fastest mobile and Android APK loading, 320×50 or Native Banner is recommended.'
                      )}
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="space-y-1.5 md:col-span-2">
                        <label className="text-xs font-bold text-zinc-300">
                          {tr('رابط سكربت Adsterra (invoke.js)', 'Adsterra Script URL (invoke.js)')}
                        </label>
                        <input
                          type="text"
                          inputMode="url"
                          dir="ltr"
                          maxLength={BLUEPRINT_LIMITS.urlMax}
                          value={adForm.detailBannerScriptUrl}
                          onChange={(e) =>
                            setAdForm((prev) => ({
                              ...prev,
                              detailBannerScriptUrl: e.target.value,
                            }))
                          }
                          placeholder="https://www.highperformanceformat.com/xxxxxxxx/invoke.js"
                          className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#101218] border border-zinc-800 focus:border-blue-500 focus:outline-none text-xs font-mono text-zinc-100 placeholder:text-zinc-600"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-zinc-300">
                          {tr('مفتاح الإعلان (atOptions Key)', 'Banner Key (atOptions)')}
                        </label>
                        <input
                          type="text"
                          dir="ltr"
                          maxLength={BLUEPRINT_LIMITS.adIdentifierMax}
                          value={adForm.detailBannerKey}
                          onChange={(e) =>
                            setAdForm((prev) => ({
                              ...prev,
                              detailBannerKey: e.target.value,
                            }))
                          }
                          placeholder="a1b2c3d4e5f6..."
                          className="w-full min-h-[40px] px-3 rounded-xl bg-[#101218] border border-zinc-800 focus:border-blue-500 focus:outline-none text-xs font-mono text-zinc-100 placeholder:text-zinc-600"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-zinc-300">
                          {tr('معرّف الحاوية (لـ Native Banner فقط - اختياري)', 'Container ID (Native Banner only - optional)')}
                        </label>
                        <input
                          type="text"
                          dir="ltr"
                          maxLength={BLUEPRINT_LIMITS.adIdentifierMax}
                          value={adForm.detailBannerContainerId}
                          onChange={(e) =>
                            setAdForm((prev) => ({
                              ...prev,
                              detailBannerContainerId: e.target.value,
                            }))
                          }
                          placeholder="container-xxxxxxxx"
                          className="w-full min-h-[40px] px-3 rounded-xl bg-[#101218] border border-zinc-800 focus:border-blue-500 focus:outline-none text-xs font-mono text-zinc-100 placeholder:text-zinc-600"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-zinc-300">
                          {tr('العرض (px — 0 للتلقائي)', 'Width (px — 0 for auto)')}
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={1200}
                          dir="ltr"
                          value={adForm.detailBannerWidth}
                          onChange={(e) =>
                            setAdForm((prev) => ({
                              ...prev,
                              detailBannerWidth: Math.min(1200, Math.max(0, Number(e.target.value) || 0)),
                            }))
                          }
                          className="w-full min-h-[40px] px-3 rounded-xl bg-[#101218] border border-zinc-800 focus:border-blue-500 focus:outline-none text-xs font-mono-num text-zinc-100"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-zinc-300">
                          {tr('الارتفاع (px)', 'Height (px)')}
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={600}
                          dir="ltr"
                          value={adForm.detailBannerHeight}
                          onChange={(e) =>
                            setAdForm((prev) => ({
                              ...prev,
                              detailBannerHeight: Math.min(600, Math.max(0, Number(e.target.value) || 0)),
                            }))
                          }
                          className="w-full min-h-[40px] px-3 rounded-xl bg-[#101218] border border-zinc-800 focus:border-blue-500 focus:outline-none text-xs font-mono-num text-zinc-100"
                        />
                      </div>
                    </div>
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
                        : tr('حفظ وتحديث إعدادات الإعلانات', 'Save & Update Ad Settings')}
                    </span>
                  </button>
                </form>
              </div>

              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-zinc-400 px-1">
                    {tr(
                      'معاينة بانر Adsterra (يظهر فوق التقييمات في معلومات العمل فقط):',
                      'Adsterra Banner Preview (appears above ratings in series details only):'
                    )}
                  </div>
                  <AdsterraBannerSlot adSettings={adForm} contextKey="admin-preview" previewMode />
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
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
