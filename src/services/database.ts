import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  getDocs,
  getDocsFromCache,
  getDocsFromServer,
  increment,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  BUNDLED_ARTWORK,
  DEFAULT_AD_SETTINGS,
  DEFAULT_BUTTON_SETTINGS,
  INITIAL_CHAPTERS,
  INITIAL_MANGAS,
} from '../data/seedCatalog';
import { auth, db, isOfflineOrNetworkError } from '../firebase';
import {
  AdSettings,
  BookmarkItem,
  ButtonSettings,
  ChapterItem,
  CommentReport,
  MangaComment,
  MangaItem,
  MangaLike,
  MangaRating,
  ReactionType,
  ReportReason,
  UserNotification,
  UserProfile,
} from '../types';
import {
  checkChapterHasStoredChunks,
  deleteChapterAndChunks,
  deleteChapterChunksOnly,
  hasChunkedPages,
  resolveChapterPages,
  saveChapterWithChunks,
} from '../utils/chapterChunks';
import {
  normalizeAdSettings,
  normalizeButtonSettings,
  normalizeChapter,
  normalizeComment,
  normalizeManga,
  normalizeReport,
  normalizeUserNotification,
  normalizeUserProfile,
} from '../utils/normalize';
import {
  BLUEPRINT_LIMITS,
  clampText,
  generateSafeId,
  isOptionalSafeExternalUrl,
  isSafeCoverUrl,
  isSafeChapterPageUrl,
  normalizeExternalUrl,
  parseTagsInput,
  sanitizeAdIdentifier,
} from '../utils/security';

export interface RatingsBreakdownData {
  counts: Record<number, number>;
  totalCount: number;
  totalSum: number;
  average: number;
  byUser?: Record<string, number>;
}

export interface RateMangaOutcome {
  mode: 'created' | 'updated' | 'unchanged';
  nextSum: number;
  nextCount: number;
  previousStars: number | null;
  newStars: number;
}

export interface LatestChapterEntry {
  mangaId: string;
  chapter: ChapterItem;
  timestampMs: number;
}

export interface DatabaseRepairSummary {
  mangasChecked: number;
  mangasRepaired: number;
  chaptersChecked: number;
  chaptersRepaired: number;
  ratingsSynced: number;
}

/**
 * Safely convert any Firestore Timestamp / Date / number / object into epoch ms
 * so client-side sorting never drops documents that are missing a timestamp field.
 */
export function toMillis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'object') {
    const rec = value as { toMillis?: () => number; seconds?: number };
    if (typeof rec.toMillis === 'function') {
      try {
        return rec.toMillis();
      } catch {
        return 0;
      }
    }
    if (typeof rec.seconds === 'number' && Number.isFinite(rec.seconds)) {
      return rec.seconds * 1000;
    }
  }
  return 0;
}

function getActiveAuthUid(fallbackUid?: string): string {
  return auth.currentUser?.uid || fallbackUid || '';
}

function isBrowserOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function sortByCreatedAtDesc<T extends { createdAt?: unknown }>(items: T[]): T[] {
  return [...items].sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
}

function sortChaptersAsc(items: ChapterItem[]): ChapterItem[] {
  return [...items].sort((a, b) => {
    if (a.number !== b.number) return a.number - b.number;
    return toMillis(a.createdAt) - toMillis(b.createdAt);
  });
}

// ============================================================================
// 1. CATALOG READS (No fragile orderBy that hides legacy/incomplete docs)
// ============================================================================

export async function fetchAllMangas(maxItems = 100): Promise<{
  mangas: MangaItem[];
  fromCache: boolean;
}> {
  const q = query(collection(db, 'mangas'), limit(maxItems));
  try {
    const snap = await getDocs(q);
    const items = snap.docs.map((d) =>
      normalizeManga(d.id, d.data() as Record<string, unknown>)
    );
    return {
      mangas: sortByCreatedAtDesc(items),
      fromCache: Boolean(snap.metadata?.fromCache),
    };
  } catch (err) {
    if (isOfflineOrNetworkError(err)) {
      try {
        const cached = await getDocsFromCache(q);
        const items = cached.docs.map((d) =>
          normalizeManga(d.id, d.data() as Record<string, unknown>)
        );
        return { mangas: sortByCreatedAtDesc(items), fromCache: true };
      } catch {
        return { mangas: [], fromCache: true };
      }
    }
    throw err;
  }
}

export async function fetchMangaChapters(
  mangaId: string,
  maxItems = 200,
  preferServer = false
): Promise<ChapterItem[]> {
  const q = query(collection(db, 'mangas', mangaId, 'chapters'), limit(maxItems));
  try {
    const canFetchServer = preferServer && isBrowserOnline();
    const snap = canFetchServer ? await getDocsFromServer(q) : await getDocs(q);
    const list = snap.docs.map((d) =>
      normalizeChapter(d.id, mangaId, d.data() as Record<string, unknown>)
    );
    return sortChaptersAsc(list);
  } catch (err) {
    if (isOfflineOrNetworkError(err)) {
      try {
        const cached = await getDocsFromCache(q);
        const list = cached.docs.map((d) =>
          normalizeChapter(d.id, mangaId, d.data() as Record<string, unknown>)
        );
        return sortChaptersAsc(list);
      } catch {
        return [];
      }
    }
    if (preferServer) {
      const fallbackSnap = await getDocs(q);
      const list = fallbackSnap.docs.map((d) =>
        normalizeChapter(d.id, mangaId, d.data() as Record<string, unknown>)
      );
      return sortChaptersAsc(list);
    }
    throw err;
  }
}

/**
 * Fetch real chapter lists across visible catalog series to compute:
 * 1) Exact live chapter counts per manga (prevents stale 0-chapter cards)
 * 2) A newest-first feed of recently published chapters across the whole app
 */
