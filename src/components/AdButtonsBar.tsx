import { ExternalLink } from 'lucide-react';
import { localizeAdLabel } from '../i18n/catalogTranslations';
import { useI18n } from '../i18n/I18nContext';
import { AdSettings } from '../types';
import { sanitizeExternalHref } from '../utils/security';

interface AdButtonsBarProps {
  adSettings: AdSettings;
  previewMode?: boolean;
}

export function AdButtonsBar({ adSettings, previewMode = false }: AdButtonsBarProps) {
  const { lang, t } = useI18n();

  if (!adSettings.enabled && !previewMode) return null;

  const fallbackHref = sanitizeExternalHref(adSettings.primaryAdUrl);

  const buttons = [
    {
      label: localizeAdLabel(adSettings.btn1Label, lang),
      url: sanitizeExternalHref(adSettings.btn1Url) || fallbackHref,
    },
    {
      label: localizeAdLabel(adSettings.btn2Label, lang),
      url: sanitizeExternalHref(adSettings.btn2Url) || fallbackHref,
    },
    {
      label: localizeAdLabel(adSettings.btn3Label, lang),
      url: sanitizeExternalHref(adSettings.btn3Url) || fallbackHref,
    },
    {
      label: localizeAdLabel(adSettings.btn4Label, lang),
      url: sanitizeExternalHref(adSettings.btn4Url) || fallbackHref,
    },
  ];

  const hasAnyValidUrl = buttons.some((btn) => Boolean(btn.url));
  if (!hasAnyValidUrl && !previewMode) return null;

  return (
    <section
      aria-label={t.ads.featuredLinks}
      className="max-w-7xl mx-auto px-4 sm:px-6 py-8"
    >
      <div className="bg-[#121216] border border-zinc-800 rounded-2xl p-4 sm:p-5">
        <div className="flex items-center justify-between mb-3.5">
          <span className="text-xs font-medium text-zinc-400">{t.ads.featuredLinks}</span>
          {previewMode && (
            <span className="text-xs text-zinc-500">
              {adSettings.enabled ? t.ads.enabledInSite : t.ads.disabledNow}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {buttons.map((btn, index) =>
            btn.url ? (
              <a
                key={index}
                href={btn.url}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex items-center justify-between gap-2 min-h-[48px] px-4 py-2.5 rounded-xl bg-[#07090F] hover:bg-blue-600 active:bg-blue-700 border border-blue-500/40 hover:border-blue-400 text-zinc-100 hover:text-white text-sm font-bold transition-[transform,background-color,border-color,color] duration-75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 active:scale-[0.97]"
              >
                <span className="truncate">{btn.label}</span>
                <ExternalLink className="w-4 h-4 text-blue-400 group-hover:text-white shrink-0" />
              </a>
            ) : (
              <div
                key={index}
                className="flex items-center justify-between gap-2 min-h-[48px] px-4 py-2.5 rounded-xl bg-[#07090F]/60 border border-zinc-800 text-zinc-500 text-sm font-medium"
              >
                <span className="truncate">{btn.label}</span>
                <ExternalLink className="w-4 h-4 opacity-40 shrink-0" />
              </div>
            )
          )}
        </div>
      </div>
    </section>
  );
}
