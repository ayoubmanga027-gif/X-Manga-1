import {
  collection,
  getCountFromServer,
  getDocs,
  limit,
  query,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth, db } from '../firebase';
import { MangaItem } from '../types';
import { getPhotosPermissionBucket, PermBucket } from './appPermissions';
import { hasChunkedPages } from './chapterChunks';
import { getOfflineCacheStats } from './offlineChapterCache';

export interface FirestoreStatsResult {
  reachable: boolean;
  httpStatus: number | null;
  latencyMs: number | null;
  databaseId: string;
  projectId: string;
  mangasCount: number;
  usersCount: number;
  reportsCount: number;
  chaptersCount: number;
  chunkDocsCount: number;
  estimatedDbMediaKb: number;
  errorMessage: string | null;
}

export type StorageProbeState = 'ready' | 'restricted' | 'missing_bucket' | 'unreachable' | 'offline';

export interface StorageStatsResult {
  bucket: string;
  state: StorageProbeState;
  reachable: boolean;
  httpStatus: number | null;
  latencyMs: number | null;
  sampleFilesCount: number | null;
  errorMessage: string | null;
}

export interface LocalStorageStatsResult {
  cachedChapters: number;
  usedMb: number | null;
  quotaMb: number | null;
  persisted: boolean | null;
  photosPermission: PermBucket;
}

export interface AuthHealthResult {
  signedIn: boolean;
  emailVerified: boolean;
  email: string;
  uid: string;
}

export interface SystemAccessDiagnostics {
  checkedAt: number;
  online: boolean;
  firestore: FirestoreStatsResult;
  storage: StorageStatsResult;
  local: LocalStorageStatsResult;
  auth: AuthHealthResult;
}

const PROBE_TIMEOUT_MS = 7000;

