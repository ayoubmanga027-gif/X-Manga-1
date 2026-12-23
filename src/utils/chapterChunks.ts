import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  getDocsFromCache,
  getDocsFromServer,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth, db, isOfflineOrNetworkError } from '../firebase';
import {
  computeTunnelBreatherMs,
  getCurrentNetworkHealth,
  NetworkHealthSnapshot,
  probeLiveNetworkHealth,
  recordTransferFailure,
  recordTransferSample,
  setChapterUploadBusy,
} from './networkHealth';
import {
  computeDraftUploadSignature,
  computePagesSignature,
  deleteCachedChapter,
  getCachedChapterRecord,
  isLowDataOrOffline,
  saveCachedChapterPages,
} from './offlineChapterCache';
import {
  checkFirebaseStorageAvailable,
  compressChapterPageToDataUrl,
  isVpnSafeUploadMode,
  sanitizeStorageFileName,
  uploadRawFileToFirebaseStorage,
} from './storageUpload';

const MAX_ITEMS_PER_CHUNK = 4;
const MAX_CHUNK_CHARS = 740000;
const VPN_MAX_ITEMS_PER_CHUNK = 1;
const VPN_MAX_CHUNK_CHARS = 420000;
const CHUNK_WRITE_TIMEOUT_MS = 75000;
const CHUNK_PREFIX = 'chunk://';

interface ChunkPayload {
  id: string;
  index: number;
  items: string[];
}

interface DraftUploadCheckpoint {
  targetChapterId: string;
  chunkPrefix: string;
  nextRawIndex: number;
  nextChunkIndex: number;
  chapterPages: string[];
  createdChunkIds: string[];
}

// Resumable in-session upload checkpoints so a temporary VPN drop never forces
// re-uploading 30+ already-transferred images from 0%.
const draftCheckpoints = new Map<string, DraftUploadCheckpoint>();

export function hasChunkedPages(pages: string[]): boolean {
  return pages.some((p) => typeof p === 'string' && p.startsWith(CHUNK_PREFIX));
}

/**
 * Lightweight 1-read check used by the Owner Dashboard to detect any chapter
 * whose metadata lists chunk:// pointers but whose image chunks are missing.
 */
export async function checkChapterHasStoredChunks(
  mangaId: string,
  chapterId: string,
  pages: string[]
): Promise<boolean> {
  if (!hasChunkedPages(pages)) return true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  try {
    const chunksRef = collection(db, 'mangas', mangaId, 'chapters', chapterId, 'chunks');
    const snap = await getDocsFromServer(query(chunksRef, limit(1)));
    return !snap.empty;
  } catch {
    return true;
  }
}

export function buildChunkedChapterPayload(
  rawPages: string[],
  chunkPrefix = 'c',
  compactForVpn = false
): {
  chapterPages: string[];
  chunks: ChunkPayload[];
} {
  const chunks: ChunkPayload[] = [];
  const chapterPages: string[] = [];
  const safePrefix = chunkPrefix.replace(/[^a-zA-Z0-9_-]/g, '') || 'c';
  const maxItems = compactForVpn ? VPN_MAX_ITEMS_PER_CHUNK : MAX_ITEMS_PER_CHUNK;
  const maxChars = compactForVpn ? VPN_MAX_CHUNK_CHARS : MAX_CHUNK_CHARS;

  let currentItems: string[] = [];
  let currentChars = 0;

  const flushChunk = () => {
    if (currentItems.length === 0) return;
    const idx = chunks.length;
    const chunkId = `${safePrefix}_${idx}`;
    chunks.push({
      id: chunkId,
      index: idx,
      items: currentItems,
    });
    currentItems = [];
    currentChars = 0;
  };

  for (const page of rawPages) {
    const trimmed = page.trim();
    if (!trimmed) continue;

    if (!trimmed.startsWith('data:image/')) {
      chapterPages.push(trimmed);
      continue;
    }

    if (
      currentItems.length >= maxItems ||
      (currentItems.length > 0 && currentChars + trimmed.length > maxChars)
    ) {
      flushChunk();
    }

    const targetChunkIdx = chunks.length;
    const targetChunkId = `${safePrefix}_${targetChunkIdx}`;
    const itemIdx = currentItems.length;
    currentItems.push(trimmed);
    currentChars += trimmed.length;
    chapterPages.push(`${CHUNK_PREFIX}${targetChunkId}/${itemIdx}`);
  }

  flushChunk();
  return { chapterPages, chunks };
}

