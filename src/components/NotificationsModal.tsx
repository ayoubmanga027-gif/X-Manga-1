import { Bell, CheckCheck, ShieldAlert, Trash2, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { UserNotification } from '../types';

interface NotificationsModalProps {
  open: boolean;
  notifications: UserNotification[];
  onClose: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onDelete: (id: string) => void;
}

function formatNotifDate(createdAt: unknown, isArabic: boolean): string {
  try {
    const maybe = createdAt as { toDate?: () => Date } | undefined;
    const d = maybe?.toDate ? maybe.toDate() : null;
    if (!d) return isArabic ? 'الآن' : 'Just now';
    return d.toLocaleString(isArabic ? 'ar-EG' : 'en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function NotificationsModal({
  open,
  notifications,
  onClose,
  onMarkRead,
  onMarkAllRead,
  onDelete,
}: NotificationsModalProps) {
  const { isArabic } = useI18n();
  const tr = (ar: string, en: string) => (isArabic ? ar : en);

  if (!open) return null;

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={tr('الإشعارات والإنذارات', 'Notifications & Warnings')}
    >
      <div className="w-full max-w-lg bg-[#101218] border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between gap-3 bg-[#0B0D13]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400 shrink-0">
              <Bell className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-extrabold text-white truncate">
                {tr('الإشعارات والإنذارات', 'Notifications & Warnings')}
              </h2>
              <p className="text-[11px] text-zinc-400">
                {unreadCount > 0
                  ? tr(`لديك ${unreadCount} إشعار غير مقروء`, `${unreadCount} unread notification(s)`)
                  : tr('جميع الإشعارات مقروءة', 'All notifications read')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={onMarkAllRead}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold transition-all cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>{tr('تحديد الكل كمقروء', 'Mark all read')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={tr('إغلاق', 'Close')}
              className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-zinc-200 hover:text-white transition-all cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {notifications.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <Bell className="w-8 h-8 text-zinc-600 mx-auto" />
              <p className="text-sm text-zinc-400">
                {tr('لا توجد إشعارات أو إنذارات حالياً.', 'No notifications or warnings yet.')}
              </p>
            </div>
          ) : (
            notifications.map((n) => {
              const isWarning = n.type === 'warning';
              return (
                <div
                  key={n.id}
                  className={`rounded-xl border p-4 space-y-2.5 transition-all ${
                    !n.read
                      ? 'bg-blue-950/30 border-blue-500/60'
                      : 'bg-[#07090F] border-zinc-800/90'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {isWarning ? (
                        <ShieldAlert className="w-4 h-4 text-blue-400 shrink-0" />
                      ) : (
                        <Bell className="w-4 h-4 text-blue-400 shrink-0" />
                      )}
                      <span className="px-2 py-0.5 rounded-md bg-blue-600/20 border border-blue-500/40 text-[10px] font-bold text-blue-300 shrink-0">
                        {isWarning ? tr('إنذار إداري', 'Warning') : tr('إشعار', 'Notice')}
                      </span>
                      {!n.read && (
                        <span className="w-2 h-2 rounded-full bg-blue-400 shrink-0" />
                      )}
                      <h3 className="text-sm font-bold text-white truncate">{n.title}</h3>
                    </div>
                    <span className="text-[10px] text-zinc-500 whitespace-nowrap shrink-0">
                      {formatNotifDate(n.createdAt, isArabic)}
                    </span>
                  </div>

                  <p className="text-xs text-zinc-300 leading-relaxed whitespace-pre-wrap">
                    {n.message}
                  </p>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-zinc-500">
                      {tr('من:', 'From:')} {n.senderName}
                    </span>

                    <div className="flex items-center gap-1.5">
                      {!n.read && (
                        <button
                          type="button"
                          onClick={() => onMarkRead(n.id)}
                          className="px-3 py-1 min-h-[30px] rounded-lg bg-blue-600 hover:bg-blue-500 border border-blue-500 text-[11px] font-bold text-white transition-all cursor-pointer"
                        >
                          {tr('تم الاطلاع', 'Mark Read')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDelete(n.id)}
                        title={tr('حذف', 'Delete')}
                        className="p-1.5 rounded-lg bg-[#101218] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/60 text-zinc-400 hover:text-white transition-all cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
