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
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromCache,
  getDocs,
  getDocsFromCache,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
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
import { OfflineIndicator } from './components/OfflineIndicator';
import { SafeImage } from './components/SafeImage';
import { SideControlDrawer } from './components/SideControlDrawer';
import { TermsView } from './components/TermsView';
import {
  BUNDLED_ARTWORK,
  DEFAULT_AD_SETTINGS,
  DEFAULT_BUTTON_SETTINGS,
  INITIAL_CHAPTERS,
  INITIAL_MANGAS,
} from './data/seedCatalog';
import {
  auth,
  db,
  googleProvider,
  isOfflineOrNetworkError,
  OperationType,
  reportFirestoreError,
} from './firebase';
import { localizeManga } from './i18n/catalogTranslations';
import { useI18n } from './i18n/I18nContext';
import {
  AdSettings,
  BookmarkItem,
  ButtonSettings,
  ChapterItem,
  MangaItem,
  MangaLike,
  MangaRating,
  ReactionType,
  UserNotification,
  UserProfile,
} from './types';
import {
  normalizeAdSettings,
  normalizeButtonSettings,
  normalizeChapter,
  normalizeManga,
  normalizeUserNotification,
  normalizeUserProfile,
} from './utils/normalize';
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
  ADMIN_ROOT_EMAIL,
  BLUEPRINT_LIMITS,
  clampText,
  isOptionalSafeExternalUrl,
} from './utils/security';

