import { localizeManga } from '../i18n/catalogTranslations';
import { useI18n } from '../i18n/I18nContext';
import { ButtonSettings, MangaItem, ReactionType } from '../types';
import { FacebookActionBar } from './FacebookActionBar';
import { SafeImage } from './SafeImage';
import { StarRating } from './StarRating';

interface MangaCardProps {
  manga: MangaItem;
  userReaction: ReactionType | null;
  isBookmarked: boolean;
  buttonSettings: ButtonSettings;
  onOpenDetail: (manga: MangaItem, focusComments?: boolean) => void;
  onReadFirst: (manga: MangaItem) => void;
  onReact: (manga: MangaItem, reaction: ReactionType) => void;
  onToggleBookmark: (manga: MangaItem) => void;
}

export function MangaCard({
  manga: rawManga,
  userReaction,
  isBookmarked,
  buttonSettings,
  onOpenDetail,
  onReadFirst,
  onReact,
  onToggleBookmark,
}: MangaCardProps) {
  const { lang, isArabic, t, preferences, translateGenre } = useI18n();
  const manga = localizeManga(rawManga, lang);

  const statusLabel = t.status[manga.status] ?? manga.status;
  const workTypeLabel = t.status[manga.workType] ?? t.status.manga;

  return (
    <article className="flex flex-col bg-[#101218] border border-zinc-800/90 rounded-2xl overflow-hidden transition-all duration-150 hover:-translate-y-0.5 hover:border-blue-500/50">
      <button
        type="button"
        onClick={() => onOpenDetail(manga, false)}
        className="group relative aspect-[3/4] w-full overflow-hidden bg-[#07090F] text-start cursor-pointer"
      >
        <SafeImage
          src={manga.coverUrl}
          alt={manga.title}
          fallbackTitle={manga.title}
          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
        {manga.watermarkEnabled !== false && (
          <span
            aria-hidden="true"
            className="pointer-events-none select-none absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/65 border border-white/15 text-[10px] font-display font-bold text-white/85"
          >
            {manga.watermarkText || 'X-Manga'}
          </span>
        )}
        <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[#101218] via-[#101218]/60 to-transparent" />
      </button>

      <div className={`flex-1 ${preferences.compactCards ? 'p-3 space-y-1.5' : 'p-4 space-y-2'}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs text-zinc-400 truncate">
            <span>{workTypeLabel}</span>
            <span aria-hidden="true">·</span>
            <span>{translateGenre(manga.genre)}</span>
            <span aria-hidden="true">·</span>
            <span>{statusLabel}</span>
          </div>
          {buttonSettings.showRatings && manga.allowRatings && (
            <StarRating
              ratingSum={manga.ratingSum || 0}
              ratingCount={manga.ratingCount || 0}
              compact
            />
          )}
        </div>

        <button
          type="button"
          onClick={() => onOpenDetail(manga, false)}
          className={`block w-full ${isArabic ? 'text-right' : 'text-left'} cursor-pointer`}
        >
          <h3 className="font-display text-base font-bold text-white hover:text-blue-400 transition-colors line-clamp-1">
            {manga.title}
          </h3>
        </button>

        {!preferences.compactCards && (
          <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2">{manga.synopsis}</p>
        )}

        <div className="pt-1 flex items-center justify-between text-xs text-zinc-500">
          <span className="truncate">{manga.author}</span>
          <span className="font-mono-num shrink-0">
            {manga.chaptersCount} {t.catalog.chaptersShort} ·{' '}
            {manga.viewsCount.toLocaleString('en-US')} {t.catalog.viewsShort}
          </span>
        </div>
      </div>

      <FacebookActionBar
        likesCount={manga.likesCount}
        userReaction={userReaction}
        isBookmarked={isBookmarked}
        buttonSettings={buttonSettings}
        compact
        onReact={(reaction) => onReact(manga, reaction)}
        onOpenComments={() => onOpenDetail(manga, true)}
        onToggleBookmark={() => onToggleBookmark(manga)}
        onPrimaryAction={() => onReadFirst(manga)}
        primaryMode="read"
      />
    </article>
  );
}
