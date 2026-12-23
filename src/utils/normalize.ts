import { DEFAULT_AD_SETTINGS, DEFAULT_BUTTON_SETTINGS } from '../data/seedCatalog';
import {
  AdSettings,
  AgeRating,
  ButtonSettings,
  ChapterItem,
  CommentReport,
  MangaComment,
  MangaItem,
  MangaStatus,
  NotificationType,
  ReportReason,
  ReportStatus,
  UserNotification,
  UserProfile,
  WorkType,
} from '../types';

function nonNegativeInt(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.trunc(value);
  }
  return fallback;
}

function safeString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function normalizeManga(id: string, raw: Record<string, unknown> | undefined): MangaItem {
  const data = raw ?? {};
  const workType: WorkType =
    data.workType === 'manhwa' || data.workType === 'manhua' || data.workType === 'oneshot'
      ? data.workType
      : 'manga';
  const status: MangaStatus =
    data.status === 'completed' || data.status === 'hiatus' ? data.status : 'ongoing';
  const ageRating: AgeRating =
    data.ageRating === '13+' || data.ageRating === '16+' || data.ageRating === '18+'
      ? data.ageRating
      : 'all';
  const releaseYear =
    typeof data.releaseYear === 'number' &&
    Number.isFinite(data.releaseYear) &&
    data.releaseYear >= 1950 &&
    data.releaseYear <= 2035
      ? Math.trunc(data.releaseYear)
      : 2026;
  const tags = Array.isArray(data.tags)
    ? data.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    : [];

  return {
    id: safeString(data.id, id) || id,
    title: safeString(data.title).trim() || 'عمل بدون عنوان',
    author: safeString(data.author).trim() || 'غير محدد',
    studio: safeString(data.studio),
    synopsis: safeString(data.synopsis).trim() || 'لا يوجد وصف متاح حالياً.',
    coverUrl: safeString(data.coverUrl),
    genre: safeString(data.genre).trim() || 'عام',
    workType,
    releaseYear,
    ageRating,
    tags,
    status,
    featured: Boolean(data.featured),
    allowComments: false,
    allowRatings: data.allowRatings !== false,
    watermarkEnabled: data.watermarkEnabled !== false,
    watermarkText: safeString(data.watermarkText).trim() || 'X-Manga',
    viewsCount: nonNegativeInt(data.viewsCount, 0),
    likesCount: nonNegativeInt(data.likesCount, 0),
    commentsCount: nonNegativeInt(data.commentsCount, 0),
    chaptersCount: nonNegativeInt(data.chaptersCount, 0),
    ratingSum: nonNegativeInt(data.ratingSum, 0),
    ratingCount: nonNegativeInt(data.ratingCount, 0),
    createdBy: safeString(data.createdBy, 'system') || 'system',
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
  };
}

export function normalizeChapter(
  id: string,
  mangaId: string,
  raw: Record<string, unknown> | undefined
): ChapterItem {
  const data = raw ?? {};
  const num =
    typeof data.number === 'number' && Number.isFinite(data.number) && data.number >= 0
      ? data.number
      : 0;
  const pages = Array.isArray(data.pages)
    ? data.pages.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    : [];

  return {
    id: safeString(data.id, id) || id,
    mangaId: safeString(data.mangaId, mangaId) || mangaId,
    number: num,
    title: safeString(data.title).trim() || `الفصل ${num}`,
    pages,
    viewsCount: nonNegativeInt(data.viewsCount, 0),
    createdBy: safeString(data.createdBy, 'system') || 'system',
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
  };
}

export function normalizeComment(
  id: string,
  mangaId: string,
  raw: Record<string, unknown> | undefined
): MangaComment {
  const data = raw ?? {};
  return {
    id: safeString(data.id, id) || id,
    mangaId: safeString(data.mangaId, mangaId) || mangaId,
    userId: safeString(data.userId),
    authorName: safeString(data.authorName).trim() || 'قارئ',
    authorPhoto: safeString(data.authorPhoto),
    text: safeString(data.text),
    createdAt: data.createdAt,
  };
}

