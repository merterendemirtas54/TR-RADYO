import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useScrollLock } from '../utils/scrollLock';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'settings';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'sidebar' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useScrollLock(showIOSGuide);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={
          variant === 'settings'
            ? 'w-full flex items-center justify-between px-4 py-3.5 text-left text-[15px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors cursor-pointer min-h-[48px]'
            : 'w-full flex items-center justify-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white px-4 py-2.5 text-sm font-semibold transition-colors cursor-pointer min-h-[44px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500'
        }
      >
        <span className="flex items-center gap-2.5">
          <Download className="w-4 h-4 shrink-0" />
          <span>Uygulamayı Yükle</span>
        </span>
        {variant === 'settings' && <span className="text-xs opacity-75">PWA</span>}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            variant === 'settings'
              ? 'w-full flex items-center justify-between px-4 py-3.5 text-left text-[15px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors cursor-pointer min-h-[48px]'
              : 'w-full flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/5 hover:bg-slate-50 dark:hover:bg-white/10 text-slate-900 dark:text-white px-4 py-2.5 text-sm font-semibold transition-colors cursor-pointer min-h-[44px]'
          }
        >
          <span className="flex items-center gap-2.5">
            <Share className="w-4 h-4 shrink-0" />
            <span>Ana Ekrana Ekle</span>
          </span>
          {variant === 'settings' && <span className="text-xs opacity-75">iOS</span>}
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overscroll-none"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#171c24] border border-slate-200 dark:border-white/10 p-6 shadow-2xl text-slate-900 dark:text-white"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-lg font-bold">iPhone / iPad’e Yükle</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Kapat"
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <ol className="space-y-2.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                <li>
                  1. Safari alt çubuğundaki <strong>Paylaş</strong> simgesine dokun.
                </li>
                <li>
                  2. Aşağı kaydır ve <strong>Ana Ekrana Ekle</strong> seçeneğine dokun.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full min-h-[44px] rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold text-sm cursor-pointer"
              >
                Anladım
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
