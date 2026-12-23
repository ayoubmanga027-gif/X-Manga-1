import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
  fullWidth?: boolean;
}

export function PWAInstallButton({ compact = false, fullWidth = false }: PWAInstallButtonProps) {
  const { isArabic } = useI18n();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  // Hide once already running as an installed app
  if (isInstalled) return null;

  const baseClass = `inline-flex items-center justify-center gap-2 rounded-xl bg-[#07090F] hover:bg-blue-600 border border-blue-500/60 hover:border-blue-400 text-blue-200 hover:text-white font-bold transition-[transform,background-color,border-color,color] duration-75 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 whitespace-nowrap cursor-pointer ${
    compact ? 'px-3 py-2 min-h-[40px] text-xs' : 'px-4 py-2.5 min-h-[42px] text-xs'
  } ${fullWidth ? 'w-full' : ''}`;

  if (isInstallable) {
    return (
      <button type="button" onClick={() => void install()} className={baseClass}>
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className={compact ? 'hidden sm:inline' : ''}>
          {isArabic ? 'تثبيت التطبيق' : 'Install App'}
        </span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button type="button" onClick={() => setShowIOSGuide(true)} className={baseClass}>
          <Share className="w-3.5 h-3.5 shrink-0" />
          <span className={compact ? 'hidden sm:inline' : ''}>
            {isArabic ? 'تثبيت على الجهاز' : 'Install App'}
          </span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
            <div className="w-full max-w-sm rounded-2xl bg-[#101218] border border-blue-500/40 p-6 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-base font-extrabold text-white">
                  {isArabic ? 'تثبيت X-Manga على الآيباد / الآيفون' : 'Install X-Manga on iPad / iPhone'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label={isArabic ? 'إغلاق' : 'Close'}
                  className="p-1.5 rounded-lg bg-[#07090F] border border-zinc-800 text-zinc-300 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="text-sm text-zinc-300 space-y-2 leading-relaxed list-decimal list-inside">
                <li>
                  {isArabic
                    ? 'اضغط على زر المشاركة (Share) في شريط Safari.'
                    : 'Tap the Share button in Safari.'}
                </li>
                <li>
                  {isArabic
                    ? 'اختر «إضافة إلى الشاشة الرئيسية» (Add to Home Screen).'
                    : 'Scroll down and tap Add to Home Screen.'}
                </li>
                <li>
                  {isArabic
                    ? 'اضغط «إضافة» وسيظهر التطبيق بأيقونته الكاملة.'
                    : 'Tap Add to launch X-Manga like a native app.'}
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 border border-blue-500 text-white text-xs font-bold cursor-pointer"
              >
                {isArabic ? 'حسناً' : 'Got it'}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
