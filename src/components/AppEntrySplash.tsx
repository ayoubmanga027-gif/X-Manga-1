import { useEffect, useState } from 'react';

interface AppEntrySplashProps {
  ready: boolean;
}

/**
 * Clean, lightweight entry splash with a moving circular blue ring loader.
 * Automatically fades out the instant cached catalog/auth finishes hydrating
 * (and never blocks longer than ~1.1s on offline / *6 / slow connections).
 */
export function AppEntrySplash({ ready }: AppEntrySplashProps) {
  const [forceDone, setForceDone] = useState(false);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const capTimer = window.setTimeout(() => setForceDone(true), 1100);
    return () => window.clearTimeout(capTimer);
  }, []);

  const shouldFade = ready || forceDone;

  useEffect(() => {
    if (!shouldFade) return;
    const hideTimer = window.setTimeout(() => setHidden(true), 320);
    return () => window.clearTimeout(hideTimer);
  }, [shouldFade]);

  if (hidden) return null;

  return (
    <div
      aria-hidden={shouldFade}
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center gap-5 bg-[#09090B] transition-opacity duration-300 ${
        shouldFade ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="relative w-20 h-20 flex items-center justify-center">
        <span className="absolute inset-0 rounded-full border-[3px] border-blue-500/20 border-t-blue-400 animate-spin" />
        <span className="font-display text-2xl font-extrabold tracking-tight text-white select-none">
          X
        </span>
      </div>
      <div className="font-display text-lg font-extrabold tracking-tight text-white">
        X-Manga
      </div>
    </div>
  );
}
