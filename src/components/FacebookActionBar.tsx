import { useEffect, useRef, useState } from 'react';
import { Bookmark, BookOpen, Flame, Heart, MessageCircle, Share2, ThumbsUp } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { ButtonSettings, ReactionType } from '../types';

interface FacebookActionBarProps {
  likesCount: number;
  commentsCount?: number;
  userReaction: ReactionType | null;
  isBookmarked: boolean;
  buttonSettings: ButtonSettings;
  onReact: (reaction: ReactionType) => void;
  onOpenComments: () => void;
  onToggleBookmark: () => void;
  onPrimaryAction: () => void;
  primaryMode?: 'read' | 'share';
  shareCopied?: boolean;
  compact?: boolean;
}

export function FacebookActionBar({
  likesCount,
  commentsCount,
  userReaction,
  isBookmarked,
  buttonSettings,
  onReact,
  onOpenComments,
  onToggleBookmark,
  onPrimaryAction,
  primaryMode = 'read',
  shareCopied = false,
  compact = false,
}: FacebookActionBarProps) {
  const { isArabic, t } = useI18n();
  const [showPicker, setShowPicker] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);

  const reactionMeta: Record<ReactionType, { label: string; color: string }> = {
    like: { label: t.actions.like, color: 'text-blue-400' },
    love: { label: t.actions.love, color: 'text-rose-400' },
    fire: { label: t.actions.fire, color: 'text-amber-400' },
  };

  useEffect(() => {
    if (!showPicker) return;
    const handleOutside = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowPicker(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, [showPicker]);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleTouchStart = () => {
    longPressTriggeredRef.current = false;
    clearLongPress();
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      setShowPicker(true);
    }, 380);
  };

  const handleLikeClick = () => {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    onReact(userReaction ?? 'like');
  };

  const visibleCount =
    (buttonSettings.showLikeBtn ? 1 : 0) +
    (buttonSettings.showCommentBtn ? 1 : 0) +
    (buttonSettings.showBookmarkBtn ? 1 : 0) +
    (buttonSettings.showReadShareBtn ? 1 : 0);

  if (visibleCount === 0) return null;

  const gridColsClass =
    visibleCount === 1
      ? 'grid-cols-1'
      : visibleCount === 2
      ? 'grid-cols-2'
      : visibleCount === 3
      ? 'grid-cols-3'
      : 'grid-cols-4';

  const activeMeta = userReaction ? reactionMeta[userReaction] : null;

  const localizeDefaultLabel = (value: string, defaultAr: string, enLabel: string) => {
    if (!isArabic && value === defaultAr) return enLabel;
    return value;
  };

  const likeLabel = localizeDefaultLabel(buttonSettings.likeBtnLabel, 'أعجبني', 'Like');
  const commentLabel = localizeDefaultLabel(buttonSettings.commentBtnLabel, 'تعليق', 'Comment');
  const bookmarkLabel = localizeDefaultLabel(buttonSettings.bookmarkBtnLabel, 'حفظ', 'Save');
  const readLabel = localizeDefaultLabel(buttonSettings.readBtnLabel, 'قراءة', 'Read');
  const shareLabel = localizeDefaultLabel(buttonSettings.shareBtnLabel, 'مشاركة', 'Share');

  const renderReactionIcon = (type: ReactionType | null) => {
    if (type === 'love') return <Heart className="w-4 h-4 fill-current shrink-0" />;
    if (type === 'fire') return <Flame className="w-4 h-4 fill-current shrink-0" />;
    return <ThumbsUp className={`w-4 h-4 shrink-0 ${type === 'like' ? 'fill-current' : ''}`} />;
  };

  const primaryLabel =
    primaryMode === 'share'
      ? shareCopied
        ? t.actions.copied
        : shareLabel
      : readLabel;

  return (
    <div
      ref={containerRef}
      className="relative border-t border-zinc-800/90 bg-[#07090F]"
      onMouseLeave={() => setShowPicker(false)}
    >
      {/* Facebook-style Reaction Picker Tray */}
      {showPicker && buttonSettings.showLikeBtn && (
        <div
          className={`absolute bottom-full ${
            isArabic ? 'right-2' : 'left-2'
          } mb-1.5 z-20 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#07090F] border border-blue-500/40 shadow-xl`}
          role="group"
          aria-label={t.actions.chooseReaction}
        >
          <button
            type="button"
            onClick={() => {
              onReact('like');
              setShowPicker(false);
            }}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#07090F] hover:bg-blue-600 text-blue-400 hover:text-white text-xs font-semibold transition-[transform,background-color,color] duration-75 active:scale-[0.96] cursor-pointer whitespace-nowrap"
          >
            <ThumbsUp className="w-4 h-4 fill-current" />
            <span>{t.actions.like}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onReact('love');
              setShowPicker(false);
            }}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#07090F] hover:bg-blue-600 text-blue-300 hover:text-white text-xs font-semibold transition-[transform,background-color,color] duration-75 active:scale-[0.96] cursor-pointer whitespace-nowrap"
          >
            <Heart className="w-4 h-4 fill-current" />
            <span>{t.actions.love}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onReact('fire');
              setShowPicker(false);
            }}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#07090F] hover:bg-blue-600 text-blue-300 hover:text-white text-xs font-semibold transition-[transform,background-color,color] duration-75 active:scale-[0.96] cursor-pointer whitespace-nowrap"
          >
            <Flame className="w-4 h-4 fill-current" />
            <span>{t.actions.fire}</span>
          </button>
        </div>
      )}

      <div
        className={`grid ${gridColsClass} divide-x ${
          isArabic ? 'divide-x-reverse' : ''
        } divide-zinc-800/90`}
      >
        {/* 1. Like / Reaction */}
        {buttonSettings.showLikeBtn && (
          <button
            type="button"
            onMouseEnter={() => {
              if (typeof window !== 'undefined' && window.matchMedia('(hover: hover)').matches) {
                setShowPicker(true);
              }
            }}
            onTouchStart={handleTouchStart}
            onTouchEnd={clearLongPress}
            onTouchCancel={clearLongPress}
            onContextMenu={(e) => {
              e.preventDefault();
              setShowPicker((prev) => !prev);
            }}
            onClick={handleLikeClick}
            title={t.actions.likeTitle}
            className={`flex items-center justify-center gap-1 sm:gap-1.5 min-h-[44px] px-1.5 sm:px-2 text-[11px] sm:text-xs font-semibold transition-[transform,background-color,color] duration-75 active:scale-[0.97] whitespace-nowrap cursor-pointer ${
              activeMeta
                ? 'text-blue-300 bg-blue-600/20 hover:bg-blue-600/30'
                : 'bg-[#07090F] text-zinc-200 hover:bg-blue-950/60 hover:text-white'
            }`}
          >
            {renderReactionIcon(userReaction)}
            <span className="truncate">{activeMeta ? activeMeta.label : likeLabel}</span>
            {!compact && (
              <span className="font-mono-num text-[11px] opacity-80">({likesCount})</span>
            )}
          </button>
        )}

        {/* 2. Comment */}
        {buttonSettings.showCommentBtn && (
          <button
            type="button"
            onClick={onOpenComments}
            className="flex items-center justify-center gap-1 sm:gap-1.5 min-h-[44px] px-1.5 sm:px-2 text-[11px] sm:text-xs font-semibold bg-[#07090F] text-zinc-200 hover:bg-blue-950/60 hover:text-white transition-[transform,background-color,color] duration-75 active:scale-[0.97] whitespace-nowrap cursor-pointer"
          >
            <MessageCircle className="w-4 h-4 text-blue-400 shrink-0" />
            <span className="truncate">{commentLabel}</span>
            {typeof commentsCount === 'number' && !compact && (
              <span className="font-mono-num text-[11px] opacity-80">({commentsCount})</span>
            )}
          </button>
        )}

        {/* 3. Bookmark / Save */}
        {buttonSettings.showBookmarkBtn && (
          <button
            type="button"
            onClick={onToggleBookmark}
            className={`flex items-center justify-center gap-1 sm:gap-1.5 min-h-[44px] px-1.5 sm:px-2 text-[11px] sm:text-xs font-semibold transition-[transform,background-color,color] duration-75 active:scale-[0.97] whitespace-nowrap cursor-pointer ${
              isBookmarked
                ? 'text-blue-300 bg-blue-600/20 hover:bg-blue-600/30'
                : 'bg-[#07090F] text-zinc-200 hover:bg-blue-950/60 hover:text-white'
            }`}
          >
            <Bookmark className={`w-4 h-4 shrink-0 ${isBookmarked ? 'fill-current text-blue-400' : 'text-blue-400'}`} />
            <span className="truncate">{isBookmarked ? t.actions.saved : bookmarkLabel}</span>
          </button>
        )}

        {/* 4. Read or Share */}
        {buttonSettings.showReadShareBtn && (
          <button
            type="button"
            onClick={onPrimaryAction}
            className="flex items-center justify-center gap-1 sm:gap-1.5 min-h-[44px] px-1.5 sm:px-2 text-[11px] sm:text-xs font-bold bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white transition-[transform,background-color,color] duration-75 active:scale-[0.97] whitespace-nowrap cursor-pointer"
          >
            {primaryMode === 'share' ? (
              <Share2 className="w-4 h-4 shrink-0" />
            ) : (
              <BookOpen className="w-4 h-4 shrink-0" />
            )}
            <span className="truncate">{primaryLabel}</span>
          </button>
        )}
      </div>
    </div>
  );
}