export async function fetchLatestChaptersAndCounts(
  mangas: MangaItem[],
  options?: { maxSeries?: number; maxLatest?: number; preferServer?: boolean }
): Promise<{
  latestChapters: LatestChapterEntry[];
  exactCounts: Record<string, number>;
}> {
  const maxSeries = options?.maxSeries ?? 30;
  const maxLatest = options?.maxLatest ?? 12;
  const preferServer = Boolean(options?.preferServer);
  const target = mangas.slice(0, maxSeries);
  const exactCounts: Record<string, number> = {};
  const collected: LatestChapterEntry[] = [];
  const chunkSize = 3;

  for (let i = 0; i < target.length; i += chunkSize) {
    const slice = target.slice(i, i + chunkSize);
    const results = await Promise.all(
      slice.map(async (m) => {
        try {
          const chs = await fetchMangaChapters(m.id, 200, preferServer);
          return { mangaId: m.id, chapters: chs };
        } catch {
          return null;
        }
      })
    );

    results.forEach((res) => {
      if (!res) return;
      exactCounts[res.mangaId] = res.chapters.length;
      if (res.chapters.length === 0) return;

      // Take the 2 newest chapters per series so the global feed stays diverse & fast
      const sortedNewest = [...res.chapters].sort((a, b) => {
        const tsA = Math.max(toMillis(a.createdAt), toMillis(a.updatedAt));
        const tsB = Math.max(toMillis(b.createdAt), toMillis(b.updatedAt));
        if (tsB !== tsA) return tsB - tsA;
        return b.number - a.number;
      });
      sortedNewest.slice(0, 2).forEach((ch) => {
        collected.push({
          mangaId: res.mangaId,
          chapter: ch,
          timestampMs: Math.max(toMillis(ch.createdAt), toMillis(ch.updatedAt)),
        });
      });
    });
  }

  collected.sort((a, b) => {
    if (b.timestampMs !== a.timestampMs) return b.timestampMs - a.timestampMs;
    return b.chapter.number - a.chapter.number;
  });

  return {
    latestChapters: collected.slice(0, maxLatest),
    exactCounts,
  };
}

export async function fetchMangaComments(
  mangaId: string,
  maxItems = 60
): Promise<{ comments: MangaComment[]; count: number }> {
  const colRef = collection(db, 'mangas', mangaId, 'comments');
  const q = query(colRef, limit(maxItems));
  try {
    const [snap, countSnap] = await Promise.all([
      getDocs(q),
      getCountFromServer(colRef).catch(() => null),
    ]);
    const list = sortByCreatedAtDesc(
      snap.docs.map((d) =>
        normalizeComment(d.id, mangaId, d.data() as Record<string, unknown>)
      )
    );
    return {
      comments: list,
      count: countSnap ? countSnap.data().count : list.length,
    };
  } catch (err) {
    if (isOfflineOrNetworkError(err)) {
      try {
        const cached = await getDocsFromCache(q);
        const list = sortByCreatedAtDesc(
          cached.docs.map((d) =>
            normalizeComment(d.id, mangaId, d.data() as Record<string, unknown>)
          )
        );
        return { comments: list, count: list.length };
      } catch {
        return { comments: [], count: 0 };
      }
    }
    throw err;
  }
}

function buildRatingsBreakdown(
  docs: { id: string; data: () => Record<string, unknown> | undefined }[],
  fallbackSum = 0,
  fallbackCount = 0
): RatingsBreakdownData {
  const counts: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  const byUser: Record<string, number> = {};
  let totalSum = 0;
  let totalCount = 0;

  docs.forEach((d) => {
    const data = d.data();
    const val = data?.rating;
    if (typeof val === 'number' && Number.isFinite(val) && val >= 1 && val <= 5) {
      const star = Math.trunc(val);
      const userKey = typeof data?.userId === 'string' && data.userId.trim() ? data.userId.trim() : d.id;
      if (Object.prototype.hasOwnProperty.call(byUser, userKey)) {
        return;
      }
      byUser[userKey] = star;
      counts[star] = (counts[star] || 0) + 1;
      totalSum += star;
      totalCount += 1;
    }
  });

  if (totalCount === 0 && fallbackCount > 0) {
    const avg = fallbackSum / fallbackCount;
    const approxStar = Math.min(5, Math.max(1, Math.round(avg)));
    counts[approxStar] = fallbackCount;
    return { counts, totalCount: fallbackCount, totalSum: fallbackSum, average: avg, byUser };
  }

  return {
    counts,
    totalCount,
    totalSum,
    average: totalCount > 0 ? totalSum / totalCount : 0,
    byUser,
  };
}

export async function fetchRatingsBreakdown(
  mangaId: string,
  fallbackSum = 0,
  fallbackCount = 0,
  preferServer = false
): Promise<RatingsBreakdownData> {
  const q = query(collection(db, 'mangas', mangaId, 'ratings'), limit(500));
  let snap;
  try {
    const canFetchServer =
      preferServer && (typeof navigator === 'undefined' || navigator.onLine !== false);
    snap = canFetchServer ? await getDocsFromServer(q) : await getDocs(q);
  } catch (err) {
    if (isOfflineOrNetworkError(err)) {
      try {
        snap = await getDocsFromCache(q);
      } catch {
        return buildRatingsBreakdown([], fallbackSum, fallbackCount);
      }
    } else if (preferServer) {
      snap = await getDocs(q);
    } else {
      throw err;
    }
  }

  return buildRatingsBreakdown(
    snap.docs.map((d) => ({
      id: d.id,
      data: () => d.data() as Record<string, unknown> | undefined,
    })),
    fallbackSum,
    fallbackCount
  );
}

/**
 * Live listener for all unique account ratings on a manga series.
 * Guarantees real-time sum, average, distribution, and current user star accuracy
 * across multiple accounts, tabs, and devices.
 */
export function subscribeRatingsBreakdown(
  mangaId: string,
  fallbackSum: number,
  fallbackCount: number,
  onData: (data: RatingsBreakdownData) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'mangas', mangaId, 'ratings'), limit(500));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        buildRatingsBreakdown(
          snap.docs.map((d) => ({
            id: d.id,
            data: () => d.data() as Record<string, unknown> | undefined,
          })),
          fallbackSum,
          fallbackCount
        )
      );
    },
    (err) => {
      onError?.(err);
    }
  );
}

