export interface ReadingHistoryEntry {
  mangaId: string;
  mangaTitle: string;
  coverUrl: string;
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  pageIndex: number;
  totalPages: number;
  progressPct: number;
  readChapterIds: string[];
  updatedAt: number;
}

export type ReadingHistoryMap = Record<string, ReadingHistoryEntry>;

const STORAGE_KEY = 'xmanga_reading_history_v1';
const MAX_HISTORY_ITEMS = 24;

export function loadReadingHistory(): ReadingHistoryMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

    const result: ReadingHistoryMap = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!val || typeof val !== 'object') continue;
      const item = val as Partial<ReadingHistoryEntry>;
      if (typeof item.mangaId !== 'string' || typeof item.chapterId !== 'string') continue;
      result[key] = {
        mangaId: item.mangaId,
        mangaTitle: typeof item.mangaTitle === 'string' ? item.mangaTitle : '',
        coverUrl: typeof item.coverUrl === 'string' ? item.coverUrl : '',
        chapterId: item.chapterId,
        chapterNumber: typeof item.chapterNumber === 'number' ? item.chapterNumber : 1,
        chapterTitle: typeof item.chapterTitle === 'string' ? item.chapterTitle : '',
        pageIndex: typeof item.pageIndex === 'number' && item.pageIndex >= 0 ? item.pageIndex : 0,
        totalPages: typeof item.totalPages === 'number' && item.totalPages > 0 ? item.totalPages : 1,
        progressPct:
          typeof item.progressPct === 'number'
            ? Math.min(100, Math.max(0, Math.round(item.progressPct)))
            : 0,
        readChapterIds: Array.isArray(item.readChapterIds)
          ? item.readChapterIds.filter((id): id is string => typeof id === 'string')
          : [item.chapterId],
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
      };
    }
    return result;
  } catch {
    return {};
  }
}

function persistReadingHistory(history: ReadingHistoryMap): void {
  if (typeof window === 'undefined') return;
  try {
    const entries = Object.values(history)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_HISTORY_ITEMS);
    const trimmed: ReadingHistoryMap = {};
    for (const entry of entries) {
      trimmed[entry.mangaId] = entry;
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
}

export function upsertReadingProgress(
  prev: ReadingHistoryMap,
  update: {
    mangaId: string;
    mangaTitle: string;
    coverUrl: string;
    chapterId: string;
    chapterNumber: number;
    chapterTitle: string;
    pageIndex: number;
    totalPages: number;
    progressPct: number;
  }
): ReadingHistoryMap {
  const existing = prev[update.mangaId];
  const readSet = new Set<string>(existing?.readChapterIds || []);
  readSet.add(update.chapterId);

  const safeTotal = Math.max(1, update.totalPages);
  const safePage = Math.min(safeTotal - 1, Math.max(0, update.pageIndex));
  const safePct = Math.min(100, Math.max(0, Math.round(update.progressPct)));

  const next: ReadingHistoryMap = {
    ...prev,
    [update.mangaId]: {
      mangaId: update.mangaId,
      mangaTitle: update.mangaTitle,
      coverUrl: update.coverUrl,
      chapterId: update.chapterId,
      chapterNumber: update.chapterNumber,
      chapterTitle: update.chapterTitle,
      pageIndex: safePage,
      totalPages: safeTotal,
      progressPct: safePct,
      readChapterIds: Array.from(readSet),
      updatedAt: Date.now(),
    },
  };
  persistReadingHistory(next);
  return next;
}

export function removeHistoryEntry(prev: ReadingHistoryMap, mangaId: string): ReadingHistoryMap {
  const next = { ...prev };
  delete next[mangaId];
  persistReadingHistory(next);
  return next;
}

export function clearAllReadingHistory(): ReadingHistoryMap {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  return {};
}

export function getSortedReadingHistory(history: ReadingHistoryMap): ReadingHistoryEntry[] {
  return Object.values(history).sort((a, b) => b.updatedAt - a.updatedAt);
}
