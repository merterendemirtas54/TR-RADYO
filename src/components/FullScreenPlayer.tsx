import React, { useEffect, useRef, useState } from 'react';
import {
  AlignLeft,
  Car,
  Check,
  ChevronDown,
  Copy,
  Disc,
  ExternalLink,
  Gauge,
  Heart,
  Info,
  ListMusic,
  Loader2,
  Moon,
  MoreHorizontal,
  Pause,
  Play,
  Share2,
  SkipBack,
  SkipForward,
  Sliders,
  Square,
  X,
} from 'lucide-react';
import type { RadioStation } from '../types/radio';
import { formatRecordingDuration } from '../utils/radioRecorder';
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
  isSongLiked?: boolean;
  isRecording?: boolean;
  recordingDurationSec?: number;
  dataSaverMode?: boolean;
  onClose: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleFavorite: () => void;
  onToggleLikeSong?: (artwork?: string) => void;
  onToggleRecord?: () => void;
  onToggleDataSaver?: () => void;
  onOpenInfo: () => void;
  onShare: () => void;
  onOpenSleep: () => void;
  onOpenCarMode: () => void;
  onOpenSongHistory: () => void;
  onOpenEqualizer?: () => void;
}

export const FullScreenPlayer: React.FC<FullScreenPlayerProps> = ({
  open,
  station,
  isPlaying,
  isReconnecting,
  statusLabel,
  isFavorite,
  sleepText,
  nowPlayingSong,
  isSongLiked = false,
  isRecording = false,
  recordingDurationSec = 0,
  dataSaverMode = false,
  onClose,
  onTogglePlay,
  onPrev,
  onNext,
  onToggleFavorite,
  onToggleLikeSong,
  onToggleRecord,
  onToggleDataSaver,
  onOpenInfo,
  onShare,
  onOpenSleep,
  onOpenCarMode,
  onOpenSongHistory,
  onOpenEqualizer,
}) => {
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const [copiedSong, setCopiedSong] = useState(false);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [songLinksOpen, setSongLinksOpen] = useState(false);
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [songMeta, setSongMeta] = useState<{
    trackName?: string;
    artistName?: string;
    albumName?: string;
    artwork?: string;
    plainLyrics?: string;
  } | null>(null);

  useScrollLock(open && Boolean(station));

  useEffect(() => {
    if (!open) {
      setMoreActionsOpen(false);
      setSongLinksOpen(false);
    }
  }, [open]);

  useEffect(() => {
    if (!nowPlayingSong) {
      setSongMeta(null);
      setLyricsOpen(false);
      setSongLinksOpen(false);
      return;
    }
    let cancelled = false;
    setLyricsLoading(true);
    fetch(`/api/lyrics?q=${encodeURIComponent(nowPlayingSong)}`)
      .then((r) => (r.ok ? r.json() : { result: null }))
      .then((data: { result?: typeof songMeta }) => {
        if (!cancelled) {
          setSongMeta(data.result || null);
          setLyricsLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSongMeta(null);
          setLyricsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [nowPlayingSong]);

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
      className={`fixed inset-0 z-50 transition-transform duration-300 ease-out bg-[#eef0f5] dark:bg-[#06070b] text-slate-900 dark:text-white overflow-y-auto overscroll-contain ${
        open ? 'translate-y-0 pointer-events-auto' : 'translate-y-full pointer-events-none'
      }`}
      style={{
        backgroundImage: `radial-gradient(115% 68% at 50% -6%, hsla(${hue}, 74%, 48%, 0.34) 0%, hsla(${(hue + 34) % 360}, 62%, 38%, 0.14) 44%, transparent 74%), radial-gradient(85% 55% at 88% 92%, hsla(${(hue + 210) % 360}, 60%, 40%, 0.12) 0%, transparent 70%)`,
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
      <div className="min-h-full w-full max-w-md mx-auto flex flex-col justify-between px-6 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {/* Top Bar */}
        <div className="w-full flex items-center justify-between shrink-0">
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
        <div className="w-full flex flex-col items-center py-6">
          <div className="relative flex items-center justify-center">
            <div
              className={`relative z-10 w-[min(56vw,236px)] sm:w-[248px] aspect-square rounded-[28px] overflow-hidden shadow-[0_24px_54px_rgba(0,0,0,0.26)] ring-1 ring-black/10 dark:ring-white/15 transition-transform duration-300 ${
                isPlaying ? 'scale-100' : 'scale-94 opacity-90'
              }`}
            >
              <StationLogo station={station} eager className="p-3" />
            </div>
          </div>

          <h2 className="mt-5 text-2xl sm:text-3xl font-extrabold text-center tracking-tight line-clamp-1 text-balance">
            {station.name}
          </h2>

          <div
            className={`mt-1.5 flex items-center gap-2 text-xs sm:text-sm font-semibold ${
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

          <p className="mt-2 min-h-[1.35rem] text-sm font-medium text-stone-600 dark:text-stone-300 text-center px-2 line-clamp-1">
            {nowPlayingSong ? `♪ ${nowPlayingSong}` : 'Türkiye'}
          </p>

          {/* Compact 1-Row Song Actions */}
          {nowPlayingSong && (
            <div className="mt-2.5 flex flex-col items-center gap-2 w-full">
              <div className="flex items-center justify-center gap-2">
                {onToggleLikeSong && (
                  <button
                    type="button"
                    onClick={() => onToggleLikeSong(songMeta?.artwork)}
                    aria-label={isSongLiked ? 'Şarkıyı beğenilenlerden çıkar' : 'Şarkıyı beğen'}
                    className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                      isSongLiked
                        ? 'bg-rose-600 text-white shadow-xs'
                        : 'bg-stone-200/80 dark:bg-white/10 hover:bg-stone-300/80 dark:hover:bg-white/15'
                    }`}
                  >
                    <Heart className={`w-3.5 h-3.5 ${isSongLiked ? 'fill-current' : ''}`} />
                    <span>{isSongLiked ? 'Beğenildi' : 'Beğen'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setLyricsOpen((v) => !v);
                    setSongLinksOpen(false);
                  }}
                  className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                    lyricsOpen
                      ? 'bg-rose-600 text-white'
                      : 'bg-stone-200/80 dark:bg-white/10 hover:bg-stone-300/80 dark:hover:bg-white/15'
                  }`}
                >
                  <AlignLeft className="w-3.5 h-3.5" />
                  <span>Sözler</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSongLinksOpen((v) => !v);
                    setLyricsOpen(false);
                  }}
                  aria-label="Şarkı seçenekleri"
                  className={`min-w-[36px] min-h-[36px] px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center transition cursor-pointer ${
                    songLinksOpen
                      ? 'bg-stone-900 dark:bg-white text-white dark:text-stone-900'
                      : 'bg-stone-200/80 dark:bg-white/10 hover:bg-stone-300/80 dark:hover:bg-white/15'
                  }`}
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
              </div>

              {songLinksOpen && (
                <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
                  <a
                    href={`https://www.youtube.com/results?search_query=${songQuery}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[34px] px-3 rounded-xl bg-stone-200/80 dark:bg-white/10 hover:bg-stone-300/80 dark:hover:bg-white/15 text-xs font-semibold flex items-center gap-1 transition"
                  >
                    <span>YouTube</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href={`https://open.spotify.com/search/${songQuery}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[34px] px-3 rounded-xl bg-stone-200/80 dark:bg-white/10 hover:bg-stone-300/80 dark:hover:bg-white/15 text-xs font-semibold flex items-center gap-1 transition"
                  >
                    <span>Spotify</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href={`https://music.apple.com/tr/search?term=${songQuery}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[34px] px-3 rounded-xl bg-stone-200/80 dark:bg-white/10 hover:bg-stone-300/80 dark:hover:bg-white/15 text-xs font-semibold flex items-center gap-1 transition"
                  >
                    <span>Apple Music</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <button
                    type="button"
                    onClick={handleCopySong}
                    className="min-h-[34px] px-3 rounded-xl bg-stone-200/80 dark:bg-white/10 hover:bg-stone-300/80 dark:hover:bg-white/15 text-xs font-semibold flex items-center gap-1 cursor-pointer transition"
                  >
                    {copiedSong ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedSong ? 'Kopyalandı' : 'Kopyala'}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {lyricsOpen && nowPlayingSong && (
            <div className="mt-3 w-full max-h-44 overflow-y-auto overscroll-contain rounded-2xl border border-stone-200/90 dark:border-white/15 bg-white/85 dark:bg-white/[0.06] backdrop-blur-md p-4 text-left space-y-2 shadow-lg animate-slide-up">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-bold truncate">
                    {songMeta?.trackName || nowPlayingSong}
                  </div>
                  {(songMeta?.artistName || songMeta?.albumName) && (
                    <div className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                      {[songMeta.artistName, songMeta.albumName].filter(Boolean).join(' · ')}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setLyricsOpen(false)}
                  aria-label="Şarkı sözlerini kapat"
                  className="w-7 h-7 rounded-lg bg-stone-200/70 dark:bg-white/10 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              {lyricsLoading ? (
                <p className="text-xs text-stone-500 dark:text-stone-400 py-3 text-center">
                  Şarkı sözleri aranıyor…
                </p>
              ) : songMeta?.plainLyrics ? (
                <pre className="text-xs leading-relaxed whitespace-pre-wrap font-sans text-stone-700 dark:text-stone-200">
                  {songMeta.plainLyrics}
                </pre>
              ) : (
                <p className="text-xs text-stone-500 dark:text-stone-400 py-2">
                  Bu şarkı için kayıtlı söz bulunamadı.
                </p>
              )}
            </div>
          )}

          {(sleepText || isRecording || dataSaverMode) && (
            <div className="mt-2 text-xs font-medium text-stone-500 dark:text-stone-400 tabular-nums text-center">
              {[
                isRecording ? `Kayıt · ${formatRecordingDuration(recordingDurationSec)}` : '',
                sleepText ? `Uyku · ${sleepText}` : '',
                dataSaverMode ? 'Veri tasarrufu' : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
          )}
        </div>

        {/* Controls */}
        <div className="w-full space-y-4 shrink-0">
          <div className="flex items-center justify-between px-4">
            <button
              type="button"
              onClick={onPrev}
              aria-label="Önceki istasyon"
              className="min-w-[56px] min-h-[56px] flex items-center justify-center rounded-full bg-white/60 dark:bg-white/[0.06] hover:bg-white/90 dark:hover:bg-white/[0.12] border border-slate-900/[0.06] dark:border-white/[0.08] active:scale-90 transition cursor-pointer"
            >
              <SkipBack className="w-6 h-6 fill-current" />
            </button>

            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying || isReconnecting ? 'Duraklat' : 'Oynat'}
              className="w-[74px] h-[74px] rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow-[0_14px_34px_-6px_rgba(225,29,72,0.52)] ring-1 ring-inset ring-white/25 active:scale-95 transition cursor-pointer"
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
              className="min-w-[56px] min-h-[56px] flex items-center justify-center rounded-full bg-white/60 dark:bg-white/[0.06] hover:bg-white/90 dark:hover:bg-white/[0.12] border border-slate-900/[0.06] dark:border-white/[0.08] active:scale-90 transition cursor-pointer"
            >
              <SkipForward className="w-6 h-6 fill-current" />
            </button>
          </div>

          {moreActionsOpen && (
            <div className="rounded-2xl border border-stone-200/90 dark:border-white/12 bg-white/90 dark:bg-white/[0.08] backdrop-blur-md p-2 flex items-center justify-around gap-1 animate-slide-up">
              {onToggleDataSaver && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleDataSaver();
                    setMoreActionsOpen(false);
                  }}
                  className={`flex-1 min-h-[42px] px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                    dataSaverMode
                      ? 'bg-emerald-600 text-white'
                      : 'hover:bg-stone-200/70 dark:hover:bg-white/10'
                  }`}
                >
                  <Gauge className="w-4 h-4 shrink-0" />
                  <span className="truncate">Tasarruf</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMoreActionsOpen(false);
                  onOpenInfo();
                }}
                className="flex-1 min-h-[42px] px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-stone-200/70 dark:hover:bg-white/10 cursor-pointer"
              >
                <Info className="w-4 h-4 shrink-0" />
                <span className="truncate">Bilgi</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMoreActionsOpen(false);
                  onShare();
                }}
                className="flex-1 min-h-[42px] px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-stone-200/70 dark:hover:bg-white/10 cursor-pointer"
              >
                <Share2 className="w-4 h-4 shrink-0" />
                <span className="truncate">Paylaş</span>
              </button>
            </div>
          )}

          {/* Clean 5-Button Action Row */}
          <div className="flex items-center justify-around px-1">
            <button
              type="button"
              onClick={onToggleFavorite}
              aria-label={isFavorite ? 'Favorilerden çıkar' : 'Favorilere ekle'}
              className={`min-w-[48px] min-h-[48px] rounded-full flex items-center justify-center border border-stone-200/80 dark:border-white/[0.08] bg-white/80 dark:bg-white/[0.09] shadow-xs transition-colors cursor-pointer ${
                isFavorite ? 'text-rose-600 dark:text-rose-400' : 'text-stone-700 dark:text-white'
              }`}
            >
              <Heart className={`w-5 h-5 ${isFavorite ? 'fill-current' : ''}`} />
            </button>

            {onToggleRecord && (
              <button
                type="button"
                onClick={onToggleRecord}
                aria-label={isRecording ? 'Kaydı durdur' : 'Canlı yayını kaydet'}
                className={`min-w-[48px] min-h-[48px] rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  isRecording
                    ? 'bg-rose-600 text-white shadow-lg shadow-rose-600/35 animate-pulse'
                    : 'border border-stone-200/80 dark:border-white/[0.08] bg-white/80 dark:bg-white/[0.09] shadow-xs text-stone-700 dark:text-white'
                }`}
              >
                {isRecording ? <Square className="w-4 h-4 fill-current" /> : <Disc className="w-5 h-5" />}
              </button>
            )}

            <button
              type="button"
              onClick={onOpenSleep}
              aria-label="Uyku zamanlayıcısı"
              className={`min-w-[48px] min-h-[48px] rounded-full flex items-center justify-center border border-stone-200/80 dark:border-white/[0.08] bg-white/80 dark:bg-white/[0.09] shadow-xs transition-colors cursor-pointer ${
                sleepText ? 'text-rose-600 dark:text-rose-400' : 'text-stone-700 dark:text-white'
              }`}
            >
              <Moon className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={onOpenEqualizer}
              aria-label="Ses ekolayzırı"
              className="min-w-[48px] min-h-[48px] rounded-full flex items-center justify-center border border-stone-200/80 dark:border-white/[0.08] bg-white/80 dark:bg-white/[0.09] shadow-xs text-stone-700 dark:text-white transition-colors cursor-pointer"
            >
              <Sliders className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => setMoreActionsOpen((v) => !v)}
              aria-label="Diğer seçenekler"
              className={`min-w-[48px] min-h-[48px] rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                moreActionsOpen || dataSaverMode
                  ? 'bg-rose-600/20 text-rose-500 dark:text-rose-400 ring-1 ring-rose-500/40'
                  : 'border border-stone-200/80 dark:border-white/[0.08] bg-white/80 dark:bg-white/[0.09] shadow-xs text-stone-700 dark:text-white'
              }`}
            >
              <MoreHorizontal className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
