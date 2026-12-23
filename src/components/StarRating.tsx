import { useState } from 'react';
import { Star } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { GoogleIcon } from './GoogleIcon';

interface StarRatingProps {
  ratingSum: number;
  ratingCount: number;
  userRating?: number | null;
  interactive?: boolean;
  disabled?: boolean;
  canRate?: boolean;
  onRate?: (stars: number) => void;
  onRequireSignIn?: () => void;
  compact?: boolean;
}

export function StarRating({
  ratingSum,
  ratingCount,
  userRating = null,
  interactive = false,
  disabled = false,
  canRate = true,
  onRate,
  onRequireSignIn,
  compact = false,
}: StarRatingProps) {
  const { t } = useI18n();
  const [hoverValue, setHoverValue] = useState<number | null>(null);

  const hasRatings = ratingCount > 0;
  const avg = hasRatings ? ratingSum / ratingCount : 0;
  const formattedAvg = hasRatings ? avg.toFixed(1) : '';
  const activeStars = hoverValue ?? (hasRatings ? Math.round(avg) : 0);

  if (compact) {
    if (!hasRatings) {
      return (
        <div
          className="inline-flex items-center gap-1 text-xs text-zinc-500"
          aria-label={t.ratings.noRatingsYet}
        >
          <Star className="w-3.5 h-3.5 text-zinc-600 shrink-0" />
          <span className="font-mono-num">—</span>
        </div>
      );
    }
    return (
      <div
        className="inline-flex items-center gap-1 text-xs"
        aria-label={`${formattedAvg} ${t.ratings.outOfFive}`}
      >
        <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400 shrink-0" />
        <span className="font-mono-num font-bold text-zinc-100">{formattedAvg}</span>
        <span className="font-mono-num text-zinc-500">({ratingCount})</span>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <div
        className="inline-flex items-center gap-1"
        onMouseLeave={() => setHoverValue(null)}
        role={interactive ? 'radiogroup' : undefined}
        aria-label={t.ratings.outOfFive}
      >
        {[1, 2, 3, 4, 5].map((star) => {
          const filled = star <= activeStars;
          const isUsersOwn = userRating !== null && star <= userRating && hoverValue === null;

          if (!interactive) {
            return (
              <Star
                key={star}
                className={`w-4 h-4 ${
                  filled ? 'text-amber-400 fill-amber-400' : 'text-zinc-700'
                }`}
              />
            );
          }

          return (
            <button
              key={star}
              type="button"
              disabled={disabled}
              onMouseEnter={() => {
                if (canRate && typeof window !== 'undefined' && window.matchMedia('(hover: hover)').matches) {
                  setHoverValue(star);
                }
              }}
              onClick={() => {
                setHoverValue(null);
                if (!canRate) {
                  onRequireSignIn?.();
                  return;
                }
                onRate?.(star);
              }}
              aria-label={`${star} ${t.ratings.outOfFive}`}
              className="p-1.5 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-md hover:bg-zinc-800/80 transition-transform duration-75 active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Star
                className={`w-5 h-5 transition-colors ${
                  filled
                    ? isUsersOwn
                      ? 'text-amber-300 fill-amber-300'
                      : 'text-amber-400 fill-amber-400'
                    : 'text-zinc-600'
                }`}
              />
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
        {hasRatings ? (
          <>
            <span className="font-mono-num font-bold text-zinc-100 text-sm">
              {formattedAvg} / 5
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-num">
              {ratingCount} {t.ratings.ratingsCount}
            </span>
          </>
        ) : (
          <span className="text-zinc-500">{t.ratings.noRatingsYet}</span>
        )}

        {userRating !== null && (
          <>
            <span aria-hidden="true">·</span>
            <span className="text-amber-400 font-semibold">
              {t.ratings.yourRating}: {userRating}★
            </span>
          </>
        )}

        {interactive && !canRate && onRequireSignIn && (
          <button
            type="button"
            onClick={onRequireSignIn}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold transition-all cursor-pointer whitespace-nowrap"
          >
            <GoogleIcon size="sm" />
            <span>{t.ratings.signInToRate}</span>
          </button>
        )}
      </div>
    </div>
  );
}