export async function deleteChapterChunksOnly(
  mangaId: string,
  chapterId: string,
  keepIds?: Set<string>
): Promise<void> {
  const chunksRef = collection(db, 'mangas', mangaId, 'chapters', chapterId, 'chunks');

  while (true) {
    const snap = await getDocs(query(chunksRef, limit(150)));
    if (snap.empty) return;

    const toDelete = keepIds ? snap.docs.filter((d) => !keepIds.has(d.id)) : snap.docs;
    if (toDelete.length === 0) return;

    for (let i = 0; i < toDelete.length; i += 40) {
      const batch = writeBatch(db);
      toDelete.slice(i, i + 40).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }

    if (snap.docs.length < 150) return;
  }
}

async function withWriteTimeout<T>(promise: Promise<T>, timeoutMs = CHUNK_WRITE_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('deadline-exceeded'));
    }, timeoutMs);
    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function makeFirestoreTaggedError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

/**
 * Stateless HTTP Firestore REST commit with real AbortController socket cancellation.
 * Unlike Firestore SDK's persistent Listen/Write WebChannel, this never shares or stalls
 * the app's download channel and cancels hung VPN sockets cleanly without ghost retries.
 */
async function commitChunkViaRest(params: {
  mangaId: string;
  chapterId: string;
  chunk: ChunkPayload;
  uid: string;
  idToken: string;
  timeoutMs: number;
}): Promise<{ bytesSent: number; elapsedMs: number }> {
  const { mangaId, chapterId, chunk, uid, idToken, timeoutMs } = params;
  const projectId = firebaseConfig.projectId;
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const apiKey = firebaseConfig.apiKey;
  const docName = `projects/${projectId}/databases/${databaseId}/documents/mangas/${mangaId}/chapters/${chapterId}/chunks/${chunk.id}`;
  const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents:commit?key=${encodeURIComponent(
    apiKey
  )}`;

  const body = JSON.stringify({
    writes: [
      {
        update: {
          name: docName,
          fields: {
            id: { stringValue: chunk.id },
            mangaId: { stringValue: mangaId },
            chapterId: { stringValue: chapterId },
            index: { integerValue: String(chunk.index) },
            items: {
              arrayValue: {
                values: chunk.items.map((item) => ({ stringValue: item })),
              },
            },
            createdBy: { stringValue: uid },
          },
        },
        updateTransforms: [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ],
        currentDocument: { exists: false },
      },
    ],
  });

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = window.setTimeout(() => controller?.abort(), timeoutMs);
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body,
      signal: controller?.signal,
    });
    const elapsedMs = Math.max(
      20,
      Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0)
    );

    if (res.ok) {
      return { bytesSent: body.length, elapsedMs };
    }

    let errPayload = '';
    try {
      errPayload = await res.text();
    } catch {
      errPayload = '';
    }
    const lower = errPayload.toLowerCase();

    // Resuming a previously checkpointed chunk that already committed remotely
    if (res.status === 409 || lower.includes('already_exists')) {
      return { bytesSent: body.length, elapsedMs };
    }
    if (res.status === 403 || lower.includes('permission_denied')) {
      throw makeFirestoreTaggedError('permission-denied', `permission-denied: ${errPayload}`);
    }
    if (res.status === 401 || lower.includes('unauthenticated')) {
      throw makeFirestoreTaggedError('unauthenticated', `unauthenticated: ${errPayload}`);
    }
    if (res.status === 400 || lower.includes('invalid_argument')) {
      throw makeFirestoreTaggedError('invalid-argument', `invalid-argument: ${errPayload}`);
    }
    if (res.status === 429 || lower.includes('resource_exhausted')) {
      throw makeFirestoreTaggedError('resource-exhausted', `resource-exhausted: ${errPayload}`);
    }

    throw makeFirestoreTaggedError('unavailable', `HTTP ${res.status}: ${errPayload}`);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw makeFirestoreTaggedError('deadline-exceeded', 'deadline-exceeded');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

function isFatalFirestoreError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '').toLowerCase()
      : '';
  return (
    code === 'permission-denied' ||
    code === 'invalid-argument' ||
    code === 'unauthenticated' ||
    code === 'resource-exhausted' ||
    msg.includes('permission-denied') ||
    msg.includes('invalid-argument') ||
    msg.includes('unauthenticated') ||
    msg.includes('resource-exhausted')
  );
}

async function uploadSingleChunkAdaptive(params: {
  mangaId: string;
  chapterId: string;
  chunk: ChunkPayload;
  uid: string;
}): Promise<{ elapsedMs: number; snapshot: NetworkHealthSnapshot }> {
  const { mangaId, chapterId, chunk, uid } = params;
  const chunkRef = doc(db, 'mangas', mangaId, 'chapters', chapterId, 'chunks', chunk.id);
  const approxPayloadBytes =
    chunk.items.reduce((sum, s) => sum + s.length, 0) + 512;

  // Prefer stateless REST commit when authenticated user token is available
  let idToken: string | null = null;
  try {
    if (auth.currentUser) {
      idToken = await auth.currentUser.getIdToken();
    }
  } catch {
    idToken = null;
  }

  if (idToken && typeof fetch === 'function') {
    let lastErr: unknown;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const health = getCurrentNetworkHealth();
      if (!health.online) {
        throw makeFirestoreTaggedError('unavailable', 'the client is offline');
      }
      try {
        const { bytesSent, elapsedMs } = await commitChunkViaRest({
          mangaId,
          chapterId,
          chunk,
          uid,
          idToken,
          timeoutMs: health.recommendedTimeoutMs,
        });
        const snapshot = recordTransferSample(bytesSent, elapsedMs);
        return { elapsedMs, snapshot };
      } catch (err) {
        lastErr = err;
        if (isFatalFirestoreError(err)) {
          throw err;
        }
        recordTransferFailure();
        if (attempt < 3) {
          const waitMs = 1200 * attempt;
          await new Promise<void>((res) => window.setTimeout(res, waitMs));
        }
      }
    }
    throw lastErr;
  }

  // Fallback to Firestore SDK single-flight write
  const health = getCurrentNetworkHealth();
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    await withWriteTimeout(
      setDoc(chunkRef, {
        id: chunk.id,
        mangaId,
        chapterId,
        index: chunk.index,
        items: chunk.items,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
      Math.max(CHUNK_WRITE_TIMEOUT_MS, health.recommendedTimeoutMs)
    );
    const elapsedMs = Math.max(
      20,
      Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0)
    );
    const snapshot = recordTransferSample(approxPayloadBytes, elapsedMs);
    return { elapsedMs, snapshot };
  } catch (err) {
    recordTransferFailure();
    throw err;
  }
}

async function writeDocWithTimeout(fn: () => Promise<void>, timeoutMs = 65000): Promise<void> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await withWriteTimeout(fn(), timeoutMs);
      return;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      if (msg.includes('deadline-exceeded') || isFatalFirestoreError(err)) {
        throw err;
      }
      if (attempt < 3) {
        await new Promise<void>((res) => window.setTimeout(res, 1000 * attempt));
      }
    }
  }
  throw lastError;
}

export async function saveChapterWithChunks(params: {
  mangaId: string;
  chapterId: string;
  isEdit: boolean;
  number: number;
  title: string;
  rawPages: string[];
  pageFiles?: (File | null)[];
  uid: string;
  onProgress?: (
    donePages: number,
    totalPages: number,
    network?: NetworkHealthSnapshot,
    uploadedBytes?: number,
    totalBytes?: number
  ) => void;
}): Promise<void> {
  const { mangaId, chapterId, isEdit, number, title, rawPages, pageFiles, uid, onProgress } = params;

  const entries: { url: string; file: File | null; byteSize: number }[] = [];
  for (let i = 0; i < rawPages.length; i += 1) {
    const file = pageFiles?.[i] instanceof File ? pageFiles[i] : null;
    const url = (rawPages[i] || '').trim();
    if (!url && !file) continue;
    const byteSize = file
      ? file.size
      : url.startsWith('data:image/')
      ? Math.round((url.length * 3) / 4)
      : 0;
    entries.push({ url, file, byteSize });
  }

  const totalBytes = entries.reduce((sum, item) => sum + item.byteSize, 0);
  const sig = computeDraftUploadSignature(
    entries.map((e) => e.url),
    entries.map((e) => e.file)
  );
  const draftKey = `${mangaId}::${isEdit ? chapterId : 'new'}::${sig}`;

  let checkpoint = draftCheckpoints.get(draftKey);
  if (!checkpoint) {
    checkpoint = {
      targetChapterId: chapterId,
      chunkPrefix: isEdit ? `r${Date.now().toString(36)}` : 'c',
      nextRawIndex: 0,
      nextChunkIndex: 0,
      chapterPages: [],
      createdChunkIds: [],
    };
    draftCheckpoints.set(draftKey, checkpoint);
  }

  const effectiveChapterId = checkpoint.targetChapterId;
  const chapterRef = doc(db, 'mangas', mangaId, 'chapters', effectiveChapterId);

  let uploadedBytes = 0;
  for (let i = 0; i < checkpoint.nextRawIndex && i < entries.length; i += 1) {
    uploadedBytes += entries[i].byteSize;
  }

  setChapterUploadBusy(true);
  try {
    // Active RTT probe + Storage bucket check before uploading page #1
    const [initialHealth, storageAvailable] = await Promise.all([
      probeLiveNetworkHealth(true),
      entries.some((e) => e.file !== null) ? checkFirebaseStorageAvailable() : Promise.resolve(false),
    ]);
    onProgress?.(checkpoint.nextRawIndex, entries.length, initialHealth, uploadedBytes, totalBytes);

    // Keep at most ONE encoded data URL buffered across chunk boundary so RAM stays flat on 25MB+ batches
    let bufferedEntry: { index: number; dataUrl: string; byteSize: number } | null = null;
    let useStorage = storageAvailable;

    while (checkpoint.nextRawIndex < entries.length) {
      const current = entries[checkpoint.nextRawIndex];

      // 1) Already-hosted external URL (no file attached)
      if (!current.file && !current.url.startsWith('data:image/')) {
        checkpoint.chapterPages.push(current.url);
        checkpoint.nextRawIndex += 1;
        onProgress?.(
          checkpoint.nextRawIndex,
          entries.length,
          getCurrentNetworkHealth(),
          uploadedBytes,
          totalBytes
        );
        continue;
      }

      // 2) Direct raw File upload to Firebase Storage when the bucket is enabled
      if (current.file && useStorage) {
        const safeName = sanitizeStorageFileName(current.file.name || `page_${checkpoint.nextRawIndex + 1}.jpg`);
        const storagePath = `chapters/${mangaId}/${effectiveChapterId}/${String(
          checkpoint.nextRawIndex + 1
        ).padStart(3, '0')}_${Date.now()}_${safeName}`;
        const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        try {
          const downloadUrl = await uploadRawFileToFirebaseStorage(current.file, storagePath);
          const elapsedMs = Math.max(
            20,
            Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0)
          );
          const snap = recordTransferSample(current.file.size, elapsedMs);
          checkpoint.chapterPages.push(downloadUrl);
          uploadedBytes += current.file.size;
          checkpoint.nextRawIndex += 1;
          onProgress?.(checkpoint.nextRawIndex, entries.length, snap, uploadedBytes, totalBytes);
          continue;
        } catch (err) {
          const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
          // If Storage rules reject or bucket is missing, switch seamlessly to Firestore chunk upload
          if (
            msg.includes('storage/unauthorized') ||
            msg.includes('storage/bucket-not-found') ||
            msg.includes('storage/object-not-found') ||
            msg.includes('404') ||
            msg.includes('403')
          ) {
            useStorage = false;
          } else {
            recordTransferFailure();
            throw err;
          }
        }
      }

      // 3) Stream-encode & upload via high-capacity Cloud Firestore chunk docs (<= 740KB/chunk)
      const liveHealth = getCurrentNetworkHealth();
      const forceCompact =
        liveHealth.isConstrained || isVpnSafeUploadMode() || isLowDataOrOffline();
      const maxItems = forceCompact ? liveHealth.recommendedPagesPerChunk : MAX_ITEMS_PER_CHUNK;
      const maxChars = forceCompact ? liveHealth.recommendedMaxChunkChars : MAX_CHUNK_CHARS;

      const items: string[] = [];
      const pointers: string[] = [];
      let chars = 0;
      let chunkBytes = 0;
      let cursor = checkpoint.nextRawIndex;
      const chunkId = `${checkpoint.chunkPrefix}_${checkpoint.nextChunkIndex}`;

      while (cursor < entries.length && items.length < maxItems) {
        const entry = entries[cursor];
        if (!entry.file && !entry.url.startsWith('data:image/')) {
          break;
        }

        let encodedDataUrl: string;
        if (bufferedEntry && bufferedEntry.index === cursor) {
          encodedDataUrl = bufferedEntry.dataUrl;
          bufferedEntry = null;
        } else if (entry.file) {
          encodedDataUrl = await compressChapterPageToDataUrl(entry.file);
        } else {
          encodedDataUrl = entry.url;
        }

        if (items.length > 0 && chars + encodedDataUrl.length > maxChars) {
          // Hold this single already-encoded page for the very next chunk so we never re-encode it
          bufferedEntry = { index: cursor, dataUrl: encodedDataUrl, byteSize: entry.byteSize };
          break;
        }

        const itemIdx = items.length;
        items.push(encodedDataUrl);
        chars += encodedDataUrl.length;
        chunkBytes += entry.byteSize;
        pointers.push(`${CHUNK_PREFIX}${chunkId}/${itemIdx}`);
        cursor += 1;
      }

      const chunk: ChunkPayload = {
        id: chunkId,
        index: checkpoint.nextChunkIndex,
        items,
      };
      const chunkPath = `mangas/${mangaId}/chapters/${effectiveChapterId}/chunks/${chunk.id}`;

      try {
        const { elapsedMs, snapshot } = await uploadSingleChunkAdaptive({
          mangaId,
          chapterId: effectiveChapterId,
          chunk,
          uid,
        });

        checkpoint.chapterPages.push(...pointers);
        checkpoint.createdChunkIds.push(chunk.id);
        checkpoint.nextChunkIndex += 1;
        checkpoint.nextRawIndex = cursor;
        uploadedBytes += chunkBytes;

        onProgress?.(checkpoint.nextRawIndex, entries.length, snapshot, uploadedBytes, totalBytes);

        if (checkpoint.nextRawIndex < entries.length) {
          const pauseMs = computeTunnelBreatherMs(elapsedMs);
          if (pauseMs > 0) {
            await new Promise<void>((res) => window.setTimeout(res, pauseMs));
          }
        }
      } catch (err) {
        if (err instanceof Error) {
          (err as Error & { firestorePath?: string }).firestorePath = chunkPath;
        }
        if (isFatalFirestoreError(err)) {
          draftCheckpoints.delete(draftKey);
          if (checkpoint.createdChunkIds.length > 0) {
            await Promise.allSettled(
              checkpoint.createdChunkIds.map((id) =>
                deleteDoc(doc(db, 'mangas', mangaId, 'chapters', effectiveChapterId, 'chunks', id))
              )
            );
          }
        }
        throw err;
      }
    }

    // All pages uploaded! Atomically write or update the chapter metadata document.
    try {
      if (isEdit) {
        await writeDocWithTimeout(() =>
          updateDoc(chapterRef, {
            number,
            title,
            pages: checkpoint.chapterPages,
            updatedAt: serverTimestamp(),
          })
        );
        const keepIds = new Set(checkpoint.createdChunkIds);
        draftCheckpoints.delete(draftKey);
        try {
          await deleteChapterChunksOnly(mangaId, effectiveChapterId, keepIds);
        } catch {
          // Stale chunk cleanup is best-effort once updated chapter is live
        }
      } else {
        await writeDocWithTimeout(() =>
          setDoc(chapterRef, {
            id: effectiveChapterId,
            mangaId,
            number,
            title,
            pages: checkpoint.chapterPages,
            viewsCount: 0,
            createdBy: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
        draftCheckpoints.delete(draftKey);
      }
    } catch (err) {
      if (err instanceof Error && !('firestorePath' in err)) {
        (err as Error & { firestorePath?: string }).firestorePath =
          `mangas/${mangaId}/chapters/${effectiveChapterId}`;
      }
      if (isFatalFirestoreError(err)) {
        draftCheckpoints.delete(draftKey);
      }
      throw err;
    }

    // Only cache when raw URLs are already strings (avoid writing 25MB+ raw buffers right after upload)
    if (entries.every((e) => !e.file && Boolean(e.url))) {
      void saveCachedChapterPages(
        mangaId,
        effectiveChapterId,
        entries.map((e) => e.url),
        computePagesSignature(checkpoint.chapterPages)
      );
    }
  } finally {
    setChapterUploadBusy(false);
  }
}

function parseChunkPointer(entry: string): { chunkId: string; itemIdx: number } | null {
  const cleanEntry = entry.trim();
  if (!cleanEntry.startsWith(CHUNK_PREFIX)) return null;
  const rest = cleanEntry.slice(CHUNK_PREFIX.length);
  const slashIdx = rest.indexOf('/');
  if (slashIdx <= 0) return null;
  const chunkId = rest.slice(0, slashIdx).trim();
  const itemIdx = Number(rest.slice(slashIdx + 1).trim());
  if (!chunkId || !Number.isFinite(itemIdx) || itemIdx < 0) return null;
  return { chunkId, itemIdx: Math.trunc(itemIdx) };
}

function addChunkDocsToMap(
  docs: { id: string; data: () => unknown }[],
  chunkMap: Map<string, string[]>
) {
  docs.forEach((d) => {
    const data = d.data() as { id?: string; items?: unknown } | undefined;
    const items = Array.isArray(data?.items)
      ? data.items.filter((x): x is string => typeof x === 'string')
      : [];
    if (items.length > 0) {
      chunkMap.set(d.id, items);
      if (typeof data?.id === 'string' && data.id.trim()) {
        chunkMap.set(data.id.trim(), items);
      }
    }
  });
}

export async function resolveChapterPages(
  mangaId: string,
  chapterId: string,
  pages: string[],
  options?: { forceServer?: boolean }
): Promise<string[]> {
  const expectedSig = computePagesSignature(pages);
  if (!hasChunkedPages(pages)) {
    if (pages.length > 0) {
      void saveCachedChapterPages(mangaId, chapterId, pages, expectedSig);
    }
    return pages;
  }

  const forceServer = Boolean(options?.forceServer);
  const isBrowserOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  const cachedRecord = await getCachedChapterRecord(mangaId, chapterId);
  const cachedPages = cachedRecord?.pages ?? null;
  const cacheMatchesRevision = Boolean(
    cachedRecord &&
      cachedRecord.sourceSig === expectedSig &&
      cachedRecord.pages.length === pages.length
  );
  const canReuseCache =
    Boolean(cachedPages) &&
    cachedPages!.length === pages.length &&
    cachedPages!.every((p) => Boolean(p) && !p.startsWith(CHUNK_PREFIX)) &&
    (cacheMatchesRevision || !isBrowserOnline);

  if (!forceServer && canReuseCache && cachedPages) {
    return cachedPages;
  }

  const neededChunkIds = new Set<string>();
  for (const entry of pages) {
    const parsed = parseChunkPointer(entry);
    if (parsed) neededChunkIds.add(parsed.chunkId);
  }

  const chunksRef = collection(db, 'mangas', mangaId, 'chapters', chapterId, 'chunks');
  const chunksQuery = query(chunksRef, limit(250));
  const chunkMap = new Map<string, string[]>();
  const offlineMode = isLowDataOrOffline();

  let confirmedEmptyFromServer = false;
  try {
    const shouldQueryServer = forceServer || (!cacheMatchesRevision && isBrowserOnline);
    const snap = shouldQueryServer
      ? await getDocsFromServer(chunksQuery)
      : offlineMode
      ? await getDocsFromCache(chunksQuery).catch(() => getDocs(chunksQuery))
      : await getDocs(chunksQuery);
    addChunkDocsToMap(snap.docs, chunkMap);
    if (shouldQueryServer && snap.empty) {
      confirmedEmptyFromServer = true;
    }
  } catch (err) {
    try {
      const cached = await getDocsFromCache(chunksQuery);
      addChunkDocsToMap(cached.docs, chunkMap);
    } catch {
      if (canReuseCache && cachedPages) {
        return cachedPages;
      }
      if (!isOfflineOrNetworkError(err)) {
        throw err;
      }
    }
  }

  const hasMissingChunks = () => {
    for (const id of neededChunkIds) {
      if (!chunkMap.has(id)) return true;
    }
    return false;
  };

  if (!forceServer && !confirmedEmptyFromServer && hasMissingChunks() && isBrowserOnline) {
    try {
      const serverSnap = await getDocsFromServer(chunksQuery);
      addChunkDocsToMap(serverSnap.docs, chunkMap);
      if (serverSnap.empty) {
        confirmedEmptyFromServer = true;
      }
    } catch {
      // Keep cached items; per-chunk fetch below handles missing ones
    }
  }

  const fetchMissingChunksPass = async (ids: string[], batchSize: number) => {
    for (let i = 0; i < ids.length; i += batchSize) {
      const slice = ids.slice(i, i + batchSize);
      const fetched = await Promise.allSettled(
        slice.map((chunkId) => getDocFromServer(doc(chunksRef, chunkId)))
      );
      fetched.forEach((res) => {
        if (res.status === 'fulfilled' && res.value.exists()) {
          addChunkDocsToMap([res.value], chunkMap);
        }
      });
    }
  };

  const stillMissing = Array.from(neededChunkIds).filter((id) => !chunkMap.has(id));
  if (
    !confirmedEmptyFromServer &&
    stillMissing.length > 0 &&
    stillMissing.length <= 60 &&
    isBrowserOnline
  ) {
    const netBatch = getCurrentNetworkHealth().isConstrained ? 3 : 6;
    await fetchMissingChunksPass(stillMissing, netBatch);
    const retryMissing = Array.from(neededChunkIds).filter((id) => !chunkMap.has(id));
    if (retryMissing.length > 0) {
      await new Promise((res) => window.setTimeout(res, 500));
      await fetchMissingChunksPass(retryMissing, 2);
    }
  }

  const resolved = pages.map((entry, idx) => {
    const parsed = parseChunkPointer(entry);
    if (!parsed) return entry;
    const chunkItems = chunkMap.get(parsed.chunkId);
    if (!chunkItems || !chunkItems[parsed.itemIdx]) {
      if (
        (cacheMatchesRevision || !isBrowserOnline) &&
        cachedPages &&
        cachedPages[idx] &&
        !cachedPages[idx].startsWith(CHUNK_PREFIX)
      ) {
        return cachedPages[idx];
      }
      return '';
    }
    return chunkItems[parsed.itemIdx];
  });

  if (resolved.length > 0 && resolved.every((p) => Boolean(p) && !p.startsWith(CHUNK_PREFIX))) {
    void saveCachedChapterPages(mangaId, chapterId, resolved, expectedSig);
  }

  return resolved;
}

export async function deleteChapterAndChunks(mangaId: string, chapterId: string): Promise<void> {
  await deleteChapterChunksOnly(mangaId, chapterId);
  await deleteDoc(doc(db, 'mangas', mangaId, 'chapters', chapterId));
  void deleteCachedChapter(mangaId, chapterId);
}
