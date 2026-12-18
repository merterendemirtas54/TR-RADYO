import React from 'react';
import { useScrollLock } from '../utils/scrollLock';

interface SplashScreenProps {
  visible: boolean;
  fading: boolean;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ visible, fading }) => {
  useScrollLock(visible);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Uygulama açılıyor, lütfen bekleyiniz"
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center px-6 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] bg-[#f4f3ef] dark:bg-[#080a0f] text-stone-900 dark:text-stone-100 select-none transition-all duration-500 ease-out overscroll-none ${
        fading ? 'opacity-0 scale-[1.03] pointer-events-none' : 'opacity-100 scale-100'
      }`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(85%_55%_at_50%_0%,rgba(225,29,72,0.16),transparent_65%)] dark:bg-[radial-gradient(85%_55%_at_50%_0%,rgba(225,29,72,0.22),transparent_65%)]"
      />

      <div className="relative flex flex-col items-center text-center max-w-xs w-full">
        <div className="relative mb-6">
          <div
            aria-hidden="true"
            className="absolute -inset-3 rounded-[32px] bg-rose-600/20 dark:bg-rose-500/25 blur-xl animate-pulse"
          />
          <img
            src="/icon.svg"
            alt="TV&RADYO TR"
            className="relative w-[88px] h-[88px] rounded-[24px] shadow-2xl shadow-rose-900/30 ring-1 ring-black/10 dark:ring-white/15"
          />
        </div>

        <h1 className="text-2xl font-extrabold tracking-tight text-stone-900 dark:text-white">
          TV&amp;RADYO TR
        </h1>
        <p className="mt-1.5 text-xs font-medium text-stone-500 dark:text-stone-400">
          Canlı Radyo · TV · YouTube
        </p>

        <div className="mt-7 flex items-center justify-center gap-1 h-5" aria-hidden="true">
          <span className="viz-bar w-1 h-full rounded-full bg-gradient-to-t from-rose-600 to-orange-400" style={{ animationDuration: '0.72s', animationDelay: '0s' }} />
          <span className="viz-bar w-1 h-full rounded-full bg-gradient-to-t from-rose-600 to-orange-400" style={{ animationDuration: '0.88s', animationDelay: '-0.2s' }} />
          <span className="viz-bar w-1 h-full rounded-full bg-gradient-to-t from-rose-600 to-orange-400" style={{ animationDuration: '0.68s', animationDelay: '-0.4s' }} />
          <span className="viz-bar w-1 h-full rounded-full bg-gradient-to-t from-rose-600 to-orange-400" style={{ animationDuration: '0.94s', animationDelay: '-0.1s' }} />
          <span className="viz-bar w-1 h-full rounded-full bg-gradient-to-t from-rose-600 to-orange-400" style={{ animationDuration: '0.78s', animationDelay: '-0.3s' }} />
        </div>

        <div className="mt-5 flex items-center justify-center gap-2.5 text-sm font-semibold text-stone-700 dark:text-stone-200">
          <span
            aria-hidden="true"
            className="w-4 h-4 rounded-full border-2 border-rose-600/30 border-t-rose-600 dark:border-rose-400/30 dark:border-t-rose-400 animate-spin shrink-0"
          />
          <span>Açılıyor, lütfen bekleyiniz…</span>
        </div>
      </div>
    </div>
  );
};