/**
 * Lightweight catalog sync that calculates real aggregated rating sums & counts
 * from each series' /ratings subcollection so Home cards & Top Rated stay accurate
 * even if a legacy parent manga counter drifted out of sync.
 */
export async function fetchRealRatingsSummaryMap(
  mangas: MangaItem[],
  maxSeries = 40
): Promise<Record<string, { sum: number; count: number }>> {
  const target = mangas.slice(0, maxSeries);
  const summary: Record<string, { sum: number; count: number }> = {};
  const chunkSize = 3;

  for (let i = 0; i < target.length; i += chunkSize) {
    const slice = target.slice(i, i + chunkSize);
    const results = await Promise.all(
      slice.map(async (m) => {
        try {
          const data = await fetchRatingsBreakdown(m.id, 0, 0, false);
          return {
            id: m.id,
            sum: data.totalSum,
            count: data.totalCount,
          };
        } catch {
          return null;
        }
      })
    );
    results.forEach((r) => {
      if (r) {
        summary[r.id] = { sum: r.sum, count: r.count };
      }
    });
  }

  return summary;
}

export async function fetchGlobalSettings(): Promise<{
  adSettings: AdSettings | null;
  buttonSettings: ButtonSettings | null;
}> {
  const adsRef = doc(db, 'settings', 'ads');
  const btnsRef = doc(db, 'settings', 'buttons');
  try {
    const [adsSnap, btnsSnap] = await Promise.all([getDoc(adsRef), getDoc(btnsRef)]);
    return {
      adSettings: adsSnap.exists()
        ? normalizeAdSettings(adsSnap.data() as Record<string, unknown>)
        : null,
      buttonSettings: btnsSnap.exists()
        ? normalizeButtonSettings(btnsSnap.data() as Record<string, unknown>)
        : null,
    };
  } catch (err) {
    if (isOfflineOrNetworkError(err)) {
      const [cachedAds, cachedBtns] = await Promise.allSettled([
        getDocFromCache(adsRef),
        getDocFromCache(btnsRef),
      ]);
      return {
        adSettings:
          cachedAds.status === 'fulfilled' && cachedAds.value.exists()
            ? normalizeAdSettings(cachedAds.value.data() as Record<string, unknown>)
            : null,
        buttonSettings:
          cachedBtns.status === 'fulfilled' && cachedBtns.value.exists()
            ? normalizeButtonSettings(cachedBtns.value.data() as Record<string, unknown>)
            : null,
      };
    }
    throw err;
  }
}

export async function fetchAdminUsers(maxItems = 120): Promise<UserProfile[]> {
  const q = query(collection(db, 'users'), limit(maxItems));
  const snap = await getDocs(q);
  return sortByCreatedAtDesc(
    snap.docs.map((d) => normalizeUserProfile(d.id, d.data() as Record<string, unknown>))
  );
}

export async function fetchAdminReports(maxItems = 100): Promise<CommentReport[]> {
  const q = query(collection(db, 'reports'), limit(maxItems));
  const snap = await getDocs(q);
  return sortByCreatedAtDesc(
    snap.docs.map((d) => normalizeReport(d.id, d.data() as Record<string, unknown>))
  );
}

export async function fetchUserBookmarks(uid: string): Promise<Record<string, boolean>> {
  const q = query(collection(db, 'users', uid, 'bookmarks'), limit(100));
  const extract = (docs: { data: () => unknown }[]) => {
    const map: Record<string, boolean> = {};
    docs.forEach((d) => {
      const item = d.data() as BookmarkItem | undefined;
      if (item?.mangaId) map[item.mangaId] = true;
    });
    return map;
  };
  try {
    const snap = await getDocs(q);
    return extract(snap.docs);
  } catch (err) {
    if (isOfflineOrNetworkError(err)) {
      try {
        const cached = await getDocsFromCache(q);
        return extract(cached.docs);
      } catch {
        return {};
      }
    }
    throw err;
  }
}

export async function fetchUserInteractionsForMangas(
  uid: string,
  mangaIds: string[]
): Promise<{
  reactions: Record<string, ReactionType>;
  ratings: Record<string, number>;
}> {
  const reactions: Record<string, ReactionType> = {};
  const ratings: Record<string, number> = {};
  const chunkSize = 4;

  for (let i = 0; i < mangaIds.length; i += chunkSize) {
    const slice = mangaIds.slice(i, i + chunkSize);
    const results = await Promise.all(
      slice.map(async (mangaId) => {
        try {
          const [likeSnap, rateSnap] = await Promise.all([
            getDoc(doc(db, 'mangas', mangaId, 'likes', uid)),
            getDoc(doc(db, 'mangas', mangaId, 'ratings', uid)),
          ]);
          const likeData = likeSnap.exists() ? (likeSnap.data() as MangaLike) : null;
          const rateData = rateSnap.exists() ? (rateSnap.data() as MangaRating) : null;
          return {
            mangaId,
            reaction: likeData?.reaction || null,
            rating:
              typeof rateData?.rating === 'number' &&
              rateData.rating >= 1 &&
              rateData.rating <= 5
                ? Math.trunc(rateData.rating)
                : null,
          };
        } catch {
          return null;
        }
      })
    );
    results.forEach((r) => {
      if (!r) return;
      if (r.reaction) reactions[r.mangaId] = r.reaction;
      if (r.rating) ratings[r.mangaId] = r.rating;
    });
  }

  return { reactions, ratings };
}

// ============================================================================
// 2. READER INTERACTIONS (Atomic Transactions & Guaranteed Schema)
// ============================================================================

