import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Bell,
  BellRing,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Heart,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  ShieldAlert,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { TvChannel, TvEpgNow, TvReminder, TvScheduleItem } from '../types/radio';
import { useScrollLock } from '../utils/scrollLock';
import { TvLogo } from './TvLogo';

interface TvPlayerProps {
  channel: TvChannel | null;
  channels: TvChannel[];
  isFavorite: boolean;
  isMinimized?: boolean;
  dataSaverMode?: boolean;
  epgNow?: TvEpgNow | null;
  reminders?: TvReminder[];
  onClose: () => void;
  onMinimize?: () => void;
  onExpand?: () => void;
  onSelectChannel: (channel: TvChannel) => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleFavorite: () => void;
  onToggleReminder?: (item: {
    channelId: string;
    channelName: string;
    programTitle: string;
    startTime: string;
  }) => void;
}

type StreamStatus = 'connecting' | 'playing' | 'buffering' | 'paused' | 'error';

interface WebkitVideoElement extends HTMLVideoElement {
  webkitEnterFullscreen?: () => void;
  webkitDisplayingFullscreen?: boolean;
}

// Remember per-channel whether direct HTTPS or /api/hls proxy succeeded so repeat opens connect on try #0
const preferredTvProxyCache = new Map<string, boolean>();

function isKnownNoCorsTvUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host.endsWith('.daioncdn.net') || host.endsWith('.ercdn.net');
  } catch {
    return false;
  }
}

