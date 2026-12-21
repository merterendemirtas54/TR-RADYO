import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlignLeft,
  Check,
  ChevronDown,
  ExternalLink,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  Music2,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Trash2,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import Hls from 'hls.js';
import type { EqPresetId, MusicPlaylist, MusicTrack } from '../types/radio';
import {
  findAlternateEmbeddableTrack,
  formatTrackTime,
  getCachedDirectAudioStream,
  getMusicSearchKey,
  loadYouTubeIframeApi,
  prefetchDirectAudioStream,
  rememberBadYtId,
  resolveDirectAudioStream,
  type YTPlayerInstance,
} from '../utils/music';
import {
  applyMusicEqualizer,
  getSharedMusicAudioEl,
  resumeMusicEqualizer,
  setPlaybackAudioSession,
  startSharedKeepaliveAudio,
  stopSharedKeepaliveAudio,
  stopSharedMusicAudio,
} from '../utils/backgroundAudio';
import { iosMusicEqPlayer } from '../utils/iosMusicEqPlayer';
import { useScrollLock } from '../utils/scrollLock';

interface SyncedLyricLine {
  time: number;
  text: string;
}

function parseLrcLines(lrc: string): SyncedLyricLine[] {
  if (!lrc) return [];
  const out: SyncedLyricLine[] = [];
  const timeTagRe = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  for (const rawLine of lrc.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const matches: number[] = [];
    let m: RegExpExecArray | null;
    timeTagRe.lastIndex = 0;
    while ((m = timeTagRe.exec(line)) !== null) {
      const min = Number(m[1]);
      const sec = Number(m[2]);
      const fracRaw = m[3] || '';
      const frac = fracRaw ? Number(fracRaw) / Math.pow(10, fracRaw.length) : 0;
      const t = min * 60 + sec + frac;
      if (Number.isFinite(t)) matches.push(t);
    }
    if (matches.length === 0) continue;
    const text = line.replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/g, '').trim();
    if (!text) continue;
    for (const time of matches) {
      out.push({ time, text });
    }
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

export type MusicRepeatMode = 'off' | 'all' | 'one';

interface MusicPlayerProps {
  queue: MusicTrack[];
  currentIndex: number;
  isPlaying: boolean;
  isExpanded: boolean;
  shuffle: boolean;
  repeat: MusicRepeatMode;
  likedSongsSet: Set<string>;
  preloadApi?: boolean;
  eqPreset?: EqPresetId;
  eqGains?: number[];
  onOpenEqualizer?: () => void;
  onTogglePlay: () => void;
  onSetPlaying: (playing: boolean) => void;
  onNext: (fromEnded?: boolean) => void;
  onPrev: () => void;
  onJumpToIndex: (index: number) => void;
  onRemoveFromQueue: (index: number) => void;
  onClearQueue: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleExpand: (expanded: boolean) => void;
  onToggleLike: (track: MusicTrack) => void;
  onOpenPlaylistPicker: (track: MusicTrack) => void;
  onReplaceTrack?: (trackId: string, replacement: MusicTrack) => void;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

export const MusicPlayer: React.FC<MusicPlayerProps> = ({
  queue,
  currentIndex,
  isPlaying,
  isExpanded,
  shuffle,
  repeat,
  likedSongsSet,
  preloadApi = false,
  eqPreset = 'normal',
  eqGains,
  onOpenEqualizer,
  onTogglePlay,
  onSetPlaying,
  onNext,
  onPrev,
  onJumpToIndex,
  onRemoveFromQueue,
  onClearQueue,
  onToggleShuffle,
  onCycleRepeat,
  onToggleExpand,
  onToggleLike,
  onOpenPlaylistPicker,
  onReplaceTrack,
  onClose,
  onNotify,
}) => {
  const track = currentIndex >= 0 && currentIndex < queue.length ? queue[currentIndex] : null;
  const isYtTrack = Boolean(track && track.source === 'youtube' && track.ytId);
  const ytVideoId = isYtTrack ? track!.ytId! : '';
  const isAppleMobile = useMemo(() => {
    if (typeof navigator === 'undefined') return false;
    return (
      /iP(ad|hone|od)/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    );
  }, []);

  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isBuffering, setIsBuffering] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);
  const [showVideoFrame, setShowVideoFrame] = useState(false);
  const [muted, setMuted] = useState(false);
  const [drawer, setDrawer] = useState<'none' | 'queue' | 'lyrics'>('none');
  const [lyricsText, setLyricsText] = useState('');
  const [syncedLines, setSyncedLines] = useState<SyncedLyricLine[]>([]);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricsForKey, setLyricsForKey] = useState('');
  const [seekingValue, setSeekingValue] = useState<number | null>(null);
  const [previewFallbackActive, setPreviewFallbackActive] = useState(false);
  const [directStreamActive, setDirectStreamActive] = useState(false);
  const [directStreamStatus, setDirectStreamStatus] = useState<'idle' | 'loading' | 'ready' | 'unavailable'>('idle');
  const [iosEqActive, setIosEqActive] = useState(false);
  const [iosEqFailedTrackId, setIosEqFailedTrackId] = useState<string>('');
  const [slotRect, setSlotRect] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
  } | null>(null);

  const ytHostRef = useRef<HTMLDivElement | null>(null);
  const videoSlotRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const ytReadyRef = useRef(false);
  const currentYtLoadedRef = useRef<string>('');
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const shouldPlayRef = useRef(isPlaying);
  const mutedRef = useRef(muted);
  const repeatRef = useRef(repeat);
  const onNextRef = useRef(onNext);
  const onPrevRef = useRef(onPrev);
  const onSetPlayingRef = useRef(onSetPlaying);
  const onNotifyRef = useRef(onNotify);
  const onReplaceTrackRef = useRef(onReplaceTrack);
  const trackRef = useRef(track);
  const failedYtIdsRef = useRef<Set<string>>(new Set());
  const retryingAltRef = useRef<string | null>(null);
  const previewFallbackActiveRef = useRef(false);
  const showVideoFrameRef = useRef(showVideoFrame);
  const hasUnlockedYtGestureRef = useRef(false);
  const lastKnownTimeRef = useRef(0);
  const lastKnownDurationRef = useRef(0);
  const userWantsPlayingRef = useRef(isPlaying);
  const wasPlayingWhenHiddenRef = useRef(false);
  const pendingResumeTimeRef = useRef<number | null>(null);
  const videoStartedOnceRef = useRef(false);
  const directStreamActiveRef = useRef(false);
  const directStreamStatusRef = useRef<'idle' | 'loading' | 'ready' | 'unavailable'>('idle');
  const nativeHlsRef = useRef<Hls | null>(null);
  const switchingNativeSrcRef = useRef(false);
  const activeDirectUrlRef = useRef<string>('');
  const streamGenRef = useRef(0);
  const lastNativeTrackIdRef = useRef<string>('');
  const ytAutoplayRetriesRef = useRef(0);
  const lyricsBoxRef = useRef<HTMLDivElement | null>(null);
  const activeLyricLineRef = useRef<HTMLButtonElement | null>(null);
  const lyricsUserScrollUntilRef = useRef(0);
  const shouldYtYieldToNative = useCallback(() => {
    if (!trackRef.current || trackRef.current.source === 'preview') return true;
    return (
      directStreamActiveRef.current ||
      (!showVideoFrameRef.current && directStreamStatusRef.current !== 'unavailable')
    );
  }, []);

  const iosEqActiveRef = useRef(false);
  const eqGainsRef = useRef<number[]>(Array.isArray(eqGains) ? eqGains : [0, 0, 0, 0, 0]);
  eqGainsRef.current = Array.isArray(eqGains) ? eqGains : [0, 0, 0, 0, 0];

  const hasActiveEq = Boolean(
    Array.isArray(eqGains) && eqGains.some((g) => g !== 0)
  );
  const useIosEqEngine = Boolean(
    isAppleMobile && hasActiveEq && track && iosEqFailedTrackId !== track.id
  );

  useEffect(() => {
    iosEqActiveRef.current = iosEqActive;
  }, [iosEqActive]);

  useEffect(() => {
    if (!track || !directStreamActive || !Array.isArray(eqGains)) return;
    if (iosEqActiveRef.current) {
      iosMusicEqPlayer.setEqualizer(eqGains, hasActiveEq);
      return;
    }
    applyMusicEqualizer(eqGains, hasActiveEq);
  }, [track?.id, directStreamActive, iosEqActive, eqGains, hasActiveEq]);

  useEffect(() => {
    if (isPlaying && directStreamActive) {
      if (iosEqActiveRef.current) {
        iosMusicEqPlayer.resume();
      } else {
        resumeMusicEqualizer();
      }
    }
  }, [isPlaying, directStreamActive]);

  useEffect(() => {
    shouldPlayRef.current = isPlaying;
    if (!document.hidden) {
      userWantsPlayingRef.current = isPlaying;
    }
  }, [isPlaying]);
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  useEffect(() => {
    showVideoFrameRef.current = showVideoFrame;
  }, [showVideoFrame]);
  useEffect(() => {
    directStreamActiveRef.current = directStreamActive;
  }, [directStreamActive]);
  useEffect(() => {
    directStreamStatusRef.current = directStreamStatus;
  }, [directStreamStatus]);
  useEffect(() => {
    repeatRef.current = repeat;
  }, [repeat]);
  useEffect(() => {
    onNextRef.current = onNext;
  }, [onNext]);
  useEffect(() => {
    onPrevRef.current = onPrev;
  }, [onPrev]);
  useEffect(() => {
    onSetPlayingRef.current = onSetPlaying;
  }, [onSetPlaying]);
  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);
  useEffect(() => {
    onReplaceTrackRef.current = onReplaceTrack;
  }, [onReplaceTrack]);
  useEffect(() => {
    trackRef.current = track;
  }, [track]);

  useScrollLock(Boolean(track) && isExpanded);

  // Preload YouTube IFrame API lazily when user opens Müzik tab (never blocks initial app startup)
  useEffect(() => {
    if (!preloadApi && !track) return;
    void loadYouTubeIframeApi().catch(() => {});
  }, [preloadApi, Boolean(track)]);

  // Reset UI per track change
  useEffect(() => {
    setCurrentTime(0);
    setDuration(0);
    setSeekingValue(null);
    setYtError(null);
    previewFallbackActiveRef.current = false;
    setPreviewFallbackActive(false);
    retryingAltRef.current = null;
    lastKnownTimeRef.current = 0;
    lastKnownDurationRef.current = 0;
    pendingResumeTimeRef.current = null;
    wasPlayingWhenHiddenRef.current = false;
    videoStartedOnceRef.current = false;
    ytAutoplayRetriesRef.current = 0;
    activeDirectUrlRef.current = '';
    if (!track) {
      hasUnlockedYtGestureRef.current = false;
      streamGenRef.current += 1;
      switchingNativeSrcRef.current = false;
      setDrawer('none');
      setShowVideoFrame(false);
      setDirectStreamActive(false);
      directStreamActiveRef.current = false;
      setDirectStreamStatus('idle');
      directStreamStatusRef.current = 'idle';
      if (nativeHlsRef.current) {
        try {
          nativeHlsRef.current.stopLoad();
          nativeHlsRef.current.detachMedia();
          nativeHlsRef.current.destroy();
        } catch {
          // ignore
        }
        nativeHlsRef.current = null;
      }
      stopSharedMusicAudio();
    } else if (!showVideoFrameRef.current && track.source !== 'preview') {
      const cachedDirect = getCachedDirectAudioStream(track);
      if (cachedDirect && !cachedDirect.found) {
        setDirectStreamActive(false);
        directStreamActiveRef.current = false;
        setDirectStreamStatus('unavailable');
        directStreamStatusRef.current = 'unavailable';
      } else if (!(lastNativeTrackIdRef.current === track.id && directStreamActiveRef.current)) {
        setDirectStreamActive(false);
        directStreamActiveRef.current = false;
        setDirectStreamStatus('loading');
        directStreamStatusRef.current = 'loading';
      }
    }
  }, [track?.id, isAppleMobile]);

  // Prefetch next track's direct background audio stream so lock-screen song changes never stall
  useEffect(() => {
    if (!track || queue.length === 0) return;
    const nextIdx = currentIndex + 1;
    if (nextIdx >= 0 && nextIdx < queue.length) {
      prefetchDirectAudioStream(queue[nextIdx]);
    }
  }, [track?.id, currentIndex, queue]);

  // Primary Background-Safe Engine: full-length native <audio> (native HLS on iOS Safari, hls.js elsewhere)
  useEffect(() => {
    const destroyHls = () => {
      const hls = nativeHlsRef.current;
      nativeHlsRef.current = null;
      if (hls) {
        try {
          hls.stopLoad();
        } catch {
          // ignore
        }
        try {
          hls.detachMedia();
        } catch {
          // ignore
        }
        try {
          hls.destroy();
        } catch {
          // ignore
        }
      }
    };

    const el = getSharedMusicAudioEl();
    const currentTrackId = track?.id ?? '';
    const isTrackSwitch = lastNativeTrackIdRef.current !== currentTrackId;
    lastNativeTrackIdRef.current = currentTrackId;

    const pauseYtSafely = () => {
      if (ytPlayerRef.current && ytReadyRef.current) {
        try {
          ytPlayerRef.current.pauseVideo();
        } catch {
          // ignore
        }
      }
    };

    const pausePreviewSafely = () => {
      const pAudio = previewAudioRef.current;
      if (pAudio && !pAudio.paused) {
        try {
          pAudio.pause();
        } catch {
          // ignore
        }
      }
    };

    // Preserve current position when switching between native <audio> and iOS EQ engine on the same song
    if (!isTrackSwitch && track) {
      if (iosEqActiveRef.current) {
        const eqPos = iosMusicEqPlayer.getCurrentTime();
        if (Number.isFinite(eqPos) && eqPos > 0.5) {
          lastKnownTimeRef.current = eqPos;
          pendingResumeTimeRef.current = eqPos;
        }
      } else if (el && Number.isFinite(el.currentTime) && el.currentTime > 0.5) {
        lastKnownTimeRef.current = el.currentTime;
        pendingResumeTimeRef.current = el.currentTime;
      }
    }

    const myGen = ++streamGenRef.current;
    // Always stop previous native <audio> / hls.js / iOS EQ engine immediately so two tracks can never overlap
    switchingNativeSrcRef.current = true;
    destroyHls();
    iosMusicEqPlayer.stop();
    iosEqActiveRef.current = false;
    setIosEqActive(false);
    activeDirectUrlRef.current = '';
    if (el) {
      el.setAttribute('data-gen', String(myGen));
      const hasRealPrevSrc = Boolean(el.getAttribute('data-active-src'));
      if (!el.paused && (hasRealPrevSrc || !track || track.source === 'preview' || showVideoFrame || useIosEqEngine)) {
        try {
          el.pause();
        } catch {
          // ignore
        }
      }
    }
    setDirectStreamActive(false);
    directStreamActiveRef.current = false;

    if (isTrackSwitch || !track) {
      stopSharedKeepaliveAudio();
      pauseYtSafely();
      pausePreviewSafely();
    }

    if (!track || track.source === 'preview' || showVideoFrame) {
      switchingNativeSrcRef.current = false;
      return;
    }

    let cancelled = false;
    if (!el) {
      switchingNativeSrcRef.current = false;
      setDirectStreamStatus('unavailable');
      directStreamStatusRef.current = 'unavailable';
      return;
    }

    const isStale = () => cancelled || myGen !== streamGenRef.current;

    const fallbackToYouTube = () => {
      if (isStale()) return;
      destroyHls();
      if (!el.paused) {
        try {
          el.pause();
        } catch {
          // ignore
        }
      }
      switchingNativeSrcRef.current = false;
      activeDirectUrlRef.current = '';
      setDirectStreamActive(false);
      directStreamActiveRef.current = false;
      setDirectStreamStatus('unavailable');
      directStreamStatusRef.current = 'unavailable';
    };

    const attachAndPlayStream = (url: string, isHls: boolean, knownDur?: number) => {
      if (isStale()) return;
      destroyHls();
      iosMusicEqPlayer.stop();
      // Pause YouTube & preview cleanly so only active music engine owns the lock-screen session
      pauseYtSafely();
      pausePreviewSafely();

      // iOS with active EQ: play via isolated Web Audio fMP4/MP3 engine + silent keepalive
      if (useIosEqEngine) {
        if (!el.paused) {
          try {
            el.pause();
          } catch {
            // ignore
          }
        }
        el.removeAttribute('data-active-src');
        activeDirectUrlRef.current = url;
        iosEqActiveRef.current = true;
        setIosEqActive(true);
        setDirectStreamActive(true);
        directStreamActiveRef.current = true;
        setDirectStreamStatus('ready');
        directStreamStatusRef.current = 'ready';
        setIsBuffering(true);
        setYtError(null);
        switchingNativeSrcRef.current = false;
        if (knownDur && knownDur > 0) {
          lastKnownDurationRef.current = knownDur;
          setDuration(knownDur);
        }
        const eqStartAt = pendingResumeTimeRef.current && pendingResumeTimeRef.current > 0.5
          ? pendingResumeTimeRef.current
          : 0;
        pendingResumeTimeRef.current = null;
        iosMusicEqPlayer.start({
          url,
          isHls,
          startSec: eqStartAt,
          knownDuration: knownDur,
          gains: eqGainsRef.current,
          muted: mutedRef.current,
          autoplay: Boolean(shouldPlayRef.current || wasPlayingWhenHiddenRef.current),
          callbacks: {
            onBuffering: () => {
              if (!isStale()) setIsBuffering(true);
            },
            onPlaying: () => {
              if (isStale()) return;
              setIsBuffering(false);
              setYtError(null);
              userWantsPlayingRef.current = true;
              wasPlayingWhenHiddenRef.current = false;
              onSetPlayingRef.current(true);
              if ('mediaSession' in navigator) {
                navigator.mediaSession.playbackState = 'playing';
              }
            },
            onTimeUpdate: (t, d) => {
              if (isStale()) return;
              if (Number.isFinite(t) && t >= 0) {
                lastKnownTimeRef.current = t;
                setCurrentTime(t);
              }
              if (Number.isFinite(d) && d > 0) {
                lastKnownDurationRef.current = d;
                setDuration(d);
              }
              if (
                'mediaSession' in navigator &&
                typeof navigator.mediaSession.setPositionState === 'function' &&
                Number.isFinite(d) &&
                d > 0
              ) {
                try {
                  navigator.mediaSession.setPositionState({
                    duration: d,
                    position: Math.min(t, d),
                    playbackRate: 1,
                  });
                } catch {
                  // ignore
                }
              }
            },
            onEnded: () => {
              if (isStale()) return;
              pendingResumeTimeRef.current = null;
              lastKnownTimeRef.current = 0;
              if (repeatRef.current === 'one') {
                iosMusicEqPlayer.seek(0);
                iosMusicEqPlayer.resume();
              } else {
                onNextRef.current(true);
              }
            },
            onError: () => {
              if (isStale()) return;
              const fallbackPos = iosMusicEqPlayer.getCurrentTime();
              if (Number.isFinite(fallbackPos) && fallbackPos > 0.5) {
                pendingResumeTimeRef.current = fallbackPos;
                lastKnownTimeRef.current = fallbackPos;
              }
              iosMusicEqPlayer.stop();
              iosEqActiveRef.current = false;
              setIosEqActive(false);
              setIosEqFailedTrackId(track.id);
              onNotifyRef.current?.('Bu parçada ekolayzır açılamadı, normal modda devam ediyor');
            },
          },
        });
        return;
      }

      iosEqActiveRef.current = false;
      setIosEqActive(false);

      switchingNativeSrcRef.current = true;
      activeDirectUrlRef.current = url;
      setDirectStreamActive(true);
      directStreamActiveRef.current = true;
      setDirectStreamStatus('ready');
      directStreamStatusRef.current = 'ready';
      setIsBuffering(true);
      setYtError(null);
      el.setAttribute('data-gen', String(myGen));
      el.setAttribute('data-active-src', url);
      el.muted = mutedRef.current;
      el.volume = 1;
      if (knownDur && knownDur > 0) {
        lastKnownDurationRef.current = knownDur;
        setDuration(knownDur);
      }

      const startAt = pendingResumeTimeRef.current;
      const playNow = () => {
        if (isStale()) return;
        if (startAt && startAt > 1.5) {
          try {
            el.currentTime = startAt;
          } catch {
            // ignore
          }
          pendingResumeTimeRef.current = null;
        }
        if (shouldPlayRef.current || wasPlayingWhenHiddenRef.current) {
          setPlaybackAudioSession();
          // Keep switchingNativeSrcRef true until onPlay fires or play() settles,
          // so intermediate pause/abort events during src swap never flip UI to paused.
          el.play()
            .then(() => {
              if (!isStale()) {
                switchingNativeSrcRef.current = false;
              }
            })
            .catch((err: unknown) => {
              if (isStale()) return;
              const name = err instanceof Error ? err.name : '';
              if (name === 'AbortError') {
                window.setTimeout(() => {
                  if (isStale() || !shouldPlayRef.current || !el.paused) return;
                  el.play()
                    .then(() => {
                      if (!isStale()) switchingNativeSrcRef.current = false;
                    })
                    .catch(() => {
                      if (!isStale()) {
                        switchingNativeSrcRef.current = false;
                        setIsBuffering(false);
                        userWantsPlayingRef.current = false;
                        onSetPlayingRef.current(false);
                      }
                    });
                }, 120);
                return;
              }
              switchingNativeSrcRef.current = false;
              setIsBuffering(false);
              userWantsPlayingRef.current = false;
              onSetPlayingRef.current(false);
            });
        } else {
          switchingNativeSrcRef.current = false;
          setIsBuffering(false);
        }
      };

      const canNativeHls = Boolean(el.canPlayType('application/vnd.apple.mpegurl'));
      if (isHls && !canNativeHls && Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          maxBufferLength: 35,
          backBufferLength: 30,
        });
        nativeHlsRef.current = hls;
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (isStale() || nativeHlsRef.current !== hls) return;
          playNow();
        });
        hls.on(Hls.Events.ERROR, (_ev, data) => {
          if (data.fatal && !isStale() && nativeHlsRef.current === hls) {
            fallbackToYouTube();
          }
        });
        hls.loadSource(url);
        hls.attachMedia(el);
      } else {
        el.src = url;
        el.load();
        playNow();
      }
    };

    const cleanupEffect = () => {
      cancelled = true;
      if (myGen === streamGenRef.current) {
        switchingNativeSrcRef.current = true;
        // Bridge iOS background audio session across async track-to-track transitions
        if (shouldPlayRef.current || userWantsPlayingRef.current) {
          startSharedKeepaliveAudio();
        }
        destroyHls();
        iosMusicEqPlayer.stop();
        if (!el.paused) {
          try {
            el.pause();
          } catch {
            // ignore
          }
        }
      }
    };

    const cached = getCachedDirectAudioStream(track);
    if (cached) {
      if (cached.found && (cached.hlsUrl || cached.mp3Url)) {
        attachAndPlayStream(
          cached.mp3Url || cached.hlsUrl!,
          Boolean(cached.hlsUrl && !cached.mp3Url),
          cached.durationSec
        );
      } else {
        fallbackToYouTube();
      }
      return cleanupEffect;
    }

    if (shouldPlayRef.current || userWantsPlayingRef.current) {
      startSharedKeepaliveAudio();
    }
    setDirectStreamStatus('loading');
    directStreamStatusRef.current = 'loading';
    setIsBuffering(true);

    resolveDirectAudioStream(track)
      .then((resolved) => {
        if (isStale() || showVideoFrameRef.current) return;
        if (resolved.found && (resolved.hlsUrl || resolved.mp3Url)) {
          attachAndPlayStream(
            resolved.mp3Url || resolved.hlsUrl!,
            Boolean(resolved.hlsUrl && !resolved.mp3Url),
            resolved.durationSec
          );
        } else {
          fallbackToYouTube();
        }
      })
      .catch(() => {
        fallbackToYouTube();
      });

    return cleanupEffect;
  }, [track?.id, track?.artist, track?.title, track?.source, showVideoFrame, useIosEqEngine]);

  // Bind DOM playback events on the persistent singleton native music <audio> element
  useEffect(() => {
    const el = getSharedMusicAudioEl();
    if (!el) return;

    const isCurrentGen = () => el.getAttribute('data-gen') === String(streamGenRef.current);

    const onPlay = () => {
      if (!isCurrentGen() || !directStreamActiveRef.current) return;
      switchingNativeSrcRef.current = false;
      setIsBuffering(false);
      setYtError(null);
      userWantsPlayingRef.current = true;
      wasPlayingWhenHiddenRef.current = false;
      onSetPlayingRef.current(true);
      // Native <audio> is actively playing now; safe to release keepalive
      if (!iosEqActiveRef.current) {
        stopSharedKeepaliveAudio();
      }
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'playing';
      }
    };
    const onPause = () => {
      if (!isCurrentGen() || !directStreamActiveRef.current || switchingNativeSrcRef.current) return;
      // Ignore the browser's synthetic pause event fired right before ended
      if (el.ended) return;
      userWantsPlayingRef.current = false;
      onSetPlayingRef.current(false);
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'paused';
      }
    };
    const onPlaying = () => {
      if (!isCurrentGen() || !directStreamActiveRef.current) return;
      switchingNativeSrcRef.current = false;
      setIsBuffering(false);
      setYtError(null);
      userWantsPlayingRef.current = true;
      wasPlayingWhenHiddenRef.current = false;
      onSetPlayingRef.current(true);
      if (!iosEqActiveRef.current) {
        stopSharedKeepaliveAudio();
      }
    };
    const onWaiting = () => {
      if (isCurrentGen() && directStreamActiveRef.current && !el.paused) setIsBuffering(true);
    };
    const onCanPlay = () => {
      if (isCurrentGen() && directStreamActiveRef.current) setIsBuffering(false);
    };
    const onTimeUpdate = () => {
      if (!isCurrentGen() || !directStreamActiveRef.current) return;
      const t = el.currentTime;
      const d = el.duration;
      if (Number.isFinite(t) && t >= 0) {
        if (t > 0.05 && !el.paused) {
          setIsBuffering(false);
        }
        lastKnownTimeRef.current = t;
        setCurrentTime(t);
      }
      if (Number.isFinite(d) && d > 0) {
        lastKnownDurationRef.current = d;
        setDuration(d);
      }
      if (
        'mediaSession' in navigator &&
        typeof navigator.mediaSession.setPositionState === 'function' &&
        Number.isFinite(d) &&
        d > 0
      ) {
        try {
          navigator.mediaSession.setPositionState({
            duration: d,
            position: Math.min(t, d),
            playbackRate: 1,
          });
        } catch {
          // ignore
        }
      }
    };
    const onLoadedMeta = () => {
      if (!isCurrentGen() || !directStreamActiveRef.current) return;
      if (Number.isFinite(el.duration) && el.duration > 0) {
        lastKnownDurationRef.current = el.duration;
        setDuration(el.duration);
      }
    };
    const onEnded = () => {
      if (!isCurrentGen() || !directStreamActiveRef.current) return;
      pendingResumeTimeRef.current = null;
      lastKnownTimeRef.current = 0;
      if (repeatRef.current === 'one') {
        el.currentTime = 0;
        el.play().catch(() => {});
      } else {
        // Keep the iOS background audio session alive during automatic track change
        startSharedKeepaliveAudio();
        userWantsPlayingRef.current = true;
        onNextRef.current(true);
      }
    };
    const onError = () => {
      if (!isCurrentGen() || !directStreamActiveRef.current || switchingNativeSrcRef.current) return;
      // Fall back smoothly to official YouTube playback if direct audio fails
      const hls = nativeHlsRef.current;
      nativeHlsRef.current = null;
      if (hls) {
        try {
          hls.stopLoad();
          hls.detachMedia();
          hls.destroy();
        } catch {
          // ignore
        }
      }
      if (!el.paused) {
        try {
          el.pause();
        } catch {
          // ignore
        }
      }
      activeDirectUrlRef.current = '';
      setDirectStreamActive(false);
      directStreamActiveRef.current = false;
      setDirectStreamStatus('unavailable');
      directStreamStatusRef.current = 'unavailable';
    };

    el.addEventListener('play', onPlay);
    el.addEventListener('playing', onPlaying);
    el.addEventListener('pause', onPause);
    el.addEventListener('waiting', onWaiting);
    el.addEventListener('canplay', onCanPlay);
    el.addEventListener('timeupdate', onTimeUpdate);
    el.addEventListener('loadedmetadata', onLoadedMeta);
    el.addEventListener('ended', onEnded);
    el.addEventListener('error', onError);
    return () => {
      el.removeEventListener('play', onPlay);
      el.removeEventListener('playing', onPlaying);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('waiting', onWaiting);
      el.removeEventListener('canplay', onCanPlay);
      el.removeEventListener('timeupdate', onTimeUpdate);
      el.removeEventListener('loadedmetadata', onLoadedMeta);
      el.removeEventListener('ended', onEnded);
      el.removeEventListener('error', onError);
    };
  }, []);

  // Helper to play/pause direct <audio> stream (only for preview-only tracks without YouTube)
  useEffect(() => {
    const audio = previewAudioRef.current;
    if (!audio) return;
    if (!track || track.source !== 'preview' || !track.previewUrl) {
      if (!previewFallbackActiveRef.current) {
        if (!audio.paused) audio.pause();
        audio.removeAttribute('src');
      }
      if (track && track.source === 'youtube' && !track.ytId) {
        setIsBuffering(true);
        setYtError(null);
      } else if (track && track.source === 'preview' && !track.previewUrl) {
        setIsBuffering(false);
        setYtError('Bu şarkı için oynatılabilir kaynak bulunamadı.');
      }
      return;
    }
    setIsBuffering(true);
    setYtError(null);
    audio.src = track.previewUrl;
    audio.muted = mutedRef.current;
    if (isPlaying) {
      setPlaybackAudioSession();
      audio.play().catch(() => {
        setIsBuffering(false);
        onSetPlayingRef.current(false);
      });
    } else {
      setIsBuffering(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.id, track?.source, isYtTrack, track?.previewUrl]);

  useEffect(() => {
    const audio = previewAudioRef.current;
    if (!audio || !track?.previewUrl) return;
    if (track.source !== 'preview' && !previewFallbackActiveRef.current) return;
    audio.muted = muted;
    if (isPlaying) {
      setPlaybackAudioSession();
      audio.play().catch(() => onSetPlayingRef.current(false));
    } else {
      audio.pause();
    }
  }, [isPlaying, track?.source, track?.previewUrl, muted]);

  // Keep silent keepalive running whenever iOS EQ, YouTube fallback, or async track loading owns playback
  useEffect(() => {
    if (!track || !isPlaying) {
      stopSharedKeepaliveAudio();
      return;
    }
    if (
      iosEqActive ||
      directStreamStatus === 'loading' ||
      (!directStreamActive &&
        track.source !== 'preview' &&
        !previewFallbackActive &&
        (showVideoFrame || directStreamStatus === 'unavailable'))
    ) {
      startSharedKeepaliveAudio();
      return;
    }
    if (directStreamActive && directStreamStatus === 'ready') {
      const el = getSharedMusicAudioEl();
      if (el && !el.paused) {
        stopSharedKeepaliveAudio();
      }
    }
  }, [Boolean(track), isPlaying, directStreamActive, iosEqActive, track?.source, previewFallbackActive, showVideoFrame, directStreamStatus]);



  // Initialize / reuse YouTube IFrame Player safely (destroys stale ref when player closes!)
  useEffect(() => {
    const destroyPlayer = () => {
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {
          // ignore
        }
      }
      ytPlayerRef.current = null;
      ytReadyRef.current = false;
      currentYtLoadedRef.current = '';
    };

    if (!track) {
      // Returning null unmounts ytHostRef DOM node, so destroy stale YT.Player cleanly!
      destroyPlayer();
      return;
    }

    if (!isYtTrack || !ytVideoId || (!showVideoFrame && directStreamStatus !== 'unavailable')) {
      if (ytPlayerRef.current && ytReadyRef.current) {
        try {
          ytPlayerRef.current.pauseVideo();
        } catch {
          // ignore
        }
      }
      return;
    }

    let cancelled = false;
    const isAlreadyLoadedReady = Boolean(
      ytPlayerRef.current && ytReadyRef.current && currentYtLoadedRef.current === ytVideoId
    );
    if (!isAlreadyLoadedReady) {
      setIsBuffering(true);
    }
    setYtError(null);
    previewFallbackActiveRef.current = false;
    setPreviewFallbackActive(false);

    const handleYtFailure = async (code: number) => {
      const active = trackRef.current;
      if (!active || cancelled) return;
      const failedId = currentYtLoadedRef.current || active.ytId || '';
      if (failedId) {
        failedYtIdsRef.current.add(failedId);
        rememberBadYtId(failedId);
      }

      // Avoid concurrent duplicate fallback lookups for the exact same failed video
      if (retryingAltRef.current === failedId) return;
      retryingAltRef.current = failedId;

      setIsBuffering(true);
      setYtError('Alternatif sürüm aranıyor…');

      const alt = await findAlternateEmbeddableTrack(
        active.artist,
        active.title,
        failedYtIdsRef.current
      );
      if (cancelled || trackRef.current?.id !== active.id) return;

      if (alt && alt.ytId) {
        retryingAltRef.current = null;
        setYtError(null);
        const updated: MusicTrack = {
          ...active,
          source: 'youtube',
          ytId: alt.ytId,
          duration: active.duration || alt.duration,
          artwork: active.artwork || alt.artwork,
        };
        currentYtLoadedRef.current = alt.ytId;
        onReplaceTrackRef.current?.(active.id, updated);
        if (ytPlayerRef.current && ytReadyRef.current) {
          try {
            ytPlayerRef.current.loadVideoById(alt.ytId);
            return;
          } catch {
            // fall through to recreate player on effect rerun
          }
        }
        return;
      }

      // Last resort: 30s preview URL if available
      retryingAltRef.current = null;
      if (active.previewUrl && previewAudioRef.current) {
        previewFallbackActiveRef.current = true;
        setPreviewFallbackActive(true);
        setYtError('Tam sürüm gömülemedi, 30 sn önizleme çalınıyor.');
        previewAudioRef.current.src = active.previewUrl;
        previewAudioRef.current.muted = mutedRef.current;
        previewAudioRef.current.play().catch(() => setIsBuffering(false));
        return;
      }

      setIsBuffering(false);
      if (code === 101 || code === 150) {
        setYtError('Bu parça telif nedeniyle uygulama içi oynatılamıyor.');
      } else {
        setYtError('Şarkı yüklenemedi.');
      }
      onNotifyRef.current?.('Bu şarkı oynatılamıyor, sıradakine geçebilirsin');
    };

    const createEmbedIframe = (videoId: string, autoplay: boolean) => {
      const iframe = document.createElement('iframe');
      const embedOrigin =
        typeof window !== 'undefined' && window.location?.origin
          ? `&origin=${encodeURIComponent(window.location.origin)}`
          : '';
      iframe.id = 'trplus-yt-player-iframe';
      iframe.src = `https://www.youtube.com/embed/${encodeURIComponent(
        videoId
      )}?enablejsapi=1&playsinline=1&mute=0&rel=0&modestbranding=1&controls=1&fs=1&iv_load_policy=3&hl=tr&autoplay=${
        autoplay ? 1 : 0
      }${embedOrigin}`;
      iframe.title = trackRef.current?.title || 'TR+ Müzik';
      iframe.setAttribute('data-video-id', videoId);
      iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      iframe.setAttribute(
        'allow',
        'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share'
      );
      iframe.setAttribute('allowfullscreen', 'true');
      iframe.setAttribute('frameborder', '0');
      iframe.className = 'w-full h-full border-0 block';
      return iframe;
    };

    const mountOrLoad = async () => {
      try {
        if (cancelled || !ytHostRef.current) return;

        // Guard against stale player ref whose iframe was unmounted
        const existingIframe = ytHostRef.current.querySelector('iframe');
        if (ytPlayerRef.current && !existingIframe) {
          destroyPlayer();
        }

        // Reuse live ready player when switching tracks
        if (ytPlayerRef.current && ytReadyRef.current) {
          if (currentYtLoadedRef.current !== ytVideoId) {
            currentYtLoadedRef.current = ytVideoId;
            try {
              if (shouldPlayRef.current) {
                ytPlayerRef.current.loadVideoById(ytVideoId);
              } else {
                ytPlayerRef.current.cueVideoById(ytVideoId);
              }
              return;
            } catch {
              destroyPlayer();
            }
          } else {
            if (shouldPlayRef.current) {
              try {
                ytPlayerRef.current.playVideo();
              } catch {
                // ignore
              }
            }
            return;
          }
        }

        // Mount iframe IMMEDIATELY with referrerpolicy & allow BEFORE awaiting JS API
        // so Safari / iOS WebViews always see a playable embed right away
        let iframe = ytHostRef.current.querySelector('iframe') as HTMLIFrameElement | null;
        if (!iframe || iframe.getAttribute('data-video-id') !== ytVideoId) {
          destroyPlayer();
          iframe = createEmbedIframe(ytVideoId, shouldPlayRef.current);
          ytHostRef.current.innerHTML = '';
          ytHostRef.current.appendChild(iframe);
          currentYtLoadedRef.current = ytVideoId;
        }

        let YT: Awaited<ReturnType<typeof loadYouTubeIframeApi>>;
        try {
          YT = await loadYouTubeIframeApi();
        } catch {
          if (!cancelled) {
            // Keep the mounted iframe live so user can tap Play directly!
            setIsBuffering(false);
          }
          return;
        }

        if (
          cancelled ||
          !ytHostRef.current ||
          !iframe.isConnected ||
          currentYtLoadedRef.current !== ytVideoId
        ) {
          return;
        }

        if (!ytPlayerRef.current) {
          ytPlayerRef.current = new YT.Player(iframe, {
            events: {
              onReady: (ev) => {
                ytReadyRef.current = true;
                if (shouldYtYieldToNative() || previewFallbackActiveRef.current) {
                  try {
                    ev.target.pauseVideo();
                  } catch {
                    // ignore
                  }
                  return;
                }
                try {
                  if (mutedRef.current) ev.target.mute();
                  else ev.target.unMute();
                  const resumeAt = pendingResumeTimeRef.current ?? (lastKnownTimeRef.current > 2 ? lastKnownTimeRef.current : 0);
                  if (resumeAt > 1.5) {
                    ev.target.seekTo(resumeAt, true);
                    setCurrentTime(resumeAt);
                    pendingResumeTimeRef.current = null;
                  }
                  if (shouldPlayRef.current || wasPlayingWhenHiddenRef.current) {
                    setPlaybackAudioSession();
                    startSharedKeepaliveAudio();
                    ev.target.playVideo();
                  }
                  const d = ev.target.getDuration();
                  if (Number.isFinite(d) && d > 0) {
                    lastKnownDurationRef.current = d;
                    setDuration(d);
                  }
                } catch {
                  // ignore
                }
              },
              onStateChange: (ev) => {
                const st = window.YT?.PlayerState;
                if (!st) return;
                if (shouldYtYieldToNative() || previewFallbackActiveRef.current) {
                  if (ev.data === st.PLAYING || ev.data === st.BUFFERING) {
                    try {
                      ev.target.pauseVideo();
                    } catch {
                      // ignore
                    }
                  }
                  return;
                }
                if (ev.data === st.PLAYING) {
                  ytAutoplayRetriesRef.current = 0;
                  hasUnlockedYtGestureRef.current = true;
                  videoStartedOnceRef.current = true;
                  setIsBuffering(false);
                  setYtError(null);
                  const resumeAt = pendingResumeTimeRef.current;
                  try {
                    if (!mutedRef.current) {
                      ev.target.unMute();
                    }
                    const nowPos = ev.target.getCurrentTime();
                    if (resumeAt !== null && resumeAt > 2 && Number.isFinite(nowPos) && nowPos < 2) {
                      ev.target.seekTo(resumeAt, true);
                      setCurrentTime(resumeAt);
                      lastKnownTimeRef.current = resumeAt;
                      pendingResumeTimeRef.current = null;
                    } else if (Number.isFinite(nowPos) && nowPos >= 0) {
                      lastKnownTimeRef.current = nowPos;
                      if (resumeAt !== null && Math.abs(nowPos - resumeAt) < 4) {
                        pendingResumeTimeRef.current = null;
                      }
                    }
                    const d = ev.target.getDuration();
                    if (Number.isFinite(d) && d > 0) {
                      lastKnownDurationRef.current = d;
                      setDuration(d);
                    }
                  } catch {
                    // ignore
                  }
                  userWantsPlayingRef.current = true;
                  wasPlayingWhenHiddenRef.current = false;
                  onSetPlayingRef.current(true);
                } else if (ev.data === st.BUFFERING) {
                  setIsBuffering(true);
                } else if (ev.data === st.CUED || ev.data === st.UNSTARTED) {
                  if (shouldPlayRef.current || wasPlayingWhenHiddenRef.current) {
                    if (ytAutoplayRetriesRef.current < 2) {
                      ytAutoplayRetriesRef.current += 1;
                      try {
                        const resumeAt = pendingResumeTimeRef.current ?? lastKnownTimeRef.current;
                        if (resumeAt > 1.5) {
                          ev.target.seekTo(resumeAt, true);
                        }
                        ev.target.playVideo();
                      } catch {
                        // ignore
                      }
                    } else {
                      setIsBuffering(false);
                      userWantsPlayingRef.current = false;
                      wasPlayingWhenHiddenRef.current = false;
                      onSetPlayingRef.current(false);
                    }
                  } else {
                    setIsBuffering(false);
                  }
                } else if (ev.data === st.PAUSED) {
                  setIsBuffering(false);
                  // Do not wipe playback intent if OS paused the iframe while screen was locked/hidden
                  if (document.hidden || wasPlayingWhenHiddenRef.current) {
                    try {
                      const t = ev.target.getCurrentTime();
                      if (Number.isFinite(t) && t > 1) lastKnownTimeRef.current = t;
                    } catch {
                      // ignore
                    }
                    return;
                  }
                  // If browser fired PAUSED before playback ever started, retry up to 2 times then expose Play cleanly
                  if (!videoStartedOnceRef.current && shouldPlayRef.current && ytAutoplayRetriesRef.current < 2) {
                    ytAutoplayRetriesRef.current += 1;
                    try {
                      if (!mutedRef.current) ev.target.unMute();
                      ev.target.playVideo();
                    } catch {
                      // ignore
                    }
                    return;
                  }
                  if (!previewFallbackActiveRef.current) {
                    userWantsPlayingRef.current = false;
                    onSetPlayingRef.current(false);
                  }
                } else if (ev.data === st.ENDED) {
                  setIsBuffering(false);
                  pendingResumeTimeRef.current = null;
                  lastKnownTimeRef.current = 0;
                  if (repeatRef.current === 'one') {
                    try {
                      ev.target.seekTo(0, true);
                      ev.target.playVideo();
                    } catch {
                      // ignore
                    }
                  } else {
                    onNextRef.current(true);
                  }
                }
              },
              onError: (ev) => {
                if (shouldYtYieldToNative() || previewFallbackActiveRef.current) return;
                void handleYtFailure(ev.data);
              },
            },
          });
        }
      } catch {
        if (!cancelled) {
          setIsBuffering(false);
        }
      }
    };

    void mountOrLoad();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(track), isYtTrack, ytVideoId, showVideoFrame, directStreamStatus]);

  // Sync play/pause for active engine (iOS Music EQ, native background <audio>, preview fallback, or YouTube player)
  useEffect(() => {
    if (iosEqActiveRef.current) {
      iosMusicEqPlayer.setMuted(mutedRef.current);
      if (isPlaying) {
        iosMusicEqPlayer.resume();
      } else {
        iosMusicEqPlayer.pause();
      }
      return;
    }
    if (directStreamActiveRef.current) {
      const el = getSharedMusicAudioEl();
      if (!el) return;
      el.muted = mutedRef.current;
      if (isPlaying) {
        setPlaybackAudioSession();
        if (el.paused && !switchingNativeSrcRef.current) {
          el.play().catch((err: unknown) => {
            const name = err instanceof Error ? err.name : '';
            if (name !== 'AbortError') {
              setIsBuffering(false);
              userWantsPlayingRef.current = false;
              onSetPlayingRef.current(false);
            }
          });
        }
      } else {
        switchingNativeSrcRef.current = false;
        if (!el.paused) el.pause();
      }
      return;
    }
    if (previewFallbackActiveRef.current && previewAudioRef.current) {
      if (isPlaying) previewAudioRef.current.play().catch(() => {});
      else previewAudioRef.current.pause();
      return;
    }
    if (!isYtTrack || !ytPlayerRef.current || !ytReadyRef.current) return;
    try {
      const state = ytPlayerRef.current.getPlayerState();
      const st = window.YT?.PlayerState;
      if (isPlaying) {
        if (!st || (state !== st.PLAYING && state !== st.BUFFERING)) {
          ytPlayerRef.current.playVideo();
        }
      } else if (!st || state === st.PLAYING || state === st.BUFFERING) {
        ytPlayerRef.current.pauseVideo();
      }
    } catch {
      // ignore
    }
  }, [isPlaying, isYtTrack, directStreamActive, iosEqActive]);

  // Sync mute state
  useEffect(() => {
    if (iosEqActiveRef.current) {
      iosMusicEqPlayer.setMuted(muted);
    }
    const el = getSharedMusicAudioEl();
    if (el && directStreamActiveRef.current) {
      el.muted = muted;
    }
    if (ytPlayerRef.current && ytReadyRef.current) {
      try {
        if (muted) ytPlayerRef.current.mute();
        else ytPlayerRef.current.unMute();
      } catch {
        // ignore
      }
    }
  }, [muted]);

  // Destroy YouTube player, iOS EQ engine & HLS instance on unmount
  useEffect(() => {
    return () => {
      iosMusicEqPlayer.stop();
      if (nativeHlsRef.current) {
        try {
          nativeHlsRef.current.destroy();
        } catch {
          // ignore
        }
        nativeHlsRef.current = null;
      }
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {
          // ignore
        }
        ytPlayerRef.current = null;
        ytReadyRef.current = false;
        currentYtLoadedRef.current = '';
      }
    };
  }, []);

  // Startup autoplay watchdog (YouTube iframe fallback only)
  useEffect(() => {
    if (
      !track ||
      !isYtTrack ||
      !ytVideoId ||
      !isPlaying ||
      previewFallbackActiveRef.current ||
      directStreamActive ||
      (!showVideoFrame && directStreamStatus !== 'unavailable')
    ) {
      return;
    }

    const retryTimer = window.setTimeout(() => {
      if (document.hidden || previewFallbackActiveRef.current || videoStartedOnceRef.current) return;
      const p = ytPlayerRef.current;
      if (!p || !ytReadyRef.current) return;
      try {
        const st = window.YT?.PlayerState;
        const state = p.getPlayerState();
        if (!st || (state !== st.PLAYING && state !== st.BUFFERING)) {
          if (!mutedRef.current) p.unMute();
          p.playVideo();
        }
      } catch {
        // ignore
      }
    }, 450);

    const settleTimer = window.setTimeout(() => {
      if (document.hidden || previewFallbackActiveRef.current || videoStartedOnceRef.current) return;
      const p = ytPlayerRef.current;
      if (!p || !ytReadyRef.current) {
        setIsBuffering(false);
        return;
      }
      try {
        const st = window.YT?.PlayerState;
        const state = p.getPlayerState();
        if (!st || state !== st.PLAYING) {
          // Stop spinning indefinitely when iOS blocks delayed iframe autoplay so 1 tap starts immediately
          setIsBuffering(false);
          userWantsPlayingRef.current = false;
          onSetPlayingRef.current(false);
        }
      } catch {
        setIsBuffering(false);
      }
    }, 2400);

    return () => {
      window.clearTimeout(retryTimer);
      window.clearTimeout(settleTimer);
    };
  }, [track?.id, ytVideoId, isYtTrack, isPlaying, directStreamActive, directStreamStatus, showVideoFrame]);

  const handleSwitchToFullClip = useCallback(() => {
    streamGenRef.current += 1;
    switchingNativeSrcRef.current = true;
    const hls = nativeHlsRef.current;
    nativeHlsRef.current = null;
    if (hls) {
      try {
        hls.stopLoad();
        hls.detachMedia();
        hls.destroy();
      } catch {
        // ignore
      }
    }
    const nativeEl = getSharedMusicAudioEl();
    if (nativeEl && directStreamActiveRef.current) {
      if (Number.isFinite(nativeEl.currentTime) && nativeEl.currentTime > 1) {
        pendingResumeTimeRef.current = nativeEl.currentTime;
        lastKnownTimeRef.current = nativeEl.currentTime;
      }
    }
    if (nativeEl && !nativeEl.paused) {
      try {
        nativeEl.pause();
      } catch {
        // ignore
      }
    }
    activeDirectUrlRef.current = '';
    setDirectStreamActive(false);
    directStreamActiveRef.current = false;
    previewFallbackActiveRef.current = false;
    setPreviewFallbackActive(false);
    setYtError(null);
    const audio = previewAudioRef.current;
    if (audio) {
      if (!audio.paused) audio.pause();
      audio.removeAttribute('src');
    }
    setShowVideoFrame(true);
    onSetPlayingRef.current(true);
  }, []);

  const handleManualPlayPreview = useCallback(() => {
    const active = trackRef.current;
    const audio = previewAudioRef.current;
    if (!active?.previewUrl || !audio) return;
    streamGenRef.current += 1;
    switchingNativeSrcRef.current = true;
    const hls = nativeHlsRef.current;
    nativeHlsRef.current = null;
    if (hls) {
      try {
        hls.stopLoad();
        hls.detachMedia();
        hls.destroy();
      } catch {
        // ignore
      }
    }
    const nativeEl = getSharedMusicAudioEl();
    if (nativeEl && !nativeEl.paused) {
      try {
        nativeEl.pause();
      } catch {
        // ignore
      }
    }
    activeDirectUrlRef.current = '';
    setDirectStreamActive(false);
    directStreamActiveRef.current = false;
    if (ytPlayerRef.current && ytReadyRef.current) {
      try {
        ytPlayerRef.current.pauseVideo();
      } catch {
        // ignore
      }
    }
    previewFallbackActiveRef.current = true;
    setPreviewFallbackActive(true);
    setShowVideoFrame(false);
    setIsBuffering(true);
    setYtError('30 sn önizleme çalınıyor.');
    audio.src = active.previewUrl;
    audio.muted = mutedRef.current;
    audio
      .play()
      .then(() => {
        setIsBuffering(false);
        onSetPlayingRef.current(true);
      })
      .catch(() => {
        setIsBuffering(false);
        setYtError('Önizleme başlatılamadı. Tekrar dokunabilirsin.');
      });
  }, []);

  const handleManualTryAlternate = useCallback(async () => {
    const active = trackRef.current;
    if (!active) return;
    if (active.ytId) {
      failedYtIdsRef.current.add(active.ytId);
      rememberBadYtId(active.ytId);
    }
    setIsBuffering(true);
    setYtError('Alternatif sürüm aranıyor…');
    const alt = await findAlternateEmbeddableTrack(
      active.artist,
      active.title,
      failedYtIdsRef.current
    );
    if (alt && alt.ytId) {
      retryingAltRef.current = null;
      previewFallbackActiveRef.current = false;
      setPreviewFallbackActive(false);
      setYtError(null);
      const updated: MusicTrack = {
        ...active,
        source: 'youtube',
        ytId: alt.ytId,
        duration: active.duration || alt.duration,
        artwork: active.artwork || alt.artwork,
      };
      onReplaceTrackRef.current?.(active.id, updated);
    } else if (active.previewUrl && previewAudioRef.current) {
      previewFallbackActiveRef.current = true;
      setPreviewFallbackActive(true);
      setYtError('Alternatif tam sürüm bulunamadı, 30 sn önizleme çalınıyor.');
      previewAudioRef.current.src = active.previewUrl;
      previewAudioRef.current.muted = mutedRef.current;
      previewAudioRef.current.play().catch(() => setIsBuffering(false));
    } else {
      setIsBuffering(false);
      setYtError('Başka oynatılabilir sürüm bulunamadı.');
    }
  }, []);

  // Poll YouTube playback progress (native <audio> emits timeupdate events directly)
  useEffect(() => {
    if (!track || !isYtTrack || directStreamActive) return;
    const id = window.setInterval(() => {
      if (previewFallbackActiveRef.current || directStreamActiveRef.current) return;
      const p = ytPlayerRef.current;
      if (!p || !ytReadyRef.current) return;
      try {
        const t = p.getCurrentTime();
        const d = p.getDuration();
        if (Number.isFinite(t) && t >= 0) {
          // Protect against iframe temporarily reporting 0 during lock/unlock reset
          if (!(pendingResumeTimeRef.current !== null && pendingResumeTimeRef.current > 2 && t < 1.5)) {
            lastKnownTimeRef.current = t;
            setCurrentTime(t);
          }
        }
        if (Number.isFinite(d) && d > 0) {
          lastKnownDurationRef.current = d;
          setDuration(d);
        }
        if (
          'mediaSession' in navigator &&
          typeof navigator.mediaSession.setPositionState === 'function' &&
          lastKnownDurationRef.current > 0
        ) {
          try {
            navigator.mediaSession.setPositionState({
              duration: lastKnownDurationRef.current,
              position: Math.min(lastKnownTimeRef.current, lastKnownDurationRef.current),
              playbackRate: 1,
            });
          } catch {
            // ignore unsupported positionState updates
          }
        }
      } catch {
        // ignore
      }
    }, 400);
    return () => window.clearInterval(id);
  }, [track?.id, isYtTrack, directStreamActive]);

  // Recover seamlessly after screen lock / unlock without restarting from 0:00
  useEffect(() => {
    if (!track) return;

    const snapshotPosition = () => {
      if (userWantsPlayingRef.current || shouldPlayRef.current) {
        wasPlayingWhenHiddenRef.current = true;
      }
      if (iosEqActiveRef.current) {
        const eqTime = iosMusicEqPlayer.getCurrentTime();
        if (Number.isFinite(eqTime) && eqTime > 0.5) {
          lastKnownTimeRef.current = eqTime;
        }
      } else if (directStreamActiveRef.current) {
        const el = getSharedMusicAudioEl();
        if (el && Number.isFinite(el.currentTime) && el.currentTime > 0.5) {
          lastKnownTimeRef.current = el.currentTime;
        }
      } else if (!previewFallbackActiveRef.current && isYtTrack && ytPlayerRef.current && ytReadyRef.current) {
        try {
          const t = ytPlayerRef.current.getCurrentTime();
          if (Number.isFinite(t) && t > 0.5) {
            lastKnownTimeRef.current = t;
          }
        } catch {
          // ignore
        }
      } else if (previewAudioRef.current) {
        const t = previewAudioRef.current.currentTime;
        if (Number.isFinite(t) && t > 0.5) {
          lastKnownTimeRef.current = t;
        }
      }
      if (lastKnownTimeRef.current > 1.5) {
        pendingResumeTimeRef.current = lastKnownTimeRef.current;
      }
    };

    const timers: number[] = [];
    const clearTimers = () => {
      while (timers.length > 0) {
        const tid = timers.pop();
        if (tid !== undefined) window.clearTimeout(tid);
      }
    };

    const recoverPlayback = () => {
      clearTimers();
      const savedPos = lastKnownTimeRef.current;
      const shouldResume = wasPlayingWhenHiddenRef.current || userWantsPlayingRef.current;

      if (!shouldResume) {
        wasPlayingWhenHiddenRef.current = false;
        return;
      }

      if (savedPos > 1.5) {
        pendingResumeTimeRef.current = savedPos;
      }

      const restoreOnce = () => {
        if (!wasPlayingWhenHiddenRef.current && !userWantsPlayingRef.current) return;
        if (iosEqActiveRef.current) {
          startSharedKeepaliveAudio();
          iosMusicEqPlayer.resume();
          wasPlayingWhenHiddenRef.current = false;
          return;
        }
        if (directStreamActiveRef.current) {
          const el = getSharedMusicAudioEl();
          if (!el) return;
          if (el.paused) {
            setPlaybackAudioSession();
            el.play().catch(() => {});
          } else {
            wasPlayingWhenHiddenRef.current = false;
          }
          return;
        }
        if (previewFallbackActiveRef.current || !isYtTrack) {
          const audio = previewAudioRef.current;
          if (!audio) return;
          if (savedPos > 1.5 && Math.abs(audio.currentTime - savedPos) > 2) {
            try {
              audio.currentTime = savedPos;
            } catch {
              // ignore
            }
          }
          if (audio.paused) {
            audio.play().catch(() => {});
          }
          return;
        }

        const p = ytPlayerRef.current;
        if (!p || !ytReadyRef.current) return;
        try {
          const nowPos = p.getCurrentTime();
          const state = p.getPlayerState();
          const st = window.YT?.PlayerState;
          if (savedPos > 2 && (!Number.isFinite(nowPos) || Math.abs(nowPos - savedPos) > 3)) {
            p.seekTo(savedPos, true);
            setCurrentTime(savedPos);
          }
          if (!st || state !== st.PLAYING) {
            p.playVideo();
            onSetPlayingRef.current(true);
          } else {
            wasPlayingWhenHiddenRef.current = false;
          }
        } catch {
          // ignore
        }
      };

      restoreOnce();
      timers.push(window.setTimeout(restoreOnce, 350));
      timers.push(window.setTimeout(restoreOnce, 1000));
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        clearTimers();
        snapshotPosition();
      } else {
        recoverPlayback();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', snapshotPosition);
    window.addEventListener('pageshow', recoverPlayback);
    window.addEventListener('focus', recoverPlayback);
    return () => {
      clearTimers();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', snapshotPosition);
      window.removeEventListener('pageshow', recoverPlayback);
      window.removeEventListener('focus', recoverPlayback);
    };
  }, [track?.id, isYtTrack]);

  // Media Session integration for lock-screen controls
  useEffect(() => {
    if (!track || !('mediaSession' in navigator)) return;
    const seekBy = (delta: number) => {
      const target = Math.max(0, lastKnownTimeRef.current + delta);
      lastKnownTimeRef.current = target;
      setCurrentTime(target);
      if (iosEqActiveRef.current) {
        iosMusicEqPlayer.seek(target);
      } else if (directStreamActiveRef.current) {
        const el = getSharedMusicAudioEl();
        if (el) {
          try {
            el.currentTime = target;
          } catch {
            // ignore
          }
        }
      } else if (!previewFallbackActiveRef.current && isYtTrack && ytPlayerRef.current && ytReadyRef.current) {
        try {
          ytPlayerRef.current.seekTo(target, true);
        } catch {
          // ignore
        }
      } else if (previewAudioRef.current) {
        previewAudioRef.current.currentTime = target;
      }
    };
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: 'TR+ Müzik',
        artwork: track.artwork ? [{ src: track.artwork, sizes: '512x512', type: 'image/jpeg' }] : [],
      });
      navigator.mediaSession.playbackState = shouldPlayRef.current ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => {
        userWantsPlayingRef.current = true;
        setPlaybackAudioSession();
        if (iosEqActiveRef.current) {
          startSharedKeepaliveAudio();
          iosMusicEqPlayer.resume();
        } else if (directStreamActiveRef.current) {
          const el = getSharedMusicAudioEl();
          if (el) el.play().catch(() => {});
        } else {
          startSharedKeepaliveAudio();
          if (!previewFallbackActiveRef.current && isYtTrack && ytPlayerRef.current && ytReadyRef.current) {
            try {
              ytPlayerRef.current.playVideo();
            } catch {
              // ignore
            }
          } else if (previewAudioRef.current) {
            previewAudioRef.current.play().catch(() => {});
          }
        }
        onSetPlayingRef.current(true);
        navigator.mediaSession.playbackState = 'playing';
      });
      const handlePauseAction = () => {
        userWantsPlayingRef.current = false;
        wasPlayingWhenHiddenRef.current = false;
        stopSharedKeepaliveAudio();
        if (iosEqActiveRef.current) {
          iosMusicEqPlayer.pause();
        } else if (directStreamActiveRef.current) {
          const el = getSharedMusicAudioEl();
          if (el) el.pause();
        } else if (!previewFallbackActiveRef.current && isYtTrack && ytPlayerRef.current && ytReadyRef.current) {
          try {
            ytPlayerRef.current.pauseVideo();
          } catch {
            // ignore
          }
        } else if (previewAudioRef.current) {
          previewAudioRef.current.pause();
        }
        onSetPlayingRef.current(false);
        navigator.mediaSession.playbackState = 'paused';
      };
      navigator.mediaSession.setActionHandler('pause', handlePauseAction);
      navigator.mediaSession.setActionHandler('stop', handlePauseAction);
      navigator.mediaSession.setActionHandler('previoustrack', () => onPrevRef.current());
      navigator.mediaSession.setActionHandler('nexttrack', () => onNextRef.current(false));
      navigator.mediaSession.setActionHandler('seekbackward', (details) => {
        seekBy(-(details.seekOffset || 10));
      });
      navigator.mediaSession.setActionHandler('seekforward', (details) => {
        seekBy(details.seekOffset || 10);
      });
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime !== 'number') return;
        lastKnownTimeRef.current = details.seekTime;
        if (iosEqActiveRef.current) {
          iosMusicEqPlayer.seek(details.seekTime);
        } else if (directStreamActiveRef.current) {
          const el = getSharedMusicAudioEl();
          if (el) {
            try {
              el.currentTime = details.seekTime;
            } catch {
              // ignore
            }
          }
        } else if (!previewFallbackActiveRef.current && isYtTrack && ytPlayerRef.current && ytReadyRef.current) {
          ytPlayerRef.current.seekTo(details.seekTime, true);
        } else if (previewAudioRef.current) {
          previewAudioRef.current.currentTime = details.seekTime;
        }
        setCurrentTime(details.seekTime);
      });
    } catch {
      // ignore unsupported MediaSession actions
    }
  }, [track, isYtTrack]);

  useEffect(() => {
    if (!track || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    } catch {
      // ignore
    }
  }, [track, isPlaying]);

  const handleSeekCommit = useCallback(
    (sec: number) => {
      setSeekingValue(null);
      setCurrentTime(sec);
      lastKnownTimeRef.current = sec;
      pendingResumeTimeRef.current = null;
      if (iosEqActiveRef.current) {
        iosMusicEqPlayer.seek(sec);
      } else if (directStreamActiveRef.current) {
        const el = getSharedMusicAudioEl();
        if (el) {
          try {
            el.currentTime = sec;
          } catch {
            // ignore
          }
        }
      } else if (!previewFallbackActiveRef.current && isYtTrack && ytPlayerRef.current && ytReadyRef.current) {
        try {
          ytPlayerRef.current.seekTo(sec, true);
        } catch {
          // ignore
        }
      } else if (previewAudioRef.current) {
        previewAudioRef.current.currentTime = sec;
      }
    },
    [isYtTrack]
  );

  // Lyrics fetch when drawer opens
  useEffect(() => {
    if (!track || drawer !== 'lyrics') return;
    const key = getMusicSearchKey(track.artist, track.title);
    if (lyricsForKey === key) return;
    let cancelled = false;
    setLyricsLoading(true);
    setLyricsText('');
    setSyncedLines([]);
    fetch(`/api/lyrics?q=${encodeURIComponent(`${track.artist} - ${track.title}`)}`)
      .then((res) => res.json())
      .then((json: { result?: { plainLyrics?: string; syncedLyrics?: string } | null }) => {
        if (!cancelled) {
          const synced = json.result?.syncedLyrics || '';
          const parsed = synced ? parseLrcLines(synced) : [];
          setSyncedLines(parsed);
          setLyricsText(json.result?.plainLyrics || '');
          setLyricsForKey(key);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLyricsText('');
          setSyncedLines([]);
          setLyricsForKey(key);
        }
      })
      .finally(() => {
        if (!cancelled) setLyricsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [drawer, track, lyricsForKey]);

  const activeLyricIndex = useMemo(() => {
    if (syncedLines.length === 0) return -1;
    const t = seekingValue !== null ? seekingValue : currentTime;
    let idx = -1;
    for (let i = 0; i < syncedLines.length; i++) {
      if (syncedLines[i].time <= t + 0.35) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [syncedLines, currentTime, seekingValue]);

  useEffect(() => {
    if (drawer !== 'lyrics' || activeLyricIndex < 0) return;
    if (Date.now() < lyricsUserScrollUntilRef.current) return;
    const container = lyricsBoxRef.current;
    const activeEl = activeLyricLineRef.current;
    if (!container || !activeEl) return;
    const targetTop =
      activeEl.offsetTop - container.clientHeight / 2 + activeEl.clientHeight / 2;
    try {
      container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    } catch {
      container.scrollTop = Math.max(0, targetTop);
    }
  }, [drawer, activeLyricIndex]);

  const shouldShowYtOverlay = Boolean(track && isExpanded && isYtTrack && showVideoFrame);

  useLayoutEffect(() => {
    if (!shouldShowYtOverlay) {
      setSlotRect(null);
      return;
    }
    const measure = () => {
      const el = videoSlotRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setSlotRect({
          top: Math.round(r.top),
          left: Math.round(r.left),
          width: Math.round(r.width),
          height: Math.round(r.height),
        });
      }
    };
    measure();
    const rafId = window.requestAnimationFrame(measure);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && videoSlotRef.current) {
      ro = new ResizeObserver(measure);
      ro.observe(videoSlotRef.current);
    }
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
    };
  }, [shouldShowYtOverlay, drawer, track?.id]);

  const activeLiked = track ? likedSongsSet.has(getMusicSearchKey(track.artist, track.title)) : false;
  const displayedTime = seekingValue !== null ? seekingValue : currentTime;
  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (displayedTime / duration) * 100)) : 0;
  const searchQuery = track ? encodeURIComponent(`${track.artist} - ${track.title}`) : '';

  if (!track) return null;

  return (
    <>
      {/* Hidden audio fallback for 30s previews when YouTube embed is unavailable */}
      <audio
        ref={previewAudioRef}
        playsInline
        preload="auto"
        onPlay={() => {
          if (trackRef.current?.source !== 'preview' && !previewFallbackActiveRef.current) return;
          setIsBuffering(false);
          onSetPlaying(true);
        }}
        onPause={() => {
          if (trackRef.current?.source !== 'preview' && !previewFallbackActiveRef.current) return;
          onSetPlaying(false);
        }}
        onWaiting={() => {
          if (trackRef.current?.source === 'preview' || previewFallbackActiveRef.current) {
            setIsBuffering(true);
          }
        }}
        onCanPlay={() => {
          if (trackRef.current?.source === 'preview' || previewFallbackActiveRef.current) {
            setIsBuffering(false);
          }
        }}
        onTimeUpdate={(e) => {
          if (trackRef.current?.source === 'preview' || previewFallbackActiveRef.current) {
            const t = e.currentTarget.currentTime;
            const d = e.currentTarget.duration;
            lastKnownTimeRef.current = t;
            setCurrentTime(t);
            if (
              'mediaSession' in navigator &&
              typeof navigator.mediaSession.setPositionState === 'function' &&
              Number.isFinite(d) &&
              d > 0
            ) {
              try {
                navigator.mediaSession.setPositionState({
                  duration: d,
                  position: Math.min(t, d),
                  playbackRate: 1,
                });
              } catch {
                // ignore
              }
            }
          }
        }}
        onLoadedMetadata={(e) => {
          if (
            (trackRef.current?.source === 'preview' || previewFallbackActiveRef.current) &&
            Number.isFinite(e.currentTarget.duration)
          ) {
            setDuration(e.currentTarget.duration);
          }
        }}
        onEnded={() => {
          if (trackRef.current?.source !== 'preview' && !previewFallbackActiveRef.current) return;
          if (repeat === 'one') {
            eReplay(previewAudioRef.current);
          } else {
            onNext(true);
          }
        }}
        className="hidden"
      />

      {/* Single persistent YT iframe host outside mini-bar overflow/backdrop clipping so it stays >=280x200px & NEVER reloads */}
      <div
        ref={ytHostRef}
        aria-hidden={!shouldShowYtOverlay}
        className={
          shouldShowYtOverlay
            ? 'fixed z-[76] rounded-3xl overflow-hidden bg-black shadow-2xl ring-1 ring-black/10 dark:ring-white/15 opacity-100 pointer-events-auto'
            : 'fixed right-2 bottom-[calc(4.5rem+max(0.5rem,env(safe-area-inset-bottom)))] w-[280px] h-[200px] rounded-2xl overflow-hidden opacity-[0.005] pointer-events-none z-[1]'
        }
        style={
          shouldShowYtOverlay && slotRect
            ? {
                top: `${slotRect.top}px`,
                left: `${slotRect.left}px`,
                width: `${slotRect.width}px`,
                height: `${slotRect.height}px`,
              }
            : shouldShowYtOverlay
              ? {
                  top: '76px',
                  left: '50%',
                  transform: 'translateX(-50%)',
                  width: 'min(88vw, 340px)',
                  height: '191px',
                  opacity: 0,
                  pointerEvents: 'none',
                }
              : undefined
        }
      />

      {/* Single persistent container: morphs cleanly between mini-bar and full-screen sheet */}
      <div
        role={isExpanded ? 'dialog' : 'region'}
        aria-modal={isExpanded}
        aria-label={`${track.title} müzik oynatıcı`}
        className={
          isExpanded
            ? 'fixed inset-0 z-[75] flex flex-col bg-[#f4f3ef] dark:bg-[#080a0f] text-stone-900 dark:text-stone-100'
            : 'fixed left-2.5 right-2.5 bottom-[calc(4.15rem+max(0.35rem,env(safe-area-inset-bottom)))] lg:left-[calc(16rem+1.5rem)] lg:right-6 lg:bottom-4 z-40 rounded-2xl border border-stone-200/80 dark:border-white/[0.14] bg-white/94 dark:bg-[#10141e]/94 backdrop-blur-lg shadow-[0_14px_36px_rgba(0,0,0,0.16)] dark:shadow-[0_20px_50px_rgba(0,0,0,0.82)] ring-1 ring-inset ring-white/50 dark:ring-white/[0.05] overflow-hidden'
        }
      >
        {/* Full-screen ambient tint */}
        {isExpanded && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-gradient-to-b from-rose-500/[0.14] via-rose-500/[0.04] to-transparent"
          />
        )}

        {/* Mini-player slim top progress bar */}
        {!isExpanded && (
          <div className="h-[2.5px] w-full bg-stone-200/80 dark:bg-white/10 overflow-hidden">
            <div
              className="h-full w-full bg-rose-600 origin-left transition-transform duration-200 ease-out"
              style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressPct / 100))})` }}
            />
          </div>
        )}

        {/* Expanded Top Header */}
        {isExpanded && (
          <div className="relative z-10 flex items-center justify-between px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2 shrink-0">
            <button
              type="button"
              onClick={() => onToggleExpand(false)}
              aria-label="Küçült"
              className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              <ChevronDown className="w-6 h-6" />
            </button>

            <div className="text-center min-w-0 px-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400 inline-flex items-center justify-center gap-1.5">
                {isPlaying && !isBuffering && (
                  <span className="flex items-end gap-0.5 h-2.5 shrink-0" aria-hidden="true">
                    <span className="eq-bar w-0.5 h-1.5 rounded-full bg-rose-600 dark:bg-rose-400" />
                    <span
                      className="eq-bar w-0.5 h-2.5 rounded-full bg-rose-600 dark:bg-rose-400"
                      style={{ animationDelay: '-0.3s' }}
                    />
                    <span
                      className="eq-bar w-0.5 h-1.5 rounded-full bg-rose-600 dark:bg-rose-400"
                      style={{ animationDelay: '-0.6s' }}
                    />
                  </span>
                )}
                <span>
                  {track.source === 'youtube' && !previewFallbackActive
                    ? 'Müzik Çalıyor'
                    : '30 sn Önizleme'}
                </span>
              </div>
              <div className="text-xs text-stone-500 dark:text-stone-400 truncate">
                Sıra {currentIndex + 1} / {queue.length}
              </div>
            </div>

            <div className="flex items-center gap-1">
              {isYtTrack && (
                <button
                  type="button"
                  onClick={() => {
                    if (showVideoFrame) {
                      if (ytPlayerRef.current && ytReadyRef.current) {
                        try {
                          const t = ytPlayerRef.current.getCurrentTime();
                          if (Number.isFinite(t) && t > 1) {
                            pendingResumeTimeRef.current = t;
                            lastKnownTimeRef.current = t;
                          }
                          ytPlayerRef.current.pauseVideo();
                        } catch {
                          // ignore
                        }
                      }
                      setShowVideoFrame(false);
                    } else {
                      handleSwitchToFullClip();
                    }
                  }}
                  aria-label={showVideoFrame ? 'Kapağı göster' : 'Klibi göster'}
                  className={`min-h-[38px] px-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                    showVideoFrame
                      ? 'bg-rose-600 text-white'
                      : 'bg-stone-200/70 dark:bg-white/[0.08] text-stone-700 dark:text-stone-200'
                  }`}
                >
                  <Video className="w-3.5 h-3.5" />
                  <span>{showVideoFrame ? 'Kapak' : 'Klip'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Oynatıcıyı kapat"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        )}

        {/* Compact centered YouTube mini-player slot so persistent overlay stays pixel-aligned & sleek */}
        {shouldShowYtOverlay && (
          <div className="relative z-10 px-5 pt-1 pb-1 max-w-lg w-full mx-auto shrink-0 flex flex-col items-center">
            <div
              ref={videoSlotRef}
              className="w-[min(88vw,340px)] aspect-video rounded-3xl bg-black/90 ring-1 ring-black/10 dark:ring-white/15 shadow-2xl"
            />
          </div>
        )}

        {/* Main Layout wrapper: row in mini-mode, balanced centered column in expanded mode */}
        <div
          className={
            isExpanded
              ? `relative z-10 flex-1 min-h-0 overflow-y-auto px-5 pb-[max(1.35rem,env(safe-area-inset-bottom))] flex flex-col ${
                  drawer === 'none' ? 'justify-evenly' : 'justify-between'
                } max-w-lg w-full mx-auto gap-4`
              : 'flex items-center gap-2.5 px-2.5 py-2'
          }
        >
          {/* Artwork Frame (shown in mini-bar and expanded Kapak/Preview mode) */}
          {!shouldShowYtOverlay && (
            <div className={isExpanded ? 'relative mx-auto mt-1 shrink-0 flex items-center justify-center' : 'relative shrink-0'}>
              <div
                onClick={() => {
                  if (!isExpanded) onToggleExpand(true);
                }}
                className={
                  isExpanded
                    ? `relative z-10 overflow-hidden rounded-[28px] shadow-[0_24px_54px_rgba(0,0,0,0.28)] ring-1 ring-black/10 dark:ring-white/15 bg-black w-[min(68vw,278px)] aspect-square transition-transform duration-300 ${
                        isPlaying ? 'scale-100' : 'scale-[0.95] opacity-90'
                      }`
                    : 'relative w-12 h-12 rounded-xl overflow-hidden shrink-0 ring-1 ring-black/10 dark:ring-white/15 bg-black cursor-pointer'
                }
              >
                <div className="relative z-10 w-full h-full">
                  {track.artwork ? (
                    <img
                      src={track.artwork}
                      alt={track.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full bg-rose-600/20 text-rose-600 flex items-center justify-center">
                      <Music2 className={isExpanded ? 'w-14 h-14' : 'w-5 h-5'} />
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Mini-bar track meta */}
          {!isExpanded && (
            <button
              type="button"
              onClick={() => onToggleExpand(true)}
              className="min-w-0 flex-1 text-left cursor-pointer"
            >
              <div className="text-[13.5px] font-bold tracking-tight truncate">{track.title}</div>
              <div className="text-[11.5px] text-stone-500 dark:text-stone-400 truncate">
                {track.artist}
              </div>
            </button>
          )}

          {/* Mini-bar quick controls */}
          {!isExpanded && (
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (!isPlaying) {
                    if (iosEqActiveRef.current || useIosEqEngine) {
                      iosMusicEqPlayer.unlockFromGesture();
                      startSharedKeepaliveAudio();
                    } else if (directStreamActiveRef.current) {
                      const el = getSharedMusicAudioEl();
                      if (el && el.paused) {
                        switchingNativeSrcRef.current = false;
                        setPlaybackAudioSession();
                        el.play().catch(() => {});
                      }
                    } else {
                      startSharedKeepaliveAudio();
                      if (ytPlayerRef.current && ytReadyRef.current) {
                        try {
                          if (!mutedRef.current) ytPlayerRef.current.unMute();
                          ytPlayerRef.current.playVideo();
                        } catch {
                          // ignore
                        }
                      }
                    }
                  }
                  onTogglePlay();
                }}
                aria-label={isPlaying ? 'Duraklat' : 'Çal'}
                className="min-w-[40px] min-h-[40px] rounded-full bg-rose-600 text-white flex items-center justify-center cursor-pointer active:scale-95 transition"
              >
                {isBuffering ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="w-4 h-4 fill-current" />
                ) : (
                  <Play className="w-4 h-4 fill-current ml-0.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onNext(false)}
                aria-label="Sonraki şarkı"
                className="min-w-[36px] min-h-[40px] rounded-xl flex items-center justify-center text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10 cursor-pointer"
              >
                <SkipForward className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Kapat"
                className="min-w-[32px] min-h-[40px] rounded-xl flex items-center justify-center text-stone-400 hover:text-stone-700 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Expanded Body Controls */}
          {isExpanded && (
            <div className="space-y-4">
              {ytError && (
                <div className="rounded-2xl bg-stone-200/70 dark:bg-white/[0.07] border border-stone-300/70 dark:border-white/10 px-3.5 py-2.5 text-xs text-stone-700 dark:text-stone-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="flex-1 min-w-[160px] font-medium">{ytError}</span>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {isYtTrack && !showVideoFrame && (
                      <button
                        type="button"
                        onClick={handleSwitchToFullClip}
                        className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold cursor-pointer"
                      >
                        Tam sürümü aç
                      </button>
                    )}
                    {track.previewUrl && !previewFallbackActive && (
                      <button
                        type="button"
                        onClick={handleManualPlayPreview}
                        className="px-2.5 py-1 rounded-lg bg-stone-300/70 dark:bg-white/10 font-bold cursor-pointer"
                      >
                        30 sn önizleme
                      </button>
                    )}
                    {track.source === 'youtube' && showVideoFrame && (
                      <button
                        type="button"
                        onClick={() => void handleManualTryAlternate()}
                        className="px-2.5 py-1 rounded-lg bg-stone-300/70 dark:bg-white/10 font-bold cursor-pointer"
                      >
                        Alternatif dene
                      </button>
                    )}
                    {track.ytId && (
                      <a
                        href={`https://www.youtube.com/watch?v=${encodeURIComponent(track.ytId)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-bold underline px-1"
                      >
                        YouTube
                      </a>
                    )}
                  </div>
                </div>
              )}

              {/* Title + quick Like & Add to Playlist */}
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight truncate">
                    {track.title}
                  </h3>
                  <p className="text-sm text-stone-500 dark:text-stone-400 truncate mt-0.5">
                    {track.artist}
                  </p>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenPlaylistPicker(track)}
                    aria-label="Çalma listesine ekle"
                    className="min-w-[42px] min-h-[42px] rounded-full bg-stone-200/75 dark:bg-white/[0.08] flex items-center justify-center text-stone-700 dark:text-stone-200 hover:bg-stone-300/70 dark:hover:bg-white/15 cursor-pointer"
                  >
                    <ListPlus className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleLike(track)}
                    aria-label={activeLiked ? 'Beğenmekten vazgeç' : 'Şarkıyı beğen'}
                    className={`min-w-[42px] min-h-[42px] rounded-full bg-stone-200/75 dark:bg-white/[0.08] flex items-center justify-center cursor-pointer transition ${
                      activeLiked ? 'text-rose-600 dark:text-rose-400' : 'text-stone-700 dark:text-stone-200'
                    }`}
                  >
                    <Heart className={`w-5 h-5 ${activeLiked ? 'fill-current' : ''}`} />
                  </button>
                </div>
              </div>

              {/* Interactive Seek Bar */}
              <div className="space-y-1">
                <input
                  type="range"
                  min={0}
                  max={duration > 0 ? duration : 100}
                  step={0.5}
                  value={Math.min(displayedTime, duration > 0 ? duration : 100)}
                  onChange={(e) => setSeekingValue(Number(e.target.value))}
                  onMouseUp={(e) => handleSeekCommit(Number((e.target as HTMLInputElement).value))}
                  onTouchEnd={(e) => handleSeekCommit(Number((e.target as HTMLInputElement).value))}
                  aria-label="Şarkıda ilerle"
                  className="w-full h-1.5 accent-rose-600 cursor-pointer"
                />
                <div className="flex items-center justify-between text-[11px] font-semibold text-stone-500 dark:text-stone-400 tabular-nums">
                  <span>{formatTrackTime(displayedTime)}</span>
                  <span>{duration > 0 ? formatTrackTime(duration) : track.duration || '0:00'}</span>
                </div>
              </div>

              {/* Transport Controls */}
              <div className="flex items-center justify-between px-1">
                <button
                  type="button"
                  onClick={onToggleShuffle}
                  aria-label="Karışık çal"
                  className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center cursor-pointer transition ${
                    shuffle
                      ? 'text-rose-600 dark:text-rose-400 bg-rose-500/12'
                      : 'text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white'
                  }`}
                >
                  <Shuffle className="w-5 h-5" />
                </button>

                <button
                  type="button"
                  onClick={onPrev}
                  aria-label="Önceki şarkı"
                  className="min-w-[52px] min-h-[52px] rounded-full flex items-center justify-center text-stone-900 dark:text-white hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer active:scale-95 transition"
                >
                  <SkipBack className="w-7 h-7 fill-current" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (!isPlaying) {
                      if (iosEqActiveRef.current || useIosEqEngine) {
                        iosMusicEqPlayer.unlockFromGesture();
                        startSharedKeepaliveAudio();
                      } else if (directStreamActiveRef.current) {
                        const el = getSharedMusicAudioEl();
                        if (el && el.paused) {
                          switchingNativeSrcRef.current = false;
                          setPlaybackAudioSession();
                          el.play().catch(() => {});
                        }
                      } else {
                        startSharedKeepaliveAudio();
                        if (ytPlayerRef.current && ytReadyRef.current) {
                          try {
                            if (!mutedRef.current) ytPlayerRef.current.unMute();
                            ytPlayerRef.current.playVideo();
                          } catch {
                            // ignore
                          }
                        }
                      }
                    }
                    onTogglePlay();
                  }}
                  aria-label={isPlaying ? 'Duraklat' : 'Çal'}
                  className="w-[68px] h-[68px] rounded-full bg-rose-600 hover:bg-rose-500 text-white shadow-xl shadow-rose-600/30 flex items-center justify-center cursor-pointer active:scale-95 transition"
                >
                  {isBuffering ? (
                    <Loader2 className="w-7 h-7 animate-spin" />
                  ) : isPlaying ? (
                    <Pause className="w-8 h-8 fill-current" />
                  ) : (
                    <Play className="w-8 h-8 fill-current ml-1" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => onNext(false)}
                  aria-label="Sonraki şarkı"
                  className="min-w-[52px] min-h-[52px] rounded-full flex items-center justify-center text-stone-900 dark:text-white hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer active:scale-95 transition"
                >
                  <SkipForward className="w-7 h-7 fill-current" />
                </button>

                <button
                  type="button"
                  onClick={onCycleRepeat}
                  aria-label="Tekrarlama modu"
                  className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center cursor-pointer transition ${
                    repeat !== 'off'
                      ? 'text-rose-600 dark:text-rose-400 bg-rose-500/12'
                      : 'text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white'
                  }`}
                >
                  {repeat === 'one' ? <Repeat1 className="w-5 h-5" /> : <Repeat className="w-5 h-5" />}
                </button>
              </div>

              {/* Drawer Toggles: Lyrics, Queue, Equalizer, Mute */}
              <div className="flex flex-wrap items-center justify-center gap-1.5 rounded-2xl bg-stone-200/55 dark:bg-white/[0.05] border border-stone-200/70 dark:border-white/[0.07] p-1.5">
                <button
                  type="button"
                  onClick={() => setDrawer((d) => (d === 'lyrics' ? 'none' : 'lyrics'))}
                  className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                    drawer === 'lyrics'
                      ? 'bg-rose-600 text-white shadow-xs'
                      : 'text-stone-700 dark:text-stone-200 hover:bg-white/70 dark:hover:bg-white/[0.08]'
                  }`}
                >
                  <AlignLeft className="w-4 h-4" />
                  <span>Sözler</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDrawer((d) => (d === 'queue' ? 'none' : 'queue'))}
                  className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                    drawer === 'queue'
                      ? 'bg-rose-600 text-white shadow-xs'
                      : 'text-stone-700 dark:text-stone-200 hover:bg-white/70 dark:hover:bg-white/[0.08]'
                  }`}
                >
                  <ListMusic className="w-4 h-4" />
                  <span>Sıra ({queue.length})</span>
                </button>
                {onOpenEqualizer && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isAppleMobile) {
                        iosMusicEqPlayer.unlockFromGesture();
                        startSharedKeepaliveAudio();
                      } else if (Array.isArray(eqGains)) {
                        applyMusicEqualizer(eqGains, hasActiveEq);
                        resumeMusicEqualizer();
                      }
                      onOpenEqualizer();
                    }}
                    aria-label="Ses ekolayzırı"
                    className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                      hasActiveEq
                        ? 'bg-rose-600 text-white shadow-xs'
                        : 'text-stone-700 dark:text-stone-200 hover:bg-white/70 dark:hover:bg-white/[0.08]'
                    }`}
                  >
                    <Sliders className="w-4 h-4" />
                    <span>Ekolayzır</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  aria-label={muted ? 'Sesi aç' : 'Sesi kapat'}
                  className={`min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
                    muted
                      ? 'bg-rose-600 text-white shadow-xs'
                      : 'text-stone-700 dark:text-stone-200 hover:bg-white/70 dark:hover:bg-white/[0.08]'
                  }`}
                >
                  {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
              </div>

              {/* Lyrics Drawer */}
              {drawer === 'lyrics' && (
                <div
                  ref={lyricsBoxRef}
                  onTouchStart={() => {
                    lyricsUserScrollUntilRef.current = Date.now() + 4000;
                  }}
                  onWheel={() => {
                    lyricsUserScrollUntilRef.current = Date.now() + 4000;
                  }}
                  className="relative rounded-2xl border border-stone-200/90 dark:border-white/[0.09] bg-white/85 dark:bg-[#10141e] p-4 space-y-3 max-h-64 overflow-y-auto animate-slide-up"
                >
                  {lyricsLoading ? (
                    <p className="text-xs text-stone-500 dark:text-stone-400">
                      Şarkı sözleri yükleniyor…
                    </p>
                  ) : syncedLines.length > 0 ? (
                    <div className="space-y-1">
                      <p className="text-[11px] font-semibold text-stone-400 dark:text-stone-500 pb-1">
                        Satıra dokunarak o ana atlayabilirsin
                      </p>
                      {syncedLines.map((line, i) => {
                        const isActive = i === activeLyricIndex;
                        const isPast = activeLyricIndex >= 0 && i < activeLyricIndex;
                        return (
                          <button
                            key={`${line.time}-${i}`}
                            ref={isActive ? activeLyricLineRef : null}
                            type="button"
                            onClick={() => {
                              lyricsUserScrollUntilRef.current = 0;
                              handleSeekCommit(line.time);
                            }}
                            className={`w-full text-left px-2.5 py-1.5 rounded-xl flex items-baseline justify-between gap-3 cursor-pointer transition-colors ${
                              isActive
                                ? 'bg-rose-600/12 text-rose-600 dark:text-rose-400 font-extrabold text-[15px]'
                                : isPast
                                ? 'text-stone-400 dark:text-stone-500 text-[13px] font-medium hover:bg-stone-100 dark:hover:bg-white/[0.04]'
                                : 'text-stone-700 dark:text-stone-300 text-[13px] font-semibold hover:bg-stone-100 dark:hover:bg-white/[0.04]'
                            }`}
                          >
                            <span className="leading-snug">{line.text}</span>
                            <span className="text-[10px] font-mono-num tabular-nums opacity-60 shrink-0">
                              {formatTrackTime(line.time)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : lyricsText ? (
                    <pre className="text-[13px] leading-relaxed whitespace-pre-wrap font-sans text-stone-800 dark:text-stone-200">
                      {lyricsText}
                    </pre>
                  ) : (
                    <p className="text-xs text-stone-500 dark:text-stone-400">
                      Bu şarkı için söz bulunamadı.
                    </p>
                  )}
                  <div className="flex items-center gap-2 pt-2 border-t border-stone-200/70 dark:border-white/10">
                    <a
                      href={`https://www.youtube.com/results?search_query=${searchQuery}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[32px] px-3 rounded-lg border border-stone-200 dark:border-white/10 text-xs font-semibold flex items-center gap-1"
                    >
                      <span>YouTube</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    <a
                      href={`https://open.spotify.com/search/${searchQuery}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[32px] px-3 rounded-lg border border-stone-200 dark:border-white/10 text-xs font-semibold flex items-center gap-1"
                    >
                      <span>Spotify</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              )}

              {/* Queue Drawer */}
              {drawer === 'queue' && (
                <div className="rounded-2xl border border-stone-200/90 dark:border-white/[0.09] bg-white/85 dark:bg-[#10141e] p-3 space-y-2 max-h-60 overflow-y-auto animate-slide-up">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs font-bold text-stone-500 dark:text-stone-400">
                      Çalma Sırası
                    </span>
                    {queue.length > 1 && (
                      <button
                        type="button"
                        onClick={onClearQueue}
                        className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 cursor-pointer"
                      >
                        Sırayı temizle
                      </button>
                    )}
                  </div>
                  <div className="divide-y divide-stone-100 dark:divide-white/[0.06]">
                    {queue.map((qItem, idx) => {
                      const isCur = idx === currentIndex;
                      return (
                        <div
                          key={`${qItem.id}-${idx}`}
                          className={`flex items-center gap-2.5 py-2 px-1.5 rounded-xl ${
                            isCur ? 'bg-rose-500/10' : ''
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onJumpToIndex(idx)}
                            className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            {qItem.artwork ? (
                              <img
                                src={qItem.artwork}
                                alt={qItem.title}
                                referrerPolicy="no-referrer"
                                className="w-9 h-9 rounded-lg object-cover shrink-0"
                              />
                            ) : (
                              <div className="w-9 h-9 rounded-lg bg-rose-500/15 text-rose-500 flex items-center justify-center shrink-0">
                                <Music2 className="w-4 h-4" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div
                                className={`text-xs font-bold truncate ${
                                  isCur ? 'text-rose-600 dark:text-rose-400' : ''
                                }`}
                              >
                                {qItem.title}
                              </div>
                              <div className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                                {qItem.artist}
                              </div>
                            </div>
                          </button>
                          {queue.length > 1 && (
                            <button
                              type="button"
                              onClick={() => onRemoveFromQueue(idx)}
                              aria-label="Sıradan çıkar"
                              className="min-w-[32px] min-h-[32px] rounded-lg text-stone-400 hover:text-rose-600 flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
};

function eReplay(el: HTMLAudioElement | null) {
  if (!el) return;
  el.currentTime = 0;
  el.play().catch(() => {});
}

/* ---------------- In-app Playlist Picker Sheet ---------------- */
interface PlaylistPickerSheetProps {
  track: MusicTrack | null;
  playlists: MusicPlaylist[];
  onClose: () => void;
  onToggleTrackInPlaylist: (playlistId: string, track: MusicTrack) => void;
  onCreatePlaylistWithTrack: (name: string, track: MusicTrack) => void;
}

export const PlaylistPickerSheet: React.FC<PlaylistPickerSheetProps> = ({
  track,
  playlists,
  onClose,
  onToggleTrackInPlaylist,
  onCreatePlaylistWithTrack,
}) => {
  const [newName, setNewName] = useState('');
  useScrollLock(Boolean(track));

  if (!track) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newName.trim();
    if (!clean) return;
    onCreatePlaylistWithTrack(clean, track);
    setNewName('');
  };

  return (
    <div
      className="fixed inset-0 z-[85] bg-black/65 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Çalma listesine ekle"
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#10141e] border border-stone-200 dark:border-white/10 shadow-2xl p-5 pt-3 sm:pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden w-10 h-1 rounded-full bg-stone-300 dark:bg-white/20 mx-auto" aria-hidden="true" />
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-extrabold">Çalma listesine ekle</h3>
            <p className="text-xs text-stone-500 dark:text-stone-400 truncate mt-0.5">
              {track.artist} · {track.title}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="min-w-[38px] min-h-[38px] rounded-full hover:bg-stone-100 dark:hover:bg-white/10 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Yeni liste adı…"
            maxLength={40}
            className="flex-1 min-h-[42px] px-3.5 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-white/[0.05] text-sm outline-none focus:border-rose-500"
          />
          <button
            type="submit"
            disabled={!newName.trim()}
            className="min-h-[42px] px-3.5 rounded-xl bg-rose-600 text-white text-xs font-bold flex items-center gap-1 disabled:opacity-40 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Oluştur</span>
          </button>
        </form>

        <div className="max-h-60 overflow-y-auto divide-y divide-stone-100 dark:divide-white/[0.06]">
          {playlists.length === 0 ? (
            <p className="py-5 text-center text-xs text-stone-500 dark:text-stone-400">
              Henüz çalma listen yok. Yukarıdan hemen oluşturabilirsin.
            </p>
          ) : (
            playlists.map((pl) => {
              const hasTrack = pl.tracks.some((t) => t.id === track.id || (t.ytId && t.ytId === track.ytId));
              return (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => onToggleTrackInPlaylist(pl.id, track)}
                  className="w-full py-3 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-stone-50 dark:hover:bg-white/[0.03] px-1 rounded-xl"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-bold truncate">{pl.name}</div>
                    <div className="text-xs text-stone-500 dark:text-stone-400">
                      {pl.tracks.length} şarkı
                    </div>
                  </div>
                  <span
                    className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition ${
                      hasTrack
                        ? 'bg-rose-600 text-white'
                        : 'border border-stone-300 dark:border-white/20 text-transparent'
                    }`}
                  >
                    <Check className="w-4 h-4" />
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
