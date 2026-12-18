import React, { useRef, useState } from 'react';
import {
  Car,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Heart,
  Info,
  ListMusic,
  Loader2,
  Moon,
  Pause,
  Play,
  Share2,
  SkipBack,
  SkipForward,
  Sliders,
} from 'lucide-react';
import type { RadioStation } from '../types/radio';
import { getStationHue } from '../utils/turkish';
import { useScrollLock } from '../utils/scrollLock';
import { StationLogo } from './StationLogo';

interface FullScreenPlayerProps {
  open: boolean;
  station: RadioStation | null;
  isPlaying: boolean;
  isReconnecting: boolean;
  statusLabel: string;
  isFavorite: boolean;
  sleepText: string;
  nowPlayingSong: string;
  onClose: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleFavorite: () => void;
  onOpenInfo: () => void;
  onShare: () => void;
  onOpenSleep: () => void;
  onOpenCarMode: () => void;
  onOpenSongHistory: () => void;
  onOpenEqualizer?: () => void;
}

const VIZ_BARS = Array.from({ length: 24 }, (_, i) => ({
  duration: `${0.72 + ((i * 7) % 5) * 0.13}s`,
  delay: `${-((i * 19) % 9) * 0.1}s`,
}));

export const FullScreenPlayer: React.FC<FullScreenPlayerProps> = ({
  open,
  station,
  isPlaying,
  isReconnecting,
  statusLabel,
  isFavorite,
  sleepText,
  nowPlayingSong,
  onClose,
  onTogglePlay,
  onPrev,
  onNext,
  onToggleFavorite,
  onOpenInfo,
  onShare,
  onOpenSleep,
  onOpenCarMode,
  onOpenSongHistory,
  onOpenEqualizer,
}) => {
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const [copiedSong, setCopiedSong] = useState(false);

  useScrollLock(open && Boolean(station));

  if (!station) return null;

  const hue = getStationHue(station.name);
  const songQuery = encodeURIComponent(nowPlayingSong);

  const handleCopySong = async () => {
    if (!nowPlayingSong) return;
    try {
      await navigator.clipboard.writeText(nowPlayingSong);
      setCopiedSong(true);
      window.setTimeout(() => setCopiedSong(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div
      aria-hidden={!open}
      className={`fixed inset-0 z-50 flex flex-col items-center justify-between px-6 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] transition-transform duration-300 ease-out bg-[#f4f3ef] dark:bg-[#080a0f] text-stone-900 dark:text-white overflow-y-auto overscroll-contain ${
        open ? 'translate-y-0 pointer-events-auto' : 'translate-y-full pointer-events-none'
      }`}
      style={{
        backgroundImage: `radial-gradient(110% 60% at 50% 0%, hsla(${hue}, 62%, 34%, 0.22) 0%, transparent 65%)`,
      }}
      onTouchStart={(e) => {
        touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }}
      onTouchEnd={(e) => {
        if (!touchStart.current) return;
        const dy = e.changedTouches[0].clientY - touchStart.current.y;
        const dx = e.changedTouches[0].clientX - touchStart.current.x;
        touchStart.current = null;
        if (dy > 90 && Math.abs(dx) < 60) onClose();
        else if (Math.abs(dx) > 90 && Math.abs(dy) < 60) {
          if (dx < 0) onNext();
          else onPrev();
        }
      }}
    >
      {/* Top Bar */}
      <div className="w-full max-w-md flex items-center justify-between">
        <button
          type="button"
          onClick={onClose}
          aria-label="Tam ekranı kapat"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors cursor-pointer"
        >
          <ChevronDown className="w-7 h-7" />
        </button>
        <span className="text-xs font-semibold tracking-wider text-slate-500 dark:text-slate-400">
          Şimdi çalıyor
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenCarMode();
            }}
            aria-label="Sürüş modu"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Car className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={onOpenSongHistory}
            aria-label="Çalan şarkı geçmişi"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <ListMusic className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Artwork & Station Identity */}
      <div className="w-full max-w-md flex flex-col items-center my-auto py-3">
        <div
          className={`w-[min(64vw,270px)] aspect-square rounded-[28px] overflow-hidden shadow-2xl ring-1 ring-black/10 dark:ring-white/15 transition-transform duration-300 ${
            isPlaying ? 'scale-100' : 'scale-92 opacity-90'
          }`}
        >
          <StationLogo station={station} eager className="p-3.5" />
        </div>

        <h2 className="mt-6 text-2xl sm:text-3xl font-extrabold text-center tracking-tight line-clamp-2 text-balance">
          {station.name}
        </h2>

        <div
          className={`mt-2 flex items-center gap-2 text-sm font-semibold ${
            isReconnecting
              ? 'text-amber-600 dark:text-amber-400'
              : 'text-rose-600 dark:text-rose-400'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              isReconnecting
                ? 'bg-amber-500 animate-pulse'
                : isPlaying
                ? 'bg-rose-500 animate-pulse'
                : 'bg-rose-500 opacity-40'
            }`}
          />
          <span>{isReconnecting ? statusLabel : isPlaying ? 'Canlı yayın' : 'Duraklatıldı'}</span>
        </div>

        <p className="mt-2 min-h-[1.5rem] text-sm font-medium text-stone-600 dark:text-stone-300 text-center px-2 line-clamp-1">
          {nowPlayingSong ? `♪ ${nowPlayingSong}` : station.state || 'Türkiye'}
        </p>

        {/* Song Search & Copy Actions when ICY title is available */}
        {nowPlayingSong && (
          <div className="mt-2.5 flex items-center justify-center gap-2 flex-wrap">
            <a
              href={`https://www.youtube.com/results?search_query=${songQuery}`}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[38px] px-3 rounded-xl bg-slate-200/80 dark:bg-white/10 hover:bg-slate-300/80 dark:hover:bg-white/15 text-xs font-semibold flex items-center gap-1.5 transition"
            >
              <span>YouTube</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <a
              href={`https://open.spotify.com/search/${songQuery}`}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[38px] px-3 rounded-xl bg-slate-200/80 dark:bg-white/10 hover:bg-slate-300/80 dark:hover:bg-white/15 text-xs font-semibold flex items-center gap-1.5 transition"
            >
              <span>Spotify</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <button
              type="button"
              onClick={handleCopySong}
              aria-label="Şarkı adını kopyala"
              className="min-h-[38px] px-3 rounded-xl bg-slate-200/80 dark:bg-white/10 hover:bg-slate-300/80 dark:hover:bg-white/15 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
            >
              {copiedSong ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedSong ? 'Kopyalandı' : 'Kopyala'}</span>
            </button>
          </div>
        )}

        {/* Visualizer */}
        <div
          aria-hidden="true"
          className={`mt-4 h-8 flex items-end justify-center gap-1 ${
            isPlaying && !isReconnecting ? '' : 'viz-paused'
          }`}
        >
          {VIZ_BARS.map((bar, idx) => (
            <span
              key={idx}
              className="viz-bar w-1 h-full rounded-full bg-gradient-to-t from-rose-600 to-orange-400"
              style={{ animationDuration: bar.duration, animationDelay: bar.delay }}
            />
          ))}
        </div>

        <div className="mt-2 min-h-[1.25rem] text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
          {sleepText ? `Uyku zamanlayıcısı · ${sleepText}` : ''}
        </div>
      </div>

      {/* Controls */}
      <div className="w-full max-w-md space-y-4">
        <div className="flex items-center justify-between px-4">
          <button
            type="button"
            onClick={onPrev}
            aria-label="Önceki istasyon"
            className="min-w-[56px] min-h-[56px] flex items-center justify-center rounded-full hover:bg-slate-200/70 dark:hover:bg-white/10 active:scale-90 transition cursor-pointer"
          >
            <SkipBack className="w-7 h-7 fill-current" />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying || isReconnecting ? 'Duraklat' : 'Oynat'}
            className="w-20 h-20 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow-xl shadow-rose-600/35 active:scale-95 transition cursor-pointer"
          >
            {isReconnecting ? (
              <Loader2 className="w-9 h-9 animate-spin" />
            ) : isPlaying ? (
              <Pause className="w-9 h-9 fill-current" />
            ) : (
              <Play className="w-9 h-9 fill-current ml-1" />
            )}
          </button>

          <button
            type="button"
            onClick={onNext}
            aria-label="Sonraki istasyon"
            className="min-w-[56px] min-h-[56px] flex items-center justify-center rounded-full hover:bg-slate-200/70 dark:hover:bg-white/10 active:scale-90 transition cursor-pointer"
          >
            <SkipForward className="w-7 h-7 fill-current" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-1 px-1">
          <button
            type="button"
            onClick={onToggleFavorite}
            aria-label={isFavorite ? 'Favorilerden çıkar' : 'Favorilere ekle'}
            className={`min-w-[48px] min-h-[48px] rounded-full flex items-center justify-center bg-stone-200/80 dark:bg-white/10 transition cursor-pointer ${
              isFavorite ? 'text-rose-600 dark:text-rose-400' : 'text-stone-700 dark:text-white'
            }`}
          >
            <Heart className={`w-5 h-5 ${isFavorite ? 'fill-current' : ''}`} />
          </button>


          <button
            type="button"
            onClick={onOpenInfo}
            aria-label="İstasyon detayları"
            className="min-w-[48px] min-h-[48px] rounded-full flex items-center justify-center bg-stone-200/80 dark:bg-white/10 text-stone-700 dark:text-white transition cursor-pointer"
          >
            <Info className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={onShare}
            aria-label="Paylaş"
            className="min-w-[48px] min-h-[48px] rounded-full flex items-center justify-center bg-stone-200/80 dark:bg-white/10 text-stone-700 dark:text-white transition cursor-pointer"
          >
            <Share2 className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={onOpenSleep}
            aria-label="Uyku zamanlayıcısı"
            className={`min-w-[48px] min-h-[48px] rounded-full flex items-center justify-center bg-stone-200/80 dark:bg-white/10 transition cursor-pointer ${
              sleepText ? 'text-rose-600 dark:text-rose-400' : 'text-stone-700 dark:text-white'
            }`}
          >
            <Moon className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={onOpenEqualizer}
            aria-label="Ses ekolayzırı"
            className="min-w-[48px] min-h-[48px] rounded-full flex items-center justify-center bg-stone-200/80 dark:bg-white/10 text-stone-700 dark:text-white transition cursor-pointer"
          >
            <Sliders className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
};
