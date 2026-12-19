import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  Gauge,
  Heart,
  ListPlus,
  ListVideo,
  Maximize2,
  Music2,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Share2,
  ShieldAlert,
  SkipForward,
  Sun,
  Trash2,
  Users,
  X,
  Youtube,
} from 'lucide-react';
import type { YouTubeChannelItem, YouTubeVideo, YouTubeVideoDetails } from '../types/radio';
import {
  fetchYtWatchCached,
  formatTrackTime,
  getCachedYtWatch,
  loadYouTubeIframeApi,
  parseVideoChapters,
  warmYtWatch,
  type YTPlayerInstance,
} from '../utils/music';
import {
  isAppleTouchDevice,
  isWakeLockSupported,
  releaseScreenWakeLock,
  requestScreenWakeLock,
  setPlaybackAudioSession,
  startSharedKeepaliveAudio,
  stopSharedKeepaliveAudio,
} from '../utils/backgroundAudio';
import { getStationColor, getStationMonogram } from '../utils/turkish';
import { useScrollLock } from '../utils/scrollLock';

interface YouTubePlayerProps {
  video: YouTubeVideo | null;
  queue?: YouTubeVideo[];
  isFavorite: boolean;
  isWatchLater?: boolean;
  isSubscribed?: boolean;
  isMinimized?: boolean;
  onClose: () => void;
  onMinimize?: () => void;
  onExpand?: () => void;
  onSelectVideo: (video: YouTubeVideo) => void;
  onOpenChannel?: (target: string, titleHint?: string, avatarHint?: string) => void;
  onPrev: () => void;
  onNext: (relatedFallback?: YouTubeVideo) => void;
  onToggleFavorite: () => void;
  onToggleWatchLater?: (video: YouTubeVideo) => void;
  onToggleSubscribe?: (channel: YouTubeChannelItem) => void;
  onEnqueueVideo?: (video: YouTubeVideo) => void;
  onRemoveFromQueue?: (videoId: string) => void;
  onClearQueue?: () => void;
  onListenInMusic?: (video: YouTubeVideo) => void;
  onShare: (video: YouTubeVideo) => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2] as const;

