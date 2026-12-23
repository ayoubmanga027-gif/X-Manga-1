import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Award,
  Bell,
  Bookmark,
  BookOpen,
  BookmarkX,
  Clock,
  FileText,
  LogOut,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import { AdButtonsBar } from './components/AdButtonsBar';
import { AdminDashboard } from './components/AdminDashboard';
import { ChapterReader } from './components/ChapterReader';
import { GoogleIcon } from './components/GoogleIcon';
import { MangaCard } from './components/MangaCard';
import { MangaDetailView } from './components/MangaDetailView';
import { MobileBottomNav } from './components/MobileBottomNav';
import { ActiveTab, Navbar } from './components/Navbar';
import { NotificationsModal } from './components/NotificationsModal';
import { AppEntrySplash } from './components/AppEntrySplash';
import { AppUpdateManager } from './components/AppUpdateManager';
import { OfflineIndicator } from './components/OfflineIndicator';
import { SafeImage } from './components/SafeImage';
import { SideControlDrawer } from './components/SideControlDrawer';
import { TermsView } from './components/TermsView';
import {
  BUNDLED_ARTWORK,
  DEFAULT_AD_SETTINGS,
  DEFAULT_BUTTON_SETTINGS,
} from './data/seedCatalog';
import {
  auth,
  db,
  googleProvider,
  isOfflineOrNetworkError,
  OperationType,
  reportFirestoreError,
} from './firebase';
import { localizeChapter, localizeManga } from './i18n/catalogTranslations';
import { useI18n } from './i18n/I18nContext';
import {
  AdSettings,
  ButtonSettings,
  ChapterItem,
  MangaItem,
  ReactionType,
  UserNotification,
  UserProfile,
} from './types';
import {
  deleteNotificationDoc,
  fetchAllMangas,
  fetchGlobalSettings,
  fetchLatestChaptersAndCounts,
  fetchMangaChapters,
  fetchRealRatingsSummaryMap,
  fetchUserBookmarks,
  fetchUserInteractionsForMangas,
  LatestChapterEntry,
  markAllNotificationsRead,
  markNotificationRead,
  rateMangaTransaction,
  RateMangaOutcome,
  reactToManga,
  recordChapterView,
  subscribeAllMangas,
  subscribeGlobalSettings,
  subscribeMangaChapters,
  subscribeUserNotifications,
  toggleBookmarkDoc,
  toMillis,
} from './services/database';
import { normalizeUserProfile } from './utils/normalize';
import {
  clearAllReadingHistory,
  getSortedReadingHistory,
  loadReadingHistory,
  ReadingHistoryEntry,
  ReadingHistoryMap,
  removeHistoryEntry,
  upsertReadingProgress,
} from './utils/readingHistory';
import {
  isLowDataOrOffline,
  loadCatalogSnapshot,
  saveCatalogSnapshot,
} from './utils/offlineChapterCache';
import { isChapterUploadBusy } from './utils/networkHealth';
import {
  ADMIN_ROOT_EMAIL,
  BLUEPRINT_LIMITS,
  clampText,
  isOptionalSafeExternalUrl,
} from './utils/security';

const CACHED_USER_PROFILE_KEY = 'xmanga_cached_user_profile_v1';

