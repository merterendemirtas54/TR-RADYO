import React, { useEffect } from 'react';
import { Sliders, X, Sparkles, RotateCcw } from 'lucide-react';
import type { EqPresetId } from '../types/radio';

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
  { id: 'pop', name: 'Pop', gains: [3, 1, -1, 2, 4] },
  { id: 'rock', name: 'Rock / Metal', gains: [5, 3, -2, 2, 4] },
  { id: 'classic', name: 'Klasik', gains: [4, 2, -1, 3, 4] },
  { id: 'jazz', name: 'Jazz & Akustik', gains: [3, 2, 1, 3, 2] },
  { id: 'bass', name: 'Bass Güçlendirici', gains: [7, 5, 0, -2, -1] },
  { id: 'vocal', name: 'Vokal & Haber', gains: [-2, 1, 6, 4, 1] },
  { id: 'custom', name: 'Özel Ayar', gains: [0, 0, 0, 0, 0] },
];

const FREQS = ['60Hz', '230Hz', '910Hz', '3.6kHz', '14kHz'];

export const EqualizerModal: React.FC<EqualizerModalProps> = ({
  open,
  onClose,
  preset,
  onSelectPreset,
  gains,
  onChangeGain,
  onReset,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Ses Ekolayzırı"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-3xl bg-white dark:bg-[#121622] text-stone-900 dark:text-stone-100 shadow-2xl border border-stone-200/90 dark:border-white/[0.12] overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-stone-100 dark:border-white/[0.06]">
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
        <div className="p-6 space-y-6 overflow-y-auto">
          {/* Preset Buttons */}
          <div className="space-y-2.5">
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
                    className={`min-h-[42px] px-2.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center justify-center gap-1.5 ${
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
          <div className="rounded-2xl bg-stone-50 dark:bg-white/[0.03] border border-stone-200/80 dark:border-white/[0.07] p-5 space-y-5">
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

            <div className="grid grid-cols-5 gap-3 pt-2 pb-1">
              {FREQS.map((freq, idx) => {
                const val = gains[idx] ?? 0;
                return (
                  <div key={freq} className="flex flex-col items-center gap-3">
                    <span className="text-[11px] font-mono font-semibold text-stone-600 dark:text-stone-300 tabular-nums">
                      {val > 0 ? `+${val}dB` : `${val}dB`}
                    </span>
                    <div className="h-36 flex items-center justify-center py-2 relative">
                      <input
                        type="range"
                        min={-12}
                        max={12}
                        step={1}
                        value={val}
                        aria-label={`${freq} ses ayarı`}
                        onChange={(e) => onChangeGain(idx, Number(e.target.value))}
                        className="w-32 h-2 -rotate-90 accent-rose-600 cursor-pointer"
                      />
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