export const YouTubePlayer: React.FC<YouTubePlayerProps> = ({
  video,
  queue = [],
  isFavorite,
  isWatchLater = false,
  isSubscribed = false,
  isMinimized = false,
  onClose,
  onMinimize,
  onExpand,
  onSelectVideo,
  onOpenChannel,
  onPrev,
  onNext,
  onToggleFavorite,
  onToggleWatchLater,
  onToggleSubscribe,
  onEnqueueVideo,
  onRemoveFromQueue,
  onClearQueue,
  onListenInMusic,
  onShare,
}) => {
  const [details, setDetails] = useState<YouTubeVideoDetails | null>(null);
  const [related, setRelated] = useState<YouTubeVideo[]>([]);
  const [loadingWatch, setLoadingWatch] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);
  const [useNoCookie, setUseNoCookie] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [autoplayNext, setAutoplayNext] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('radyo_yt_autoplay');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [keepScreenAwake, setKeepScreenAwake] = useState<boolean>(true);
  const [sideTab, setSideTab] = useState<'related' | 'queue'>('related');

  const isAppleMobile = useMemo(() => isAppleTouchDevice(), []);
  const wakeSupported = useMemo(() => isWakeLockSupported(), []);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const ytReadyRef = useRef(false);
  const userWantsPlayingRef = useRef(true);
  const wasPlayingWhenHiddenRef = useRef(false);
  const videoStartedOnceRef = useRef(false);
  const lastKnownTimeRef = useRef(0);
  const lastKnownDurationRef = useRef(0);
  const pendingResumeTimeRef = useRef<number | null>(null);
  const playbackRateRef = useRef(playbackRate);
  playbackRateRef.current = playbackRate;
  const autoplayNextRef = useRef(autoplayNext);
  autoplayNextRef.current = autoplayNext;
  const relatedRef = useRef<YouTubeVideo[]>(related);
  relatedRef.current = related;
  const onNextRef = useRef(onNext);
  onNextRef.current = onNext;
  const onPrevRef = useRef(onPrev);
  onPrevRef.current = onPrev;

  useScrollLock(Boolean(video) && !isMinimized);

  useEffect(() => {
    setIframeLoaded(false);
  }, [video?.id, useNoCookie, reloadNonce]);

  useEffect(() => {
    try {
      localStorage.setItem('radyo_yt_autoplay', autoplayNext ? '1' : '0');
    } catch {
      // ignore
    }
  }, [autoplayNext]);

  // Reset per-video state & fetch watch metadata + related list
  useEffect(() => {
    if (!video) {
      stopSharedKeepaliveAudio();
      void releaseScreenWakeLock();
      return;
    }
    let cancelled = false;
    setDescExpanded(false);
    setUseNoCookie(false);
    setReloadNonce(0);
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(true);
    userWantsPlayingRef.current = true;
    wasPlayingWhenHiddenRef.current = false;
    videoStartedOnceRef.current = false;
    lastKnownTimeRef.current = 0;
    lastKnownDurationRef.current = 0;
    pendingResumeTimeRef.current = null;
    startSharedKeepaliveAudio();

    const cached = getCachedYtWatch(video.id);
    if (cached) {
      setDetails(cached.video || null);
      setRelated(Array.isArray(cached.related) ? cached.related : []);
      setLoadingWatch(false);
      return;
    }

    setDetails(null);
    setRelated([]);
    setLoadingWatch(true);

    fetchYtWatchCached(video.id)
      .then((data) => {
        if (cancelled || !data) return;
        if (data.video) setDetails(data.video);
        if (Array.isArray(data.related)) setRelated(data.related);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingWatch(false);
      });

    return () => {
      cancelled = true;
    };
  }, [video?.id]);

  // Manage Screen Wake Lock while watching video
  useEffect(() => {
    if (!video || !isPlaying || !keepScreenAwake) {
      void releaseScreenWakeLock();
      return;
    }
    void requestScreenWakeLock();
    return () => {
      void releaseScreenWakeLock();
    };
  }, [Boolean(video), isPlaying, keepScreenAwake]);

  // Keep OS audioSession + silent keepalive synced while video plays
  useEffect(() => {
    if (!video || !isPlaying) {
      stopSharedKeepaliveAudio();
      return;
    }
    startSharedKeepaliveAudio();
    return () => {
      stopSharedKeepaliveAudio();
    };
  }, [Boolean(video), isPlaying]);

  // Attach official YouTube IFrame API controller when iframe mounts
  useEffect(() => {
    if (!video) return;
    let cancelled = false;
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
    };

    const attach = async () => {
      const iframe = iframeRef.current;
      if (!iframe) return;
      try {
        const YT = await loadYouTubeIframeApi();
        if (cancelled || !iframeRef.current || iframeRef.current !== iframe) return;
        destroyPlayer();
        ytPlayerRef.current = new YT.Player(iframe, {
          events: {
            onReady: (ev) => {
              if (cancelled) return;
              ytReadyRef.current = true;
              try {
                if (playbackRateRef.current !== 1) {
                  ev.target.setPlaybackRate?.(playbackRateRef.current);
                }
                const resumeAt =
                  pendingResumeTimeRef.current ??
                  (lastKnownTimeRef.current > 2 ? lastKnownTimeRef.current : 0);
                if (resumeAt > 1.5) {
                  ev.target.seekTo(resumeAt, true);
                  setCurrentTime(resumeAt);
                  pendingResumeTimeRef.current = null;
                }
                if (userWantsPlayingRef.current || wasPlayingWhenHiddenRef.current) {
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
              if (ev.data === st.PLAYING) {
                videoStartedOnceRef.current = true;
                userWantsPlayingRef.current = true;
                wasPlayingWhenHiddenRef.current = false;
                setIsPlaying(true);
                setPlaybackAudioSession();
                startSharedKeepaliveAudio();
                try {
                  ev.target.unMute();
                  const nowPos = ev.target.getCurrentTime();
                  const resumeAt = pendingResumeTimeRef.current;
                  if (resumeAt !== null && resumeAt > 2 && Number.isFinite(nowPos) && nowPos < 2) {
                    ev.target.seekTo(resumeAt, true);
                    setCurrentTime(resumeAt);
                    lastKnownTimeRef.current = resumeAt;
                    pendingResumeTimeRef.current = null;
                  } else if (Number.isFinite(nowPos) && nowPos >= 0) {
                    lastKnownTimeRef.current = nowPos;
                    setCurrentTime(nowPos);
                    if (resumeAt !== null && Math.abs(nowPos - resumeAt) < 4) {
                      pendingResumeTimeRef.current = null;
                    }
                  }
                  const d = ev.target.getDuration();
                  if (Number.isFinite(d) && d > 0) {
                    lastKnownDurationRef.current = d;
                    setDuration(d);
                  }
                  if (playbackRateRef.current !== 1) {
                    ev.target.setPlaybackRate?.(playbackRateRef.current);
                  }
                } catch {
                  // ignore
                }
                if ('mediaSession' in navigator) {
                  navigator.mediaSession.playbackState = 'playing';
                }
              } else if (ev.data === st.CUED || ev.data === st.UNSTARTED) {
                if (userWantsPlayingRef.current || wasPlayingWhenHiddenRef.current) {
                  try {
                    const resumeAt = pendingResumeTimeRef.current ?? lastKnownTimeRef.current;
                    if (resumeAt > 1.5) ev.target.seekTo(resumeAt, true);
                    ev.target.playVideo();
                  } catch {
                    // ignore
                  }
                }
              } else if (ev.data === st.PAUSED) {
                if (document.hidden || wasPlayingWhenHiddenRef.current) {
                  try {
                    const t = ev.target.getCurrentTime();
                    if (Number.isFinite(t) && t > 1) lastKnownTimeRef.current = t;
                  } catch {
                    // ignore
                  }
                  return;
                }
                // Before playback has actually started once, retry play unmuted without dropping user intent
                if (!videoStartedOnceRef.current && userWantsPlayingRef.current) {
                  try {
                    ev.target.unMute();
                    ev.target.playVideo();
                  } catch {
                    // ignore
                  }
                  return;
                }
                userWantsPlayingRef.current = false;
                setIsPlaying(false);
                stopSharedKeepaliveAudio();
                if ('mediaSession' in navigator) {
                  navigator.mediaSession.playbackState = 'paused';
                }
              } else if (ev.data === st.ENDED) {
                pendingResumeTimeRef.current = null;
                lastKnownTimeRef.current = 0;
                if (autoplayNextRef.current) {
                  onNextRef.current(relatedRef.current[0]);
                } else {
                  userWantsPlayingRef.current = false;
                  setIsPlaying(false);
                  stopSharedKeepaliveAudio();
                }
              }
            },
          },
        });
      } catch {
        // Iframe still works natively without JS API
      }
    };

    void attach();
    return () => {
      cancelled = true;
      destroyPlayer();
    };
  }, [video?.id, useNoCookie, reloadNonce]);

  // Unmuted autoplay retry watchdog so video starts immediately with sound on
  useEffect(() => {
    if (!video) return;
    const t1 = window.setTimeout(() => {
      if (document.hidden || !userWantsPlayingRef.current || videoStartedOnceRef.current) return;
      const p = ytPlayerRef.current;
      const st = window.YT?.PlayerState;
      if (!p || !ytReadyRef.current) return;
      try {
        const state = p.getPlayerState();
        if (!st || (state !== st.PLAYING && state !== st.BUFFERING)) {
          p.unMute();
          p.playVideo();
        }
      } catch {
        // ignore
      }
    }, 450);

    const t2 = window.setTimeout(() => {
      if (document.hidden || !userWantsPlayingRef.current || videoStartedOnceRef.current) return;
      const p = ytPlayerRef.current;
      const st = window.YT?.PlayerState;
      if (!p || !ytReadyRef.current) return;
      try {
        const state = p.getPlayerState();
        if (!st || (state !== st.PLAYING && state !== st.BUFFERING)) {
          p.unMute();
          p.playVideo();
        }
      } catch {
        // ignore
      }
    }, 1050);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [video?.id, useNoCookie, reloadNonce]);

  // Poll YouTube progress & sync MediaSession position state
  useEffect(() => {
    if (!video) return;
    const id = window.setInterval(() => {
      const p = ytPlayerRef.current;
      if (!p || !ytReadyRef.current) return;
      try {
        const t = p.getCurrentTime();
        const d = p.getDuration();
        if (Number.isFinite(t) && t >= 0) {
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
              playbackRate: playbackRateRef.current || 1,
            });
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [video?.id]);

  // Recover seamlessly after screen lock / unlock & reacquire wake lock
  useEffect(() => {
    if (!video) return;

    const snapshotPosition = () => {
      if (userWantsPlayingRef.current) {
        wasPlayingWhenHiddenRef.current = true;
      }
      const p = ytPlayerRef.current;
      if (p && ytReadyRef.current) {
        try {
          const t = p.getCurrentTime();
          if (Number.isFinite(t) && t > 0.5) {
            lastKnownTimeRef.current = t;
          }
        } catch {
          // ignore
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
      const shouldResume = wasPlayingWhenHiddenRef.current || userWantsPlayingRef.current;
      if (!shouldResume) {
        wasPlayingWhenHiddenRef.current = false;
        return;
      }
      const savedPos = lastKnownTimeRef.current;
      if (savedPos > 1.5) pendingResumeTimeRef.current = savedPos;

      const restoreOnce = () => {
        if (!wasPlayingWhenHiddenRef.current && !userWantsPlayingRef.current) return;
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
            setPlaybackAudioSession();
            startSharedKeepaliveAudio();
            p.playVideo();
            setIsPlaying(true);
          } else {
            wasPlayingWhenHiddenRef.current = false;
          }
        } catch {
          // ignore
        }
      };

      if (keepScreenAwake) void requestScreenWakeLock();
      restoreOnce();
      timers.push(window.setTimeout(restoreOnce, 320));
      timers.push(window.setTimeout(restoreOnce, 950));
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
  }, [video?.id, keepScreenAwake]);

  const activeTitle = details?.title || video?.title || '';
  const activeChannel = details?.channel || video?.channel || '';
  const activeChannelId = details?.channelId || video?.channelId;
  const activeAvatar = details?.channelAvatar || video?.channelAvatar;
  const activeViews = details?.views || video?.views;
  const activePublished = details?.published || video?.published;
  const activeSubs = details?.subscribers;
  const activeDesc = details?.description;

  const chapters = useMemo(() => parseVideoChapters(activeDesc), [activeDesc]);

  // Register full MediaSession metadata & lock-screen controls for YouTube
  useEffect(() => {
    if (!video || !('mediaSession' in navigator)) return;
    const seekBy = (delta: number) => {
      const target = Math.max(0, lastKnownTimeRef.current + delta);
      lastKnownTimeRef.current = target;
      setCurrentTime(target);
      if (ytPlayerRef.current && ytReadyRef.current) {
        try {
          ytPlayerRef.current.seekTo(target, true);
        } catch {
          // ignore
        }
      }
    };
    try {
      const thumb = video.thumbnail || `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`;
      navigator.mediaSession.metadata = new MediaMetadata({
        title: activeTitle || video.title,
        artist: activeChannel || video.channel || 'YouTube',
        album: 'TR+ YouTube',
        artwork: thumb ? [{ src: thumb, sizes: '480x360', type: 'image/jpeg' }] : [],
      });
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => {
        userWantsPlayingRef.current = true;
        setPlaybackAudioSession();
        startSharedKeepaliveAudio();
        if (ytPlayerRef.current && ytReadyRef.current) {
          try {
            ytPlayerRef.current.playVideo();
          } catch {
            // ignore
          }
        }
        setIsPlaying(true);
        navigator.mediaSession.playbackState = 'playing';
      });
      const handlePause = () => {
        userWantsPlayingRef.current = false;
        wasPlayingWhenHiddenRef.current = false;
        stopSharedKeepaliveAudio();
        if (ytPlayerRef.current && ytReadyRef.current) {
          try {
            ytPlayerRef.current.pauseVideo();
          } catch {
            // ignore
          }
        }
        setIsPlaying(false);
        navigator.mediaSession.playbackState = 'paused';
      };
      navigator.mediaSession.setActionHandler('pause', handlePause);
      navigator.mediaSession.setActionHandler('stop', handlePause);
      navigator.mediaSession.setActionHandler('previoustrack', () => onPrevRef.current());
      navigator.mediaSession.setActionHandler('nexttrack', () =>
        onNextRef.current(relatedRef.current[0])
      );
      navigator.mediaSession.setActionHandler('seekbackward', (d) => seekBy(-(d.seekOffset || 10)));
      navigator.mediaSession.setActionHandler('seekforward', (d) => seekBy(d.seekOffset || 10));
      navigator.mediaSession.setActionHandler('seekto', (d) => {
        if (typeof d.seekTime !== 'number') return;
        lastKnownTimeRef.current = d.seekTime;
        setCurrentTime(d.seekTime);
        if (ytPlayerRef.current && ytReadyRef.current) {
          try {
            ytPlayerRef.current.seekTo(d.seekTime, true);
          } catch {
            // ignore
          }
        }
      });
    } catch {
      // ignore unsupported MediaSession calls
    }
  }, [video?.id, activeTitle, activeChannel, isPlaying]);

  const handleTogglePlay = useCallback(() => {
    const p = ytPlayerRef.current;
    if (isPlaying) {
      userWantsPlayingRef.current = false;
      wasPlayingWhenHiddenRef.current = false;
      stopSharedKeepaliveAudio();
      if (p && ytReadyRef.current) {
        try {
          p.pauseVideo();
        } catch {
          // ignore
        }
      }
      setIsPlaying(false);
    } else {
      userWantsPlayingRef.current = true;
      setPlaybackAudioSession();
      startSharedKeepaliveAudio();
      if (p && ytReadyRef.current) {
        try {
          p.playVideo();
        } catch {
          // ignore
        }
      }
      setIsPlaying(true);
    }
  }, [isPlaying]);

  const handleCycleSpeed = useCallback(() => {
    const idx = SPEED_OPTIONS.indexOf(playbackRate as (typeof SPEED_OPTIONS)[number]);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    setPlaybackRate(next);
    if (ytPlayerRef.current && ytReadyRef.current) {
      try {
        ytPlayerRef.current.setPlaybackRate?.(next);
      } catch {
        // ignore
      }
    }
  }, [playbackRate]);

  const handleSeekChapter = useCallback((seconds: number) => {
    lastKnownTimeRef.current = seconds;
    setCurrentTime(seconds);
    if (ytPlayerRef.current && ytReadyRef.current) {
      try {
        ytPlayerRef.current.seekTo(seconds, true);
        ytPlayerRef.current.playVideo();
        setIsPlaying(true);
      } catch {
        // ignore
      }
    }
  }, []);

  if (!video) return null;

  const embedHintBlocked = details ? details.embeddable === false : false;
  const embedHost = useNoCookie ? 'https://www.youtube-nocookie.com' : 'https://www.youtube.com';
  const embedOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? `&origin=${encodeURIComponent(window.location.origin)}`
      : '';
  const embedSrc = `${embedHost}/embed/${encodeURIComponent(
    video.id
  )}?enablejsapi=1&autoplay=1&mute=0&rel=0&playsinline=1&fs=1&iv_load_policy=3&modestbranding=1&hl=tr${embedOrigin}&r=${reloadNonce}`;
  const externalWatchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(video.id)}`;

  const channelBg = getStationColor(activeChannel);
  const channelMonogram = getStationMonogram(activeChannel);
  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  return (
    <div
      role={isMinimized ? 'region' : 'dialog'}
      aria-modal={!isMinimized}
      aria-label={`${activeTitle} YouTube oynatıcı`}
      className={
        isMinimized
          ? 'fixed z-40 right-3 sm:right-5 bottom-[calc(4.5rem+max(0.5rem,env(safe-area-inset-bottom)))] lg:bottom-5 w-[272px] sm:w-[348px] rounded-2xl overflow-hidden bg-[#080a0f] text-white shadow-[0_20px_50px_rgba(0,0,0,0.65)] border border-white/15 flex flex-col animate-scale-in'
          : 'fixed inset-0 z-50 bg-[#080a0f]/98 backdrop-blur-xl text-white flex flex-col overflow-hidden overscroll-none animate-fade-in'
      }
    >
      {/* Top Bar */}
      {!isMinimized && (
        <header className="flex items-center justify-between gap-2.5 px-4 sm:px-6 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2.5 border-b border-white/[0.08] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-red-600 text-white flex items-center justify-center shrink-0 shadow-sm shadow-red-600/30">
              <Youtube className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold tracking-tight truncate">
                {activeTitle}
              </h2>
              <p className="text-xs text-stone-400 truncate">{activeChannel}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onMinimize && (
              <button
                type="button"
                onClick={onMinimize}
                aria-label="Küçük pencerede izle"
                title="Küçük Pencere"
                className="min-w-[42px] min-h-[42px] rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-stone-200 flex items-center justify-center transition cursor-pointer"
              >
                <PictureInPicture2 className="w-5 h-5" />
              </button>
            )}

            {onToggleWatchLater && (
              <button
                type="button"
                onClick={() => onToggleWatchLater(details || video)}
                aria-label={isWatchLater ? 'Daha sonra izle listesinden çıkar' : 'Daha sonra izle'}
                title="Daha sonra izle"
                className={`min-w-[42px] min-h-[42px] rounded-xl flex items-center justify-center transition cursor-pointer ${
                  isWatchLater
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    : 'bg-white/[0.08] text-stone-200 hover:bg-white/[0.15]'
                }`}
              >
                <Bookmark className={`w-5 h-5 ${isWatchLater ? 'fill-current' : ''}`} />
              </button>
            )}

            <button
              type="button"
              onClick={onToggleFavorite}
              aria-label={isFavorite ? 'Favorilerden çıkar' : 'Favorilere ekle'}
              className={`min-w-[42px] min-h-[42px] rounded-xl flex items-center justify-center transition cursor-pointer ${
                isFavorite
                  ? 'bg-rose-600/20 text-rose-400 border border-rose-500/40'
                  : 'bg-white/[0.08] text-stone-200 hover:bg-white/[0.15]'
              }`}
            >
              <Heart className={`w-5 h-5 ${isFavorite ? 'fill-current' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => onShare(details || video)}
              aria-label="Paylaş"
              className="min-w-[42px] min-h-[42px] rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-stone-200 flex items-center justify-center transition cursor-pointer"
            >
              <Share2 className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="YouTube oynatıcıyı kapat"
              className="min-w-[42px] min-h-[42px] rounded-xl bg-white/[0.08] hover:bg-white/[0.18] text-white flex items-center justify-center transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>
      )}

      {/* Main Content */}
      <div className={isMinimized ? 'w-full' : 'flex-1 min-h-0 overflow-y-auto overscroll-contain'}>
        <div
          className={
            isMinimized
              ? 'w-full'
              : 'max-w-7xl mx-auto px-3 sm:px-6 py-3 sm:py-5 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px] gap-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]'
          }
        >
          {/* Left Column: Video Frame + Metadata + Controls */}
          <div className={isMinimized ? 'w-full' : 'space-y-3.5 min-w-0'}>
            <div
              className={
                isMinimized
                  ? 'relative w-full aspect-video bg-black overflow-hidden'
                  : 'relative w-full aspect-video rounded-2xl overflow-hidden bg-black ring-1 ring-white/12 shadow-2xl'
              }
            >
              <div
                aria-hidden={iframeLoaded}
                className={`pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#090c14] transition-opacity duration-300 ${
                  iframeLoaded ? 'opacity-0' : 'opacity-100'
                }`}
              >
                {video.thumbnail && (
                  <img
                    src={video.thumbnail}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="absolute inset-0 w-full h-full object-cover opacity-40 blur-[2px] scale-105"
                  />
                )}
                <div className="relative z-10 flex flex-col items-center gap-2.5">
                  <div
                    className={`${
                      isMinimized ? 'w-7 h-7' : 'w-10 h-10'
                    } rounded-full border-2 border-white/25 border-t-red-500 animate-spin`}
                  />
                  {!isMinimized && (
                    <span className="text-xs font-semibold text-stone-200 bg-black/55 px-3 py-1 rounded-full backdrop-blur-xs">
                      Video hazırlanıyor…
                    </span>
                  )}
                </div>
              </div>

              <iframe
                ref={iframeRef}
                key={`${video.id}-${useNoCookie ? 'nc' : 'yt'}-${reloadNonce}`}
                id={`trplus-watch-yt-${video.id}`}
                src={embedSrc}
                title={activeTitle}
                referrerPolicy="strict-origin-when-cross-origin"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
                onLoad={() => setIframeLoaded(true)}
                className={`w-full h-full border-0 transition-opacity duration-300 ${
                  iframeLoaded ? 'opacity-100' : 'opacity-0'
                }`}
              />

            </div>

            {isMinimized && (
              <>
                <div className="h-[2px] w-full bg-white/10">
                  <div
                    className="h-full bg-red-600 transition-[width] duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 px-2.5 py-2 bg-[#0c0f17] border-t border-white/10">
                  <button
                    type="button"
                    onClick={onExpand}
                    className="flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <div className="text-xs font-bold truncate">{activeTitle}</div>
                    <div className="text-[10px] text-stone-400 truncate">
                      {activeChannel}
                      {duration > 0 ? ` · ${formatTrackTime(currentTime)} / ${formatTrackTime(duration)}` : ''}
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={handleTogglePlay}
                      aria-label={isPlaying ? 'Duraklat' : 'Oynat'}
                      className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
                    >
                      {isPlaying ? (
                        <Pause className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onNext(related[0])}
                      aria-label="Sıradaki video"
                      className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
                    >
                      <SkipForward className="w-3.5 h-3.5" />
                    </button>
                    {onExpand && (
                      <button
                        type="button"
                        onClick={onExpand}
                        aria-label="YouTube oynatıcıyı büyüt"
                        className="w-8 h-8 rounded-lg bg-red-600 hover:bg-red-500 text-white flex items-center justify-center cursor-pointer"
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
              </>
            )}

            {!isMinimized && embedHintBlocked && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 text-xs text-amber-100">
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="truncate sm:whitespace-normal">
                    Video oynatılmazsa alternatif oynatıcıyı deneyebilir veya doğrudan YouTube&apos;da açabilirsin.
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setUseNoCookie((v) => !v)}
                    className="min-h-[34px] px-3 rounded-lg bg-white/15 hover:bg-white/25 font-semibold cursor-pointer transition"
                  >
                    Alternatif dene
                  </button>
                  <a
                    href={externalWatchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[34px] px-3 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold inline-flex items-center gap-1.5 transition"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>YouTube&apos;da aç</span>
                  </a>
                </div>
              </div>
            )}

            {/* Playback & Enhanced Control Bar */}
            {!isMinimized && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 bg-white/[0.05] border border-white/[0.08] rounded-2xl px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={onPrev}
                      className="min-h-[40px] px-2.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.15] flex items-center gap-1 text-xs font-semibold cursor-pointer transition"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span>Önceki</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleTogglePlay}
                      aria-label={isPlaying ? 'Duraklat' : 'Oynat'}
                      className="min-h-[40px] px-3 rounded-xl bg-white/[0.12] hover:bg-white/[0.20] flex items-center gap-1.5 text-xs font-bold cursor-pointer transition"
                    >
                      {isPlaying ? (
                        <>
                          <Pause className="w-3.5 h-3.5 fill-current" />
                          <span>Duraklat</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>Oynat</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onNext(related[0])}
                      className="min-h-[40px] px-3 rounded-xl bg-red-600 hover:bg-red-500 text-white flex items-center gap-1 text-xs font-semibold cursor-pointer transition"
                    >
                      <span>Sıradaki</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setReloadNonce((n) => n + 1)}
                      aria-label="Oynatıcıyı yenile"
                      className="min-w-[40px] min-h-[40px] rounded-xl bg-white/[0.07] hover:bg-white/[0.15] flex items-center justify-center text-stone-300 hover:text-white cursor-pointer transition"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleCycleSpeed}
                      title="Oynatma hızı"
                      className="min-h-[38px] px-2.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.15] text-xs font-bold text-stone-200 inline-flex items-center gap-1 cursor-pointer transition tabular-nums"
                    >
                      <Gauge className="w-3.5 h-3.5 text-red-400" />
                      <span>{playbackRate}x</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setAutoplayNext((v) => !v)}
                      title="Video bitince otomatik sıradakine geç"
                      className={`min-h-[38px] px-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition ${
                        autoplayNext
                          ? 'bg-red-600/25 text-red-300 border border-red-500/40'
                          : 'bg-white/[0.06] text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      <Check className={`w-3.5 h-3.5 ${autoplayNext ? 'opacity-100' : 'opacity-40'}`} />
                      <span>Oto</span>
                    </button>

                    {wakeSupported && (
                      <button
                        type="button"
                        onClick={() => setKeepScreenAwake((v) => !v)}
                        title="Video izlerken ekran kapanmasın"
                        className={`min-h-[38px] px-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition ${
                          keepScreenAwake
                            ? 'bg-amber-500/20 text-amber-200 border border-amber-400/35'
                            : 'bg-white/[0.06] text-stone-400 hover:text-stone-200'
                        }`}
                      >
                        <Sun className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Ekran açık</span>
                      </button>
                    )}

                    {onListenInMusic && !video.isLive && (
                      <button
                        type="button"
                        onClick={() => onListenInMusic(details || video)}
                        title="Müzik oynatıcıda dinle"
                        className="min-h-[38px] px-2.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.15] text-xs font-semibold text-stone-200 inline-flex items-center gap-1 cursor-pointer transition"
                      >
                        <Music2 className="w-3.5 h-3.5 text-rose-400" />
                        <span className="hidden sm:inline">Müzik Modu</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setUseNoCookie((v) => !v)}
                      className="min-h-[38px] px-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] text-xs font-medium text-stone-300 cursor-pointer transition"
                    >
                      {useNoCookie ? 'Standart' : 'Alternatif'}
                    </button>

                    <a
                      href={externalWatchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[38px] px-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] text-xs font-medium text-stone-200 inline-flex items-center gap-1 transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">YouTube</span>
                    </a>
                  </div>
                </div>

                {isAppleMobile && (
                  <p className="text-[11px] text-stone-400/90 px-1">
                    İpucu: Ekranı kapattığınızda video durursa tam ekran modundan Resim İçinde Resim (PiP) açabilir veya kilit ekranından kaldığınız yerden devam edebilirsiniz.
                  </p>
                )}

                {/* Video Title & Channel Info */}
                <div className="space-y-3 pt-0.5">
                  <h1 className="text-lg sm:text-xl font-extrabold tracking-tight leading-snug">
                    {activeTitle}
                  </h1>

                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <button
                      type="button"
                      disabled={!activeChannelId || !onOpenChannel}
                      onClick={() => {
                        if (activeChannelId && onOpenChannel) {
                          onOpenChannel(activeChannelId, activeChannel, activeAvatar);
                          onClose();
                        }
                      }}
                      className={`flex items-center gap-3 min-w-0 text-left rounded-xl p-1 -m-1 transition ${
                        activeChannelId && onOpenChannel
                          ? 'hover:bg-white/[0.07] cursor-pointer'
                          : 'cursor-default'
                      }`}
                    >
                      <div
                        className="w-10 h-10 rounded-full overflow-hidden shrink-0 flex items-center justify-center text-xs font-bold text-white"
                        style={{ backgroundColor: channelBg }}
                      >
                        {activeAvatar ? (
                          <img
                            src={activeAvatar}
                            alt={activeChannel}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span>{channelMonogram}</span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold truncate flex items-center gap-1.5">
                          <span className="truncate">{activeChannel}</span>
                          {activeChannelId && onOpenChannel && (
                            <span className="text-[11px] font-semibold text-red-400 shrink-0">
                              Kanala git ›
                            </span>
                          )}
                        </div>
                        {(activeSubs || activeViews || activePublished) && (
                          <div className="text-xs text-stone-400 truncate tabular-nums">
                            {[activeSubs, activeViews, activePublished].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </div>
                    </button>

                    {activeChannelId && onToggleSubscribe && (
                      <button
                        type="button"
                        onClick={() =>
                          onToggleSubscribe({
                            id: activeChannelId,
                            title: activeChannel,
                            avatar: activeAvatar || '',
                            subscribers: activeSubs,
                          })
                        }
                        className={`min-h-[38px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition shrink-0 ${
                          isSubscribed
                            ? 'bg-white/15 text-white'
                            : 'bg-red-600 hover:bg-red-500 text-white'
                        }`}
                      >
                        <Users className="w-3.5 h-3.5" />
                        <span>{isSubscribed ? 'Takip ediliyor' : 'Kanalı takip et'}</span>
                      </button>
                    )}
                  </div>

                  {/* Clickable Video Chapters (parsed from description timestamps) */}
                  {chapters.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-stone-400">
                        Bölümler ({chapters.length})
                      </div>
                      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                        {chapters.map((ch) => {
                          const isCurrent =
                            currentTime >= ch.seconds &&
                            !chapters.some(
                              (other) => other.seconds > ch.seconds && currentTime >= other.seconds
                            );
                          return (
                            <button
                              key={`${ch.seconds}-${ch.label}`}
                              type="button"
                              onClick={() => handleSeekChapter(ch.seconds)}
                              className={`shrink-0 max-w-[220px] px-3 py-1.5 rounded-xl text-left text-xs transition cursor-pointer border ${
                                isCurrent
                                  ? 'bg-red-600/25 border-red-500/50 text-white font-bold'
                                  : 'bg-white/[0.05] border-white/[0.08] text-stone-300 hover:bg-white/[0.10]'
                              }`}
                            >
                              <span className="text-red-400 font-mono-num mr-1.5">{ch.label}</span>
                              <span className="truncate">{ch.title}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {activeDesc && (
                    <div className="rounded-2xl bg-white/[0.05] border border-white/[0.07] p-3.5 space-y-2">
                      <p
                        className={`text-xs sm:text-sm text-stone-300 whitespace-pre-line break-words leading-relaxed ${
                          descExpanded ? '' : 'line-clamp-3'
                        }`}
                      >
                        {activeDesc}
                      </p>
                      <button
                        type="button"
                        onClick={() => setDescExpanded((v) => !v)}
                        className="inline-flex items-center gap-1 text-xs font-bold text-stone-200 hover:text-white cursor-pointer min-h-[32px]"
                      >
                        <span>{descExpanded ? 'Daha az göster' : 'Açıklamayı göster'}</span>
                        {descExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Right Column: Related Videos & Up-Next Queue */}
          {!isMinimized && (
            <aside className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 p-1 rounded-xl bg-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => setSideTab('related')}
                    className={`min-h-[32px] px-3 rounded-lg text-xs font-bold transition cursor-pointer ${
                      sideTab === 'related'
                        ? 'bg-red-600 text-white'
                        : 'text-stone-300 hover:text-white'
                    }`}
                  >
                    Sıradaki videolar
                  </button>
                  <button
                    type="button"
                    onClick={() => setSideTab('queue')}
                    className={`min-h-[32px] px-3 rounded-lg text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 ${
                      sideTab === 'queue'
                        ? 'bg-red-600 text-white'
                        : 'text-stone-300 hover:text-white'
                    }`}
                  >
                    <ListVideo className="w-3.5 h-3.5" />
                    <span>Kuyruk ({queue.length})</span>
                  </button>
                </div>

                {sideTab === 'queue' && queue.length > 0 && onClearQueue && (
                  <button
                    type="button"
                    onClick={onClearQueue}
                    className="text-xs font-semibold text-red-400 hover:text-red-300 cursor-pointer"
                  >
                    Temizle
                  </button>
                )}
              </div>

              {sideTab === 'queue' ? (
                queue.length === 0 ? (
                  <div className="rounded-2xl bg-white/[0.04] border border-white/[0.07] p-5 text-center text-xs text-stone-400 space-y-1.5">
                    <p className="font-semibold text-stone-200">İzleme kuyruğu boş</p>
                    <p>Videoların üzerindeki sıraya ekle simgesiyle oynatma listesi oluşturabilirsin.</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {queue.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-start gap-2.5 p-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] group"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectVideo(item)}
                          className="flex items-start gap-2.5 flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <div className="relative w-32 aspect-video rounded-lg overflow-hidden bg-stone-900 shrink-0">
                            <img
                              src={item.thumbnail}
                              alt={item.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                            {item.duration && (
                              <span className="absolute bottom-1 right-1 bg-black/80 text-white text-[10px] font-semibold px-1.5 py-0.5 rounded tabular-nums">
                                {item.duration}
                              </span>
                            )}
                          </div>
                          <div className="flex-1 min-w-0 py-0.5">
                            <div className="text-[13px] font-bold leading-snug line-clamp-2 text-stone-100">
                              {item.title}
                            </div>
                            <div className="text-[11px] text-stone-400 mt-1 truncate">
                              {item.channel}
                            </div>
                          </div>
                        </button>
                        {onRemoveFromQueue && (
                          <button
                            type="button"
                            onClick={() => onRemoveFromQueue(item.id)}
                            aria-label="Kuyruktan çıkar"
                            className="w-8 h-8 rounded-lg text-stone-400 hover:text-red-400 flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )
              ) : loadingWatch && related.length === 0 ? (
                <div className="space-y-2.5">
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="h-[88px] rounded-xl bg-white/[0.05] animate-pulse"
                    />
                  ))}
                </div>
              ) : related.length === 0 ? (
                <div className="rounded-2xl bg-white/[0.04] border border-white/[0.07] p-5 text-center text-xs text-stone-400">
                  Benzer video listesi yüklenemedi.
                </div>
              ) : (
                <div className="space-y-2">
                  {related.map((item) => {
                    const meta = [item.channel, item.views, item.published]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <div
                        key={item.id}
                        onPointerEnter={() => warmYtWatch(item.id)}
                        onTouchStart={() => warmYtWatch(item.id)}
                        className="press-card w-full flex items-start gap-2 p-1.5 rounded-xl hover:bg-white/[0.07] group"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectVideo(item)}
                          className="flex items-start gap-2.5 flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <div className="relative w-36 sm:w-40 aspect-video rounded-lg overflow-hidden bg-stone-900 shrink-0">
                            <img
                              src={item.thumbnail}
                              alt={item.title}
                              referrerPolicy="no-referrer"
                              loading="lazy"
                              className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                            />
                            {item.isLive ? (
                              <span className="absolute bottom-1 right-1 bg-red-600 text-white text-[10px] font-bold px-1.5 py-0.5 rounded">
                                CANLI
                              </span>
                            ) : (
                              item.duration && (
                                <span className="absolute bottom-1 right-1 bg-black/80 text-white text-[10px] font-semibold px-1.5 py-0.5 rounded tabular-nums">
                                  {item.duration}
                                </span>
                              )
                            )}
                          </div>
                          <div className="flex-1 min-w-0 py-0.5">
                            <div className="text-[13px] font-bold leading-snug line-clamp-2 text-stone-100 group-hover:text-white">
                              {item.title}
                            </div>
                            <div className="text-[11px] text-stone-400 mt-1 line-clamp-2">
                              {meta}
                            </div>
                          </div>
                        </button>
                        {onEnqueueVideo && (
                          <button
                            type="button"
                            onClick={() => onEnqueueVideo(item)}
                            aria-label="Kuyruğa ekle"
                            title="Kuyruğa ekle"
                            className="w-8 h-8 rounded-lg text-stone-400 hover:text-white hover:bg-white/10 flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <ListPlus className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </aside>
          )}
        </div>
      </div>
    </div>
  );
};
