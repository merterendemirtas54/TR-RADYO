import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ChevronLeft,
  ChevronRight,
  Heart,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { TvChannel } from '../types/radio';
import { useScrollLock } from '../utils/scrollLock';
import { TvLogo } from './TvLogo';

interface TvPlayerProps {
  channel: TvChannel | null;
  channels: TvChannel[];
  isFavorite: boolean;
  onClose: () => void;
  onSelectChannel: (channel: TvChannel) => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleFavorite: () => void;
}

type StreamStatus = 'connecting' | 'playing' | 'buffering' | 'paused' | 'error';

interface WebkitVideoElement extends HTMLVideoElement {
  webkitEnterFullscreen?: () => void;
  webkitDisplayingFullscreen?: boolean;
}

export const TvPlayer: React.FC<TvPlayerProps> = ({
  channel,
  channels,
  isFavorite,
  onClose,
  onSelectChannel,
  onPrev,
  onNext,
  onToggleFavorite,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);

  useScrollLock(Boolean(channel));

  const [status, setStatus] = useState<StreamStatus>('connecting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [attemptIndex, setAttemptIndex] = useState(0);
  const [retryNonce, setRetryNonce] = useState(0);
  const hasEverPlayedRef = useRef(false);
  const postPlayCyclesRef = useRef(0);

  // Build ordered playback candidate list: HTTPS direct + proxy fallback, HTTP proxy directly
  const candidates = useMemo(() => {
    if (!channel) return [];
    const rawUrls = [channel.url, ...(channel.alts || [])].filter(Boolean);
    const list: { src: string; viaProxy: boolean }[] = [];
    for (const raw of rawUrls) {
      if (raw.startsWith('http://')) {
        list.push({ src: `/api/hls?url=${encodeURIComponent(raw)}`, viaProxy: true });
      } else {
        list.push({ src: raw, viaProxy: false });
        list.push({ src: `/api/hls?url=${encodeURIComponent(raw)}`, viaProxy: true });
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
  }, [channel?.id]);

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

    // Fast connect watchdog so dead/blocked CDN mirrors switch automatically
    connectTimer = window.setTimeout(() => {
      if (!destroyed && !hasStarted && !userPaused) {
        if (hlsRef.current) {
          hlsRef.current.destroy();
          hlsRef.current = null;
        }
        advanceCandidate();
      }
    }, 6500);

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
        if (stillSeconds === 2) {
          setStatus('buffering');
        }
        if (stillSeconds === 4) {
          nudgeToBufferedRange();
          hlsRef.current?.startLoad();
        }
        if (stillSeconds >= 7) {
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
        maxBufferLength: 24,
        maxMaxBufferLength: 60,
        backBufferLength: 20,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 8,
        manifestLoadingTimeOut: 6500,
        manifestLoadingMaxRetry: 2,
        manifestLoadingRetryDelay: 250,
        levelLoadingTimeOut: 6500,
        levelLoadingMaxRetry: 2,
        levelLoadingRetryDelay: 250,
        fragLoadingTimeOut: 8500,
        fragLoadingMaxRetry: 3,
        fragLoadingRetryDelay: 250,
        nudgeOffset: 0.15,
        nudgeMaxRetry: 6,
      });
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
      video.addEventListener('error', onNativeError);
      video.addEventListener('loadedmetadata', onLoadedMeta);
      video.src = currentCandidate.src;
      return () => {
        destroyed = true;
        clearConnectTimer();
        if (stallInterval !== null) window.clearInterval(stallInterval);
        video.removeEventListener('error', onNativeError);
        video.removeEventListener('loadedmetadata', onLoadedMeta);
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

  const metaLine = [channel.categoryLabel, channel.quality].filter(Boolean).join(' · ');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${channel.name} canlı TV oynatıcı`}
      className="fixed inset-0 z-50 bg-[#06080d]/95 backdrop-blur-xl text-white flex flex-col overflow-hidden overscroll-none"
    >
      {/* Top Broadcast Header */}
      <header className="flex items-center justify-between gap-3 px-4 sm:px-6 pt-[max(0.85rem,env(safe-area-inset-top))] pb-3 border-b border-white/[0.08] shrink-0">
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
                {status === 'playing'
                  ? 'Canlı yayın'
                  : status === 'buffering'
                  ? 'Tamponlanıyor…'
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

        <div className="flex items-center gap-2 shrink-0">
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

      {/* Main Video Stage */}
      <div className="flex-1 min-h-0 flex flex-col justify-center px-3 sm:px-6 py-3 gap-3 max-w-6xl w-full mx-auto">
        <div
          ref={containerRef}
          className="relative w-full flex-1 min-h-[220px] max-h-[65vh] bg-black rounded-2xl overflow-hidden ring-1 ring-white/12 shadow-2xl flex items-center justify-center"
        >
          <video
            ref={videoRef}
            playsInline
            autoPlay
            preload="auto"
            onClick={togglePlayPause}
            className="w-full h-full object-contain cursor-pointer"
          />

          {/* Connecting / Buffering / Error Overlay */}
          {(status === 'connecting' || status === 'buffering') && !errorMsg && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/45 gap-3">
              <div className="w-11 h-11 rounded-full border-2 border-white/25 border-t-rose-500 animate-spin" />
              <span className="text-sm font-semibold text-stone-200">
                {status === 'connecting' ? 'Yayın açılıyor…' : 'Tamponlanıyor…'}
              </span>
            </div>
          )}

          {status === 'error' && errorMsg && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/85 p-6 text-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-rose-500/15 text-rose-400 flex items-center justify-center">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <p className="text-sm sm:text-base font-semibold max-w-md text-stone-100">
                {errorMsg}
              </p>
              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleRetry}
                  className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold flex items-center gap-2 cursor-pointer transition"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Yeniden dene</span>
                </button>
                <button
                  type="button"
                  onClick={onNext}
                  className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/20 text-white text-sm font-semibold cursor-pointer transition"
                >
                  Sonraki kanal
                </button>
              </div>
            </div>
          )}
        </div>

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
      </div>
    </div>
  );
};
