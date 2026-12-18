import React, { useEffect } from 'react';
import {
  Car,
  Heart,
  Loader2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { RadioStation } from '../types/radio';
import { useScrollLock } from '../utils/scrollLock';
import { StationLogo } from './StationLogo';

interface CarModeProps {
  open: boolean;
  station: RadioStation | null;
  presetStations: RadioStation[];
  isPlaying: boolean;
  isLoading?: boolean;
  statusLabel?: string;
  isMuted: boolean;
  isFavorite: boolean;
  nowPlayingSong: string;
  onClose: () => void;
  onSelectStation: (station: RadioStation) => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleMute: () => void;
  onToggleFavorite: () => void;
}

export const CarMode: React.FC<CarModeProps> = ({
  open,
  station,
  presetStations,
  isPlaying,
  isLoading = false,
  statusLabel = 'Yükleniyor…',
  isMuted,
  isFavorite,
  nowPlayingSong,
  onClose,
  onSelectStation,
  onTogglePlay,
  onPrev,
  onNext,
  onToggleMute,
  onToggleFavorite,
}) => {
  useScrollLock(open);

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
      aria-label="Sürüş modu"
      className="fixed inset-0 z-50 flex flex-col justify-between bg-[#06080d] text-white px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain"
    >
      {/* Top Bar */}
      <div className="w-full max-w-2xl mx-auto flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-rose-400 font-bold text-sm">
          <Car className="w-5 h-5" />
          <span>Sürüş Modu</span>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="min-h-[48px] px-4 rounded-2xl bg-white/10 hover:bg-white/20 text-white font-bold text-sm flex items-center gap-2 cursor-pointer transition"
        >
          <X className="w-5 h-5" />
          <span>Çıkış</span>
        </button>
      </div>

      {/* Main Active Station Display */}
      <div className="w-full max-w-2xl mx-auto my-auto py-4 flex flex-col items-center text-center">
        {station ? (
          <>
            <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-3xl overflow-hidden shadow-2xl border-2 border-white/20">
              <StationLogo station={station} eager className="p-1.5" />
            </div>

            <h2 className="mt-4 text-3xl sm:text-4xl font-extrabold tracking-tight line-clamp-2 text-balance">
              {station.name}
            </h2>

            <p className="mt-2 min-h-[1.5rem] text-base sm:text-lg font-medium text-slate-300 line-clamp-1">
              {isLoading ? (
                <span className="text-amber-400">{statusLabel}</span>
              ) : nowPlayingSong ? (
                `♪ ${nowPlayingSong}`
              ) : isPlaying ? (
                'Canlı yayın çalıyor'
              ) : (
                'Duraklatıldı'
              )}
            </p>
          </>
        ) : (
          <div className="py-6">
            <h2 className="text-2xl font-extrabold">Bir istasyon seç</h2>
            <p className="mt-1 text-slate-400 text-sm">Aşağıdaki hızlı erişim butonlarından başlatabilirsin.</p>
          </div>
        )}

        {/* Oversized Transport Controls */}
        <div className="mt-6 w-full flex items-center justify-center gap-4 sm:gap-6">
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={isMuted ? 'Sesi aç' : 'Sessize al'}
            className={`w-16 h-16 rounded-2xl flex items-center justify-center transition active:scale-95 cursor-pointer ${
              isMuted ? 'bg-amber-500 text-slate-950' : 'bg-white/10 hover:bg-white/20 text-white'
            }`}
          >
            {isMuted ? <VolumeX className="w-7 h-7" /> : <Volume2 className="w-7 h-7" />}
          </button>

          <button
            type="button"
            onClick={onPrev}
            aria-label="Önceki istasyon"
            className="w-18 h-18 sm:w-20 sm:h-20 rounded-3xl bg-white/12 hover:bg-white/20 flex items-center justify-center transition active:scale-95 cursor-pointer"
          >
            <SkipBack className="w-9 h-9 fill-current" />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying || isLoading ? 'Duraklat' : 'Oynat'}
            className="w-24 h-24 sm:w-28 sm:h-28 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow-2xl shadow-rose-600/40 transition active:scale-95 cursor-pointer"
          >
            {isLoading ? (
              <Loader2 className="w-11 h-11 animate-spin" />
            ) : isPlaying ? (
              <Pause className="w-11 h-11 fill-current" />
            ) : (
              <Play className="w-11 h-11 fill-current ml-1" />
            )}
          </button>

          <button
            type="button"
            onClick={onNext}
            aria-label="Sonraki istasyon"
            className="w-18 h-18 sm:w-20 sm:h-20 rounded-3xl bg-white/12 hover:bg-white/20 flex items-center justify-center transition active:scale-95 cursor-pointer"
          >
            <SkipForward className="w-9 h-9 fill-current" />
          </button>

          <button
            type="button"
            onClick={onToggleFavorite}
            aria-label={isFavorite ? 'Favorilerden çıkar' : 'Favorilere ekle'}
            className={`w-16 h-16 rounded-2xl flex items-center justify-center transition active:scale-95 cursor-pointer ${
              isFavorite ? 'bg-rose-600/25 text-rose-400 border border-rose-500/40' : 'bg-white/10 hover:bg-white/20 text-white'
            }`}
          >
            <Heart className={`w-7 h-7 ${isFavorite ? 'fill-current' : ''}`} />
          </button>
        </div>
      </div>

      {/* Quick Presets Grid */}
      {presetStations.length > 0 && (
        <div className="w-full max-w-2xl mx-auto pt-3">
          <div className="text-xs font-semibold text-slate-400 mb-2.5">
            Hızlı İstasyonlar
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {presetStations.slice(0, 6).map((preset) => {
              const active = station?.stationuuid === preset.stationuuid;
              return (
                <button
                  key={preset.stationuuid}
                  type="button"
                  onClick={() => onSelectStation(preset)}
                  className={`min-h-[64px] px-3.5 py-2.5 rounded-2xl flex items-center gap-3 text-left transition active:scale-97 cursor-pointer border ${
                    active
                      ? 'bg-rose-600 border-rose-400 text-white shadow-lg'
                      : 'bg-white/10 border-white/10 hover:bg-white/15 text-white'
                  }`}
                >
                  <div className="w-10 h-10 rounded-xl overflow-hidden shrink-0">
                    <StationLogo station={preset} eager className="p-0.5" />
                  </div>
                  <span className="text-sm sm:text-base font-bold leading-tight line-clamp-2">
                    {preset.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