function loadCachedUserProfile(): UserProfile | null {
  try {
    const raw = localStorage.getItem(CACHED_USER_PROFILE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UserProfile>;
    if (!parsed || typeof parsed.uid !== 'string' || !parsed.uid) return null;
    return {
      uid: parsed.uid,
      displayName: typeof parsed.displayName === 'string' && parsed.displayName ? parsed.displayName : 'قارئ',
      email: typeof parsed.email === 'string' ? parsed.email : '',
      photoUrl: typeof parsed.photoUrl === 'string' ? parsed.photoUrl : '',
      role: parsed.role === 'admin' || parsed.role === 'moderator' ? parsed.role : 'reader',
      status: parsed.status === 'banned' ? 'banned' : 'active',
    };
  } catch {
    return null;
  }
}

function saveCachedUserProfile(profile: UserProfile | null): void {
  try {
    if (!profile) {
      localStorage.removeItem(CACHED_USER_PROFILE_KEY);
      return;
    }
    localStorage.setItem(
      CACHED_USER_PROFILE_KEY,
      JSON.stringify({
        uid: profile.uid,
        displayName: profile.displayName,
        email: profile.email,
        photoUrl: profile.photoUrl,
        role: profile.role,
        status: profile.status,
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

export default function App() {
  const { lang, isArabic, t, preferences, translateGenre } = useI18n();
  const catalogGridClass =
    preferences.layerScale === 'small'
      ? 'grid grid-cols-1 min-[520px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6 gap-4'
      : preferences.layerScale === 'large'
      ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 sm:gap-7'
      : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6';
  const historyGridClass =
    preferences.layerScale === 'small'
      ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3'
      : preferences.layerScale === 'large'
      ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5'
      : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4';
  const langRef = useRef(lang);
  langRef.current = lang;
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(() => loadCachedUserProfile());
  const [authLoading, setAuthLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [sideDrawerOpen, setSideDrawerOpen] = useState(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    try {
      const saved = window.sessionStorage.getItem('xmanga_active_tab');
      if (
        saved === 'admin' ||
        saved === 'home' ||
        saved === 'library' ||
        saved === 'topRated' ||
        saved === 'bookmarks' ||
        saved === 'account' ||
        saved === 'terms'
      ) {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'home';
  });
  const [mangas, setMangas] = useState<MangaItem[]>([]);
  const [mangasLoading, setMangasLoading] = useState(true);
  const [isSeedPreview, setIsSeedPreview] = useState(false);
  const [catalogOfflineEmpty, setCatalogOfflineEmpty] = useState(false);
  const [adSettings, setAdSettings] = useState<AdSettings>(DEFAULT_AD_SETTINGS);
  const [buttonSettings, setButtonSettings] = useState<ButtonSettings>(DEFAULT_BUTTON_SETTINGS);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGenre, setSelectedGenre] = useState<string>('الكل');

  const [selectedManga, setSelectedManga] = useState<MangaItem | null>(null);
  const [focusComments, setFocusComments] = useState(false);
  const [readingState, setReadingState] = useState<{
    manga: MangaItem;
    chapter: ChapterItem;
    allChapters: ChapterItem[];
  } | null>(null);

  const [userReactions, setUserReactions] = useState<Record<string, ReactionType>>({});
  const [userRatings, setUserRatings] = useState<Record<string, number>>({});
  const [bookmarkedIds, setBookmarkedIds] = useState<Record<string, boolean>>({});
  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [readingHistory, setReadingHistory] = useState<ReadingHistoryMap>(() =>
    loadReadingHistory()
  );
  const [latestChapters, setLatestChapters] = useState<LatestChapterEntry[]>([]);
  const [serverCatalogSig, setServerCatalogSig] = useState('');
  const viewedChaptersRef = useRef<Set<string>>(new Set());

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  // Owner dashboard (full access) + active Moderator panel (publish manga & ban readers only)
  const isAdmin = useMemo(() => {
    if (!firebaseUser || !firebaseUser.emailVerified || !firebaseUser.email) return false;
    return firebaseUser.email.toLowerCase() === ADMIN_ROOT_EMAIL.toLowerCase();
  }, [firebaseUser]);

  const isModerator = useMemo(() => {
    if (isAdmin) return false;
    if (!firebaseUser || !firebaseUser.emailVerified || !userProfile) return false;
    return userProfile.role === 'moderator' && userProfile.status === 'active';
  }, [isAdmin, firebaseUser, userProfile]);

  const canAccessPanel = isAdmin || isModerator;

  useEffect(() => {
    try {
      window.sessionStorage.setItem('xmanga_active_tab', activeTab);
    } catch {
      // ignore storage errors
    }
  }, [activeTab]);

  useEffect(() => {
    if (authReady && activeTab === 'admin' && !canAccessPanel) {
      setActiveTab('home');
    }
  }, [authReady, activeTab, canAccessPanel]);

  // Complete Google Sign-In redirect flow if popup fell back to redirect
  useEffect(() => {
    void getRedirectResult(auth)
      .then((res) => {
        if (res?.user) {
          showToast(
            langRef.current === 'ar'
              ? 'تم تسجيل الدخول بحساب Google بنجاح.'
              : 'Signed in with Google.'
          );
        }
      })
      .catch((err: unknown) => {
        console.error('Google redirect result error:', err);
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : '';
        if (code === 'auth/unauthorized-domain') {
          showToast(
            langRef.current === 'ar'
              ? 'أضف localhost إلى النطاقات المصرح بها في Firebase Authentication.'
              : 'Add localhost to authorized domains in Firebase Authentication.'
          );
        }
      });
  }, [showToast]);

  // 1. Auth readiness gate & profile synchronization
  const prevAuthUidRef = useRef<string | null>(null);
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      const nextUid = user?.uid ?? null;
      if (prevAuthUidRef.current !== nextUid) {
        prevAuthUidRef.current = nextUid;
        setBookmarkedIds({});
        setUserReactions({});
        setUserRatings({});
        setNotifications([]);
      }
      setFirebaseUser(user);
      if (!user) {
        setUserProfile(null);
        saveCachedUserProfile(null);
        setAuthReady(true);
        return;
      }

      const userPath = `users/${user.uid}`;
      const isRootAdmin =
        Boolean(user.emailVerified) &&
        (user.email || '').trim().toLowerCase() === ADMIN_ROOT_EMAIL.toLowerCase();
      const safePhoto = isOptionalSafeExternalUrl(user.photoURL || '')
        ? user.photoURL || ''
        : '';
      const fallbackProfile: UserProfile = {
        uid: user.uid,
        displayName:
          clampText(
            user.displayName || user.email?.split('@')[0] || 'قارئ',
            BLUEPRINT_LIMITS.displayNameMax
          ) || 'قارئ',
        email: user.email || '',
        photoUrl: safePhoto,
        role: isRootAdmin ? 'admin' : 'reader',
        status: 'active',
      };

      try {
        const userRef = doc(db, 'users', user.uid);
        const snap = await getDoc(userRef);

        if (snap.exists()) {
          const normalized = normalizeUserProfile(
            user.uid,
            snap.data() as Record<string, unknown>
          );
          if (!isRootAdmin && normalized.role === 'admin') {
            normalized.role = 'reader';
          }
          if (isRootAdmin && (normalized.role !== 'admin' || normalized.status !== 'active')) {
            try {
              await updateDoc(userRef, {
                role: 'admin',
                status: 'active',
                updatedAt: serverTimestamp(),
              });
              normalized.role = 'admin';
              normalized.status = 'active';
            } catch {
              normalized.role = 'admin';
              normalized.status = 'active';
            }
          }
          setUserProfile(normalized);
          saveCachedUserProfile(normalized);
        } else {
          if (user.emailVerified) {
            await setDoc(userRef, {
              ...fallbackProfile,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          setUserProfile(fallbackProfile);
          saveCachedUserProfile(fallbackProfile);
        }
      } catch (err) {
        setUserProfile(fallbackProfile);
        saveCachedUserProfile(fallbackProfile);
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (!msg.includes('offline') && !msg.includes('unavailable')) {
          const readable = reportFirestoreError(err, OperationType.WRITE, userPath, langRef.current);
          showToast(readable);
        }
      } finally {
        setAuthReady(true);
      }
    });
    return unsubscribe;
  }, [showToast]);

  // Caches of authoritative totals computed directly from /ratings and /chapters
  // so stale parent counters never overwrite the true counts across devices/accounts.
  const realRatingsRef = useRef<Record<string, { sum: number; count: number }>>({});
  const exactChapterCountsRef = useRef<Record<string, number>>({});

  const applyRealRatings = useCallback((items: MangaItem[]): MangaItem[] => {
    const ratingMap = realRatingsRef.current;
    const chapterMap = exactChapterCountsRef.current;
    return items.map((m) => {
      const real = ratingMap[m.id];
      const realChCount = chapterMap[m.id];
      const nextSum =
        real && (real.count > 0 || (m.ratingCount || 0) === 0) ? real.sum : m.ratingSum;
      const nextCount =
        real && (real.count > 0 || (m.ratingCount || 0) === 0) ? real.count : m.ratingCount;
      const nextChapters = typeof realChCount === 'number' ? realChCount : m.chaptersCount;
      if (nextSum === m.ratingSum && nextCount === m.ratingCount && nextChapters === m.chaptersCount) {
        return m;
      }
      return { ...m, ratingSum: nextSum, ratingCount: nextCount, chaptersCount: nextChapters };
    });
  }, []);

  const handleChaptersCountSynced = useCallback((mangaId: string, count: number) => {
    if (exactChapterCountsRef.current[mangaId] === count) return;
    exactChapterCountsRef.current = {
      ...exactChapterCountsRef.current,
      [mangaId]: count,
    };
    setMangas((curr) =>
      curr.map((m) =>
        m.id === mangaId && m.chaptersCount !== count ? { ...m, chaptersCount: count } : m
      )
    );
    setSelectedManga((curr) =>
      curr && curr.id === mangaId && curr.chaptersCount !== count
        ? { ...curr, chaptersCount: count }
        : curr
    );
  }, []);

  const handleRatingStatsSynced = useCallback(
    (mangaId: string, totalSum: number, totalCount: number) => {
      const prev = realRatingsRef.current[mangaId];
      if (prev && prev.sum === totalSum && prev.count === totalCount) return;
      realRatingsRef.current = {
        ...realRatingsRef.current,
        [mangaId]: { sum: totalSum, count: totalCount },
      };
      setMangas((curr) =>
        curr.map((m) =>
          m.id === mangaId && (m.ratingSum !== totalSum || m.ratingCount !== totalCount)
            ? { ...m, ratingSum: totalSum, ratingCount: totalCount }
            : m
        )
      );
      setSelectedManga((curr) =>
        curr && curr.id === mangaId && (curr.ratingSum !== totalSum || curr.ratingCount !== totalCount)
          ? { ...curr, ratingSum: totalSum, ratingCount: totalCount }
          : curr
      );
    },
    []
  );

  // Hydrate Home catalog instantaneously from IndexedDB snapshot (0ms on *6 / 0 balance / offline)
  useEffect(() => {
    let active = true;
    void loadCatalogSnapshot()
      .then((snapshot) => {
        if (!active || !snapshot || snapshot.length === 0) return;
        setMangas((curr) => (curr.length === 0 ? snapshot : curr));
        setCatalogOfflineEmpty(false);
        setMangasLoading(false);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // 2. Load manga catalog & global settings (ads + buttons) via organized DB layer
  const fetchMangas = useCallback(async () => {
    setMangasLoading((prev) => (prev ? prev : false));
    try {
      const { mangas: loaded, fromCache } = await fetchAllMangas(100);
      if (loaded.length > 0) {
        setIsSeedPreview(false);
        setCatalogOfflineEmpty(false);
        setServerCatalogSig(
          loaded.map((m) => `${m.id}:${m.chaptersCount || 0}:${toMillis(m.updatedAt)}`).join('|')
        );
        const merged = applyRealRatings(loaded);
        setMangas(merged);
        void saveCatalogSnapshot(merged);
        return;
      }

      const cachedSnapshot = await loadCatalogSnapshot().catch(() => null);
      if (cachedSnapshot && cachedSnapshot.length > 0) {
        const mergedSnapshot = applyRealRatings(cachedSnapshot);
        setMangas((prev) => (prev.length > 0 ? prev : mergedSnapshot));
        setIsSeedPreview(false);
        setCatalogOfflineEmpty(false);
        return;
      }

      if (!fromCache) {
        setIsSeedPreview(true);
        setCatalogOfflineEmpty(false);
        setServerCatalogSig('');
        setMangas([]);
      } else {
        setMangas((prev) => {
          if (prev.length === 0) {
            setCatalogOfflineEmpty(true);
          }
          return prev;
        });
      }
    } catch (err) {
      const cachedSnapshot = await loadCatalogSnapshot().catch(() => null);
      if (cachedSnapshot && cachedSnapshot.length > 0) {
        const mergedSnapshot = applyRealRatings(cachedSnapshot);
        setMangas((prev) => (prev.length > 0 ? prev : mergedSnapshot));
        setCatalogOfflineEmpty(false);
        setIsSeedPreview(false);
      } else {
        setMangas((prev) => {
          if (prev.length === 0) {
            setCatalogOfflineEmpty(true);
          }
          return prev;
        });
      }
      if (!isOfflineOrNetworkError(err)) {
        const readable = reportFirestoreError(err, OperationType.LIST, 'mangas', langRef.current);
        showToast(readable);
      }
    } finally {
      setMangasLoading(false);
    }
  }, [applyRealRatings, showToast]);

  useEffect(() => {
    async function loadSettings() {
      try {
        const { adSettings: ads, buttonSettings: btns } = await fetchGlobalSettings();
        if (ads) setAdSettings(ads);
        if (btns) setButtonSettings(btns);
      } catch (err) {
        if (!isOfflineOrNetworkError(err)) {
          reportFirestoreError(err, OperationType.GET, 'settings', langRef.current);
        }
      }
    }

    // Real-time listeners keep Home, Search, Detail, Reader & Dashboard instantly in sync with Firebase.
    const unsubMangas = subscribeAllMangas(
      100,
      (liveItems, meta) => {
        if (liveItems.length > 0) {
          setIsSeedPreview(false);
          setCatalogOfflineEmpty(false);
          setServerCatalogSig(
            liveItems
              .map((m) => `${m.id}:${m.chaptersCount || 0}:${toMillis(m.updatedAt)}`)
              .join('|')
          );
          const merged = applyRealRatings(liveItems);
          setMangas(merged);
          setMangasLoading(false);
          void saveCatalogSnapshot(merged);
        } else if (meta.fromCache) {
          // Weak/offline initial cache snapshot is empty: preserve real IndexedDB cache or show retry state instead of old demo series
          void loadCatalogSnapshot()
            .then((cachedSnapshot) => {
              if (cachedSnapshot && cachedSnapshot.length > 0) {
                const mergedSnapshot = applyRealRatings(cachedSnapshot);
                setMangas((prev) => (prev.length > 0 ? prev : mergedSnapshot));
                setCatalogOfflineEmpty(false);
                setIsSeedPreview(false);
              } else {
                setMangas((prev) => {
                  if (prev.length === 0) {
                    setCatalogOfflineEmpty(true);
                  }
                  return prev;
                });
              }
            })
            .catch(() => {
              setMangas((prev) => {
                if (prev.length === 0) {
                  setCatalogOfflineEmpty(true);
                }
                return prev;
              });
            })
            .finally(() => {
              setMangasLoading(false);
            });
        } else {
          setIsSeedPreview(true);
          setCatalogOfflineEmpty(false);
          setServerCatalogSig('');
          setMangas([]);
          setMangasLoading(false);
        }
      },
      (err) => {
        // Fallback to one-shot fetch (handles offline cache seamlessly)
        void fetchMangas();
        if (!isOfflineOrNetworkError(err)) {
          reportFirestoreError(err, OperationType.LIST, 'mangas', langRef.current);
        }
      }
    );

    const unsubSettings = subscribeGlobalSettings(
      (ads) => setAdSettings(ads),
      (btns) => setButtonSettings(btns),
      (err) => {
        if (!isOfflineOrNetworkError(err)) {
          reportFirestoreError(err, OperationType.GET, 'settings', langRef.current);
        }
      }
    );

    let lastReconnectSync = 0;
    const handleOnline = () => {
      if (isChapterUploadBusy()) return;
      const now = Date.now();
      if (now - lastReconnectSync < 5000) return;
      lastReconnectSync = now;
      void fetchMangas();
      void loadSettings();
    };
    window.addEventListener('online', handleOnline);
    return () => {
      unsubMangas();
      unsubSettings();
      window.removeEventListener('online', handleOnline);
    };
  }, [fetchMangas, applyRealRatings]);

  // 3. Load signed-in user's bookmarks, reactions, and 5-star ratings
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    const uid = firebaseUser.uid;

    async function loadUserBookmarks() {
      try {
        const bmMap = await fetchUserBookmarks(uid);
        setBookmarkedIds(bmMap);
      } catch (err) {
        if (!isOfflineOrNetworkError(err)) {
          reportFirestoreError(err, OperationType.LIST, `users/${uid}/bookmarks`, langRef.current);
        }
      }
    }
    void loadUserBookmarks();
  }, [authReady, firebaseUser]);

  // 3B. Real-time user notifications & admin warnings listener
  useEffect(() => {
    if (!authReady || !firebaseUser) {
      setNotifications([]);
      return;
    }
    const uid = firebaseUser.uid;
    return subscribeUserNotifications(
      uid,
      50,
      (sorted) => setNotifications(sorted),
      (err) => {
        if (!isOfflineOrNetworkError(err)) {
          reportFirestoreError(err, OperationType.LIST, `users/${uid}/notifications`, langRef.current);
        }
      }
    );
  }, [authReady, firebaseUser]);

  const mangaIdsKey = useMemo(() => mangas.map((m) => m.id).join(','), [mangas]);

  useEffect(() => {
    if (!authReady || !firebaseUser || isSeedPreview || mangas.length === 0) return;
    const uid = firebaseUser.uid;
    const ids = mangas.map((m) => m.id);
    let active = true;

    async function loadUserInteractions() {
      const { reactions, ratings } = await fetchUserInteractionsForMangas(uid, ids);
      if (active) {
        setUserReactions(reactions);
        setUserRatings(ratings);
      }
    }
    const timer = window.setTimeout(() => {
      if (active && !isChapterUploadBusy()) {
        void loadUserInteractions();
      }
    }, 1800);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, firebaseUser, isSeedPreview, mangaIdsKey]);

  // 3C. Reconcile real rating sums & counts across catalog cards and Top Rated
  useEffect(() => {
    if (isSeedPreview || mangas.length === 0) return;
    let active = true;
    const snapshotMangas = mangas;

    async function syncRealCatalogRatings() {
      if (isChapterUploadBusy()) return;
      const map = await fetchRealRatingsSummaryMap(snapshotMangas, 40);
      if (!active || Object.keys(map).length === 0) return;
      realRatingsRef.current = { ...realRatingsRef.current, ...map };
      setMangas((curr) =>
        curr.map((m) => {
          const real = map[m.id];
          if (!real) return m;
          if (real.count === 0 && (m.ratingCount || 0) === 0) return m;
          if (real.count === m.ratingCount && real.sum === m.ratingSum) return m;
          return { ...m, ratingSum: real.sum, ratingCount: real.count };
        })
      );
    }

    const timer = window.setTimeout(() => {
      if (active && !isChapterUploadBusy()) {
        void syncRealCatalogRatings();
      }
    }, 2400);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSeedPreview, mangaIdsKey]);

  // 3D. Automatically discover newly published chapters & sync exact chapter counts.
  // Keyed strictly on serverCatalogSig so local exact-count patches never trigger a double fetch loop.
  useEffect(() => {
    if (isSeedPreview || mangas.length === 0) {
      setLatestChapters([]);
      return;
    }

    let active = true;
    const snapshotMangas = mangas;
    let lastResumeSyncTs = 0;

    const loadLatest = async (preferServer: boolean) => {
      try {
        const { latestChapters: latest, exactCounts } = await fetchLatestChaptersAndCounts(
          snapshotMangas,
          { maxSeries: 30, maxLatest: 8, preferServer }
        );
        if (!active) return;
        setLatestChapters(latest);
        if (Object.keys(exactCounts).length > 0) {
          exactChapterCountsRef.current = {
            ...exactChapterCountsRef.current,
            ...exactCounts,
          };
          setMangas((curr) =>
            curr.map((m) => {
              const realCh = exactCounts[m.id];
              if (typeof realCh !== 'number' || realCh === m.chaptersCount) return m;
              return { ...m, chaptersCount: realCh };
            })
          );
        }
      } catch {
        // Keep current feed silently on transient network error
      }
    };

    const initialTimer = window.setTimeout(() => {
      if (active && !isChapterUploadBusy()) {
        void loadLatest(false);
      }
    }, 1200);

    const handleResumeSync = () => {
      if (document.visibilityState === 'hidden' || isChapterUploadBusy()) return;
      const now = Date.now();
      if (now - lastResumeSyncTs < 5000) return;
      lastResumeSyncTs = now;
      void loadLatest(true);
    };
    window.addEventListener('online', handleResumeSync);
    document.addEventListener('visibilitychange', handleResumeSync);

    return () => {
      active = false;
      window.clearTimeout(initialTimer);
      window.removeEventListener('online', handleResumeSync);
      document.removeEventListener('visibilitychange', handleResumeSync);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSeedPreview, serverCatalogSig]);

  // 3E. Real-time chapter list inside ChapterReader so newly published chapters appear live
  const activeReadingMangaId = readingState?.manga.id ?? null;
  useEffect(() => {
    if (!activeReadingMangaId || isSeedPreview) return;
    let active = true;

    const unsub = subscribeMangaChapters(
      activeReadingMangaId,
      200,
      (liveChapters) => {
        if (!active) return;
        handleChaptersCountSynced(activeReadingMangaId, liveChapters.length);
        setReadingState((prev) => {
          if (!prev || prev.manga.id !== activeReadingMangaId) return prev;
          const updatedActive =
            liveChapters.find((c) => c.id === prev.chapter.id) || prev.chapter;
          return {
            ...prev,
            chapter: updatedActive,
            allChapters: liveChapters,
          };
        });
      },
      () => {
        // Keep existing chapter state silently on transient error
      }
    );

    return () => {
      active = false;
      unsub();
    };
  }, [activeReadingMangaId, isSeedPreview, handleChaptersCountSynced]);

  const handleSignIn = async () => {
    setAuthLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
      showToast(isArabic ? 'تم تسجيل الدخول بحساب Google بنجاح.' : 'Signed in with Google.');
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (
        (code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment') &&
        typeof window !== 'undefined' &&
        window.self === window.top
      ) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          console.error('Google redirect fallback failed:', redirectErr);
        }
      }
      console.error('Sign-in failed:', err);
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        showToast(isArabic ? 'تم إغلاق نافذة تسجيل الدخول.' : 'Sign-in popup was closed.');
      } else if (code === 'auth/popup-blocked') {
        showToast(
          isArabic
            ? 'المتصفح منع النافذة المنبثقة. الرجاء السماح بالنوافذ المنبثقة للموقع والمحاولة مجدداً.'
            : 'Popup was blocked by your browser. Please allow popups for this site and try again.'
        );
      } else if (code === 'auth/user-disabled') {
        showToast(
          isArabic
            ? 'تم تعطيل هذا الحساب في إعدادات المصادقة.'
            : 'This account has been disabled.'
        );
      } else if (code === 'auth/unauthorized-domain') {
        showToast(
          isArabic
            ? 'نطاق الموقع غير مضاف في إعدادات المصادقة المسموح بها بـ Firebase.'
            : 'Domain is not authorized in Firebase Authentication settings.'
        );
      } else if (code === 'auth/network-request-failed') {
        showToast(
          isArabic
            ? 'فشل الاتصال بالشبكة أثناء تسجيل الدخول بجوجل.'
            : 'Network error during Google sign-in.'
        );
      } else {
        showToast(
          isArabic
            ? 'تعذر إكمال تسجيل الدخول بحساب Google. يرجى المحاولة مجدداً.'
            : 'Could not complete Google sign-in. Please try again.'
        );
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    setAuthLoading(true);
    try {
      await signOut(auth);
      if (activeTab === 'admin') setActiveTab('home');
      showToast(isArabic ? 'تم تسجيل الخروج.' : 'Signed out.');
    } catch (err) {
      console.error('Sign-out failed:', err);
      showToast(isArabic ? 'تعذر تسجيل الخروج حالياً.' : 'Could not sign out right now.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleReact = async (manga: MangaItem, reaction: ReactionType) => {
    if (!authReady) {
      showToast(
        isArabic ? 'جاري التحقق من حسابك...' : 'Verifying your account...'
      );
      return;
    }
    if (!firebaseUser || !userProfile) {
      showToast(
        isArabic
          ? 'سجّل الدخول بحساب Google للتفاعل مع الأعمال.'
          : 'Sign in with Google to react to series.'
      );
      return;
    }
    if (userProfile.status === 'banned') {
      showToast(
        isArabic ? 'حسابك محظور حالياً من التفاعل.' : 'Your account is currently restricted.'
      );
      return;
    }
    if (isSeedPreview) {
      showToast(
        isArabic
          ? 'هذه معاينة أولية؛ يجب تهيئة المكتبة من لوحة التحكم أولاً.'
          : 'Seed preview active; publish the initial catalog from the Owner Dashboard first.'
      );
      return;
    }

    const uid = firebaseUser.uid;
    const current = userReactions[manga.id] || null;

    try {
      const { nextReaction, likesDelta } = await reactToManga(manga, reaction, current, uid);
      setUserReactions((prev) => {
        const next = { ...prev };
        if (nextReaction) next[manga.id] = nextReaction;
        else delete next[manga.id];
        return next;
      });
      if (likesDelta !== 0) {
        setMangas((prev) =>
          prev.map((m) =>
            m.id === manga.id ? { ...m, likesCount: Math.max(0, m.likesCount + likesDelta) } : m
          )
        );
      }
    } catch (err) {
      const readable = reportFirestoreError(
        err,
        OperationType.WRITE,
        `mangas/${manga.id}/likes/${uid}`,
        lang
      );
      showToast(readable);
    }
  };

  const handleRate = async (manga: MangaItem, stars: number): Promise<RateMangaOutcome | null> => {
    if (!authReady) {
      showToast(
        isArabic ? 'جاري التحقق من حسابك...' : 'Verifying your account...'
      );
      return null;
    }
    if (!firebaseUser) {
      showToast(
        isArabic
          ? 'سجّل الدخول بحساب Google لتقييم المانغا.'
          : 'Sign in with Google to rate this manga.'
      );
      await handleSignIn();
      if (auth.currentUser) {
        showToast(
          isArabic
            ? 'تم تسجيل الدخول! اضغط الآن على النجمة لحفظ تقييمك.'
            : 'Signed in! Tap the star again to save your rating.'
        );
      }
      return null;
    }
    if (userProfile?.status === 'banned') {
      showToast(
        isArabic ? 'حسابك محظور حالياً من التقييم.' : 'Your account is restricted from rating.'
      );
      return null;
    }
    if (!manga.allowRatings) {
      showToast(isArabic ? 'التقييم معطل لهذا العمل.' : 'Ratings are disabled for this series.');
      return null;
    }
    if (isSeedPreview) {
      showToast(
        isArabic
          ? 'هذه معاينة أولية؛ يجب تهيئة المكتبة من لوحة التحكم أولاً.'
          : 'Seed preview active; publish the initial catalog from the Owner Dashboard first.'
      );
      return null;
    }

    const uid = firebaseUser.uid;
    try {
      const outcome = await rateMangaTransaction(manga.id, stars, uid);

      setUserRatings((p) => ({ ...p, [manga.id]: outcome.newStars }));
      realRatingsRef.current = {
        ...realRatingsRef.current,
        [manga.id]: { sum: outcome.nextSum, count: outcome.nextCount },
      };
      setMangas((prev) =>
        prev.map((m) =>
          m.id === manga.id
            ? { ...m, ratingSum: outcome.nextSum, ratingCount: outcome.nextCount }
            : m
        )
      );
      setSelectedManga((prev) =>
        prev && prev.id === manga.id
          ? { ...prev, ratingSum: outcome.nextSum, ratingCount: outcome.nextCount }
          : prev
      );

      if (outcome.mode === 'created') {
        showToast(
          isArabic
            ? `تم تسجيل تقييمك (${outcome.newStars} نجوم) بنجاح.`
            : `Your ${outcome.newStars}-star rating has been saved.`
        );
      } else if (outcome.mode === 'updated') {
        showToast(
          isArabic
            ? `تم تحديث تقييمك إلى ${outcome.newStars} نجوم.`
            : `Updated your rating to ${outcome.newStars} stars.`
        );
      } else {
        showToast(
          isArabic
            ? `تقييمك الحالي هو ${outcome.newStars} نجوم.`
            : `Your rating is ${outcome.newStars} stars.`
        );
      }
      return outcome;
    } catch (err) {
      if (err instanceof Error && err.message === 'ratings-disabled') {
        showToast(isArabic ? 'التقييم معطل لهذا العمل.' : 'Ratings are disabled for this series.');
        return null;
      }
      const readable = reportFirestoreError(
        err,
        OperationType.WRITE,
        `mangas/${manga.id}/ratings/${uid}`,
        lang
      );
      showToast(readable);
      return null;
    }
  };

  const handleToggleBookmark = async (manga: MangaItem) => {
    if (!authReady) {
      showToast(
        isArabic ? 'جاري التحقق من حسابك...' : 'Verifying your account...'
      );
      return;
    }
    if (!firebaseUser || !userProfile) {
      showToast(
        isArabic
          ? 'سجّل الدخول بحساب Google لحفظ المانغا في المفضلة.'
          : 'Sign in with Google to save favorites.'
      );
      return;
    }
    if (userProfile.status === 'banned') {
      showToast(
        isArabic ? 'حسابك محظور حالياً من الحفظ.' : 'Your account is restricted from saving.'
      );
      return;
    }
    if (isSeedPreview) {
      showToast(
        isArabic
          ? 'هذه معاينة أولية؛ يجب تهيئة المكتبة من لوحة التحكم أولاً.'
          : 'Seed preview active; publish the initial catalog from the Owner Dashboard first.'
      );
      return;
    }

    const uid = firebaseUser.uid;
    const alreadySaved = Boolean(bookmarkedIds[manga.id]);

    try {
      const saved = await toggleBookmarkDoc(manga, alreadySaved, uid);
      setBookmarkedIds((prev) => {
        const next = { ...prev };
        if (saved) next[manga.id] = true;
        else delete next[manga.id];
        return next;
      });
      showToast(
        saved
          ? isArabic
            ? 'تم الحفظ في المفضلة.'
            : 'Saved to bookmarks.'
          : isArabic
          ? 'تمت الإزالة من المفضلة.'
          : 'Removed from bookmarks.'
      );
    } catch (err) {
      const readable = reportFirestoreError(
        err,
        OperationType.WRITE,
        `users/${uid}/bookmarks/${manga.id}`,
        lang
      );
      showToast(readable);
    }
  };

  const handleChapterProgress = useCallback(
    (
      manga: MangaItem,
      chapter: ChapterItem,
      pageIndex: number,
      totalPages: number,
      progressPct: number
    ) => {
      setReadingHistory((prev) =>
        upsertReadingProgress(prev, {
          mangaId: manga.id,
          mangaTitle: manga.title,
          coverUrl: manga.coverUrl,
          chapterId: chapter.id,
          chapterNumber: chapter.number,
          chapterTitle: chapter.title,
          pageIndex,
          totalPages,
          progressPct,
        })
      );
    },
    []
  );

  const handleOpenChapter = async (
    manga: MangaItem,
    chapter: ChapterItem,
    allChapters: ChapterItem[]
  ) => {
    setReadingState({ manga, chapter, allChapters });
    const existing = readingHistory[manga.id];
    const startPage =
      existing && existing.chapterId === chapter.id ? existing.pageIndex : 0;
    const total = Math.max(1, Array.isArray(chapter.pages) ? chapter.pages.length : 1);
    const startPct =
      existing && existing.chapterId === chapter.id
        ? existing.progressPct
        : Math.round((1 / total) * 100);
    setReadingHistory((prev) =>
      upsertReadingProgress(prev, {
        mangaId: manga.id,
        mangaTitle: manga.title,
        coverUrl: manga.coverUrl,
        chapterId: chapter.id,
        chapterNumber: chapter.number,
        chapterTitle: chapter.title,
        pageIndex: startPage,
        totalPages: total,
        progressPct: startPct,
      })
    );

    const viewKey = `${manga.id}:${chapter.id}`;
    if (!isSeedPreview && !viewedChaptersRef.current.has(viewKey)) {
      viewedChaptersRef.current.add(viewKey);
      try {
        const recorded = await recordChapterView(manga.id, chapter.id);
        if (recorded) {
          setMangas((prev) =>
            prev.map((m) => (m.id === manga.id ? { ...m, viewsCount: m.viewsCount + 1 } : m))
          );
          setReadingState((prev) => {
            if (!prev || prev.manga.id !== manga.id) return prev;
            return {
              ...prev,
              manga: { ...prev.manga, viewsCount: prev.manga.viewsCount + 1 },
              chapter:
                prev.chapter.id === chapter.id
                  ? { ...prev.chapter, viewsCount: (prev.chapter.viewsCount || 0) + 1 }
                  : prev.chapter,
              allChapters: prev.allChapters.map((c) =>
                c.id === chapter.id ? { ...c, viewsCount: (c.viewsCount || 0) + 1 } : c
              ),
            };
          });
        } else {
          viewedChaptersRef.current.delete(viewKey);
        }
      } catch (err) {
        if (!isOfflineOrNetworkError(err)) {
          viewedChaptersRef.current.delete(viewKey);
        }
      }
    }
  };

  const handleContinueReading = async (entry: ReadingHistoryEntry) => {
    const manga = mangas.find((m) => m.id === entry.mangaId);
    if (!manga) {
      showToast(isArabic ? 'لم يتم العثور على هذا العمل حالياً.' : 'Series not found.');
      return;
    }

    try {
      const chs = await fetchMangaChapters(manga.id, 200, !isLowDataOrOffline());
      handleChaptersCountSynced(manga.id, chs.length);
      const target = chs.find((c) => c.id === entry.chapterId) || chs[0];
      if (target) {
        void handleOpenChapter(manga, target, chs);
      } else {
        setSelectedManga(manga);
      }
    } catch (err) {
      const readable = reportFirestoreError(err, OperationType.LIST, `mangas/${manga.id}/chapters`, lang);
      showToast(readable);
    }
  };

  const handleOpenLatestChapter = async (item: LatestChapterEntry) => {
    const sourceManga = mangas.find((m) => m.id === item.mangaId);
    if (!sourceManga) return;
    try {
      const chs = await fetchMangaChapters(sourceManga.id, 200, !isLowDataOrOffline());
      handleChaptersCountSynced(sourceManga.id, chs.length);
      const liveCh = chs.find((c) => c.id === item.chapter.id) || item.chapter;
      void handleOpenChapter(sourceManga, liveCh, chs.length > 0 ? chs : [item.chapter]);
    } catch {
      void handleOpenChapter(sourceManga, item.chapter, [item.chapter]);
    }
  };

  const handleReadFirstChapter = async (manga: MangaItem) => {
    const entry = readingHistory[manga.id];
    if (entry) {
      await handleContinueReading(entry);
      return;
    }

    try {
      const chs = await fetchMangaChapters(manga.id, 200, !isLowDataOrOffline());
      handleChaptersCountSynced(manga.id, chs.length);
      if (chs.length > 0) {
        void handleOpenChapter(manga, chs[0], chs);
      } else {
        setSelectedManga(manga);
        setFocusComments(false);
      }
    } catch (err) {
      const readable = reportFirestoreError(err, OperationType.LIST, `mangas/${manga.id}/chapters`, lang);
      showToast(readable);
    }
  };

  const genres = useMemo(() => {
    const set = new Set<string>(['الكل']);
    mangas.forEach((m) => {
      if (m.genre) set.add(m.genre);
    });
    return Array.from(set);
  }, [mangas]);

  const filteredMangas = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mangas.filter((m) => {
      const matchGenre = selectedGenre === 'الكل' || m.genre === selectedGenre;
      const matchQuery =
        !q ||
        m.title.toLowerCase().includes(q) ||
        m.author.toLowerCase().includes(q) ||
        m.genre.toLowerCase().includes(q) ||
        (m.tags || []).some((t) => t.toLowerCase().includes(q));
      return matchGenre && matchQuery;
    });
  }, [mangas, searchQuery, selectedGenre]);

  const topRatedMangas = useMemo(() => {
    return [...mangas].sort((a, b) => {
      const avgA = a.ratingCount > 0 ? a.ratingSum / a.ratingCount : 0;
      const avgB = b.ratingCount > 0 ? b.ratingSum / b.ratingCount : 0;
      if (avgB !== avgA) return avgB - avgA;
      return (b.ratingCount || 0) - (a.ratingCount || 0);
    });
  }, [mangas]);

  const bookmarkedMangas = useMemo(
    () => mangas.filter((m) => bookmarkedIds[m.id]),
    [mangas, bookmarkedIds]
  );

  const featuredManga = useMemo(
    () => mangas.find((m) => m.featured) || mangas[0] || null,
    [mangas]
  );

  const displayFeaturedManga = useMemo(
    () => (featuredManga ? localizeManga(featuredManga, lang) : null),
    [featuredManga, lang]
  );

  const activeSelectedManga = useMemo(
    () =>
      selectedManga
        ? mangas.find((m) => m.id === selectedManga.id) || selectedManga
        : null,
    [selectedManga, mangas]
  );

  const liveReadingManga = useMemo(
    () =>
      readingState
        ? mangas.find((m) => m.id === readingState.manga.id) || readingState.manga
        : null,
    [readingState, mangas]
  );

  const continueReadingItems = useMemo(() => {
    return getSortedReadingHistory(readingHistory)
      .filter((entry) => mangas.some((m) => m.id === entry.mangaId))
      .slice(0, 4);
  }, [readingHistory, mangas]);

  const selectTabAndReset = (tab: ActiveTab) => {
    setActiveTab(tab);
    setSelectedManga(null);
    setReadingState(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const heroReadLabel =
    !isArabic && buttonSettings.heroReadBtnLabel === 'ابدأ القراءة الآن'
      ? 'Start Reading'
      : buttonSettings.heroReadBtnLabel;
  const heroDetailsLabel =
    !isArabic && buttonSettings.heroDetailsBtnLabel === 'عرض التفاصيل'
      ? 'View Details'
      : buttonSettings.heroDetailsBtnLabel;

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const latestUnreadWarning = useMemo(
    () => notifications.find((n) => !n.read && n.type === 'warning') || null,
    [notifications]
  );

  const handleMarkNotificationRead = async (notifId: string) => {
    if (!firebaseUser) return;
    try {
      await markNotificationRead(firebaseUser.uid, notifId);
    } catch (err) {
      showToast(
        reportFirestoreError(
          err,
          OperationType.UPDATE,
          `users/${firebaseUser.uid}/notifications/${notifId}`,
          lang
        )
      );
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    if (!firebaseUser) return;
    const unreadIds = notifications.filter((n) => !n.read).map((n) => n.id);
    if (unreadIds.length === 0) return;
    try {
      await markAllNotificationsRead(firebaseUser.uid, unreadIds);
    } catch (err) {
      showToast(
        reportFirestoreError(
          err,
          OperationType.UPDATE,
          `users/${firebaseUser.uid}/notifications`,
          lang
        )
      );
    }
  };

  const handleDeleteNotification = async (notifId: string) => {
    if (!firebaseUser) return;
    try {
      await deleteNotificationDoc(firebaseUser.uid, notifId);
    } catch (err) {
      showToast(
        reportFirestoreError(
          err,
          OperationType.DELETE,
          `users/${firebaseUser.uid}/notifications/${notifId}`,
          lang
        )
      );
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#09090B] text-zinc-50 pb-20 md:pb-0">
      <AppEntrySplash ready={mangas.length > 0 || !mangasLoading || authReady} />
      <Navbar
        activeTab={activeTab}
        onSelectTab={selectTabAndReset}
        userProfile={userProfile}
        isAdmin={canAccessPanel}
        authLoading={authLoading}
        onSignIn={handleSignIn}
        onOpenSideDrawer={() => setSideDrawerOpen(true)}
        unreadNotificationsCount={unreadNotificationsCount}
        onOpenNotifications={() => setNotificationsOpen(true)}
      />

      <OfflineIndicator />
      <AppUpdateManager deferAutoReload={Boolean(readingState) || activeTab === 'admin'} />

      {latestUnreadWarning && (
        <div className="bg-blue-950/70 border-b border-blue-500/50 px-4 py-2.5">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-blue-100 font-semibold min-w-0">
              <ShieldAlert className="w-4 h-4 text-blue-400 shrink-0" />
              <span className="truncate">
                {isArabic ? 'إنذار من الإدارة:' : 'Admin Warning:'}{' '}
                <strong className="text-white">{latestUnreadWarning.title}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => setNotificationsOpen(true)}
              className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-[11px] font-bold transition-all cursor-pointer shrink-0"
            >
              {isArabic ? 'عرض التفاصيل' : 'View Warning'}
            </button>
          </div>
        </div>
      )}

      <SideControlDrawer
        open={sideDrawerOpen}
        onClose={() => setSideDrawerOpen(false)}
        activeTab={activeTab}
        onSelectTab={selectTabAndReset}
        userProfile={userProfile}
        isAdmin={canAccessPanel}
        authLoading={authLoading}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
        onNotify={showToast}
      />

      <NotificationsModal
        open={notificationsOpen}
        notifications={notifications}
        onClose={() => setNotificationsOpen(false)}
        onMarkRead={(id) => void handleMarkNotificationRead(id)}
        onMarkAllRead={() => void handleMarkAllNotificationsRead()}
        onDelete={(id) => void handleDeleteNotification(id)}
      />

      {toast && (
        <div
          className={`fixed bottom-20 md:bottom-5 ${
            isArabic ? 'left-5' : 'right-5'
          } z-50 px-4 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-zinc-100 text-xs font-semibold shadow-2xl`}
        >
          {toast}
        </div>
      )}

      <div className="flex-1">
        {readingState ? (
          <ChapterReader
            manga={liveReadingManga || readingState.manga}
            chapter={readingState.chapter}
            allChapters={readingState.allChapters}
            initialPageIndex={
              readingHistory[readingState.manga.id]?.chapterId === readingState.chapter.id
                ? readingHistory[readingState.manga.id].pageIndex
                : 0
            }
            onClose={() => {
              setSelectedManga(liveReadingManga || readingState.manga);
              setReadingState(null);
            }}
            onSelectChapter={(ch) =>
              handleOpenChapter(liveReadingManga || readingState.manga, ch, readingState.allChapters)
            }
            onProgressChange={(ch, pageIdx, total, pct) =>
              handleChapterProgress(liveReadingManga || readingState.manga, ch, pageIdx, total, pct)
            }
          />
        ) : activeSelectedManga ? (
          <MangaDetailView
            manga={activeSelectedManga}
            userProfile={userProfile}
            isAdmin={isAdmin}
            userReaction={userReactions[activeSelectedManga.id] || null}
            userRating={userRatings[activeSelectedManga.id] ?? null}
            isBookmarked={Boolean(bookmarkedIds[activeSelectedManga.id])}
            adSettings={adSettings}
            buttonSettings={buttonSettings}
            focusCommentsInitially={focusComments}
            isSeedPreview={isSeedPreview}
            readingEntry={readingHistory[activeSelectedManga.id] || null}
            onBack={() => {
              setSelectedManga(null);
              setFocusComments(false);
            }}
            onReadChapter={(ch, allCh) => handleOpenChapter(activeSelectedManga, ch, allCh)}
            onReact={handleReact}
            onRate={handleRate}
            onRatingStatsSynced={handleRatingStatsSynced}
            onChaptersCountSynced={handleChaptersCountSynced}
            onToggleBookmark={handleToggleBookmark}
            onSignInPrompt={handleSignIn}
          />
        ) : activeTab === 'admin' && canAccessPanel && userProfile ? (
          <AdminDashboard
            userProfile={userProfile}
            mangas={mangas}
            isSeedPreview={isSeedPreview}
            adSettings={adSettings}
            buttonSettings={buttonSettings}
            onRefreshMangas={fetchMangas}
            onAdSettingsSaved={(next) => setAdSettings(next)}
            onButtonSettingsSaved={(next) => setButtonSettings(next)}
          />
        ) : activeTab === 'terms' ? (
          <TermsView onBack={() => selectTabAndReset('home')} />
        ) : activeTab === 'topRated' ? (
          <section className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-6">
            <div className="border-b border-zinc-800 pb-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Award className="w-6 h-6 text-amber-400" />
                <h1 className="font-display text-2xl font-extrabold text-white">
                  {t.catalog.topRatedTitle}
                </h1>
              </div>
              <span className="font-mono-num text-xs text-zinc-400">
                {topRatedMangas.length} {t.catalog.worksCount}
              </span>
            </div>

            <div className={catalogGridClass}>
              {topRatedMangas.map((m) => (
                <MangaCard
                  key={m.id}
                  manga={m}
                  userReaction={userReactions[m.id] || null}
                  isBookmarked={Boolean(bookmarkedIds[m.id])}
                  buttonSettings={buttonSettings}
                  onOpenDetail={(item, focus) => {
                    setSelectedManga(item);
                    setFocusComments(Boolean(focus));
                  }}
                  onReadFirst={handleReadFirstChapter}
                  onReact={handleReact}
                  onToggleBookmark={handleToggleBookmark}
                />
              ))}
            </div>
          </section>
        ) : activeTab === 'account' ? (
          <section className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
            <div className="bg-[#121216] border border-zinc-800 rounded-2xl p-6 sm:p-8 space-y-6">
              <div className="flex items-center gap-4 border-b border-zinc-800 pb-5">
                <div className="w-14 h-14 rounded-2xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400 shrink-0">
                  <UserIcon className="w-7 h-7" />
                </div>
                <div className="min-w-0">
                  <h1 className="font-display text-xl font-extrabold text-white truncate">
                    {userProfile ? userProfile.displayName : t.account.readerAccount}
                  </h1>
                  <p className="text-xs font-mono text-zinc-400 truncate mt-0.5">
                    {userProfile ? userProfile.email : t.account.notSignedIn}
                  </p>
                </div>
              </div>

              {!userProfile ? (
                <div className="space-y-4">
                  <p className="text-sm text-zinc-300 leading-relaxed">{t.account.signInBenefit}</p>
                  <button
                    type="button"
                    onClick={handleSignIn}
                    disabled={authLoading}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold cursor-pointer"
                  >
                    <GoogleIcon size="md" />
                    <span>{authLoading ? t.nav.signingIn : t.account.signInGoogle}</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => selectTabAndReset('bookmarks')}
                    className="flex items-center justify-between p-4 min-h-[52px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-sm font-semibold text-white transition-all cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <Bookmark className="w-4 h-4 text-blue-400" />
                      <span>{t.account.savedBookmarks}</span>
                    </span>
                    <span className="font-mono-num text-xs text-blue-300">
                      {bookmarkedMangas.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => selectTabAndReset('terms')}
                    className="flex items-center justify-between p-4 min-h-[52px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-sm font-semibold text-white transition-all cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <FileText className="w-4 h-4 text-blue-400" />
                      <span>{t.account.appTerms}</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setNotificationsOpen(true)}
                    className="sm:col-span-2 flex items-center justify-between p-4 min-h-[52px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-sm font-semibold text-white transition-all cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <Bell className="w-4 h-4 text-blue-400" />
                      <span>{isArabic ? 'الإشعارات والإنذارات' : 'Notifications & Warnings'}</span>
                    </span>
                    <span className="font-mono-num text-xs text-blue-300">
                      {unreadNotificationsCount > 0
                        ? `${unreadNotificationsCount} ${isArabic ? 'جديد' : 'new'}`
                        : notifications.length}
                    </span>
                  </button>

                  {canAccessPanel && (
                    <button
                      type="button"
                      onClick={() => selectTabAndReset('admin')}
                      className="sm:col-span-2 flex items-center justify-between p-4 min-h-[52px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-sm font-bold text-white shadow-sm shadow-blue-950/50 transition-all cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5">
                        <ShieldCheck className="w-5 h-5" />
                        <span>
                          {isAdmin
                            ? `${t.account.openAdmin} (${ADMIN_ROOT_EMAIL})`
                            : isArabic
                            ? 'فتح لوحة المشرف (نشر مانغا وحظر فقط)'
                            : 'Open Moderator Panel (Publish & Ban Only)'}
                        </span>
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="sm:col-span-2 flex items-center justify-center gap-2 p-3.5 min-h-[46px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-sm font-semibold text-zinc-200 hover:text-white transition-all cursor-pointer"
                  >
                    <LogOut className="w-4 h-4 text-blue-400" />
                    <span>{t.account.signOut}</span>
                  </button>
                </div>
              )}
            </div>
          </section>
        ) : activeTab === 'bookmarks' ? (
          <section className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-6">
            <div className="border-b border-zinc-800 pb-4 flex items-center justify-between">
              <h1 className="font-display text-2xl font-extrabold text-white">
                {t.catalog.bookmarksTitle}
              </h1>
              <span className="font-mono-num text-xs text-zinc-400">
                {bookmarkedMangas.length} {t.catalog.worksCount}
              </span>
            </div>

            {!userProfile ? (
              <div className="bg-[#121216] border border-zinc-800 rounded-2xl p-10 text-center space-y-4">
                <p className="text-sm text-zinc-300">{t.catalog.bookmarksSignInPrompt}</p>
                <button
                  type="button"
                  onClick={handleSignIn}
                  disabled={authLoading}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-sm font-bold transition-all cursor-pointer disabled:opacity-60"
                >
                  <GoogleIcon size="sm" />
                  <span>{authLoading ? t.nav.signingIn : t.catalog.signInNow}</span>
                </button>
              </div>
            ) : bookmarkedMangas.length === 0 ? (
              <div className="bg-[#121216] border border-zinc-800 rounded-2xl p-12 text-center space-y-3">
                <BookmarkX className="w-8 h-8 text-zinc-500 mx-auto" />
                <p className="text-sm text-zinc-400">{t.catalog.bookmarksEmpty}</p>
              </div>
            ) : (
              <div className={catalogGridClass}>
                {bookmarkedMangas.map((m) => (
                  <MangaCard
                    key={m.id}
                    manga={m}
                    userReaction={userReactions[m.id] || null}
                    isBookmarked
                    buttonSettings={buttonSettings}
                    onOpenDetail={(item, focus) => {
                      setSelectedManga(item);
                      setFocusComments(Boolean(focus));
                    }}
                    onReadFirst={handleReadFirstChapter}
                    onReact={handleReact}
                    onToggleBookmark={handleToggleBookmark}
                  />
                ))}
              </div>
            )}
          </section>
        ) : (
          <main className="space-y-10 pb-6">
            {/* Hero Spotlight on Home */}
            {activeTab === 'home' && featuredManga && displayFeaturedManga && (
              <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-6">
                <div className="relative rounded-2xl overflow-hidden border border-zinc-800 bg-[#121216] min-h-[340px] sm:min-h-[420px] flex items-end">
                  <SafeImage
                    src={BUNDLED_ARTWORK.heroFeatured}
                    alt={displayFeaturedManga.title}
                    fallbackTitle={displayFeaturedManga.title}
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/70 to-black/25" />

                  <div className="relative z-10 p-6 sm:p-10 max-w-2xl space-y-4">
                    <div className="flex items-center gap-2 text-xs text-zinc-300">
                      <span>{t.hero.featured}</span>
                      <span aria-hidden="true">·</span>
                      <span>{translateGenre(displayFeaturedManga.genre)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-num">
                        {displayFeaturedManga.viewsCount.toLocaleString('en-US')} {t.hero.views}
                      </span>
                    </div>

                    <h1
                      className="font-display text-3xl sm:text-5xl font-extrabold text-white leading-tight"
                      style={{ textWrap: 'balance' }}
                    >
                      {displayFeaturedManga.title}
                    </h1>

                    <p className="text-sm sm:text-base text-zinc-300 leading-relaxed line-clamp-2">
                      {displayFeaturedManga.synopsis}
                    </p>

                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => handleReadFirstChapter(featuredManga)}
                        className="inline-flex items-center gap-2 px-7 py-3.5 min-h-[48px] rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 active:scale-[0.98] border border-blue-500 text-white text-sm font-bold shadow-sm shadow-blue-950/60 transition-all cursor-pointer whitespace-nowrap"
                      >
                        <BookOpen className="w-4 h-4" />
                        <span>{heroReadLabel}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedManga(featuredManga);
                          setFocusComments(false);
                        }}
                        className="inline-flex items-center gap-2 px-6 py-3.5 min-h-[48px] rounded-xl bg-[#07090F]/95 hover:bg-blue-950/70 active:scale-[0.98] border border-zinc-700 hover:border-blue-500/70 text-zinc-100 hover:text-white text-sm font-semibold transition-all cursor-pointer whitespace-nowrap"
                      >
                        <span>{heroDetailsLabel}</span>
                      </button>
                      {canAccessPanel && (
                        <button
                          type="button"
                          onClick={() => setActiveTab('admin')}
                          className="inline-flex items-center gap-2 px-6 py-3.5 min-h-[48px] rounded-xl bg-[#07090F]/95 hover:bg-blue-950/70 active:scale-[0.98] border border-blue-500/60 text-blue-300 hover:text-white text-sm font-bold transition-all cursor-pointer whitespace-nowrap"
                        >
                          <ShieldCheck className="w-4 h-4" />
                          <span>
                            {isAdmin
                              ? t.hero.adminPanel
                              : isArabic
                              ? 'لوحة المشرف'
                              : 'Mod Panel'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* Latest Chapters Shelf (Automatically synced with Firebase) */}
            {activeTab === 'home' && latestChapters.length > 0 && (
              <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-5 h-5 text-blue-400 shrink-0" />
                    <h2 className="font-display text-lg sm:text-xl font-extrabold text-white">
                      {isArabic ? 'أحدث الفصول المضافة' : 'Latest Chapters'}
                    </h2>
                  </div>
                  <span className="font-mono-num text-xs text-zinc-400">
                    {latestChapters.length} {isArabic ? 'فصول' : 'chapters'}
                  </span>
                </div>

                <div className={historyGridClass}>
                  {latestChapters.map((item) => {
                    const sourceManga = mangas.find((m) => m.id === item.mangaId);
                    if (!sourceManga) return null;
                    const localizedManga = localizeManga(sourceManga, lang);
                    const localizedCh = localizeChapter(item.chapter, lang);
                    return (
                      <div
                        key={`${item.mangaId}:${item.chapter.id}`}
                        className="group bg-[#101218] border border-zinc-800 hover:border-blue-500/60 rounded-2xl p-3 flex items-center gap-3 transition-all"
                      >
                        <button
                          type="button"
                          onClick={() => void handleOpenLatestChapter(item)}
                          className="w-14 h-20 rounded-xl overflow-hidden bg-zinc-950 border border-zinc-800 shrink-0 cursor-pointer"
                        >
                          <SafeImage
                            src={localizedManga.coverUrl}
                            alt={localizedManga.title}
                            fallbackTitle={localizedManga.title}
                            className="w-full h-full object-cover"
                          />
                        </button>
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedManga(sourceManga);
                                setFocusComments(false);
                              }}
                              className="font-display text-xs sm:text-sm font-bold text-white hover:text-blue-400 truncate text-start cursor-pointer"
                            >
                              {localizedManga.title}
                            </button>
                            <span className="px-1.5 py-0.5 rounded bg-blue-600 text-[10px] font-bold text-white shrink-0">
                              {isArabic ? 'جديد' : 'New'}
                            </span>
                          </div>
                          <div className="text-[11px] text-zinc-300 truncate">
                            <span className="font-mono-num font-bold text-blue-400">
                              #{localizedCh.number}
                            </span>{' '}
                            <span>{localizedCh.title}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleOpenLatestChapter(item)}
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[32px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold transition-all cursor-pointer whitespace-nowrap"
                          >
                            <BookOpen className="w-3.5 h-3.5" />
                            <span>{isArabic ? 'قراءة الفصل' : 'Read Chapter'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Continue Reading Shelf (Reading History) */}
            {activeTab === 'home' && continueReadingItems.length > 0 && (
              <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Clock className="w-5 h-5 text-blue-400 shrink-0" />
                    <h2 className="font-display text-lg sm:text-xl font-extrabold text-white">
                      {isArabic ? 'تابع القراءة' : 'Continue Reading'}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setReadingHistory(clearAllReadingHistory());
                      showToast(
                        isArabic ? 'تم مسح سجل القراءة.' : 'Reading history cleared.'
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/60 text-xs font-semibold text-zinc-300 hover:text-white transition-all cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-blue-400" />
                    <span>{isArabic ? 'مسح السجل' : 'Clear History'}</span>
                  </button>
                </div>

                <div className={historyGridClass}>
                  {continueReadingItems.map((entry) => {
                    const sourceManga = mangas.find((m) => m.id === entry.mangaId);
                    const localized = sourceManga ? localizeManga(sourceManga, lang) : null;
                    const displayTitle = localized?.title || entry.mangaTitle;
                    const displayCover = localized?.coverUrl || entry.coverUrl;
                    return (
                      <div
                        key={entry.mangaId}
                        className="group bg-[#121216] border border-zinc-800 hover:border-blue-500/60 rounded-2xl p-3 flex items-center gap-3 transition-all"
                      >
                        <button
                          type="button"
                          onClick={() => void handleContinueReading(entry)}
                          className="w-16 h-22 rounded-xl overflow-hidden bg-zinc-950 border border-zinc-800 shrink-0 cursor-pointer"
                        >
                          <SafeImage
                            src={displayCover}
                            alt={displayTitle}
                            fallbackTitle={displayTitle}
                            className="w-full h-full object-cover"
                          />
                        </button>
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                if (sourceManga) {
                                  setSelectedManga(sourceManga);
                                  setFocusComments(false);
                                }
                              }}
                              className="font-display text-sm font-bold text-white hover:text-blue-400 truncate text-start cursor-pointer"
                            >
                              {displayTitle}
                            </button>
                            <button
                              type="button"
                              aria-label={isArabic ? 'إزالة من السجل' : 'Remove from history'}
                              onClick={() =>
                                setReadingHistory((prev) => removeHistoryEntry(prev, entry.mangaId))
                              }
                              className="p-1 rounded-lg text-zinc-500 hover:text-white hover:bg-blue-950/60 transition-colors cursor-pointer shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="text-[11px] text-zinc-400 flex items-center justify-between gap-2">
                            <span className="truncate">
                              {t.detail.chapterLabel}{' '}
                              <span className="font-mono-num text-zinc-200 font-bold">
                                {entry.chapterNumber}
                              </span>
                            </span>
                            <span className="font-mono-num text-blue-400 font-bold shrink-0">
                              {entry.progressPct}%
                            </span>
                          </div>

                          <div className="h-1.5 w-full rounded-full bg-zinc-900 overflow-hidden">
                            <div
                              className="h-full bg-blue-500 rounded-full transition-all"
                              style={{ width: `${entry.progressPct}%` }}
                            />
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleContinueReading(entry)}
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold transition-all cursor-pointer whitespace-nowrap"
                          >
                            <BookOpen className="w-3.5 h-3.5" />
                            <span>{isArabic ? 'متابعة' : 'Continue'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Catalog Toolbar & Grid */}
            <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800/80 pb-4">
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {genres.map((g) => {
                    const active = selectedGenre === g;
                    return (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setSelectedGenre(g)}
                        className={`px-4 py-2 min-h-[40px] rounded-xl text-xs font-bold border transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-blue-600 border-blue-500 text-white shadow-sm shadow-blue-950/50'
                            : 'bg-[#07090F] border-zinc-800 text-zinc-300 hover:text-white hover:border-blue-500/60 hover:bg-blue-950/40'
                        }`}
                      >
                        {translateGenre(g)}
                      </button>
                    );
                  })}
                </div>

                <div className="relative w-full md:w-72 shrink-0">
                  <Search
                    className={`w-4 h-4 text-zinc-500 absolute ${
                      isArabic ? 'right-3.5' : 'left-3.5'
                    } top-1/2 -translate-y-1/2 pointer-events-none`}
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t.catalog.searchPlaceholder}
                    className={`w-full min-h-[42px] ${
                      isArabic ? 'pr-10 pl-4' : 'pl-10 pr-4'
                    } rounded-xl bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-sm text-zinc-100 placeholder:text-zinc-500`}
                  />
                </div>
              </div>

              {mangasLoading ? (
                <div className={catalogGridClass}>
                  {[1, 2, 3, 4].map((i) => (
                    <div
                      key={i}
                      className="h-[440px] rounded-2xl bg-[#121216] border border-zinc-800 animate-pulse"
                    />
                  ))}
                </div>
              ) : filteredMangas.length === 0 ? (
                <div className="bg-[#121216] border border-zinc-800 rounded-2xl p-12 text-center space-y-3">
                  <Sparkles className="w-7 h-7 text-zinc-500 mx-auto" />
                  <p className="text-sm text-zinc-300">
                    {catalogOfflineEmpty && mangas.length === 0
                      ? isArabic
                        ? 'تعذر تحميل الأعمال حالياً بسبب ضعف أو انقطاع الإنترنت.'
                        : 'Could not load series due to weak or offline connection.'
                      : t.catalog.noResults}
                  </p>
                  {(catalogOfflineEmpty || (mangas.length === 0 && !isSeedPreview)) && (
                    <button
                      type="button"
                      onClick={() => {
                        setMangasLoading(true);
                        void fetchMangas();
                      }}
                      className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold transition-all cursor-pointer"
                    >
                      <RefreshCw className="w-4 h-4" />
                      <span>{isArabic ? 'إعادة المحاولة' : 'Retry'}</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className={catalogGridClass}>
                  {filteredMangas.map((m) => (
                    <MangaCard
                      key={m.id}
                      manga={m}
                      userReaction={userReactions[m.id] || null}
                      isBookmarked={Boolean(bookmarkedIds[m.id])}
                      buttonSettings={buttonSettings}
                      onOpenDetail={(item, focus) => {
                        setSelectedManga(item);
                        setFocusComments(Boolean(focus));
                      }}
                      onReadFirst={handleReadFirstChapter}
                      onReact={handleReact}
                      onToggleBookmark={handleToggleBookmark}
                    />
                  ))}
                </div>
              )}
            </section>
          </main>
        )}
      </div>

      {/* 4 Organized Ad Buttons Below Content */}
      <AdButtonsBar adSettings={adSettings} />

      <footer className="border-t border-zinc-900 py-6 px-4 text-center text-xs text-zinc-500 flex flex-wrap items-center justify-center gap-4">
        <span>{t.footer.tagline}</span>
        <span aria-hidden="true">·</span>
        <button
          type="button"
          onClick={() => selectTabAndReset('terms')}
          className="text-zinc-400 hover:text-white underline-offset-4 hover:underline cursor-pointer"
        >
          {t.footer.terms}
        </button>
      </footer>

      {/* Blue Mobile Bottom Navigation Bar */}
      <MobileBottomNav activeTab={activeTab} onSelectTab={selectTabAndReset} />
    </div>
  );
}
