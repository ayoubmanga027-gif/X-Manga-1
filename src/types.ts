export type UserRole = 'admin' | 'moderator' | 'reader';
export type UserStatus = 'active' | 'banned';
export type MangaStatus = 'ongoing' | 'completed' | 'hiatus';
export type WorkType = 'manga' | 'manhwa' | 'manhua' | 'oneshot';
export type AgeRating = 'all' | '13+' | '16+' | '18+';
export type ReactionType = 'like' | 'love' | 'fire';
export type NotificationType = 'warning' | 'notice';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoUrl: string;
  role: UserRole;
  status: UserStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserNotification {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  read: boolean;
  senderId: string;
  senderName: string;
  createdAt?: unknown;
}

export interface MangaItem {
  id: string;
  title: string;
  author: string;
  studio: string;
  synopsis: string;
  coverUrl: string;
  genre: string;
  workType: WorkType;
  releaseYear: number;
  ageRating: AgeRating;
  tags: string[];
  status: MangaStatus;
  featured: boolean;
  allowComments: boolean;
  allowRatings: boolean;
  watermarkEnabled: boolean;
  watermarkText: string;
  viewsCount: number;
  likesCount: number;
  commentsCount: number;
  chaptersCount: number;
  ratingSum: number;
  ratingCount: number;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChapterItem {
  id: string;
  mangaId: string;
  number: number;
  title: string;
  pages: string[];
  viewsCount: number;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MangaLike {
  userId: string;
  mangaId: string;
  reaction: ReactionType;
  createdAt?: unknown;
}

export interface MangaRating {
  userId: string;
  mangaId: string;
  rating: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MangaComment {
  id: string;
  mangaId: string;
  userId: string;
  authorName: string;
  authorPhoto?: string;
  text: string;
  createdAt?: unknown;
}

export interface BookmarkItem {
  userId: string;
  mangaId: string;
  mangaTitle: string;
  coverUrl: string;
  createdAt?: unknown;
}

export interface AdSettings {
  enabled: boolean;
  primaryAdUrl: string;
  btn1Label: string;
  btn1Url: string;
  btn2Label: string;
  btn2Url: string;
  btn3Label: string;
  btn3Url: string;
  btn4Label: string;
  btn4Url: string;
  detailBannerEnabled: boolean;
  detailBannerScriptUrl: string;
  detailBannerKey: string;
  detailBannerContainerId: string;
  detailBannerWidth: number;
  detailBannerHeight: number;
  updatedBy: string;
  updatedAt?: unknown;
}

export interface ButtonSettings {
  showLikeBtn: boolean;
  likeBtnLabel: string;
  showCommentBtn: boolean;
  commentBtnLabel: string;
  showBookmarkBtn: boolean;
  bookmarkBtnLabel: string;
  showReadShareBtn: boolean;
  readBtnLabel: string;
  shareBtnLabel: string;
  heroReadBtnLabel: string;
  heroDetailsBtnLabel: string;
  showRatings: boolean;
  updatedBy: string;
  updatedAt?: unknown;
}

export type ReportReason = 'spam' | 'abuse' | 'spoiler' | 'inappropriate' | 'other';
export type ReportStatus = 'pending' | 'comment_removed' | 'dismissed';

export interface CommentReport {
  id: string;
  targetType: 'comment';
  mangaId: string;
  mangaTitle: string;
  commentId: string;
  commentText: string;
  commentAuthorId: string;
  commentAuthorName: string;
  reporterId: string;
  reporterName: string;
  reason: ReportReason;
  details: string;
  status: ReportStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}
