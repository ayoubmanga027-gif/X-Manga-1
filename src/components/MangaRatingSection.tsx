import { useEffect, useMemo, useState } from 'react';
import { Award, BarChart3, CheckCircle2, Star } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import {
  RateMangaOutcome,
  RatingsBreakdownData,
  subscribeRatingsBreakdown,
} from '../services/database';
import { MangaItem } from '../types';
import { GoogleIcon } from './GoogleIcon';

interface MangaRatingSectionProps {
  manga: MangaItem;
  currentUserId?: string | null;
  userRating?: number | null;
  canRate?: boolean;
  disabled?: boolean;
  onRate?: (stars: number) => Promise<RateMangaOutcome | null>;
  onRequireSignIn?: () => void;
  onStatsSynced?: (totalSum: number, totalCount: number) => void;
}

export function MangaRatingSection({
  manga,
  currentUserId = null,
  userRating = null,
  canRate = true,
  disabled = false,
  onRate,
  onRequireSignIn,
  onStatsSynced,
}: MangaRatingSectionProps) {
  const { isArabic, t } = useI18n();
  const [hoverStar, setHoverStar] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [localDistribution, setLocalDistribution] = useState<Record<number, number> | null>(null);
  const [localTotalCount, setLocalTotalCount] = useState<number | null>(null);
  const [localTotalSum, setLocalTotalSum] = useState<number | null>(null);

  const [localByUser, setLocalByUser] = useState<Record<string, number> | null>(null);

  // Real-time rating breakdown listener so ratings from all accounts appear and sum accurately
  useEffect(() => {
    setLocalDistribution(null);
    setLocalTotalCount(null);
    setLocalTotalSum(null);
    setLocalByUser(null);

    const unsub = subscribeRatingsBreakdown(
      manga.id,
      manga.ratingSum || 0,
      manga.ratingCount || 0,
      (data) => {
        setLocalDistribution(data.counts);
        setLocalTotalCount(data.totalCount);
        setLocalTotalSum(data.totalSum);
        setLocalByUser(data.byUser ?? null);
        if (data.totalCount > 0 || (manga.ratingCount || 0) === 0) {
          onStatsSynced?.(data.totalSum, data.totalCount);
        }
      },
      () => {
        // Keep current parent manga counters silently if live listener hits a transient error
      }
    );

    return () => {
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manga.id]);

  // Prefer the live server snapshot for the signed-in user's own rating so account switches
  // never display a previous account's star or miss the current account's rating.
  const effectiveUserRating = useMemo(() => {
    if (currentUserId && localByUser && Object.prototype.hasOwnProperty.call(localByUser, currentUserId)) {
      return localByUser[currentUserId];
    }
    return userRating;
  }, [currentUserId, localByUser, userRating]);

  // Compute final aggregated statistics
  const stats: RatingsBreakdownData = useMemo(() => {
    const counts = localDistribution ?? { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    const totalCount = localTotalCount ?? manga.ratingCount ?? 0;
    const totalSum = localTotalSum ?? manga.ratingSum ?? 0;
    const average = totalCount > 0 ? totalSum / totalCount : 0;
    return {
      counts,
      totalCount,
      totalSum,
      average,
    };
  }, [localDistribution, localTotalCount, localTotalSum, manga.ratingCount, manga.ratingSum]);

  const formattedAverage = stats.totalCount > 0 ? stats.average.toFixed(1) : '0.0';
  const averageStars = stats.totalCount > 0 ? Math.round(stats.average) : 0;

  const handleSelectStar = async (star: number) => {
    if (!canRate) {
      onRequireSignIn?.();
      return;
    }
    if (disabled || submitting || !onRate) return;

    setSubmitting(true);
    try {
      const outcome = await onRate(star);
      // Only update breakdown after the Firestore transaction actually succeeds
      if (!outcome) return;

      setLocalTotalCount(outcome.nextCount);
      setLocalTotalSum(outcome.nextSum);
      if (currentUserId) {
        setLocalByUser((prev) => ({ ...(prev ?? {}), [currentUserId]: outcome.newStars }));
      }
      onStatsSynced?.(outcome.nextSum, outcome.nextCount);

      if (outcome.mode === 'created') {
        setLocalDistribution((prev) => {
          const copy = { ...(prev ?? { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }) };
          copy[outcome.newStars] = (copy[outcome.newStars] || 0) + 1;
          return copy;
        });
      } else if (outcome.mode === 'updated' && outcome.previousStars) {
        setLocalDistribution((prev) => {
          const copy = { ...(prev ?? { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }) };
          if (outcome.previousStars) {
            copy[outcome.previousStars] = Math.max(0, (copy[outcome.previousStars] || 1) - 1);
          }
          copy[outcome.newStars] = (copy[outcome.newStars] || 0) + 1;
          return copy;
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      aria-label={isArabic ? 'تقييمات المانغا والنتيجة' : 'Manga Ratings & Result'}
      className="bg-[#101218] border border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-3">
        <div className="flex items-center gap-2">
          <Award className="w-5 h-5 text-amber-400" />
          <h2 className="font-display text-lg font-bold text-white">
            {isArabic ? 'نتيجة التقييم وتفاصيل النجوم' : 'Rating Result & Breakdown'}
          </h2>
        </div>
        <div className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
          <BarChart3 className="w-4 h-4 text-blue-400" />
          <span>
            {isArabic
              ? `يتم جمع التقييمات تلقائياً وحساب المعدل بدقة`
              : 'Ratings are aggregated to calculate the overall score'}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
        {/* Big Aggregated Result Box */}
        <div className="md:col-span-4 bg-[#07090F] border border-blue-500/40 rounded-2xl p-5 text-center flex flex-col items-center justify-center space-y-3">
          <span className="text-xs font-semibold text-blue-300 uppercase tracking-wider">
            {isArabic ? 'النتيجة الإجمالية المجمعة' : 'Overall Aggregate Score'}
          </span>
          <div className="flex items-baseline justify-center gap-1">
            <span className="font-mono-num text-4xl sm:text-5xl font-extrabold text-white">
              {stats.totalCount > 0 ? formattedAverage : '—'}
            </span>
            <span className="text-sm font-bold text-zinc-500">/ 5.0</span>
          </div>

          <div
            className="flex items-center gap-1 justify-center"
            aria-label={`${formattedAverage} ${t.ratings.outOfFive}`}
          >
            {[1, 2, 3, 4, 5].map((star) => (
              <Star
                key={star}
                className={`w-5 h-5 ${
                  star <= averageStars
                    ? 'text-amber-400 fill-amber-400'
                    : 'text-zinc-700'
                }`}
              />
            ))}
          </div>

          <div className="space-y-1 pt-1 text-xs text-zinc-400">
            <div>
              {stats.totalCount > 0 ? (
                <span>
                  {isArabic
                    ? `${stats.totalCount} تقييم مسجل`
                    : `${stats.totalCount} total ratings`}
                </span>
              ) : (
                <span className="text-zinc-500">{t.ratings.noRatingsYet}</span>
              )}
            </div>
            {stats.totalCount > 0 && (
              <div className="text-[11px] text-zinc-500 font-mono">
                {isArabic
                  ? `مجموع النقاط: ${stats.totalSum} نقطة`
                  : `Total Points: ${stats.totalSum}`}
              </div>
            )}
          </div>
        </div>

        {/* Breakdown Bars (5, 4, 3, 2, 1 Stars) */}
        <div className="md:col-span-8 space-y-2.5">
          <div className="text-xs font-bold text-zinc-300 mb-1">
            {isArabic ? 'توزيع التقييمات حسب النجوم:' : 'Rating Distribution:'}
          </div>
          {[5, 4, 3, 2, 1].map((star) => {
            const count = stats.counts[star] || 0;
            const pct = stats.totalCount > 0 ? Math.round((count / stats.totalCount) * 100) : 0;
            return (
              <div key={star} className="flex items-center gap-3 text-xs">
                <div className="flex items-center gap-1 w-14 shrink-0 font-bold text-zinc-300">
                  <span>{star}</span>
                  <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                </div>
                <div className="flex-1 h-3 rounded-full bg-zinc-900 border border-zinc-800 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-blue-600 to-amber-400 rounded-full transition-all duration-300"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="w-16 text-end font-mono text-[11px] text-zinc-400 shrink-0">
                  <span>{count}</span>
                  <span className="text-zinc-600 ml-1">({pct}%)</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Interactive Personal Rating Area */}
      <div className="bg-[#07090F] border border-zinc-800 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-sm font-bold text-white flex items-center gap-2">
            <span>{isArabic ? 'تقييمك لهذا العمل:' : 'Your Rating:'}</span>
            {effectiveUserRating !== null && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-bold">
                <CheckCircle2 className="w-3 h-3" />
                <span>
                  {isArabic
                    ? `قيّمته بـ ${effectiveUserRating} نجوم`
                    : `You rated: ${effectiveUserRating}★`}
                </span>
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-400">
            {canRate
              ? effectiveUserRating !== null
                ? isArabic
                  ? 'يمكنك تعديل تقييمك بالضغط على أي نجمة أدناه وسيتم تحديث النتيجة فوراً.'
                  : 'Tap any star below to update your rating and recalculate the result.'
                : isArabic
                ? 'اضغط على النجوم لاختيار تقييمك (من 1 إلى 5 نجوم) ليتم جمعه مع النتيجة العامة.'
                : 'Tap a star to rate from 1 to 5. Your score will be added to the result.'
              : isArabic
              ? 'سجّل الدخول بحساب Google للمشاركة في التقييم والمساهمة في النتيجة.'
              : 'Sign in with Google to rate this series and contribute to the score.'}
          </p>
        </div>

        {canRate ? (
          <div
            className="flex items-center gap-1.5 p-1 rounded-xl bg-[#101218] border border-zinc-800"
            onMouseLeave={() => setHoverStar(null)}
          >
            {[1, 2, 3, 4, 5].map((star) => {
              const active = star <= (hoverStar ?? effectiveUserRating ?? 0);
              return (
                <button
                  key={star}
                  type="button"
                  disabled={disabled || submitting}
                  onMouseEnter={() => {
                    if (typeof window !== 'undefined' && window.matchMedia('(hover: hover)').matches) {
                      setHoverStar(star);
                    }
                  }}
                  onClick={() => {
                    setHoverStar(null);
                    void handleSelectStar(star);
                  }}
                  aria-label={`${star} ${t.ratings.outOfFive}`}
                  title={isArabic ? `تقييم ${star} نجوم` : `Rate ${star} stars`}
                  className="p-2 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-blue-950/70 transition-[transform,background-color] duration-75 active:scale-95 cursor-pointer disabled:opacity-50"
                >
                  <Star
                    className={`w-6 h-6 transition-colors ${
                      active
                        ? 'text-amber-400 fill-amber-400 drop-shadow-[0_0_6px_rgba(251,191,36,0.5)]'
                        : 'text-zinc-600 hover:text-zinc-400'
                    }`}
                  />
                </button>
              );
            })}
          </div>
        ) : (
          <button
            type="button"
            onClick={onRequireSignIn}
            className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold shadow-md shadow-blue-950/60 transition-all cursor-pointer whitespace-nowrap"
          >
            <GoogleIcon size="sm" />
            <span>{t.ratings.signInToRate}</span>
          </button>
        )}
      </div>
    </section>
  );
}
