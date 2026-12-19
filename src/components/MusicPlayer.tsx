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
  Trash2,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { MusicPlaylist, MusicTrack } from '../types/radio';
import {
  findAlternateEmbeddableTrack,
  formatTrackTime,
  getMusicSearchKey,
  loadYouTubeIframeApi,
  rememberBadYtId,
  type YTPlayerInstance,
} from '../utils/music';
import { useScrollLock } from '../utils/scrollLock';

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
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricsForKey, setLyricsForKey] = useState('');
  const [seekingValue, setSeekingValue] = useState<number | null>(null);
  const [previewFallbackActive, setPreviewFallbackActive] = useState(false);
  const [ytAwaitingTap, setYtAwaitingTap] = useState(false);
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
    setYtAwaitingTap(false);
    previewFallbackActiveRef.current = false;
    setPreviewFallbackActive(false);
    retryingAltRef.current = null;
    lastKnownTimeRef.current = 0;
    lastKnownDurationRef.current = 0;
    pendingResumeTimeRef.current = null;
    wasPlayingWhenHiddenRef.current = false;
    if (!track) {
      hasUnlockedYtGestureRef.current = false;
      setDrawer('none');
      setShowVideoFrame(false);
    } else if (isAppleMobile && track.source === 'youtube' && !hasUnlockedYtGestureRef.current) {
      // On iOS Safari/WebKit, initial full-song YouTube playback requires a direct tap on a visible frame
      setShowVideoFrame(true);
    }
  }, [track?.id, track?.ytId, isAppleMobile]);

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
      audio.play().catch(() => onSetPlayingRef.current(false));
    } else {
      audio.pause();
    }
  }, [isPlaying, track?.source, track?.previewUrl, muted]);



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

    if (!isYtTrack || !ytVideoId) {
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
      iframe.id = 'trplus-yt-player-iframe';
      iframe.src = `https://www.youtube.com/embed/${encodeURIComponent(
        videoId
      )}?enablejsapi=1&playsinline=1&rel=0&modestbranding=1&controls=1&fs=1&iv_load_policy=3&hl=tr&autoplay=${
        autoplay ? 1 : 0
      }`;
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
                    if (isAppleMobile && !hasUnlockedYtGestureRef.current) {
                      setIsBuffering(false);
                      setYtAwaitingTap(true);
                    }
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
                  hasUnlockedYtGestureRef.current = true;
                  setIsBuffering(false);
                  setYtAwaitingTap(false);
                  setYtError(null);
                  const resumeAt = pendingResumeTimeRef.current;
                  try {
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
                } else if (ev.data === st.CUED) {
                  setIsBuffering(false);
                  if (shouldPlayRef.current || wasPlayingWhenHiddenRef.current) {
                    if (isAppleMobile && !hasUnlockedYtGestureRef.current) {
                      setYtAwaitingTap(true);
                      return;
                    }
                    try {
                      const resumeAt = pendingResumeTimeRef.current ?? lastKnownTimeRef.current;
                      if (resumeAt > 1.5) {
                        ev.target.seekTo(resumeAt, true);
                      }
                      ev.target.playVideo();
                    } catch {
                      // ignore
                    }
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
                  if (isAppleMobile && !hasUnlockedYtGestureRef.current) {
                    setYtAwaitingTap(true);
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
                void handleYtFailure(ev.data);
              },
            },
          });
        }
      } catch {
        if (!cancelled) {
          setIsBuffering(false);
          setYtError('Başlatmak için yukarıdaki oynatıcıya dokun.');
        }
      }
    };

    void mountOrLoad();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(track), isYtTrack, ytVideoId, showVideoFrame]);

  // Sync play/pause for YouTube player (or preview fallback) when toggled from app UI
  useEffect(() => {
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
  }, [isPlaying, isYtTrack]);

  // Sync mute state
  useEffect(() => {
    if (ytPlayerRef.current && ytReadyRef.current) {
      try {
        if (muted) ytPlayerRef.current.mute();
        else ytPlayerRef.current.unMute();
      } catch {
        // ignore
      }
    }
  }, [muted]);

  // Destroy YouTube player on unmount
  useEffect(() => {
    return () => {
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

  // Startup watchdog: keep spinner crisp and surface the sleek mini-player cleanly if iOS requires a tap.
  useEffect(() => {
    if (!track || !isYtTrack || !ytVideoId || !isPlaying || previewFallbackActiveRef.current) return;
    const retryDelay = isAppleMobile ? 800 : 2200;
    const settleDelay = showVideoFrame ? 1500 : isAppleMobile ? 1600 : 4500;

    const retryTimer = window.setTimeout(() => {
      if (document.hidden || previewFallbackActiveRef.current) return;
      const p = ytPlayerRef.current;
      if (!p || !ytReadyRef.current) return;
      try {
        const st = window.YT?.PlayerState;
        const state = p.getPlayerState();
        if (st && state !== st.PLAYING && state !== st.PAUSED) {
          p.playVideo();
        }
      } catch {
        // ignore
      }
    }, retryDelay);

    const warnTimer = window.setTimeout(() => {
      if (document.hidden || previewFallbackActiveRef.current) return;
      const p = ytPlayerRef.current;
      const st = window.YT?.PlayerState;
      let state = -1;
      try {
        state = p && ytReadyRef.current ? p.getPlayerState() : -1;
      } catch {
        state = -1;
      }
      if (st && (state === st.PLAYING || state === st.PAUSED)) return;

      setIsBuffering(false);
      if (showVideoFrameRef.current) {
        // Video frame is already visible right in front of the user — show a calm caption instead of a warning box
        setYtAwaitingTap(true);
        setYtError(null);
        return;
      }

      if (isAppleMobile) {
        // Seamlessly reveal the compact mini-player so 1 tap starts full playback without throwing an error
        setShowVideoFrame(true);
        setYtAwaitingTap(true);
        setYtError(null);
        return;
      }

      setYtError('Oynatıcı otomatik başlatılamadı.');
    }, settleDelay);

    return () => {
      window.clearTimeout(retryTimer);
      window.clearTimeout(warnTimer);
    };
  }, [track?.id, ytVideoId, isYtTrack, isPlaying, isAppleMobile, showVideoFrame]);

  const handleSwitchToFullClip = useCallback(() => {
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

  // Poll YouTube playback progress & keep last known position fresh
  useEffect(() => {
    if (!track || !isYtTrack) return;
    const id = window.setInterval(() => {
      if (previewFallbackActiveRef.current) return;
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
  }, [track?.id, isYtTrack]);

  // Recover seamlessly after screen lock / unlock without restarting from 0:00
  useEffect(() => {
    if (!track) return;

    const snapshotPosition = () => {
      if (userWantsPlayingRef.current || shouldPlayRef.current) {
        wasPlayingWhenHiddenRef.current = true;
      }
      if (!previewFallbackActiveRef.current && isYtTrack && ytPlayerRef.current && ytReadyRef.current) {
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
    return () => {
      clearTimers();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', snapshotPosition);
      window.removeEventListener('pageshow', recoverPlayback);
    };
  }, [track?.id, isYtTrack]);

  // Media Session integration for lock-screen controls
  useEffect(() => {
    if (!track || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: 'TR+ Müzik',
        artwork: track.artwork ? [{ src: track.artwork, sizes: '512x512', type: 'image/jpeg' }] : [],
      });
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => {
        userWantsPlayingRef.current = true;
        onSetPlayingRef.current(true);
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        userWantsPlayingRef.current = false;
        wasPlayingWhenHiddenRef.current = false;
        onSetPlayingRef.current(false);
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => onPrevRef.current());
      navigator.mediaSession.setActionHandler('nexttrack', () => onNextRef.current(false));
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime !== 'number') return;
        if (isYtTrack && ytPlayerRef.current && ytReadyRef.current) {
          ytPlayerRef.current.seekTo(details.seekTime, true);
        } else if (previewAudioRef.current) {
          previewAudioRef.current.currentTime = details.seekTime;
        }
        setCurrentTime(details.seekTime);
      });
    } catch {
      // ignore unsupported MediaSession actions
    }
  }, [track, isPlaying, isYtTrack]);

  const handleSeekCommit = useCallback(
    (sec: number) => {
      setSeekingValue(null);
      setCurrentTime(sec);
      lastKnownTimeRef.current = sec;
      pendingResumeTimeRef.current = null;
      if (!previewFallbackActiveRef.current && isYtTrack && ytPlayerRef.current && ytReadyRef.current) {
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
    fetch(`/api/lyrics?q=${encodeURIComponent(`${track.artist} - ${track.title}`)}`)
      .then((res) => res.json())
      .then((json: { result?: { plainLyrics?: string } | null }) => {
        if (!cancelled) {
          setLyricsText(json.result?.plainLyrics || '');
          setLyricsForKey(key);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLyricsText('');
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
          setIsBuffering(false);
          onSetPlaying(true);
        }}
        onPause={() => {
          if (!isYtTrack || previewFallbackActiveRef.current) onSetPlaying(false);
        }}
        onWaiting={() => setIsBuffering(true)}
        onCanPlay={() => setIsBuffering(false)}
        onTimeUpdate={(e) => {
          if (!isYtTrack || previewFallbackActiveRef.current) {
            const t = e.currentTarget.currentTime;
            lastKnownTimeRef.current = t;
            setCurrentTime(t);
          }
        }}
        onLoadedMetadata={(e) => {
          if ((!isYtTrack || previewFallbackActiveRef.current) && Number.isFinite(e.currentTarget.duration)) {
            setDuration(e.currentTarget.duration);
          }
        }}
        onEnded={() => {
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
            ? 'fixed inset-0 z-[75] flex flex-col bg-[#f4f3ef] dark:bg-[#080a0f] text-stone-900 dark:text-stone-100 animate-fade-in'
            : 'fixed left-2.5 right-2.5 bottom-[calc(4.1rem+max(0.3rem,env(safe-area-inset-bottom)))] lg:left-[calc(16rem+1.5rem)] lg:right-6 lg:bottom-4 z-40 rounded-2xl border border-stone-200/90 dark:border-white/[0.1] bg-white/95 dark:bg-[#10141e]/95 backdrop-blur-xl shadow-xl overflow-hidden animate-slide-up'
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
          <div className="h-[2.5px] w-full bg-stone-200/80 dark:bg-white/10">
            <div
              className="h-full bg-rose-600 transition-[width] duration-300"
              style={{ width: `${progressPct}%` }}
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
            {ytAwaitingTap && (
              <p className="mt-2 text-[11.5px] font-medium text-stone-500 dark:text-stone-400 text-center">
                Tam sürümü başlatmak için oynatıcıya dokun · Küçültünce arkada çalar
              </p>
            )}
          </div>
        )}

        {/* Main Layout wrapper: row in mini-mode, centered column in expanded mode */}
        <div
          className={
            isExpanded
              ? 'relative z-10 flex-1 min-h-0 overflow-y-auto px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col justify-between max-w-lg w-full mx-auto gap-4'
              : 'flex items-center gap-2.5 px-2.5 py-2'
          }
        >
          {/* Artwork Frame (shown in mini-bar and expanded Kapak/Preview mode) */}
          {!shouldShowYtOverlay && (
            <div className={isExpanded ? 'relative mx-auto mt-1 shrink-0 flex items-center justify-center' : 'relative shrink-0'}>
              {isExpanded && isPlaying && !isBuffering && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-3 rounded-[34px] bg-rose-500/20 dark:bg-rose-500/25 blur-2xl animate-float-glow"
                />
              )}
              <div
                onClick={() => {
                  if (!isExpanded) onToggleExpand(true);
                }}
                className={
                  isExpanded
                    ? `relative z-10 overflow-hidden rounded-3xl shadow-2xl ring-1 ring-black/10 dark:ring-white/15 bg-black w-[min(64vw,268px)] aspect-square transition-transform duration-300 ${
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
                  if (isAppleMobile && isYtTrack && ytAwaitingTap) {
                    setShowVideoFrame(true);
                    onToggleExpand(true);
                    return;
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
                  onClick={onTogglePlay}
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

              {/* Drawer Toggles: Lyrics, Queue, Mute */}
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDrawer((d) => (d === 'lyrics' ? 'none' : 'lyrics'))}
                  className={`min-h-[40px] px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                    drawer === 'lyrics'
                      ? 'bg-rose-600 text-white'
                      : 'bg-stone-200/75 dark:bg-white/[0.08] text-stone-700 dark:text-stone-200'
                  }`}
                >
                  <AlignLeft className="w-4 h-4" />
                  <span>Sözler</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDrawer((d) => (d === 'queue' ? 'none' : 'queue'))}
                  className={`min-h-[40px] px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                    drawer === 'queue'
                      ? 'bg-rose-600 text-white'
                      : 'bg-stone-200/75 dark:bg-white/[0.08] text-stone-700 dark:text-stone-200'
                  }`}
                >
                  <ListMusic className="w-4 h-4" />
                  <span>Sıra ({queue.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  aria-label={muted ? 'Sesi aç' : 'Sesi kapat'}
                  className="min-w-[40px] min-h-[40px] rounded-xl bg-stone-200/75 dark:bg-white/[0.08] text-stone-700 dark:text-stone-200 flex items-center justify-center cursor-pointer"
                >
                  {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
              </div>

              {/* Lyrics Drawer */}
              {drawer === 'lyrics' && (
                <div className="rounded-2xl border border-stone-200/90 dark:border-white/[0.09] bg-white/85 dark:bg-[#10141e] p-4 space-y-3 max-h-60 overflow-y-auto animate-slide-up">
                  {lyricsLoading ? (
                    <p className="text-xs text-stone-500 dark:text-stone-400">
                      Şarkı sözleri yükleniyor…
                    </p>
                  ) : lyricsText ? (
                    <pre className="text-[13px] leading-relaxed whitespace-pre-wrap font-sans text-stone-800 dark:text-stone-200">
                      {lyricsText}
                    </pre>
                  ) : (
                    <p className="text-xs text-stone-500 dark:text-stone-400">
                      Bu şarkı için senkronize söz bulunamadı.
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
      className="fixed inset-0 z-[85] bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Çalma listesine ekle"
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#10141e] border border-stone-200 dark:border-white/10 shadow-2xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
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
