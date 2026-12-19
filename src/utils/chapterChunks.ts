import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  getDocsFromCache,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, isOfflineOrNetworkError } from '../firebase';

// Keep each Firestore chunk document compact (~320 KB max) so individual setDoc
// calls stay fast and reliable even over long-polling mobile/iframe networks.
const MAX_ITEMS_PER_CHUNK = 3;
const MAX_CHUNK_CHARS = 320000;
const CHUNK_PREFIX = 'chunk://';

interface ChunkPayload {
  id: string;
  index: number;
  items: string[];
}

export function hasChunkedPages(pages: string[]): boolean {
  return pages.some((p) => typeof p === 'string' && p.startsWith(CHUNK_PREFIX));
}

export function buildChunkedChapterPayload(rawPages: string[]): {
  chapterPages: string[];
  chunks: ChunkPayload[];
} {
  const chunks: ChunkPayload[] = [];
  const chapterPages: string[] = [];

  let currentItems: string[] = [];
  let currentChars = 0;

  const flushChunk = () => {
    if (currentItems.length === 0) return;
    const idx = chunks.length;
    const chunkId = `c_${idx}`;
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
      currentItems.length >= MAX_ITEMS_PER_CHUNK ||
      (currentItems.length > 0 && currentChars + trimmed.length > MAX_CHUNK_CHARS)
    ) {
      flushChunk();
    }

    const targetChunkIdx = chunks.length;
    const targetChunkId = `c_${targetChunkIdx}`;
    const itemIdx = currentItems.length;
    currentItems.push(trimmed);
    currentChars += trimmed.length;
    chapterPages.push(`${CHUNK_PREFIX}${targetChunkId}/${itemIdx}`);
  }

  flushChunk();
  return { chapterPages, chunks };
}

export async function deleteChapterChunksOnly(mangaId: string, chapterId: string): Promise<void> {
  const chunksRef = collection(db, 'mangas', mangaId, 'chapters', chapterId, 'chunks');
  const snap = await getDocs(query(chunksRef, limit(150)));
  if (snap.empty) return;

  for (let i = 0; i < snap.docs.length; i += 40) {
    const batch = writeBatch(db);
    snap.docs.slice(i, i + 40).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

async function writeWithRetry(fn: () => Promise<void>, maxAttempts = 3): Promise<void> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await fn();
      return;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      if (msg.includes('permission-denied') || msg.includes('invalid-argument')) {
        throw err;
      }
      if (attempt < maxAttempts) {
        await new Promise((res) => window.setTimeout(res, 350 * attempt));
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
  uid: string;
  onProgress?: (doneChunks: number, totalChunks: number) => void;
}): Promise<void> {
  const { mangaId, chapterId, isEdit, number, title, rawPages, uid, onProgress } = params;
  const { chapterPages, chunks } = buildChunkedChapterPayload(rawPages);
  const chapterRef = doc(db, 'mangas', mangaId, 'chapters', chapterId);

  if (isEdit) {
    try {
      await updateDoc(chapterRef, {
        number,
        title,
        pages: chapterPages,
        updatedAt: serverTimestamp(),
      });
      await deleteChapterChunksOnly(mangaId, chapterId);
    } catch (err) {
      if (err instanceof Error) {
        (err as Error & { firestorePath?: string }).firestorePath =
          `mangas/${mangaId}/chapters/${chapterId}`;
      }
      throw err;
    }
  } else {
    try {
      await setDoc(chapterRef, {
        id: chapterId,
        mangaId,
        number,
        title,
        pages: chapterPages,
        viewsCount: 0,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      if (err instanceof Error) {
        (err as Error & { firestorePath?: string }).firestorePath =
          `mangas/${mangaId}/chapters/${chapterId}`;
      }
      throw err;
    }
  }

  onProgress?.(0, chunks.length);

  // Write chunks individually (max 2 concurrent) with automatic retry so every
  // HTTP request stays <= 350 KB and never stalls or hits batch payload limits.
  let completed = 0;
  try {
    const concurrency = 2;
    for (let i = 0; i < chunks.length; i += concurrency) {
      const slice = chunks.slice(i, i + concurrency);
      await Promise.all(
        slice.map(async (chunk) => {
          const chunkPath = `mangas/${mangaId}/chapters/${chapterId}/chunks/${chunk.id}`;
          const chunkRef = doc(db, 'mangas', mangaId, 'chapters', chapterId, 'chunks', chunk.id);
          try {
            await writeWithRetry(() =>
              setDoc(chunkRef, {
                id: chunk.id,
                mangaId,
                chapterId,
                index: chunk.index,
                items: chunk.items,
                createdBy: uid,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              })
            );
          } catch (err) {
            if (err instanceof Error) {
              (err as Error & { firestorePath?: string }).firestorePath = chunkPath;
            }
            throw err;
          }
          completed += 1;
          onProgress?.(completed, chunks.length);
        })
      );
    }
  } catch (err) {
    if (!isEdit) {
      // Clean up partial chapter if initial publish failed partway
      try {
        await deleteChapterAndChunks(mangaId, chapterId);
      } catch {
        // ignore cleanup error
      }
    }
    throw err;
  }
}

export async function resolveChapterPages(
  mangaId: string,
  chapterId: string,
  pages: string[]
): Promise<string[]> {
  if (!hasChunkedPages(pages)) {
    return pages;
  }

  const chunksRef = collection(db, 'mangas', mangaId, 'chapters', chapterId, 'chunks');
  const chunksQuery = query(chunksRef, orderBy('index', 'asc'), limit(150));
  let snap;
  try {
    snap = await getDocs(chunksQuery);
  } catch (err) {
    if (isOfflineOrNetworkError(err)) {
      snap = await getDocsFromCache(chunksQuery);
    } else {
      throw err;
    }
  }
  const chunkMap = new Map<string, string[]>();

  snap.docs.forEach((d) => {
    const data = d.data() as { id?: string; items?: unknown };
    const items = Array.isArray(data.items)
      ? data.items.filter((x): x is string => typeof x === 'string')
      : [];
    chunkMap.set(d.id, items);
  });

  return pages.map((entry) => {
    if (!entry.startsWith(CHUNK_PREFIX)) return entry;
    const rest = entry.slice(CHUNK_PREFIX.length);
    const slashIdx = rest.indexOf('/');
    if (slashIdx <= 0) return entry;
    const chunkId = rest.slice(0, slashIdx);
    const itemIdx = Number(rest.slice(slashIdx + 1));
    const chunkItems = chunkMap.get(chunkId);
    if (!chunkItems || Number.isNaN(itemIdx) || !chunkItems[itemIdx]) {
      return entry;
    }
    return chunkItems[itemIdx];
  });
}

export async function deleteChapterAndChunks(mangaId: string, chapterId: string): Promise<void> {
  await deleteChapterChunksOnly(mangaId, chapterId);
  await deleteDoc(doc(db, 'mangas', mangaId, 'chapters', chapterId));
}
