import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

export function OfflineIndicator() {
  const { isArabic } = useI18n();
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div
      role="status"
      className={`fixed top-[72px] ${
        isArabic ? 'left-4' : 'right-4'
      } z-50 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#07090F] border border-blue-500/70 text-blue-200 text-xs font-bold shadow-xl`}
    >
      <WifiOff className="w-3.5 h-3.5 text-blue-400 shrink-0" />
      <span>
        {isArabic
          ? 'وضع عدم الاتصال — يتم عرض البيانات المحفوظة'
          : 'Offline mode — showing cached content'}
      </span>
    </div>
  );
}