export const TvPlayer: React.FC<TvPlayerProps> = ({
  channel,
  channels,
  isFavorite,
  isMinimized = false,
  dataSaverMode = false,
  epgNow = null,
  reminders = [],
  onClose,
  onMinimize,
  onExpand,
  onSelectChannel,
  onPrev,
  onNext,
  onToggleFavorite,
  onToggleReminder,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);

  useScrollLock(Boolean(channel) && !isMinimized);

  const [status, setStatus] = useState<StreamStatus>('connecting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [attemptIndex, setAttemptIndex] = useState(0);
  const [retryNonce, setRetryNonce] = useState(0);
  const [epgOpen, setEpgOpen] = useState(false);
  const [epgSchedule, setEpgSchedule] = useState<TvScheduleItem[]>([]);
  const [epgLoading, setEpgLoading] = useState(false);
  const hasEverPlayedRef = useRef(false);
  const postPlayCyclesRef = useRef(0);

  // Build ordered playback candidate list, prioritizing previously working transport (direct vs proxy)
  // On CORS-enforced browsers (hls.js), route known NO-CORS Turkish CDNs (daioncdn/ercdn) via /api/hls first
  const candidates = useMemo(() => {
    if (!channel) return [];
    const cachedPrefer = preferredTvProxyCache.get(channel.id);
    const usesHlsJs = Hls.isSupported();
    const rawUrls = [channel.url, ...(channel.alts || [])].filter(Boolean);
    const list: { src: string; viaProxy: boolean }[] = [];
    for (const raw of rawUrls) {
      if (raw.startsWith('/')) {
        list.push({ src: raw, viaProxy: true });
      } else if (raw.startsWith('http://')) {
        list.push({ src: `/api/hls?url=${encodeURIComponent(raw)}`, viaProxy: true });
      } else {
        const preferProxy =
          cachedPrefer === true || (cachedPrefer === undefined && usesHlsJs && isKnownNoCorsTvUrl(raw));
        if (preferProxy) {
          list.push({ src: `/api/hls?url=${encodeURIComponent(raw)}`, viaProxy: true });
          list.push({ src: raw, viaProxy: false });
        } else {
          list.push({ src: raw, viaProxy: false });
          list.push({ src: `/api/hls?url=${encodeURIComponent(raw)}`, viaProxy: true });
        }
      }
    }
    return list;
  }, [channel]);

  useEffect(() => {
    hasEverPlayedRef.current = false;
    postPlayCyclesRef.current = 0;
    setAttemptIndex(0);
    setRetryNonce(0);
    setErrorMsg(null);
    setStatus('connecting');
    setIsPaused(false);
    setEpgSchedule([]);
  }, [channel?.id]);

  // Apply dataSaver level capping dynamically
  useEffect(() => {
    const hls = hlsRef.current;
    if (hls) {
      hls.autoLevelCapping = dataSaverMode ? 0 : -1;
    }
  }, [dataSaverMode]);

  // Load daily EPG schedule when schedule drawer opens
  useEffect(() => {
    if (!epgOpen || !channel || isMinimized) return;
    let cancelled = false;
    setEpgLoading(true);
    const params = new URLSearchParams({ name: channel.name });
    if (epgNow?.slug) params.set('slug', epgNow.slug);
    fetch(`/api/tv/epg/schedule?${params.toString()}`)
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((data: { items?: TvScheduleItem[] }) => {
        if (!cancelled) {
          setEpgSchedule(Array.isArray(data.items) ? data.items : []);
          setEpgLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setEpgSchedule([]);
          setEpgLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [epgOpen, channel, epgNow?.slug, isMinimized]);

  // Sync mute & volume to video element
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = volume;
    v.muted = isMuted;
  }, [volume, isMuted, channel?.id]);

  // Track browser fullscreen state
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Attach HLS stream with automatic fallback to proxy & alt streams
  useEffect(() => {
    const video = videoRef.current;
    if (!channel || !video || candidates.length === 0) return;

    const currentCandidate = candidates[attemptIndex];
    if (!currentCandidate) {
      setStatus('error');
      setErrorMsg(
        channel.geoBlocked
          ? 'Bu kanal Türkiye dışından erişime kısıtlı veya yayın şu an kapalı olabilir.'
          : 'Yayın şu an açılamıyor. Alternatif bir kanal seçebilir veya yeniden deneyebilirsin.'
      );
      return;
    }

    let destroyed = false;
    let hasStarted = false;
    let userPaused = false;
    let lastTime = -1;
    let stillSeconds = 0;
    let stallRecoveries = 0;
    let connectTimer: number | null = null;
    let stallInterval: number | null = null;

    setStatus('connecting');
    setErrorMsg(null);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const clearConnectTimer = () => {
      if (connectTimer !== null) {
        window.clearTimeout(connectTimer);
        connectTimer = null;
      }
    };

    const nudgeToBufferedRange = () => {
      try {
        for (let i = 0; i < video.buffered.length; i++) {
          const start = video.buffered.start(i);
          if (start > video.currentTime + 0.08 && video.buffered.end(i) > start + 0.25) {
            video.currentTime = start + 0.05;
            return true;
          }
        }
      } catch {
        // ignore
      }
      return false;
    };

    const advanceCandidate = () => {
      if (destroyed) return;
      clearConnectTimer();
      if (attemptIndex + 1 < candidates.length) {
        setAttemptIndex((prev) => prev + 1);
      } else if (hasEverPlayedRef.current && postPlayCyclesRef.current < 1) {
        postPlayCyclesRef.current += 1;
        setAttemptIndex(0);
        setRetryNonce((n) => n + 1);
      } else {
        setStatus('error');
        setErrorMsg(
          channel.geoBlocked
            ? 'Bu kanal Türkiye dışından erişime kısıtlı veya yayın şu an kapalı olabilir.'
            : 'Yayın şu an açılamıyor. Yeniden dene veya başka bir kanal seç.'
        );
      }
    };

    const startPlay = () => {
      userPaused = false;
      video.play().catch(() => {
        if (!destroyed && video.paused) {
          userPaused = true;
          clearConnectTimer();
          setIsPaused(true);
          setStatus('paused');
        }
      });
    };

    const markPlaying = () => {
      hasStarted = true;
      hasEverPlayedRef.current = true;
      userPaused = false;
      stillSeconds = 0;
      stallRecoveries = 0;
      clearConnectTimer();
      preferredTvProxyCache.set(channel.id, currentCandidate.viaProxy);
      setIsPaused(false);
      setStatus('playing');
      setErrorMsg(null);
    };

    const onPlaying = () => {
      if (destroyed) return;
      markPlaying();
    };
    const onTimeUpdate = () => {
      if (destroyed || video.paused) return;
      if (video.readyState >= 3 && video.currentTime > 0) {
        if (!hasStarted || stillSeconds > 0) {
          markPlaying();
        }
      }
    };
    const onWaiting = () => {
      if (!destroyed && !video.paused && hasStarted) {
        setStatus('buffering');
      }
    };
    const onStalled = () => {
      if (!destroyed && !video.paused && hasStarted) {
        setStatus('buffering');
      }
    };
    const onPause = () => {
      if (!destroyed) {
        userPaused = true;
        clearConnectTimer();
        setIsPaused(true);
        setStatus((prev) => (prev === 'error' ? 'error' : 'paused'));
      }
    };

    video.addEventListener('playing', onPlaying);
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('stalled', onStalled);
    video.addEventListener('pause', onPause);

    // Connect watchdog sized for Render proxy round-trip (playlist + sub-playlist + first .ts segment)
    connectTimer = window.setTimeout(() => {
      if (!destroyed && !hasStarted && !userPaused) {
        if (hlsRef.current) {
          hlsRef.current.destroy();
          hlsRef.current = null;
        }
        advanceCandidate();
      }
    }, currentCandidate.viaProxy ? 9500 : 5000);

    // Playback anti-freeze watchdog for both hls.js and native iOS HLS
    stallInterval = window.setInterval(() => {
      if (destroyed || userPaused || video.paused || !hasStarted) {
        stillSeconds = 0;
        lastTime = -1;
        return;
      }
      const t = video.currentTime;
      const isAdvancing = lastTime >= 0 ? t > lastTime + 0.05 : t > 0 && video.readyState >= 2;
      if (!isAdvancing) {
        stillSeconds += 1;
        if (stillSeconds === 3) {
          setStatus('buffering');
        }
        if (stillSeconds === 5) {
          nudgeToBufferedRange();
          hlsRef.current?.startLoad();
        }
        if (stillSeconds >= 10) {
          if (stallRecoveries < 1) {
            stallRecoveries += 1;
            stillSeconds = 2;
            if (hlsRef.current) {
              try {
                hlsRef.current.recoverMediaError();
                hlsRef.current.startLoad();
                return;
              } catch {
                // fall through
              }
            } else {
              video.src = currentCandidate.src;
              startPlay();
              return;
            }
          }
          if (hlsRef.current) {
            hlsRef.current.destroy();
            hlsRef.current = null;
          }
          advanceCandidate();
        }
      } else {
        stillSeconds = 0;
        stallRecoveries = 0;
        if (video.readyState >= 3) {
          setStatus('playing');
        }
      }
      lastTime = t;
    }, 1000);

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startFragPrefetch: true,
        maxBufferLength: dataSaverMode ? 12 : 24,
        maxMaxBufferLength: dataSaverMode ? 24 : 60,
        backBufferLength: 15,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 8,
        manifestLoadingTimeOut: 8000,
        manifestLoadingMaxRetry: 1,
        manifestLoadingRetryDelay: 250,
        levelLoadingTimeOut: 8000,
        levelLoadingMaxRetry: 1,
        levelLoadingRetryDelay: 250,
        fragLoadingTimeOut: 10000,
        fragLoadingMaxRetry: 2,
        fragLoadingRetryDelay: 250,
        nudgeOffset: 0.15,
        nudgeMaxRetry: 6,
      });
      hls.autoLevelCapping = dataSaverMode ? 0 : -1;
      hlsRef.current = hls;

      let mediaRecoverAttempts = 0;
      let networkRecoverAttempts = 0;
      hls.on(Hls.Events.MEDIA_ATTACHED, () => {
        if (!destroyed) {
          hls.loadSource(currentCandidate.src);
        }
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (!destroyed) startPlay();
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (destroyed) return;
        if (!data.fatal) {
          if (data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR) {
            nudgeToBufferedRange();
            hls.startLoad();
          }
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoverAttempts < 1) {
          mediaRecoverAttempts += 1;
          hls.recoverMediaError();
          return;
        }
        if (
          data.type === Hls.ErrorTypes.NETWORK_ERROR &&
          hasStarted &&
          networkRecoverAttempts < 1
        ) {
          networkRecoverAttempts += 1;
          hls.startLoad();
          return;
        }
        hls.destroy();
        hlsRef.current = null;
        advanceCandidate();
      });

      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      const onNativeError = () => advanceCandidate();
      const onLoadedMeta = () => startPlay();
      const onCanPlayNative = () => startPlay();
      video.addEventListener('error', onNativeError);
      video.addEventListener('loadedmetadata', onLoadedMeta);
      video.addEventListener('canplay', onCanPlayNative);
      video.src = currentCandidate.src;
      video.load();
      return () => {
        destroyed = true;
        clearConnectTimer();
        if (stallInterval !== null) window.clearInterval(stallInterval);
        video.removeEventListener('error', onNativeError);
        video.removeEventListener('loadedmetadata', onLoadedMeta);
        video.removeEventListener('canplay', onCanPlayNative);
        video.removeEventListener('playing', onPlaying);
        video.removeEventListener('timeupdate', onTimeUpdate);
        video.removeEventListener('waiting', onWaiting);
        video.removeEventListener('stalled', onStalled);
        video.removeEventListener('pause', onPause);
        video.removeAttribute('src');
        video.load();
      };
    } else {
      clearConnectTimer();
      setStatus('error');
      setErrorMsg('Tarayıcın canlı TV video akışını desteklemiyor.');
    }

    return () => {
      destroyed = true;
      clearConnectTimer();
      if (stallInterval !== null) window.clearInterval(stallInterval);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('stalled', onStalled);
      video.removeEventListener('pause', onPause);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [channel, candidates, attemptIndex, retryNonce]);

  const togglePlayPause = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      setStatus('connecting');
      v.play().catch(() => {
        setStatus('paused');
      });
    } else {
      v.pause();
    }
  }, []);

  const toggleFullscreen = useCallback(() => {
    const v = videoRef.current as WebkitVideoElement | null;
    const box = containerRef.current;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      return;
    }
    if (box?.requestFullscreen) {
      box.requestFullscreen().catch(() => {
        if (v?.webkitEnterFullscreen) v.webkitEnterFullscreen();
      });
    } else if (v?.webkitEnterFullscreen) {
      v.webkitEnterFullscreen();
    }
  }, []);

  const handleRetry = useCallback(() => {
    hasEverPlayedRef.current = false;
    postPlayCyclesRef.current = 0;
    setAttemptIndex(0);
    setRetryNonce((n) => n + 1);
    setErrorMsg(null);
    setStatus('connecting');
  }, []);

  // Quick zap strip: same-category channels near current channel
  const quickZapChannels = useMemo(() => {
    if (!channel) return [];
    const sameCat = channels.filter((c) => c.category === channel.category);
    const pool = sameCat.length >= 4 ? sameCat : channels;
    const idx = pool.findIndex((c) => c.id === channel.id);
    if (idx === -1) return pool.slice(0, 12);
    const start = Math.max(0, idx - 3);
    return pool.slice(start, start + 12);
  }, [channel, channels]);

  if (!channel) return null;

  const metaLine = [channel.categoryLabel, channel.quality, dataSaverMode ? 'Veri Tasarrufu' : '']
    .filter(Boolean)
    .join(' · ');

  return (
    <div
      role={isMinimized ? 'region' : 'dialog'}
      aria-modal={!isMinimized}
      aria-label={`${channel.name} canlı TV oynatıcı`}
      className={
        isMinimized
          ? 'fixed z-40 right-3 sm:right-5 bottom-[calc(4.5rem+max(0.5rem,env(safe-area-inset-bottom)))] lg:bottom-5 w-[250px] sm:w-[320px] rounded-2xl overflow-hidden bg-[#080a0f] text-white shadow-[0_20px_50px_rgba(0,0,0,0.65)] border border-white/15 flex flex-col'
          : 'fixed inset-0 z-50 bg-[#06080d] text-white flex flex-col overflow-hidden overscroll-none'
      }
    >
      {/* Top Broadcast Header (Hidden in PiP mini mode) */}
      {!isMinimized && (
        <header className="flex items-center justify-between gap-2 sm:gap-3 px-4 sm:px-6 pt-[max(0.85rem,env(safe-area-inset-top))] pb-3 border-b border-white/[0.08] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl overflow-hidden ring-1 ring-white/15 shrink-0">
              <TvLogo channel={channel} eager className="p-0.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold tracking-tight truncate">
                {channel.name}
              </h2>
              <div className="flex items-center gap-1.5 text-xs text-stone-300 truncate">
                {status === 'playing' && (
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
                )}
                <span className="truncate">
                  {epgNow?.currentTitle
                    ? `${epgNow.currentTitle} · ${status === 'playing' ? 'Canlı' : 'Bağlanıyor'}`
                    : status === 'playing'
                    ? 'Canlı yayın'
                    : status === 'buffering'
                    ? 'Yükleniyor…'
                    : status === 'connecting'
                    ? 'Bağlanıyor…'
                    : status === 'paused'
                    ? 'Duraklatıldı'
                    : 'Bağlantı sorunu'}
                  {metaLine ? ` · ${metaLine}` : ''}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setEpgOpen((v) => !v)}
              aria-label="Yayın akışı"
              title="Yayın Akışı"
              className={`min-w-[44px] min-h-[44px] px-2.5 rounded-xl flex items-center justify-center gap-1.5 text-xs font-semibold transition cursor-pointer ${
                epgOpen
                  ? 'bg-rose-600 text-white'
                  : 'bg-white/[0.08] text-stone-200 hover:bg-white/[0.14]'
              }`}
            >
              <Calendar className="w-4 h-4" />
              <span className="hidden sm:inline">Akış</span>
            </button>

            {onMinimize && (
              <button
                type="button"
                onClick={onMinimize}
                aria-label="Küçük pencerede izle"
                title="Küçük Pencere (PiP)"
                className="min-w-[44px] min-h-[44px] rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-stone-200 flex items-center justify-center transition cursor-pointer"
              >
                <PictureInPicture2 className="w-5 h-5" />
              </button>
            )}

            <button
              type="button"
              onClick={onToggleFavorite}
              aria-label={isFavorite ? 'Favorilerden çıkar' : 'Favorilere ekle'}
              className={`min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center transition cursor-pointer ${
                isFavorite
                  ? 'bg-rose-600/20 text-rose-400 border border-rose-500/40'
                  : 'bg-white/[0.08] text-stone-200 hover:bg-white/[0.14]'
              }`}
            >
              <Heart className={`w-5 h-5 ${isFavorite ? 'fill-current' : ''}`} />
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="TV oynatıcıyı kapat"
              className="min-w-[44px] min-h-[44px] rounded-xl bg-white/[0.08] hover:bg-white/[0.16] text-white flex items-center justify-center transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>
      )}

      {/* Main Video Stage */}
      <div
        className={
          isMinimized
            ? 'w-full flex flex-col'
            : 'flex-1 min-h-0 flex flex-col justify-center px-3 sm:px-6 py-3 gap-3 max-w-6xl w-full mx-auto'
        }
      >
        <div
          ref={containerRef}
          className={
            isMinimized
              ? 'relative w-full aspect-video bg-black overflow-hidden flex items-center justify-center'
              : 'relative w-full flex-1 min-h-[220px] max-h-[65vh] bg-black rounded-2xl overflow-hidden ring-1 ring-white/12 shadow-2xl flex items-center justify-center'
          }
        >
          <video
            ref={videoRef}
            playsInline
            autoPlay
            preload="auto"
            onClick={isMinimized && onExpand ? onExpand : togglePlayPause}
            className="w-full h-full object-contain cursor-pointer"
          />

          {/* Smooth Channel Emblem & Shimmer Backdrop Overlay while Connecting / Buffering */}
          <div
            aria-hidden={!(status === 'connecting' || status === 'buffering') || Boolean(errorMsg)}
            className={`pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-[#090c14]/90 gap-3 transition-opacity duration-200 ${
              (status === 'connecting' || status === 'buffering') && !errorMsg
                ? 'opacity-100'
                : 'opacity-0'
            }`}
          >
            {!isMinimized && status === 'connecting' && (
              <div className="relative w-16 h-16 rounded-2xl overflow-hidden ring-1 ring-white/20 shadow-lg">
                <TvLogo channel={channel} eager className="p-1" />
              </div>
            )}
            <div
              className={`${
                isMinimized ? 'w-7 h-7' : 'w-8 h-8'
              } rounded-full border-2 border-white/20 border-t-rose-500 animate-spin`}
            />
            {!isMinimized && (
              <span className="text-sm font-semibold text-stone-200 tracking-tight">
                {status === 'connecting' ? 'Yayın hazırlanıyor…' : 'Yükleniyor…'}
              </span>
            )}
          </div>

          {status === 'error' && errorMsg && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/85 p-3 sm:p-6 text-center gap-2 sm:gap-3">
              {!isMinimized && (
                <div className="w-12 h-12 rounded-2xl bg-rose-500/15 text-rose-400 flex items-center justify-center">
                  <ShieldAlert className="w-6 h-6" />
                </div>
              )}
              <p className="text-xs sm:text-base font-semibold max-w-md text-stone-100 line-clamp-2">
                {errorMsg}
              </p>
              <div className="flex items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={handleRetry}
                  className="min-h-[36px] sm:min-h-[44px] px-3 sm:px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 cursor-pointer transition"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Yenile</span>
                </button>
                {!isMinimized && (
                  <button
                    type="button"
                    onClick={onNext}
                    className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/20 text-white text-sm font-semibold cursor-pointer transition"
                  >
                    Sonraki kanal
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Minimized PiP Compact Footer Bar */}
        {isMinimized ? (
          <div className="flex items-center justify-between gap-1.5 px-2.5 py-2 bg-[#0c0f17] border-t border-white/10">
            <button
              type="button"
              onClick={onExpand}
              className="flex-1 min-w-0 text-left cursor-pointer"
            >
              <div className="text-xs font-bold truncate">{channel.name}</div>
              {epgNow?.currentTitle && (
                <div className="text-[10px] text-stone-400 truncate">{epgNow.currentTitle}</div>
              )}
            </button>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={togglePlayPause}
                aria-label={isPaused ? 'Oynat' : 'Duraklat'}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                {isPaused ? <Play className="w-3.5 h-3.5 fill-current" /> : <Pause className="w-3.5 h-3.5 fill-current" />}
              </button>
              <button
                type="button"
                onClick={() => setIsMuted((m) => !m)}
                aria-label={isMuted ? 'Sesi aç' : 'Sessize al'}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
              {onExpand && (
                <button
                  type="button"
                  onClick={onExpand}
                  aria-label="Tam ekran oynatıcıya dön"
                  className="w-8 h-8 rounded-lg bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Kapat"
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Optional EPG Schedule Drawer */}
            {epgOpen && (
              <div className="max-h-56 overflow-y-auto overscroll-contain rounded-2xl bg-white/[0.06] border border-white/[0.1] p-3 space-y-2 animate-slide-up">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-stone-300">
                    Günün Yayın Akışı
                  </span>
                  <button
                    type="button"
                    onClick={() => setEpgOpen(false)}
                    className="text-xs text-stone-400 hover:text-white cursor-pointer"
                  >
                    Gizle
                  </button>
                </div>
                {epgLoading ? (
                  <div className="py-4 text-center text-xs text-stone-400">Yayın akışı yükleniyor…</div>
                ) : epgSchedule.length === 0 ? (
                  <div className="py-4 text-center text-xs text-stone-400">
                    Bu kanal için günlük yayın akışı bulunamadı.
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.07]">
                    {epgSchedule.map((item, idx) => {
                      const hasReminder = reminders.some(
                        (r) =>
                          r.channelId === channel.id &&
                          r.startTime === item.time &&
                          r.programTitle === item.title
                      );
                      return (
                        <div
                          key={`${item.time}-${idx}`}
                          className="flex items-center justify-between gap-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`font-mono-num font-bold shrink-0 ${
                                item.isLive ? 'text-rose-400' : 'text-stone-400'
                              }`}
                            >
                              {item.time}
                            </span>
                            <span className="font-semibold truncate text-stone-100">
                              {item.title}
                            </span>
                            {item.isLive && (
                              <span className="text-[10px] font-bold text-rose-400 shrink-0">
                                Canlı
                              </span>
                            )}
                          </div>
                          {onToggleReminder && !item.isLive && (
                            <button
                              type="button"
                              onClick={() =>
                                onToggleReminder({
                                  channelId: channel.id,
                                  channelName: channel.name,
                                  programTitle: item.title,
                                  startTime: item.time,
                                })
                              }
                              aria-label={hasReminder ? 'Hatırlatıcıyı iptal et' : 'Hatırlatıcı kur'}
                              className={`min-h-[34px] px-2.5 rounded-lg flex items-center gap-1 shrink-0 font-semibold cursor-pointer transition ${
                                hasReminder
                                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                  : 'bg-white/10 hover:bg-white/20 text-stone-200'
                              }`}
                            >
                              {hasReminder ? (
                                <BellRing className="w-3.5 h-3.5" />
                              ) : (
                                <Bell className="w-3.5 h-3.5" />
                              )}
                              <span>{hasReminder ? 'Kuruldu' : 'Hatırlat'}</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Transport & Volume Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white/[0.06] border border-white/[0.08] rounded-2xl px-3 py-2 shrink-0">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onPrev}
                  aria-label="Önceki TV kanalı"
                  className="min-w-[44px] min-h-[44px] rounded-xl bg-white/[0.07] hover:bg-white/[0.15] flex items-center justify-center transition cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>

                <button
                  type="button"
                  onClick={togglePlayPause}
                  aria-label={isPaused ? 'Oynat' : 'Duraklat'}
                  className="min-w-[48px] min-h-[44px] px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center gap-1.5 font-semibold text-sm transition cursor-pointer"
                >
                  {isPaused ? (
                    <Play className="w-4 h-4 fill-current" />
                  ) : (
                    <Pause className="w-4 h-4 fill-current" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={onNext}
                  aria-label="Sonraki TV kanalı"
                  className="min-w-[44px] min-h-[44px] rounded-xl bg-white/[0.07] hover:bg-white/[0.15] flex items-center justify-center transition cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>

                <button
                  type="button"
                  onClick={handleRetry}
                  aria-label="Yayını yenile"
                  className="min-w-[44px] min-h-[44px] rounded-xl bg-white/[0.07] hover:bg-white/[0.15] flex items-center justify-center transition cursor-pointer text-stone-300 hover:text-white"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsMuted((m) => !m)}
                  aria-label={isMuted ? 'Sesi aç' : 'Sessize al'}
                  className="min-w-[44px] min-h-[44px] rounded-xl bg-white/[0.07] hover:bg-white/[0.15] flex items-center justify-center transition cursor-pointer"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="w-5 h-5" />
                  ) : (
                    <Volume2 className="w-5 h-5" />
                  )}
                </button>

                <input
                  type="range"
                  min={0}
                  max={100}
                  value={isMuted ? 0 : Math.round(volume * 100)}
                  aria-label="TV ses seviyesi"
                  onChange={(e) => {
                    const next = Number(e.target.value) / 100;
                    setVolume(next);
                    if (next > 0) setIsMuted(false);
                  }}
                  className="hidden sm:block w-24 accent-rose-500 cursor-pointer"
                />

                <button
                  type="button"
                  onClick={toggleFullscreen}
                  aria-label={isFullscreen ? 'Tam ekrandan çık' : 'Tam ekran'}
                  className="min-w-[44px] min-h-[44px] rounded-xl bg-white/[0.07] hover:bg-white/[0.15] flex items-center justify-center transition cursor-pointer"
                >
                  {isFullscreen ? (
                    <Minimize2 className="w-5 h-5" />
                  ) : (
                    <Maximize2 className="w-5 h-5" />
                  )}
                </button>
              </div>
            </div>

            {/* Quick Zap Channel Strip */}
            {quickZapChannels.length > 1 && (
              <div className="shrink-0 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
                <div className="flex items-center gap-2 overflow-x-auto overscroll-contain no-scrollbar pb-1">
                  {quickZapChannels.map((ch) => {
                    const active = ch.id === channel.id;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => onSelectChannel(ch)}
                        className={`shrink-0 min-h-[44px] px-3 rounded-xl border flex items-center gap-2.5 text-left transition cursor-pointer ${
                          active
                            ? 'bg-rose-600 border-rose-500 text-white'
                            : 'bg-white/[0.05] border-white/[0.08] text-stone-200 hover:bg-white/[0.12]'
                        }`}
                      >
                        <div className="w-7 h-7 rounded-lg overflow-hidden shrink-0">
                          <TvLogo channel={ch} className="p-0.5" />
                        </div>
                        <span className="text-xs font-semibold whitespace-nowrap max-w-[120px] truncate">
                          {ch.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