export default function App() {
  const { lang, isArabic, t, translateGenre } = useI18n();
  const langRef = useRef(lang);
  langRef.current = lang;
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [sideDrawerOpen, setSideDrawerOpen] = useState(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [mangas, setMangas] = useState<MangaItem[]>([]);
  const [mangasLoading, setMangasLoading] = useState(true);
  const [isSeedPreview, setIsSeedPreview] = useState(false);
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
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setUserProfile(null);
        setBookmarkedIds({});
        setUserReactions({});
        setUserRatings({});
        setNotifications([]);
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
        } else {
          if (user.emailVerified) {
            await setDoc(userRef, {
              ...fallbackProfile,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          setUserProfile(fallbackProfile);
        }
      } catch (err) {
        setUserProfile(fallbackProfile);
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

  // 2. Load manga catalog & global settings (ads + buttons)
  const fetchMangas = useCallback(async () => {
    setMangasLoading(true);
    try {
      const q = query(collection(db, 'mangas'), orderBy('createdAt', 'desc'), limit(40));
      const snap = await getDocs(q);
      if (snap.empty) {
        setIsSeedPreview(true);
        setMangas(INITIAL_MANGAS.map((m) => ({ ...m })));
      } else {
        setIsSeedPreview(false);
        setMangas(
          snap.docs.map((d) => normalizeManga(d.id, d.data() as Record<string, unknown>))
        );
      }
    } catch (err) {
      if (isOfflineOrNetworkError(err)) {
        try {
          const cachedSnap = await getDocsFromCache(
            query(collection(db, 'mangas'), orderBy('createdAt', 'desc'), limit(40))
          );
          if (!cachedSnap.empty) {
            setIsSeedPreview(false);
            setMangas(
              cachedSnap.docs.map((d) => normalizeManga(d.id, d.data() as Record<string, unknown>))
            );
            return;
          }
        } catch {
          // Cache empty while offline; fall back to starter catalog preview below.
        }
        setMangas((prev) => {
          if (prev.length === 0) {
            setIsSeedPreview(true);
            return INITIAL_MANGAS.map((m) => ({ ...m }));
          }
          return prev;
        });
        return;
      }
      const readable = reportFirestoreError(err, OperationType.LIST, 'mangas', langRef.current);
      setMangas((prev) => {
        if (prev.length === 0) {
          setIsSeedPreview(true);
          return INITIAL_MANGAS.map((m) => ({ ...m }));
        }
        return prev;
      });
      showToast(readable);
    } finally {
      setMangasLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void fetchMangas();
    async function loadSettings() {
      const adsRef = doc(db, 'settings', 'ads');
      const btnsRef = doc(db, 'settings', 'buttons');
      try {
        const [adsSnap, btnsSnap] = await Promise.all([getDoc(adsRef), getDoc(btnsRef)]);
        if (adsSnap.exists()) {
          setAdSettings(normalizeAdSettings(adsSnap.data() as Record<string, unknown>));
        }
        if (btnsSnap.exists()) {
          setButtonSettings(normalizeButtonSettings(btnsSnap.data() as Record<string, unknown>));
        }
      } catch (err) {
        if (isOfflineOrNetworkError(err)) {
          try {
            const [cachedAds, cachedBtns] = await Promise.allSettled([
              getDocFromCache(adsRef),
              getDocFromCache(btnsRef),
            ]);
            if (cachedAds.status === 'fulfilled' && cachedAds.value.exists()) {
              setAdSettings(
                normalizeAdSettings(cachedAds.value.data() as Record<string, unknown>)
              );
            }
            if (cachedBtns.status === 'fulfilled' && cachedBtns.value.exists()) {
              setButtonSettings(
                normalizeButtonSettings(cachedBtns.value.data() as Record<string, unknown>)
              );
            }
          } catch {
            // Keep default settings silently while offline
          }
          return;
        }
        reportFirestoreError(err, OperationType.GET, 'settings', langRef.current);
      }
    }
    void loadSettings();

    const handleOnline = () => {
      void fetchMangas();
      void loadSettings();
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [fetchMangas]);

  // 3. Load signed-in user's bookmarks, reactions, and 5-star ratings
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    const uid = firebaseUser.uid;

    async function loadUserBookmarks() {
      const bmQuery = query(collection(db, 'users', uid, 'bookmarks'), limit(50));
      try {
        const bmSnap = await getDocs(bmQuery);
        const bmMap: Record<string, boolean> = {};
        bmSnap.docs.forEach((d) => {
          const item = d.data() as BookmarkItem;
          if (item?.mangaId) {
            bmMap[item.mangaId] = true;
          }
        });
        setBookmarkedIds(bmMap);
      } catch (err) {
        if (isOfflineOrNetworkError(err)) {
          try {
            const cachedBm = await getDocsFromCache(bmQuery);
            const bmMap: Record<string, boolean> = {};
            cachedBm.docs.forEach((d) => {
              const item = d.data() as BookmarkItem;
              if (item?.mangaId) {
                bmMap[item.mangaId] = true;
              }
            });
            setBookmarkedIds(bmMap);
          } catch {
            // Keep current bookmarks while offline
          }
          return;
        }
        reportFirestoreError(err, OperationType.LIST, `users/${uid}/bookmarks`, langRef.current);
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
    const notifQuery = query(
      collection(db, 'users', uid, 'notifications'),
      orderBy('createdAt', 'desc'),
      limit(30)
    );
    const unsubscribe = onSnapshot(
      notifQuery,
      (snap) => {
        setNotifications(
          snap.docs.map((d) =>
            normalizeUserNotification(d.id, uid, d.data() as Record<string, unknown>)
          )
        );
      },
      (err) => {
        if (!isOfflineOrNetworkError(err)) {
          reportFirestoreError(err, OperationType.LIST, `users/${uid}/notifications`, langRef.current);
        }
      }
    );
    return unsubscribe;
  }, [authReady, firebaseUser]);

  const mangaIdsKey = useMemo(() => mangas.map((m) => m.id).join(','), [mangas]);

  useEffect(() => {
    if (!authReady || !firebaseUser || isSeedPreview || mangas.length === 0) return;
    const uid = firebaseUser.uid;
    const snapshotMangas = mangas;
    let active = true;

    async function loadUserInteractions() {
      const reactMap: Record<string, ReactionType> = {};
      const rateMap: Record<string, number> = {};
      const chunkSize = 12;

      for (let i = 0; i < snapshotMangas.length; i += chunkSize) {
        if (!active) return;
        const slice = snapshotMangas.slice(i, i + chunkSize);
        const results = await Promise.all(
          slice.map(async (m) => {
            try {
              const [likeSnap, rateSnap] = await Promise.all([
                getDoc(doc(db, 'mangas', m.id, 'likes', uid)),
                getDoc(doc(db, 'mangas', m.id, 'ratings', uid)),
              ]);
              return {
                mangaId: m.id,
                reaction: likeSnap.exists() ? (likeSnap.data() as MangaLike).reaction : null,
                rating: rateSnap.exists() ? (rateSnap.data() as MangaRating).rating : null,
              };
            } catch {
              return null;
            }
          })
        );
        results.forEach((r) => {
          if (!r) return;
          if (r.reaction) reactMap[r.mangaId] = r.reaction;
          if (r.rating) rateMap[r.mangaId] = r.rating;
        });
      }

      if (active) {
        setUserReactions(reactMap);
        setUserRatings(rateMap);
      }
    }
    void loadUserInteractions();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, firebaseUser, isSeedPreview, mangaIdsKey]);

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
    const likeRef = doc(db, 'mangas', manga.id, 'likes', uid);
    const mangaRef = doc(db, 'mangas', manga.id);

    try {
      if (current === reaction) {
        if (manga.likesCount > 0) {
          const batch = writeBatch(db);
          batch.delete(likeRef);
          batch.update(mangaRef, { likesCount: increment(-1) });
          await batch.commit();
        } else {
          await deleteDoc(likeRef);
        }

        setUserReactions((prev) => {
          const next = { ...prev };
          delete next[manga.id];
          return next;
        });
        setMangas((prev) =>
          prev.map((m) =>
            m.id === manga.id ? { ...m, likesCount: Math.max(0, m.likesCount - 1) } : m
          )
        );
      } else if (current) {
        await updateDoc(likeRef, { reaction });
        setUserReactions((prev) => ({ ...prev, [manga.id]: reaction }));
      } else {
        const batch = writeBatch(db);
        batch.set(likeRef, {
          userId: uid,
          mangaId: manga.id,
          reaction,
          createdAt: serverTimestamp(),
        });
        batch.update(mangaRef, { likesCount: increment(1) });
        await batch.commit();

        setUserReactions((prev) => ({ ...prev, [manga.id]: reaction }));
        setMangas((prev) =>
          prev.map((m) => (m.id === manga.id ? { ...m, likesCount: m.likesCount + 1 } : m))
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

  const handleRate = async (manga: MangaItem, stars: number) => {
    if (!firebaseUser) {
      showToast(
        isArabic
          ? 'سجّل الدخول بحساب Google لتقييم المانغا.'
          : 'Sign in with Google to rate this manga.'
      );
      await handleSignIn();
      return;
    }
    if (userProfile?.status === 'banned') {
      showToast(
        isArabic ? 'حسابك محظور حالياً من التقييم.' : 'Your account is restricted from rating.'
      );
      return;
    }
    if (!manga.allowRatings) {
      showToast(isArabic ? 'التقييم معطل لهذا العمل.' : 'Ratings are disabled for this series.');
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

    const cleanStars = Math.min(5, Math.max(1, Math.trunc(stars)));
    const uid = firebaseUser.uid;
    const ratingRef = doc(db, 'mangas', manga.id, 'ratings', uid);
    const mangaRef = doc(db, 'mangas', manga.id);

    try {
      const outcome = await runTransaction(db, async (tx) => {
        const [mangaSnap, ratingSnap] = await Promise.all([tx.get(mangaRef), tx.get(ratingRef)]);
        if (!mangaSnap.exists()) {
          throw new Error('not-found');
        }
        const mData = mangaSnap.data() as Record<string, unknown>;
        if (mData.allowRatings === false) {
          throw new Error('ratings-disabled');
        }

        const currentSum =
          typeof mData.ratingSum === 'number' && Number.isFinite(mData.ratingSum)
            ? Math.max(0, Math.trunc(mData.ratingSum))
            : 0;
        const currentCount =
          typeof mData.ratingCount === 'number' && Number.isFinite(mData.ratingCount)
            ? Math.max(0, Math.trunc(mData.ratingCount))
            : 0;

        if (!ratingSnap.exists()) {
          const nextSum = currentSum + cleanStars;
          const nextCount = currentCount + 1;
          tx.set(ratingRef, {
            userId: uid,
            mangaId: manga.id,
            rating: cleanStars,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          tx.update(mangaRef, {
            ratingSum: nextSum,
            ratingCount: nextCount,
          });
          return { mode: 'created' as const, nextSum, nextCount };
        }

        const oldStarsRaw = (ratingSnap.data() as { rating?: unknown })?.rating;
        const oldStars =
          typeof oldStarsRaw === 'number' && Number.isFinite(oldStarsRaw)
            ? Math.min(5, Math.max(1, Math.trunc(oldStarsRaw)))
            : cleanStars;

        if (oldStars === cleanStars) {
          return { mode: 'unchanged' as const, nextSum: currentSum, nextCount: currentCount };
        }

        const nextSum = Math.max(0, currentSum - oldStars + cleanStars);
        tx.update(ratingRef, {
          rating: cleanStars,
          updatedAt: serverTimestamp(),
        });
        tx.update(mangaRef, {
          ratingSum: nextSum,
        });
        return { mode: 'updated' as const, nextSum, nextCount: currentCount };
      });

      setUserRatings((p) => ({ ...p, [manga.id]: cleanStars }));
      setMangas((prev) =>
        prev.map((m) =>
          m.id === manga.id
            ? { ...m, ratingSum: outcome.nextSum, ratingCount: outcome.nextCount }
            : m
        )
      );

      if (outcome.mode === 'created') {
        showToast(
          isArabic
            ? `تم تسجيل تقييمك (${cleanStars} نجوم) بنجاح.`
            : `Your ${cleanStars}-star rating has been saved.`
        );
      } else if (outcome.mode === 'updated') {
        showToast(
          isArabic
            ? `تم تحديث تقييمك إلى ${cleanStars} نجوم.`
            : `Updated your rating to ${cleanStars} stars.`
        );
      } else {
        showToast(
          isArabic
            ? `تقييمك الحالي هو ${cleanStars} نجوم.`
            : `Your rating is ${cleanStars} stars.`
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message === 'ratings-disabled') {
        showToast(isArabic ? 'التقييم معطل لهذا العمل.' : 'Ratings are disabled for this series.');
        return;
      }
      const readable = reportFirestoreError(
        err,
        OperationType.WRITE,
        `mangas/${manga.id}/ratings/${uid}`,
        lang
      );
      showToast(readable);
    }
  };

  const handleToggleBookmark = async (manga: MangaItem) => {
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
    const bmRef = doc(db, 'users', uid, 'bookmarks', manga.id);
    const alreadySaved = Boolean(bookmarkedIds[manga.id]);

    try {
      if (alreadySaved) {
        await deleteDoc(bmRef);
        setBookmarkedIds((prev) => {
          const next = { ...prev };
          delete next[manga.id];
          return next;
        });
        showToast(isArabic ? 'تمت الإزالة من المفضلة.' : 'Removed from bookmarks.');
      } else {
        await setDoc(bmRef, {
          userId: uid,
          mangaId: manga.id,
          mangaTitle: clampText(manga.title, BLUEPRINT_LIMITS.titleMax),
          coverUrl: manga.coverUrl,
          createdAt: serverTimestamp(),
        });
        setBookmarkedIds((prev) => ({ ...prev, [manga.id]: true }));
        showToast(isArabic ? 'تم الحفظ في المفضلة.' : 'Saved to bookmarks.');
      }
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
    if (
      !isSeedPreview &&
      firebaseUser?.emailVerified &&
      userProfile?.status === 'active' &&
      !viewedChaptersRef.current.has(viewKey)
    ) {
      viewedChaptersRef.current.add(viewKey);
      try {
        const batch = writeBatch(db);
        batch.update(doc(db, 'mangas', manga.id), { viewsCount: increment(1) });
        batch.update(doc(db, 'mangas', manga.id, 'chapters', chapter.id), {
          viewsCount: increment(1),
        });
        await batch.commit();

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
      } catch {
        viewedChaptersRef.current.delete(viewKey);
      }
    }
  };

  const handleContinueReading = async (entry: ReadingHistoryEntry) => {
    const manga = mangas.find((m) => m.id === entry.mangaId);
    if (!manga) {
      showToast(isArabic ? 'لم يتم العثور على هذا العمل حالياً.' : 'Series not found.');
      return;
    }

    if (isSeedPreview) {
      const chs = INITIAL_CHAPTERS.filter((c) => c.mangaId === manga.id).map((c) => ({ ...c }));
      const target = chs.find((c) => c.id === entry.chapterId) || chs[0];
      if (target) {
        void handleOpenChapter(manga, target, chs);
      } else {
        setSelectedManga(manga);
      }
      return;
    }

    try {
      const snap = await getDocs(
        query(collection(db, 'mangas', manga.id, 'chapters'), orderBy('number', 'asc'), limit(100))
      );
      const chs = snap.docs.map((d) =>
        normalizeChapter(d.id, manga.id, d.data() as Record<string, unknown>)
      );
      const target = chs.find((c) => c.id === entry.chapterId) || chs[0];
      if (target) {
        void handleOpenChapter(manga, target, chs);
      } else {
        setSelectedManga(manga);
      }
    } catch (err) {
      const readable = reportFirestoreError(err, OperationType.LIST, `mangas/${manga.id}/chapters`);
      showToast(readable);
    }
  };

  const handleReadFirstChapter = async (manga: MangaItem) => {
    const entry = readingHistory[manga.id];
    if (entry) {
      await handleContinueReading(entry);
      return;
    }

    if (isSeedPreview) {
      const chs = INITIAL_CHAPTERS.filter((c) => c.mangaId === manga.id).map((c) => ({ ...c }));
      if (chs.length > 0) {
        void handleOpenChapter(manga, chs[0], chs);
      } else {
        setSelectedManga(manga);
      }
      return;
    }

    try {
      const snap = await getDocs(
        query(collection(db, 'mangas', manga.id, 'chapters'), orderBy('number', 'asc'), limit(50))
      );
      const chs = snap.docs.map((d) =>
        normalizeChapter(d.id, manga.id, d.data() as Record<string, unknown>)
      );
      if (chs.length > 0) {
        void handleOpenChapter(manga, chs[0], chs);
      } else {
        setSelectedManga(manga);
        setFocusComments(false);
      }
    } catch (err) {
      const readable = reportFirestoreError(err, OperationType.LIST, `mangas/${manga.id}/chapters`);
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
      await updateDoc(doc(db, 'users', firebaseUser.uid, 'notifications', notifId), {
        read: true,
      });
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
    const unread = notifications.filter((n) => !n.read);
    if (unread.length === 0) return;
    try {
      const batch = writeBatch(db);
      unread.forEach((n) => {
        batch.update(doc(db, 'users', firebaseUser.uid, 'notifications', n.id), {
          read: true,
        });
      });
      await batch.commit();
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
      await deleteDoc(doc(db, 'users', firebaseUser.uid, 'notifications', notifId));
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
            manga={readingState.manga}
            chapter={readingState.chapter}
            allChapters={readingState.allChapters}
            initialPageIndex={
              readingHistory[readingState.manga.id]?.chapterId === readingState.chapter.id
                ? readingHistory[readingState.manga.id].pageIndex
                : 0
            }
            onClose={() => {
              setSelectedManga(readingState.manga);
              setReadingState(null);
            }}
            onSelectChapter={(ch) =>
              handleOpenChapter(readingState.manga, ch, readingState.allChapters)
            }
            onProgressChange={(ch, pageIdx, total, pct) =>
              handleChapterProgress(readingState.manga, ch, pageIdx, total, pct)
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

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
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
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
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
                        className="inline-flex items-center gap-2 px-6 py-3 min-h-[46px] rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 border border-blue-500 text-white text-sm font-bold shadow-sm shadow-blue-950/60 transition-all cursor-pointer whitespace-nowrap"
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
                        className="inline-flex items-center gap-2 px-5 py-3 min-h-[46px] rounded-xl bg-[#07090F]/95 hover:bg-blue-950/70 border border-zinc-700 hover:border-blue-500/70 text-zinc-100 hover:text-white text-sm font-semibold transition-all cursor-pointer whitespace-nowrap"
                      >
                        <span>{heroDetailsLabel}</span>
                      </button>
                      {canAccessPanel && (
                        <button
                          type="button"
                          onClick={() => setActiveTab('admin')}
                          className="inline-flex items-center gap-2 px-5 py-3 min-h-[46px] rounded-xl bg-[#07090F]/95 hover:bg-blue-950/70 border border-blue-500/60 text-blue-300 hover:text-white text-sm font-bold transition-all cursor-pointer whitespace-nowrap"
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

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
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
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                  {[1, 2, 3, 4].map((i) => (
                    <div
                      key={i}
                      className="h-[440px] rounded-2xl bg-[#121216] border border-zinc-800 animate-pulse"
                    />
                  ))}
                </div>
              ) : filteredMangas.length === 0 ? (
                <div className="bg-[#121216] border border-zinc-800 rounded-2xl p-12 text-center space-y-2">
                  <Sparkles className="w-7 h-7 text-zinc-500 mx-auto" />
                  <p className="text-sm text-zinc-400">{t.catalog.noResults}</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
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
