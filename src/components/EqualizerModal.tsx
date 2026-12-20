import React, { useEffect } from 'react';
import { Sliders, X, Sparkles, RotateCcw } from 'lucide-react';
import type { EqPresetId } from '../types/radio';
import { useScrollLock } from '../utils/scrollLock';

interface EqualizerModalProps {
  open: boolean;
  onClose: () => void;
  preset: EqPresetId;
  onSelectPreset: (preset: EqPresetId) => void;
  gains: number[];
  onChangeGain: (index: number, val: number) => void;
  onReset: () => void;
}

export const EQ_PRESETS: { id: EqPresetId; name: string; gains: number[] }[] = [
  { id: 'normal', name: 'Normal', gains: [0, 0, 0, 0, 0] },
  { id: 'pop', name: 'Pop', gains: [4, 2, -2, 3, 5] },
  { id: 'rock', name: 'Rock / Metal', gains: [6, 3, -3, 3, 6] },
  { id: 'classic', name: 'Klasik', gains: [4, 1, -2, 4, 6] },
  { id: 'jazz', name: 'Jazz & Akustik', gains: [4, 3, 0, 4, 3] },
  { id: 'bass', name: 'Bass Güçlendirici', gains: [10, 7, -1, -3, -2] },
  { id: 'vocal', name: 'Vokal & Haber', gains: [-5, -1, 8, 6, 1] },
  { id: 'custom', name: 'Özel Ayar', gains: [0, 0, 0, 0, 0] },
];

const FREQS = ['120Hz', '340Hz', '1kHz', '3.2kHz', '8kHz'];

