import { MangaItem } from '../types';

const DB_NAME = 'xmanga_offline_db';
const DB_VERSION = 1;
const STORE_CHAPTERS = 'chapters';
const STORE_META = 'meta';
const MAX_CACHED_CHAPTERS = 12;
const CATALOG_META_KEY = 'catalog_snapshot_v1';

interface CachedChapterRecord {
  key: string;
  mangaId: string;
  chapterId: string;
  pages: string[];
  sourceSig?: string;
  updatedAt: number;
}

export function computePagesSignature(rawPages: string[]): string {
  // Fast deterministic FNV-1a 32-bit hash + length so edits with identical page count invalidate cache
  let hash = 0x811c9dc5;
  for (let i = 0; i < rawPages.length; i += 1) {
    const s = rawPages[i] || '';
    for (let j = 0; j < s.length; j += 1) {
      hash ^= s.charCodeAt(j);
      hash = Math.imul(hash, 0x01000193);
    }
    hash ^= 124; // '|'
    hash = Math.imul(hash, 0x01000193);
  }
  return `${rawPages.length}:${(hash >>> 0).toString(36)}`;
}

export function computeDraftUploadSignature(
  rawPages: string[],
  pageFiles?: (File | null)[]
): string {
  const parts = rawPages.map((p, idx) => {
    const f = pageFiles?.[idx];
    if (f instanceof File) {
      return `file:${f.name}:${f.size}:${f.lastModified}`;
    }
    return p || '';
  });
  return computePagesSignature(parts);
}

interface CatalogSnapshotRecord {
  key: string;
  mangas: MangaItem[];
  updatedAt: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_CHAPTERS)) {
          db.createObjectStore(STORE_CHAPTERS, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => resolve(null);
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function makeChapterKey(mangaId: string, chapterId: string): string {
  return `${mangaId}__${chapterId}`;
}

export function isLowDataOrOffline(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (navigator.onLine === false) return true;
  const conn = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;
  if (!conn) return false;
  return Boolean(
    conn.saveData || conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g'
  );
}

export async function getCachedChapterRecord(
  mangaId: string,
  chapterId: string
): Promise<{ pages: string[]; sourceSig?: string } | null> {
  const db = await openOfflineDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_CHAPTERS, 'readonly');
      const store = tx.objectStore(STORE_CHAPTERS);
      const req = store.get(makeChapterKey(mangaId, chapterId));
      req.onsuccess = () => {
        const rec = req.result as CachedChapterRecord | undefined;
        if (rec && Array.isArray(rec.pages) && rec.pages.length > 0) {
          resolve({ pages: rec.pages, sourceSig: rec.sourceSig });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function getCachedChapterPages(
  mangaId: string,
  chapterId: string
): Promise<string[] | null> {
  const rec = await getCachedChapterRecord(mangaId, chapterId);
  return rec ? rec.pages : null;
}

export async function saveCachedChapterPages(
  mangaId: string,
  chapterId: string,
  pages: string[],
  sourceSig?: string
): Promise<void> {
  if (!pages.length || pages.some((p) => !p || p.startsWith('chunk://') || p.startsWith('blob:'))) {
    return;
  }
  const db = await openOfflineDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_CHAPTERS, 'readwrite');
      const store = tx.objectStore(STORE_CHAPTERS);
      const record: CachedChapterRecord = {
        key: makeChapterKey(mangaId, chapterId),
        mangaId,
        chapterId,
        pages,
        sourceSig,
        updatedAt: Date.now(),
      };
      store.put(record);

      // Evict oldest cached chapters beyond MAX_CACHED_CHAPTERS to protect device storage
      const allReq = store.getAll();
      allReq.onsuccess = () => {
        const items = (allReq.result as CachedChapterRecord[] | undefined) || [];
        if (items.length > MAX_CACHED_CHAPTERS) {
          items.sort((a, b) => a.updatedAt - b.updatedAt);
          const removeCount = items.length - MAX_CACHED_CHAPTERS;
          for (let i = 0; i < removeCount; i += 1) {
            store.delete(items[i].key);
          }
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function deleteCachedChapter(
  mangaId: string,
  chapterId: string
): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_CHAPTERS, 'readwrite');
      tx.objectStore(STORE_CHAPTERS).delete(makeChapterKey(mangaId, chapterId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getOfflineCacheStats(): Promise<{ cachedChapters: number }> {
  const db = await openOfflineDb();
  if (!db) return { cachedChapters: 0 };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_CHAPTERS, 'readonly');
      const req = tx.objectStore(STORE_CHAPTERS).count();
      req.onsuccess = () => resolve({ cachedChapters: Number(req.result) || 0 });
      req.onerror = () => resolve({ cachedChapters: 0 });
    } catch {
      resolve({ cachedChapters: 0 });
    }
  });
}

export async function clearOfflineContentCache(): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([STORE_CHAPTERS, STORE_META], 'readwrite');
      tx.objectStore(STORE_CHAPTERS).clear();
      tx.objectStore(STORE_META).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function stripNonSerializableFields(item: MangaItem): MangaItem {
  return {
    ...item,
    createdAt: undefined,
    updatedAt: undefined,
  };
}

export async function saveCatalogSnapshot(mangas: MangaItem[]): Promise<void> {
  if (!Array.isArray(mangas) || mangas.length === 0) return;
  const realMangas = mangas.filter((m) => m && m.id && m.createdBy !== 'seed');
  if (realMangas.length === 0) return;
  const db = await openOfflineDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_META, 'readwrite');
      const record: CatalogSnapshotRecord = {
        key: CATALOG_META_KEY,
        mangas: realMangas.slice(0, 80).map(stripNonSerializableFields),
        updatedAt: Date.now(),
      };
      tx.objectStore(STORE_META).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadCatalogSnapshot(): Promise<MangaItem[] | null> {
  const db = await openOfflineDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).get(CATALOG_META_KEY);
      req.onsuccess = () => {
        const rec = req.result as CatalogSnapshotRecord | undefined;
        if (rec && Array.isArray(rec.mangas) && rec.mangas.length > 0) {
          const realMangas = rec.mangas.filter((m) => m && m.id && m.createdBy !== 'seed');
          resolve(realMangas.length > 0 ? realMangas : null);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}