export function normalizeUserProfile(
  uid: string,
  raw: Record<string, unknown> | undefined
): UserProfile {
  const data = raw ?? {};
  const role =
    data.role === 'admin' ? 'admin' : data.role === 'moderator' ? 'moderator' : 'reader';
  return {
    uid: safeString(data.uid, uid) || uid,
    displayName: safeString(data.displayName).trim() || 'قارئ',
    email: safeString(data.email),
    photoUrl: safeString(data.photoUrl),
    role,
    status: data.status === 'banned' ? 'banned' : 'active',
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
  };
}

export function normalizeUserNotification(
  id: string,
  userId: string,
  raw: Record<string, unknown> | undefined
): UserNotification {
  const data = raw ?? {};
  const type: NotificationType = data.type === 'warning' ? 'warning' : 'notice';
  return {
    id: safeString(data.id, id) || id,
    userId: safeString(data.userId, userId) || userId,
    type,
    title: safeString(data.title).trim() || (type === 'warning' ? 'إنذار إداري' : 'إشعار'),
    message: safeString(data.message).trim(),
    read: Boolean(data.read),
    senderId: safeString(data.senderId),
    senderName: safeString(data.senderName).trim() || 'الإدارة',
    createdAt: data.createdAt,
  };
}

export function normalizeAdSettings(raw: Record<string, unknown> | undefined): AdSettings {
  const data = raw ?? {};
  const storedScriptUrl = safeString(data.detailBannerScriptUrl).trim();
  const hasStoredBanner = Boolean(storedScriptUrl);
  const rawWidth = typeof data.detailBannerWidth === 'number' && Number.isFinite(data.detailBannerWidth)
    ? Math.trunc(data.detailBannerWidth)
    : DEFAULT_AD_SETTINGS.detailBannerWidth;
  const rawHeight = typeof data.detailBannerHeight === 'number' && Number.isFinite(data.detailBannerHeight)
    ? Math.trunc(data.detailBannerHeight)
    : DEFAULT_AD_SETTINGS.detailBannerHeight;

  return {
    enabled: typeof data.enabled === 'boolean' ? data.enabled : DEFAULT_AD_SETTINGS.enabled,
    primaryAdUrl: safeString(data.primaryAdUrl, DEFAULT_AD_SETTINGS.primaryAdUrl),
    btn1Label: safeString(data.btn1Label).trim() || DEFAULT_AD_SETTINGS.btn1Label,
    btn1Url: safeString(data.btn1Url),
    btn2Label: safeString(data.btn2Label).trim() || DEFAULT_AD_SETTINGS.btn2Label,
    btn2Url: safeString(data.btn2Url),
    btn3Label: safeString(data.btn3Label).trim() || DEFAULT_AD_SETTINGS.btn3Label,
    btn3Url: safeString(data.btn3Url),
    btn4Label: safeString(data.btn4Label).trim() || DEFAULT_AD_SETTINGS.btn4Label,
    btn4Url: safeString(data.btn4Url),
    detailBannerEnabled: hasStoredBanner
      ? typeof data.detailBannerEnabled === 'boolean'
        ? data.detailBannerEnabled
        : DEFAULT_AD_SETTINGS.detailBannerEnabled
      : DEFAULT_AD_SETTINGS.detailBannerEnabled,
    detailBannerScriptUrl: hasStoredBanner
      ? storedScriptUrl
      : DEFAULT_AD_SETTINGS.detailBannerScriptUrl,
    detailBannerKey: hasStoredBanner
      ? safeString(data.detailBannerKey).replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 80)
      : DEFAULT_AD_SETTINGS.detailBannerKey,
    detailBannerContainerId: hasStoredBanner
      ? safeString(data.detailBannerContainerId).replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 80)
      : DEFAULT_AD_SETTINGS.detailBannerContainerId,
    detailBannerWidth: hasStoredBanner ? Math.min(1200, Math.max(0, rawWidth)) : DEFAULT_AD_SETTINGS.detailBannerWidth,
    detailBannerHeight: hasStoredBanner ? Math.min(600, Math.max(0, rawHeight)) : DEFAULT_AD_SETTINGS.detailBannerHeight,
    updatedBy: safeString(data.updatedBy, DEFAULT_AD_SETTINGS.updatedBy),
    updatedAt: data.updatedAt,
  };
}