export const EqualizerModal: React.FC<EqualizerModalProps> = ({
  open,
  onClose,
  preset,
  onSelectPreset,
  gains,
  onChangeGain,
  onReset,
}) => {
  const activeBandRef = React.useRef<number | null>(null);

  useScrollLock(open);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const clearDrag = () => {
      activeBandRef.current = null;
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerup', clearDrag);
    window.addEventListener('pointercancel', clearDrag);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerup', clearDrag);
      window.removeEventListener('pointercancel', clearDrag);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Ses Ekolayzırı"
      onClick={onClose}
      className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-md flex items-center justify-center p-4 animate-fade-in overscroll-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-3xl bg-white dark:bg-[#121622] text-stone-900 dark:text-stone-100 shadow-2xl border border-stone-200/90 dark:border-white/[0.12] overflow-hidden flex flex-col max-h-[90vh] animate-scale-in"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 sm:px-6 py-3.5 sm:py-4 border-b border-stone-100 dark:border-white/[0.06]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-rose-600/15 text-rose-600 dark:text-rose-400 flex items-center justify-center">
              <Sliders className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold tracking-tight">Ses Ekolayzırı</h2>
              <p className="text-xs text-stone-500 dark:text-stone-400">Canlı ses modları ve frekans ayarları</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="min-w-[40px] min-h-[40px] rounded-xl bg-stone-100 dark:bg-white/[0.08] hover:bg-stone-200 dark:hover:bg-white/[0.15] flex items-center justify-center transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 sm:p-6 space-y-4 sm:space-y-5 overflow-y-auto overscroll-contain">
          {/* Preset Buttons */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-stone-400 dark:text-stone-500">
                Ses Modları
              </span>
              {preset !== 'normal' && (
                <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                  {EQ_PRESETS.find((p) => p.id === preset)?.name || 'Aktif'}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {EQ_PRESETS.map((p) => {
                const isActive = preset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSelectPreset(p.id)}
                    className={`min-h-[38px] px-2.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center justify-center gap-1.5 ${
                      isActive
                        ? 'bg-rose-600 text-white shadow-sm shadow-rose-600/25'
                        : 'bg-stone-100 dark:bg-white/[0.06] text-stone-700 dark:text-stone-300 hover:bg-stone-200 dark:hover:bg-white/[0.12]'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{p.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sliders */}
          <div className="rounded-2xl bg-stone-50 dark:bg-white/[0.03] border border-stone-200/80 dark:border-white/[0.07] p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-stone-500 dark:text-stone-400">
                Frekans Bantları
              </span>
              <button
                type="button"
                onClick={onReset}
                className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Sıfırla</span>
              </button>
            </div>

            <div className="grid grid-cols-5 gap-2 pt-1 pb-1">
              {FREQS.map((freq, idx) => {
                const val = gains[idx] ?? 0;
                const pct = ((Math.min(20, Math.max(-20, val)) + 20) / 40) * 100;

                const updateFromClientY = (el: HTMLDivElement, clientY: number) => {
                  const trackEl = (el.firstElementChild as HTMLElement | null) || el;
                  const rect = trackEl.getBoundingClientRect();
                  if (rect.height <= 0) return;
                  const ratio = Math.min(1, Math.max(0, 1 - (clientY - rect.top) / rect.height));
                  const nextVal = Math.round(ratio * 40 - 20);
                  if (nextVal !== val) {
                    onChangeGain(idx, nextVal);
                  }
                };

                return (
                  <div key={freq} className="flex flex-col items-center gap-2 select-none">
                    <span className="text-[11px] font-mono font-semibold text-stone-600 dark:text-stone-300 tabular-nums">
                      {val > 0 ? `+${val}dB` : `${val}dB`}
                    </span>
                    <div
                      role="slider"
                      tabIndex={0}
                      aria-label={`${freq} ses ayarı`}
                      aria-valuemin={-20}
                      aria-valuemax={20}
                      aria-valuenow={val}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        activeBandRef.current = idx;
                        try {
                          e.currentTarget.setPointerCapture(e.pointerId);
                        } catch {
                          // ignore if unsupported
                        }
                        updateFromClientY(e.currentTarget, e.clientY);
                      }}
                      onPointerMove={(e) => {
                        let captured = false;
                        try {
                          captured = e.currentTarget.hasPointerCapture(e.pointerId);
                        } catch {
                          // ignore
                        }
                        if (activeBandRef.current === idx || captured) {
                          updateFromClientY(e.currentTarget, e.clientY);
                        }
                      }}
                      onPointerUp={(e) => {
                        activeBandRef.current = null;
                        try {
                          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                            e.currentTarget.releasePointerCapture(e.pointerId);
                          }
                        } catch {
                          // ignore
                        }
                      }}
                      onPointerCancel={(e) => {
                        activeBandRef.current = null;
                        try {
                          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                            e.currentTarget.releasePointerCapture(e.pointerId);
                          }
                        } catch {
                          // ignore
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
                          e.preventDefault();
                          onChangeGain(idx, Math.min(20, val + 1));
                        } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
                          e.preventDefault();
                          onChangeGain(idx, Math.max(-20, val - 1));
                        } else if (e.key === 'Home') {
                          e.preventDefault();
                          onChangeGain(idx, -20);
                        } else if (e.key === 'End') {
                          e.preventDefault();
                          onChangeGain(idx, 20);
                        }
                      }}
                      className="w-full h-36 py-2 flex items-center justify-center cursor-pointer touch-none outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded-xl"
                    >
                      <div className="relative w-2 h-32 rounded-full bg-stone-300 dark:bg-white/15">
                        <div
                          className="absolute bottom-0 left-0 right-0 rounded-full bg-rose-600"
                          style={{ height: `${pct}%` }}
                        />
                        <div
                          className="absolute left-1/2 -translate-x-1/2 translate-y-1/2 w-5 h-5 rounded-full bg-white shadow-md ring-1 ring-black/15 dark:ring-white/25"
                          style={{ bottom: `${pct}%` }}
                        />
                      </div>
                    </div>
                    <span className="text-[11px] font-bold text-stone-500 dark:text-stone-400">
                      {freq}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-stone-50 dark:bg-white/[0.02] border-t border-stone-100 dark:border-white/[0.06] flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-6 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold cursor-pointer shadow-sm shadow-rose-600/25 transition"
          >
            Tamam
          </button>
        </div>
      </div>
    </div>
  );
};