export async function fetchUserRating(
  mangaId: string,
  uid: string
): Promise<number | null> {
  if (!uid) return null;
  const ratingRef = doc(db, 'mangas', mangaId, 'ratings', uid);
  try {
    const snap =
      typeof navigator === 'undefined' || navigator.onLine !== false
        ? await getDocFromServer(ratingRef)
        : await getDoc(ratingRef);
    if (!snap.exists()) return null;
    const raw = (snap.data() as { rating?: unknown })?.rating;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 1 && raw <= 5) {
      return Math.trunc(raw);
    }
    return null;
  } catch (err) {
    if (isOfflineOrNetworkError(err)) {
      try {
        const cached = await getDocFromCache(ratingRef);
        const raw = cached.exists() ? (cached.data() as { rating?: unknown })?.rating : null;
        if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 1 && raw <= 5) {
          return Math.trunc(raw);
        }
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function rateMangaTransaction(
  mangaId: string,
  stars: number,
  fallbackUid?: string
): Promise<RateMangaOutcome> {
  const uid = getActiveAuthUid(fallbackUid);
  if (!uid) throw new Error('unauthenticated');

  const cleanStars = Math.min(5, Math.max(1, Math.trunc(stars)));
  const mangaRef = doc(db, 'mangas', mangaId);
  const ratingRef = doc(db, 'mangas', mangaId, 'ratings', uid);

  const isLegacyParentError = (err: unknown): boolean => {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '').toLowerCase()
        : '';
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    return (
      code === 'permission-denied' ||
      code === 'failed-precondition' ||
      msg.includes('permission-denied') ||
      msg.includes('insufficient permissions')
    );
  };

  let needsRecalc = false;
  let txResult: RateMangaOutcome;

  try {
    txResult = await runTransaction(db, async (tx) => {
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
          mangaId,
          rating: cleanStars,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        tx.update(mangaRef, {
          ratingSum: nextSum,
          ratingCount: nextCount,
        });
        return {
          mode: 'created' as const,
          nextSum,
          nextCount,
          previousStars: null,
          newStars: cleanStars,
        };
      }

      const oldStarsRaw = (ratingSnap.data() as { rating?: unknown })?.rating;
      const oldStars =
        typeof oldStarsRaw === 'number' && Number.isFinite(oldStarsRaw)
          ? Math.min(5, Math.max(1, Math.trunc(oldStarsRaw)))
          : cleanStars;

      if (oldStars === cleanStars) {
        needsRecalc = true;
        return {
          mode: 'unchanged' as const,
          nextSum: currentSum,
          nextCount: currentCount,
          previousStars: oldStars,
          newStars: cleanStars,
        };
      }

      const nextSum = currentSum - oldStars + cleanStars;
      const parentDrifted = currentCount <= 0 || nextSum < 0 || currentSum < oldStars;

      tx.update(ratingRef, {
        rating: cleanStars,
        updatedAt: serverTimestamp(),
      });

      if (parentDrifted) {
        // Parent summary counter is out of sync; avoid failing the user's rating update
        // and recalculate real exact totals directly from the ratings subcollection below.
        needsRecalc = true;
        return {
          mode: 'updated' as const,
          nextSum: Math.max(0, nextSum),
          nextCount: Math.max(1, currentCount),
          previousStars: oldStars,
          newStars: cleanStars,
        };
      }

      tx.update(mangaRef, {
        ratingSum: nextSum,
      });
      return {
        mode: 'updated' as const,
        nextSum,
        nextCount: currentCount,
        previousStars: oldStars,
        newStars: cleanStars,
      };
    });
  } catch (txErr) {
    if (
      txErr instanceof Error &&
      (txErr.message === 'unauthenticated' ||
        txErr.message === 'not-found' ||
        txErr.message === 'ratings-disabled')
    ) {
      throw txErr;
    }
    if (!isLegacyParentError(txErr)) {
      throw txErr;
    }

    // Fallback path: if the parent manga document has legacy/missing fields that fail
    // strict parent update validation (or drifted counters), still write ONLY this user's
    // own rating document under /mangas/{mangaId}/ratings/{uid}. Firestore rules still
    // strictly enforce verified auth, non-banned status, allowRatings != false, and 1..5.
    const [mangaSnap, existingRatingSnap] = await Promise.all([
      getDoc(mangaRef),
      getDoc(ratingRef),
    ]);
    if (!mangaSnap.exists()) {
      throw new Error('not-found');
    }
    const mData = mangaSnap.data() as Record<string, unknown>;
    if (mData.allowRatings === false) {
      throw new Error('ratings-disabled');
    }

    if (!existingRatingSnap.exists()) {
      await setDoc(ratingRef, {
        userId: uid,
        mangaId,
        rating: cleanStars,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      needsRecalc = true;
      txResult = {
        mode: 'created',
        nextSum: cleanStars,
        nextCount: 1,
        previousStars: null,
        newStars: cleanStars,
      };
    } else {
      const oldRaw = (existingRatingSnap.data() as { rating?: unknown })?.rating;
      const oldStars =
        typeof oldRaw === 'number' && Number.isFinite(oldRaw)
          ? Math.min(5, Math.max(1, Math.trunc(oldRaw)))
          : cleanStars;
      if (oldStars === cleanStars) {
        needsRecalc = true;
        txResult = {
          mode: 'unchanged',
          nextSum: 0,
          nextCount: 0,
          previousStars: oldStars,
          newStars: cleanStars,
        };
      } else {
        await updateDoc(ratingRef, {
          rating: cleanStars,
          updatedAt: serverTimestamp(),
        });
        needsRecalc = true;
        txResult = {
          mode: 'updated',
          nextSum: cleanStars,
          nextCount: 1,
          previousStars: oldStars,
          newStars: cleanStars,
        };
      }
    }
  }

  // Always prefer real aggregated totals from the /ratings subcollection when recalculated
  // so every account's unique rating is accurately summed and averaged.
  if (needsRecalc) {
    try {
      const real = await fetchRatingsBreakdown(mangaId, txResult.nextSum, txResult.nextCount, true);
      return {
        ...txResult,
        nextSum: real.totalSum,
        nextCount: real.totalCount,
      };
    } catch {
      return txResult;
    }
  }

  return txResult;
}

export async function reactToManga(
  manga: MangaItem,
  reaction: ReactionType,
  currentReaction: ReactionType | null,
  fallbackUid?: string
): Promise<{ nextReaction: ReactionType | null; likesDelta: number }> {
  const uid = getActiveAuthUid(fallbackUid);
  if (!uid) throw new Error('unauthenticated');

  const likeRef = doc(db, 'mangas', manga.id, 'likes', uid);
  const mangaRef = doc(db, 'mangas', manga.id);

  if (currentReaction === reaction) {
    if (manga.likesCount > 0) {
      const batch = writeBatch(db);
      batch.delete(likeRef);
      batch.update(mangaRef, { likesCount: increment(-1) });
      await batch.commit();
      return { nextReaction: null, likesDelta: -1 };
    }
    await deleteDoc(likeRef);
    return { nextReaction: null, likesDelta: 0 };
  }

  if (currentReaction) {
    await updateDoc(likeRef, { reaction });
    return { nextReaction: reaction, likesDelta: 0 };
  }

  const batch = writeBatch(db);
  batch.set(likeRef, {
    userId: uid,
    mangaId: manga.id,
    reaction,
    createdAt: serverTimestamp(),
  });
  batch.update(mangaRef, { likesCount: increment(1) });
  await batch.commit();
  return { nextReaction: reaction, likesDelta: 1 };
}

export async function toggleBookmarkDoc(
  manga: MangaItem,
  currentlySaved: boolean,
  fallbackUid?: string
): Promise<boolean> {
  const uid = getActiveAuthUid(fallbackUid);
  if (!uid) throw new Error('unauthenticated');

  const bmRef = doc(db, 'users', uid, 'bookmarks', manga.id);
  if (currentlySaved) {
    await deleteDoc(bmRef);
    return false;
  }
  const safeCover = isSafeCoverUrl(manga.coverUrl)
    ? manga.coverUrl
    : BUNDLED_ARTWORK.coverCrimsonEclipse;
  await setDoc(bmRef, {
    userId: uid,
    mangaId: manga.id,
    mangaTitle: clampText(manga.title, BLUEPRINT_LIMITS.titleMax) || 'Manga',
    coverUrl: safeCover,
    createdAt: serverTimestamp(),
  });
  return true;
}

export async function recordChapterView(mangaId: string, chapterId: string): Promise<boolean> {
  if (!isBrowserOnline()) return false;
  const batch = writeBatch(db);
  batch.update(doc(db, 'mangas', mangaId), { viewsCount: increment(1) });
  batch.update(doc(db, 'mangas', mangaId, 'chapters', chapterId), { viewsCount: increment(1) });
  await batch.commit();
  return true;
}

// ============================================================================
// 3. ADMIN WRITES (Blueprint-Synced & Self-Healing)
// ============================================================================

export function buildCleanMangaDocument(input: {
  id: string;
  title: string;
  author: string;
  studio?: string;
  synopsis: string;
  coverUrl: string;
  genre: string;
  workType: MangaItem['workType'];
  releaseYear: number;
  ageRating: MangaItem['ageRating'];
  tags: string[] | string;
  status: MangaItem['status'];
  featured: boolean;
  allowRatings: boolean;
  watermarkEnabled: boolean;
  watermarkText?: string;
  viewsCount?: number;
  likesCount?: number;
  commentsCount?: number;
  chaptersCount?: number;
  ratingSum?: number;
  ratingCount?: number;
  createdBy: string;
}): MangaItem {
  const year = Math.trunc(Number(input.releaseYear));
  const safeYear = Number.isFinite(year) && year >= 1950 && year <= 2035 ? year : 2026;
  const safeTags = Array.isArray(input.tags)
    ? input.tags
        .map((t) => clampText(String(t), BLUEPRINT_LIMITS.tagMax))
        .filter(Boolean)
        .slice(0, BLUEPRINT_LIMITS.tagsCountMax)
    : parseTagsInput(input.tags || '');
  const safeCover = isSafeCoverUrl(input.coverUrl)
    ? input.coverUrl.trim()
    : BUNDLED_ARTWORK.coverCrimsonEclipse;

  return {
    id: input.id,
    title: clampText(input.title, BLUEPRINT_LIMITS.titleMax) || 'عمل بدون عنوان',
    author: clampText(input.author, BLUEPRINT_LIMITS.authorMax) || 'غير محدد',
    studio: clampText(input.studio || '', BLUEPRINT_LIMITS.studioMax),
    synopsis: clampText(input.synopsis, BLUEPRINT_LIMITS.synopsisMax) || 'لا يوجد وصف متاح حالياً.',
    coverUrl: safeCover,
    genre: clampText(input.genre, BLUEPRINT_LIMITS.genreMax) || 'أكشن',
    workType:
      input.workType === 'manhwa' || input.workType === 'manhua' || input.workType === 'oneshot'
        ? input.workType
        : 'manga',
    releaseYear: safeYear,
    ageRating:
      input.ageRating === '13+' || input.ageRating === '16+' || input.ageRating === '18+'
        ? input.ageRating
        : 'all',
    tags: safeTags,
    status:
      input.status === 'completed' || input.status === 'hiatus' ? input.status : 'ongoing',
    featured: Boolean(input.featured),
    allowComments: false,
    allowRatings: Boolean(input.allowRatings),
    watermarkEnabled: Boolean(input.watermarkEnabled),
    watermarkText: clampText(input.watermarkText || 'X-Manga', 40) || 'X-Manga',
    viewsCount: Math.max(0, Math.trunc(input.viewsCount || 0)),
    likesCount: Math.max(0, Math.trunc(input.likesCount || 0)),
    commentsCount: Math.max(0, Math.trunc(input.commentsCount || 0)),
    chaptersCount: Math.max(0, Math.trunc(input.chaptersCount || 0)),
    ratingSum: Math.max(0, Math.trunc(input.ratingSum || 0)),
    ratingCount: Math.max(0, Math.trunc(input.ratingCount || 0)),
    createdBy: input.createdBy,
  };
}

export async function publishStarterCatalog(fallbackUid?: string): Promise<{
  mangasCreated: number;
  chaptersCreated: number;
}> {
  const uid = getActiveAuthUid(fallbackUid);
  if (!uid) throw new Error('unauthenticated');

  let mangasCreated = 0;
  let chaptersCreated = 0;

  for (const m of INITIAL_MANGAS) {
    const mangaRef = doc(db, 'mangas', m.id);
    const existing = await getDoc(mangaRef);
    if (!existing.exists()) {
      const clean = buildCleanMangaDocument({ ...m, createdBy: uid });
      await setDoc(mangaRef, {
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      mangasCreated += 1;
    }
  }

  for (const c of INITIAL_CHAPTERS) {
    const chRef = doc(db, 'mangas', c.mangaId, 'chapters', c.id);
    const existing = await getDoc(chRef);
    if (!existing.exists()) {
      await setDoc(chRef, {
        ...c,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      chaptersCreated += 1;
    }
  }

  // Ensure default settings documents exist so reads never return missing-doc fallbacks
  const adsRef = doc(db, 'settings', 'ads');
  const btnsRef = doc(db, 'settings', 'buttons');
  const [adsSnap, btnsSnap] = await Promise.all([getDoc(adsRef), getDoc(btnsRef)]);
  if (!adsSnap.exists()) {
    await setDoc(adsRef, {
      ...DEFAULT_AD_SETTINGS,
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
  }
  if (!btnsSnap.exists()) {
    await setDoc(btnsRef, {
      ...DEFAULT_BUTTON_SETTINGS,
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
  }

  return { mangasCreated, chaptersCreated };
}

export async function deleteSubcollectionAll(mangaId: string, subcol: string): Promise<void> {
  const subRef = collection(db, 'mangas', mangaId, subcol);
  while (true) {
    const snap = await getDocs(query(subRef, limit(100)));
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    if (snap.docs.length < 100) return;
  }
}

export async function deleteMangaDeep(mangaId: string): Promise<void> {
  const chSnap = await getDocs(query(collection(db, 'mangas', mangaId, 'chapters'), limit(250)));
  await Promise.all(chSnap.docs.map((d) => deleteChapterChunksOnly(mangaId, d.id)));
  await Promise.all([
    deleteSubcollectionAll(mangaId, 'chapters'),
    deleteSubcollectionAll(mangaId, 'comments'),
    deleteSubcollectionAll(mangaId, 'likes'),
    deleteSubcollectionAll(mangaId, 'ratings'),
  ]);
  await deleteDoc(doc(db, 'mangas', mangaId));
}

export async function saveSettingsButtons(
  settings: Omit<ButtonSettings, 'updatedBy' | 'updatedAt'>,
  fallbackUid?: string
): Promise<ButtonSettings> {
  const uid = getActiveAuthUid(fallbackUid);
  if (!uid) throw new Error('unauthenticated');
  const payload: ButtonSettings = { ...settings, updatedBy: uid };
  await setDoc(doc(db, 'settings', 'buttons'), {
    ...payload,
    updatedAt: serverTimestamp(),
  });
  return payload;
}

export async function saveSettingsAds(
  settings: Omit<AdSettings, 'updatedBy' | 'updatedAt'>,
  fallbackUid?: string
): Promise<AdSettings> {
  const uid = getActiveAuthUid(fallbackUid);
  if (!uid) throw new Error('unauthenticated');

  const normalizedPrimary = normalizeExternalUrl(settings.primaryAdUrl);
  const normalizedBtn1 = normalizeExternalUrl(settings.btn1Url);
  const normalizedBtn2 = normalizeExternalUrl(settings.btn2Url);
  const normalizedBtn3 = normalizeExternalUrl(settings.btn3Url);
  const normalizedBtn4 = normalizeExternalUrl(settings.btn4Url);
  const normalizedBannerScriptUrl = normalizeExternalUrl(settings.detailBannerScriptUrl);

  const urls = [
    normalizedPrimary,
    normalizedBtn1,
    normalizedBtn2,
    normalizedBtn3,
    normalizedBtn4,
    normalizedBannerScriptUrl,
  ];
  for (const u of urls) {
    if (!isOptionalSafeExternalUrl(u)) {
      throw new Error('invalid-url');
    }
  }

  const safeBannerWidth = Number.isFinite(settings.detailBannerWidth)
    ? Math.min(1200, Math.max(0, Math.trunc(settings.detailBannerWidth)))
    : 320;
  const safeBannerHeight = Number.isFinite(settings.detailBannerHeight)
    ? Math.min(600, Math.max(0, Math.trunc(settings.detailBannerHeight)))
    : 50;

  const payload: AdSettings = {
    enabled: Boolean(settings.enabled),
    primaryAdUrl: normalizedPrimary,
    btn1Label: clampText(settings.btn1Label, BLUEPRINT_LIMITS.adLabelMax) || 'الزر الأول',
    btn1Url: normalizedBtn1,
    btn2Label: clampText(settings.btn2Label, BLUEPRINT_LIMITS.adLabelMax) || 'الزر الثاني',
    btn2Url: normalizedBtn2,
    btn3Label: clampText(settings.btn3Label, BLUEPRINT_LIMITS.adLabelMax) || 'الزر الثالث',
    btn3Url: normalizedBtn3,
    btn4Label: clampText(settings.btn4Label, BLUEPRINT_LIMITS.adLabelMax) || 'الزر الرابع',
    btn4Url: normalizedBtn4,
    detailBannerEnabled: Boolean(settings.detailBannerEnabled),
    detailBannerScriptUrl: normalizedBannerScriptUrl,
    detailBannerKey: sanitizeAdIdentifier(settings.detailBannerKey),
    detailBannerContainerId: sanitizeAdIdentifier(settings.detailBannerContainerId),
    detailBannerWidth: safeBannerWidth,
    detailBannerHeight: safeBannerHeight,
    updatedBy: uid,
  };
  await setDoc(doc(db, 'settings', 'ads'), {
    ...payload,
    updatedAt: serverTimestamp(),
  });
  return payload;
}

/**
 * Full database organizer & repair routine (Owner-only).
 * Normalizes any legacy manga or chapter documents to match the exact blueprint
 * schema, recalculates real rating sums/counts, likes counts, comments counts,
 * and chapter counts from the live subcollections, and resets views if requested.
 */
export async function repairAndSyncDatabase(options: {
  resetViews?: boolean;
  fallbackUid?: string;
}): Promise<DatabaseRepairSummary> {
  const uid = getActiveAuthUid(options.fallbackUid);
  if (!uid) throw new Error('unauthenticated');

  const summary: DatabaseRepairSummary = {
    mangasChecked: 0,
    mangasRepaired: 0,
    chaptersChecked: 0,
    chaptersRepaired: 0,
    ratingsSynced: 0,
  };

  const mangasSnap = await getDocs(query(collection(db, 'mangas'), limit(200)));

  for (const mDoc of mangasSnap.docs) {
    summary.mangasChecked += 1;
    const raw = (mDoc.data() || {}) as Record<string, unknown>;
    const normalized = normalizeManga(mDoc.id, raw);

    const [rtSnap, lkCountSnap, cmCountSnap, chSnap] = await Promise.all([
      getDocs(query(collection(db, 'mangas', mDoc.id, 'ratings'), limit(500))),
      getCountFromServer(collection(db, 'mangas', mDoc.id, 'likes')).catch(() => null),
      getCountFromServer(collection(db, 'mangas', mDoc.id, 'comments')).catch(() => null),
      getDocs(query(collection(db, 'mangas', mDoc.id, 'chapters'), limit(250))),
    ]);

    let realRatingSum = 0;
    let realRatingCount = 0;
    rtSnap.docs.forEach((r) => {
      const val = r.data()?.rating;
      if (typeof val === 'number' && Number.isFinite(val) && val >= 1 && val <= 5) {
        realRatingSum += Math.trunc(val);
        realRatingCount += 1;
      }
    });
    summary.ratingsSynced += realRatingCount;

    const realLikes = lkCountSnap ? lkCountSnap.data().count : normalized.likesCount;
    const realComments = cmCountSnap ? cmCountSnap.data().count : normalized.commentsCount;
    const realChapters = chSnap.size;
    const nextViews = options.resetViews ? 0 : normalized.viewsCount;

    const validIdPattern = /^[a-zA-Z0-9_-]{1,128}$/;
    const existingCreatedBy =
      typeof raw.createdBy === 'string' && validIdPattern.test(raw.createdBy.trim())
        ? raw.createdBy.trim()
        : uid;

    const cleanManga = buildCleanMangaDocument({
      ...normalized,
      id: mDoc.id,
      viewsCount: nextViews,
      likesCount: realLikes,
      commentsCount: realComments,
      chaptersCount: realChapters,
      ratingSum: realRatingSum,
      ratingCount: realRatingCount,
      createdBy: existingCreatedBy,
    });

    const createdAtVal =
      raw.createdAt && typeof (raw.createdAt as { toMillis?: unknown }).toMillis === 'function'
        ? raw.createdAt
        : serverTimestamp();

    // Rewrite full clean document so any missing/shadow legacy keys are repaired.
    await setDoc(doc(db, 'mangas', mDoc.id), {
      ...cleanManga,
      createdAt: createdAtVal,
      updatedAt: serverTimestamp(),
    });
    summary.mangasRepaired += 1;

    for (const cDoc of chSnap.docs) {
      summary.chaptersChecked += 1;
      const cRaw = (cDoc.data() || {}) as Record<string, unknown>;
      const cNorm = normalizeChapter(cDoc.id, mDoc.id, cRaw);
      const validPages = cNorm.pages.filter((p) => isSafeChapterPageUrl(p));

      const needsRepair =
        cRaw.id !== cDoc.id ||
        cRaw.mangaId !== mDoc.id ||
        typeof cRaw.viewsCount !== 'number' ||
        typeof cRaw.number !== 'number' ||
        !cRaw.createdAt ||
        !cRaw.updatedAt ||
        options.resetViews;

      if (needsRepair && validPages.length > 0) {
        const chCreatedBy =
          typeof cRaw.createdBy === 'string' && validIdPattern.test(cRaw.createdBy.trim())
            ? cRaw.createdBy.trim()
            : uid;
        const chCreatedAt =
          cRaw.createdAt &&
          typeof (cRaw.createdAt as { toMillis?: unknown }).toMillis === 'function'
            ? cRaw.createdAt
            : serverTimestamp();

        await setDoc(doc(db, 'mangas', mDoc.id, 'chapters', cDoc.id), {
          id: cDoc.id,
          mangaId: mDoc.id,
          number: cNorm.number,
          title: clampText(cNorm.title, BLUEPRINT_LIMITS.titleMax) || `الفصل ${cNorm.number}`,
          pages: validPages,
          viewsCount: options.resetViews ? 0 : cNorm.viewsCount,
          createdBy: chCreatedBy,
          createdAt: chCreatedAt,
          updatedAt: serverTimestamp(),
        });
        summary.chaptersRepaired += 1;
      }
    }
  }

  return summary;
}

// ============================================================================
// 4. REAL-TIME FIREBASE SUBSCRIPTIONS (Keep Every UI Layer Live-Synced)
// ============================================================================

export function subscribeAllMangas(
  maxItems: number,
  onData: (mangas: MangaItem[], meta: { fromCache: boolean }) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'mangas'), limit(maxItems));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) =>
        normalizeManga(d.id, d.data() as Record<string, unknown>)
      );
      onData(sortByCreatedAtDesc(items), {
        fromCache: Boolean(snap.metadata?.fromCache),
      });
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeGlobalSettings(
  onAds: (ads: AdSettings) => void,
  onButtons: (btns: ButtonSettings) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const unsubAds = onSnapshot(
    doc(db, 'settings', 'ads'),
    (snap) => {
      if (snap.exists()) {
        onAds(normalizeAdSettings(snap.data() as Record<string, unknown>));
      }
    },
    (err) => {
      onError?.(err);
    }
  );
  const unsubBtns = onSnapshot(
    doc(db, 'settings', 'buttons'),
    (snap) => {
      if (snap.exists()) {
        onButtons(normalizeButtonSettings(snap.data() as Record<string, unknown>));
      }
    },
    (err) => {
      onError?.(err);
    }
  );
  return () => {
    unsubAds();
    unsubBtns();
  };
}

export function subscribeMangaChapters(
  mangaId: string,
  maxItems: number,
  onData: (chapters: ChapterItem[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'mangas', mangaId, 'chapters'), limit(maxItems));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) =>
        normalizeChapter(d.id, mangaId, d.data() as Record<string, unknown>)
      );
      onData(sortChaptersAsc(list));
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeUserNotifications(
  uid: string,
  maxItems: number,
  onData: (notifications: UserNotification[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'users', uid, 'notifications'), limit(maxItems));
  return onSnapshot(
    q,
    (snap) => {
      const sorted = snap.docs
        .map((d) => normalizeUserNotification(d.id, uid, d.data() as Record<string, unknown>))
        .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
      onData(sorted);
    },
    (err) => {
      onError?.(err);
    }
  );
}

// ============================================================================
// 5. UNIFIED MUTATION HELPERS (Zero Raw Firestore Calls in UI Components)
// ============================================================================

export async function updateMangaMetadata(
  mangaId: string,
  input: {
    title: string;
    author: string;
    studio: string;
    genre: string;
    workType: MangaItem['workType'];
    releaseYear: number;
    ageRating: MangaItem['ageRating'];
    tags: string[];
    status: MangaItem['status'];
    featured: boolean;
    allowRatings: boolean;
    watermarkEnabled: boolean;
    watermarkText: string;
    coverUrl: string;
    synopsis: string;
  }
): Promise<void> {
  const safeYear = Math.trunc(Number(input.releaseYear));
  const safeTags = input.tags
    .map((t) => clampText(String(t), BLUEPRINT_LIMITS.tagMax))
    .filter(Boolean)
    .slice(0, BLUEPRINT_LIMITS.tagsCountMax);
  await updateDoc(doc(db, 'mangas', mangaId), {
    title: clampText(input.title, BLUEPRINT_LIMITS.titleMax) || 'عمل بدون عنوان',
    author: clampText(input.author, BLUEPRINT_LIMITS.authorMax) || 'غير محدد',
    studio: clampText(input.studio, BLUEPRINT_LIMITS.studioMax),
    genre: clampText(input.genre, BLUEPRINT_LIMITS.genreMax) || 'أكشن',
    workType:
      input.workType === 'manhwa' || input.workType === 'manhua' || input.workType === 'oneshot'
        ? input.workType
        : 'manga',
    releaseYear: Number.isFinite(safeYear) && safeYear >= 1950 && safeYear <= 2035 ? safeYear : 2026,
    ageRating:
      input.ageRating === '13+' || input.ageRating === '16+' || input.ageRating === '18+'
        ? input.ageRating
        : 'all',
    tags: safeTags,
    status: input.status === 'completed' || input.status === 'hiatus' ? input.status : 'ongoing',
    featured: Boolean(input.featured),
    allowComments: false,
    allowRatings: Boolean(input.allowRatings),
    watermarkEnabled: Boolean(input.watermarkEnabled),
    watermarkText: clampText(input.watermarkText || 'X-Manga', 40) || 'X-Manga',
    coverUrl: isSafeCoverUrl(input.coverUrl)
      ? input.coverUrl.trim()
      : BUNDLED_ARTWORK.coverCrimsonEclipse,
    synopsis: clampText(input.synopsis, BLUEPRINT_LIMITS.synopsisMax) || 'لا يوجد وصف متاح حالياً.',
    updatedAt: serverTimestamp(),
  });
}

export async function deleteCommentDoc(mangaId: string, commentId: string): Promise<void> {
  await deleteDoc(doc(db, 'mangas', mangaId, 'comments', commentId));
}

export async function submitCommentReport(params: {
  mangaId: string;
  mangaTitle: string;
  comment: MangaComment;
  reporterUid: string;
  reporterName: string;
  reason: ReportReason;
  details: string;
}): Promise<string> {
  const reportId = generateSafeId('rp');
  const actorUid = getActiveAuthUid(params.reporterUid);
  await setDoc(doc(db, 'reports', reportId), {
    id: reportId,
    targetType: 'comment',
    mangaId: params.mangaId,
    mangaTitle: clampText(params.mangaTitle, BLUEPRINT_LIMITS.titleMax) || 'Manga Series',
    commentId: params.comment.id,
    commentText: clampText(params.comment.text, BLUEPRINT_LIMITS.commentMax) || '...',
    commentAuthorId: params.comment.userId,
    commentAuthorName: clampText(params.comment.authorName, BLUEPRINT_LIMITS.displayNameMax) || 'Reader',
    reporterId: actorUid,
    reporterName: clampText(params.reporterName, BLUEPRINT_LIMITS.displayNameMax) || 'Reader',
    reason: params.reason,
    details: clampText(params.details, BLUEPRINT_LIMITS.reportDetailsMax),
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return reportId;
}

export async function markNotificationRead(uid: string, notifId: string): Promise<void> {
  await updateDoc(doc(db, 'users', uid, 'notifications', notifId), {
    read: true,
  });
}

export async function markAllNotificationsRead(uid: string, notifIds: string[]): Promise<void> {
  if (notifIds.length === 0) return;
  for (let i = 0; i < notifIds.length; i += 100) {
    const batch = writeBatch(db);
    notifIds.slice(i, i + 100).forEach((id) => {
      batch.update(doc(db, 'users', uid, 'notifications', id), { read: true });
    });
    await batch.commit();
  }
}

export async function deleteNotificationDoc(uid: string, notifId: string): Promise<void> {
  await deleteDoc(doc(db, 'users', uid, 'notifications', notifId));
}

export {
  checkChapterHasStoredChunks,
  deleteChapterAndChunks,
  deleteChapterChunksOnly,
  hasChunkedPages,
  resolveChapterPages,
  saveChapterWithChunks,
};