export function normalizeButtonSettings(raw: Record<string, unknown> | undefined): ButtonSettings {
  const data = raw ?? {};
  return {
    showLikeBtn:
      typeof data.showLikeBtn === 'boolean'
        ? data.showLikeBtn
        : DEFAULT_BUTTON_SETTINGS.showLikeBtn,
    likeBtnLabel: safeString(data.likeBtnLabel).trim() || DEFAULT_BUTTON_SETTINGS.likeBtnLabel,
    showCommentBtn:
      typeof data.showCommentBtn === 'boolean'
        ? data.showCommentBtn
        : DEFAULT_BUTTON_SETTINGS.showCommentBtn,
    commentBtnLabel:
      safeString(data.commentBtnLabel).trim() || DEFAULT_BUTTON_SETTINGS.commentBtnLabel,
    showBookmarkBtn:
      typeof data.showBookmarkBtn === 'boolean'
        ? data.showBookmarkBtn
        : DEFAULT_BUTTON_SETTINGS.showBookmarkBtn,
    bookmarkBtnLabel:
      safeString(data.bookmarkBtnLabel).trim() || DEFAULT_BUTTON_SETTINGS.bookmarkBtnLabel,
    showReadShareBtn:
      typeof data.showReadShareBtn === 'boolean'
        ? data.showReadShareBtn
        : DEFAULT_BUTTON_SETTINGS.showReadShareBtn,
    readBtnLabel: safeString(data.readBtnLabel).trim() || DEFAULT_BUTTON_SETTINGS.readBtnLabel,
    shareBtnLabel: safeString(data.shareBtnLabel).trim() || DEFAULT_BUTTON_SETTINGS.shareBtnLabel,
    heroReadBtnLabel:
      safeString(data.heroReadBtnLabel).trim() || DEFAULT_BUTTON_SETTINGS.heroReadBtnLabel,
    heroDetailsBtnLabel:
      safeString(data.heroDetailsBtnLabel).trim() || DEFAULT_BUTTON_SETTINGS.heroDetailsBtnLabel,
    showRatings:
      typeof data.showRatings === 'boolean'
        ? data.showRatings
        : DEFAULT_BUTTON_SETTINGS.showRatings,
    updatedBy: safeString(data.updatedBy, DEFAULT_BUTTON_SETTINGS.updatedBy),
    updatedAt: data.updatedAt,
  };
}

export function normalizeReport(
  id: string,
  raw: Record<string, unknown> | undefined
): CommentReport {
  const data = raw ?? {};
  const reason: ReportReason =
    data.reason === 'spam' ||
    data.reason === 'abuse' ||
    data.reason === 'spoiler' ||
    data.reason === 'inappropriate'
      ? data.reason
      : 'other';
  const status: ReportStatus =
    data.status === 'comment_removed' || data.status === 'dismissed' ? data.status : 'pending';

  return {
    id: safeString(data.id, id) || id,
    targetType: 'comment',
    mangaId: safeString(data.mangaId),
    mangaTitle: safeString(data.mangaTitle, 'عمل مانغا'),
    commentId: safeString(data.commentId),
    commentText: safeString(data.commentText),
    commentAuthorId: safeString(data.commentAuthorId),
    commentAuthorName: safeString(data.commentAuthorName, 'قارئ'),
    reporterId: safeString(data.reporterId),
    reporterName: safeString(data.reporterName, 'قارئ'),
    reason,
    details: safeString(data.details),
    status,
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
  };
}
