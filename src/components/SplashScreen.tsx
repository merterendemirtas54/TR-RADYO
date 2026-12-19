import React from 'react';

interface SplashScreenProps {
  visible: boolean;
  fading: boolean;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ visible, fading }) => {
  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Uygulama açılıyor, lütfen bekleyiniz"
      className={`fixed inset-0 w-full h-full min-h-screen min-h-lvh z-[100] flex flex-col items-center justify-center p-6 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] bg-[#f4f3ef] dark:bg-[#080a0f] text-stone-900 dark:text-stone-100 select-none transition-all duration-500 ease-out touch-none overscroll-none ${
        fading ? 'opacity-0 scale-[1.03] pointer-events-none' : 'opacity-100 scale-100'
      }`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(85%_55%_at_50%_0%,rgba(225,29,72,0.16),transparent_65%)] dark:bg-[radial-gradient(85%_55%_at_50%_0%,rgba(225,29,72,0.22),transparent_65%)] md:bg-[radial-gradient(60%_50%_at_50%_42%,rgba(225,29,72,0.16),transparent_70%)] md:dark:bg-[radial-gradient(60%_50%_at_50%_42%,rgba(225,29,72,0.24),transparent_70%)]"
      />

      <div className="relative flex flex-col items-center text-center max-w-xs md:max-w-[400px] w-full mx-auto md:px-12 md:py-11 md:rounded-[32px] md:bg-white/70 md:dark:bg-white/[0.045] md:border md:border-black/[0.06] md:dark:border-white/[0.09] md:backdrop-blur-xl md:shadow-[0_30px_60px_-20px_rgba(0,0,0,0.12)] md:dark:shadow-[0_30px_70px_-20px_rgba(0,0,0,0.55)]">
        <div className="relative mb-6 md:mb-[26px]">
          <div
            aria-hidden="true"
            className="absolute -inset-3 rounded-[32px] bg-rose-600/20 dark:bg-rose-500/25 blur-xl animate-pulse"
          />
          <img
            src="/icon.svg"
            alt="TR+"
            className="relative w-[88px] h-[88px] md:w-[108px] md:h-[108px] rounded-[24px] md:rounded-[28px] shadow-2xl shadow-rose-900/30 ring-1 ring-black/10 dark:ring-white/15"
          />
        </div>

        <h1 className="text-[26px] md:text-[32px] leading-tight font-extrabold tracking-tight text-stone-900 dark:text-white">
          TR+
        </h1>
        <p className="mt-1.5 md:mt-2 text-xs md:text-sm font-medium text-stone-500 dark:text-stone-400">
          Radyo · Müzik · TV · YouTube
        </p>

        <div className="mt-7 md:mt-[30px] flex items-center justify-center gap-1 md:gap-1.5 h-5 md:h-6" aria-hidden="true">
          <span className="viz-bar w-1 md:w-[5px] h-full rounded-full bg-gradient-to-t from-rose-600 to-orange-400" style={{ animationDuration: '0.72s', animationDelay: '0s' }} />
          <span className="viz-bar w-1 md:w-[5px] h-full rounded-full bg-gradient-to-t from-rose-600 to-orange-400" style={{ animationDuration: '0.88s', animationDelay: '-0.2s' }} />
          <span className="viz-bar w-1 md:w-[5px] h-full rounded-full bg-gradient-to-t from-rose-600 to-orange-400" style={{ animationDuration: '0.68s', animationDelay: '-0.4s' }} />
          <span className="viz-bar w-1 md:w-[5px] h-full rounded-full bg-gradient-to-t from-rose-600 to-orange-400" style={{ animationDuration: '0.94s', animationDelay: '-0.1s' }} />
          <span className="viz-bar w-1 md:w-[5px] h-full rounded-full bg-gradient-to-t from-rose-600 to-orange-400" style={{ animationDuration: '0.78s', animationDelay: '-0.3s' }} />
        </div>

        <div className="mt-5 md:mt-[22px] flex items-center justify-center gap-2.5 text-sm md:text-[15px] font-semibold text-stone-700 dark:text-stone-200">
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