async function fetchWithTiming(url: string, timeoutMs = PROBE_TIMEOUT_MS): Promise<{
  ok: boolean;
  status: number;
  latencyMs: number;
  text: string;
}> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = window.setTimeout(() => controller?.abort(), timeoutMs);
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: controller?.signal,
    });
    const latencyMs = Math.max(
      1,
      Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0)
    );
    let text = '';
    try {
      text = await res.text();
    } catch {
      text = '';
    }
    return { ok: res.ok, status: res.status, latencyMs, text };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function runSystemAccessDiagnostics(
  mangas: MangaItem[]
): Promise<SystemAccessDiagnostics> {
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  const projectId = firebaseConfig.projectId || '';
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const apiKey = firebaseConfig.apiKey || '';
  const bucket = (firebaseConfig.storageBucket || '').trim();

  const authState: AuthHealthResult = {
    signedIn: Boolean(auth.currentUser),
    emailVerified: Boolean(auth.currentUser?.emailVerified),
    email: auth.currentUser?.email || '',
    uid: auth.currentUser?.uid || '',
  };

  // 1. Firestore reachability + real counts
  const firestore: FirestoreStatsResult = {
    reachable: false,
    httpStatus: null,
    latencyMs: null,
    databaseId,
    projectId,
    mangasCount: mangas.length,
    usersCount: 0,
    reportsCount: 0,
    chaptersCount: 0,
    chunkDocsCount: 0,
    estimatedDbMediaKb: 0,
    errorMessage: null,
  };

  const firestoreProbeTask = (async () => {
    if (!online) {
      firestore.errorMessage = 'offline';
      return;
    }
    try {
      const restUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/${encodeURIComponent(databaseId)}/documents/test/connection?key=${encodeURIComponent(
        apiKey
      )}`;
      const res = await fetchWithTiming(restUrl);
      firestore.httpStatus = res.status;
      firestore.latencyMs = res.latencyMs;
      // 200 or 404 (doc not found) both prove live Cloud Firestore endpoint responded properly
      firestore.reachable = res.status === 200 || res.status === 404 || res.status === 403;
    } catch (err) {
      firestore.errorMessage = err instanceof Error ? err.message : 'probe_failed';
    }

    try {
      const [mangasCnt, usersCnt, reportsCnt] = await Promise.all([
        getCountFromServer(collection(db, 'mangas')).catch(() => null),
        getCountFromServer(collection(db, 'users')).catch(() => null),
        getCountFromServer(collection(db, 'reports')).catch(() => null),
      ]);
      if (mangasCnt) firestore.mangasCount = mangasCnt.data().count;
      if (usersCnt) firestore.usersCount = usersCnt.data().count;
      if (reportsCnt) firestore.reportsCount = reportsCnt.data().count;
      if (mangasCnt || usersCnt || reportsCnt) {
        firestore.reachable = true;
      }
    } catch (err) {
      if (!firestore.errorMessage) {
        firestore.errorMessage = err instanceof Error ? err.message : 'count_failed';
      }
    }

    // Estimate stored cover sizes directly from already-loaded mangas
    let totalBytes = 0;
    for (const m of mangas) {
      if (m.coverUrl && m.coverUrl.startsWith('data:image/')) {
        totalBytes += m.coverUrl.length;
      }
    }

    // Real bounded sample of chapters & chunks (max 15 series to stay quota-friendly)
    const sampleSeries = mangas.slice(0, 15);
    let totalChapters = 0;
    let totalChunkDocs = 0;

    for (let i = 0; i < sampleSeries.length; i += 3) {
      const slice = sampleSeries.slice(i, i + 3);
      const results = await Promise.all(
        slice.map(async (m) => {
          try {
            const chSnap = await getDocs(query(collection(db, 'mangas', m.id, 'chapters'), limit(100)));
            let localChunks = 0;
            let localBytes = 0;
            const chunkedDocs = chSnap.docs.filter((d) => {
              const rawPages = d.data()?.pages;
              return Array.isArray(rawPages) && hasChunkedPages(rawPages);
            });
            for (const chDoc of chunkedDocs.slice(0, 8)) {
              try {
                const cCount = await getCountFromServer(
                  collection(db, 'mangas', m.id, 'chapters', chDoc.id, 'chunks')
                );
                localChunks += cCount.data().count;
                const rawPages = chDoc.data()?.pages;
                const pageCount = Array.isArray(rawPages) ? rawPages.length : 0;
                // Average compact WebP page stored inside chunks (~56KB base64 chars)
                localBytes += pageCount * 56000;
              } catch {
                // ignore single chapter count failure
              }
            }
            return { chCount: chSnap.size, localChunks, localBytes };
          } catch {
            return { chCount: m.chaptersCount || 0, localChunks: 0, localBytes: 0 };
          }
        })
      );
      for (const r of results) {
        totalChapters += r.chCount;
        totalChunkDocs += r.localChunks;
        totalBytes += r.localBytes;
      }
    }

    firestore.chaptersCount = totalChapters;
    firestore.chunkDocsCount = totalChunkDocs;
    firestore.estimatedDbMediaKb = Math.round(totalBytes / 1024);
  })();

  // 2. Firebase Storage bucket reachability probe
  const storage: StorageStatsResult = {
    bucket,
    state: online ? 'unreachable' : 'offline',
    reachable: false,
    httpStatus: null,
    latencyMs: null,
    sampleFilesCount: null,
    errorMessage: null,
  };

  const storageProbeTask = (async () => {
    if (!online) {
      storage.state = 'offline';
      return;
    }
    if (!bucket) {
      storage.state = 'missing_bucket';
      return;
    }
    try {
      const storageUrl = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
        bucket
      )}/o?maxResults=5`;
      const res = await fetchWithTiming(storageUrl);
      storage.httpStatus = res.status;
      storage.latencyMs = res.latencyMs;

      if (res.status === 200) {
        storage.state = 'ready';
        storage.reachable = true;
        try {
          const json = JSON.parse(res.text) as { items?: unknown[] };
          storage.sampleFilesCount = Array.isArray(json.items) ? json.items.length : 0;
        } catch {
          storage.sampleFilesCount = 0;
        }
      } else if (res.status === 403 || res.status === 401) {
        storage.state = 'restricted';
        storage.reachable = true;
      } else if (res.status === 404) {
        storage.state = 'missing_bucket';
        storage.reachable = false;
      } else {
        storage.state = 'unreachable';
        storage.reachable = false;
        storage.errorMessage = `HTTP ${res.status}`;
      }
    } catch (err) {
      storage.state = 'unreachable';
      storage.reachable = false;
      storage.errorMessage = err instanceof Error ? err.message : 'network_error';
    }
  })();

  // 3. Local IndexedDB & device storage estimate
  const local: LocalStorageStatsResult = {
    cachedChapters: 0,
    usedMb: null,
    quotaMb: null,
    persisted: null,
    photosPermission: getPhotosPermissionBucket(),
  };

  const localProbeTask = (async () => {
    try {
      const stats = await getOfflineCacheStats();
      local.cachedChapters = stats.cachedChapters;
    } catch {
      // ignore IndexedDB failure
    }
    if (typeof navigator !== 'undefined' && navigator.storage) {
      try {
        if (typeof navigator.storage.estimate === 'function') {
          const est = await navigator.storage.estimate();
          if (typeof est.usage === 'number') {
            local.usedMb = Number((est.usage / (1024 * 1024)).toFixed(2));
          }
          if (typeof est.quota === 'number' && est.quota > 0) {
            local.quotaMb = Math.round(est.quota / (1024 * 1024));
          }
        }
        if (typeof navigator.storage.persisted === 'function') {
          local.persisted = await navigator.storage.persisted();
        }
      } catch {
        // ignore storage estimate failure
      }
    }
  })();

  await Promise.all([firestoreProbeTask, storageProbeTask, localProbeTask]);

  return {
    checkedAt: Date.now(),
    online,
    firestore,
    storage,
    local,
    auth: authState,
  };
}
