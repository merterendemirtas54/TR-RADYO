import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  Heart,
  Maximize2,
  PictureInPicture2,
  RefreshCw,
  Share2,
  ShieldAlert,
  X,
  Youtube,
} from 'lucide-react';
import type { YouTubeVideo, YouTubeVideoDetails } from '../types/radio';
import { fetchYtWatchCached, getCachedYtWatch, warmYtWatch } from '../utils/music';
import { getStationColor, getStationMonogram } from '../utils/turkish';
import { useScrollLock } from '../utils/scrollLock';

interface YouTubePlayerProps {
  video: YouTubeVideo | null;
  isFavorite: boolean;
  isMinimized?: boolean;
  onClose: () => void;
  onMinimize?: () => void;
  onExpand?: () => void;
  onSelectVideo: (video: YouTubeVideo) => void;
  onOpenChannel?: (target: string, titleHint?: string, avatarHint?: string) => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleFavorite: () => void;
  onShare: (video: YouTubeVideo) => void;
}

export const YouTubePlayer: React.FC<YouTubePlayerProps> = ({
  video,
  isFavorite,
  isMinimized = false,
  onClose,
  onMinimize,
  onExpand,
  onSelectVideo,
  onOpenChannel,
  onPrev,
  onNext,
  onToggleFavorite,
  onShare,
}) => {
  const [details, setDetails] = useState<YouTubeVideoDetails | null>(null);
  const [related, setRelated] = useState<YouTubeVideo[]>([]);
  const [loadingWatch, setLoadingWatch] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);
  const [useNoCookie, setUseNoCookie] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [iframeLoaded, setIframeLoaded] = useState(false);

  useScrollLock(Boolean(video) && !isMinimized);

  useEffect(() => {
    setIframeLoaded(false);
  }, [video?.id, useNoCookie, reloadNonce]);

  useEffect(() => {
    if (!video) return;
    let cancelled = false;
    setDescExpanded(false);
    setUseNoCookie(false);
    setReloadNonce(0);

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

  if (!video) return null;

  const activeTitle = details?.title || video.title;
  const activeChannel = details?.channel || video.channel;
  const activeChannelId = details?.channelId || video.channelId;
  const activeAvatar = details?.channelAvatar || video.channelAvatar;
  const activeViews = details?.views || video.views;
  const activePublished = details?.published || video.published;
  const activeSubs = details?.subscribers;
  const activeDesc = details?.description;
  const embedHintBlocked = details ? details.embeddable === false : false;

  const embedHost = useNoCookie ? 'https://www.youtube-nocookie.com' : 'https://www.youtube.com';
  const embedSrc = `${embedHost}/embed/${encodeURIComponent(
    video.id
  )}?autoplay=1&rel=0&playsinline=1&modestbranding=1&hl=tr&r=${reloadNonce}`;
  const externalWatchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(video.id)}`;

  const channelBg = getStationColor(activeChannel);
  const channelMonogram = getStationMonogram(activeChannel);

  return (
    <div
      role={isMinimized ? 'region' : 'dialog'}
      aria-modal={!isMinimized}
      aria-label={`${activeTitle} YouTube oynatıcı`}
      className={
        isMinimized
          ? 'fixed z-40 right-3 sm:right-5 bottom-[calc(4.5rem+max(0.5rem,env(safe-area-inset-bottom)))] lg:bottom-5 w-[256px] sm:w-[336px] rounded-2xl overflow-hidden bg-[#080a0f] text-white shadow-[0_20px_50px_rgba(0,0,0,0.65)] border border-white/15 flex flex-col animate-scale-in'
          : 'fixed inset-0 z-50 bg-[#080a0f]/98 backdrop-blur-xl text-white flex flex-col overflow-hidden overscroll-none animate-fade-in'
      }
    >
      {/* Top Bar */}
      {!isMinimized && (
        <header className="flex items-center justify-between gap-3 px-4 sm:px-6 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2.5 border-b border-white/[0.08] shrink-0">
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
                title="Küçük Pencere (PiP)"
                className="min-w-[44px] min-h-[44px] rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-stone-200 flex items-center justify-center transition cursor-pointer"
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
                  : 'bg-white/[0.08] text-stone-200 hover:bg-white/[0.15]'
              }`}
            >
              <Heart className={`w-5 h-5 ${isFavorite ? 'fill-current' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => onShare(details || video)}
              aria-label="Paylaş"
              className="min-w-[44px] min-h-[44px] rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-stone-200 flex items-center justify-center transition cursor-pointer"
            >
              <Share2 className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="YouTube oynatıcıyı kapat"
              className="min-w-[44px] min-h-[44px] rounded-xl bg-white/[0.08] hover:bg-white/[0.18] text-white flex items-center justify-center transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>
      )}

      {/* Main Content: Responsive Cinema + Related Videos */}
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
              {/* Crisp thumbnail shimmer placeholder fades smoothly once iframe finishes loading */}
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
                key={`${video.id}-${useNoCookie ? 'nc' : 'yt'}-${reloadNonce}`}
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
              <div className="flex items-center justify-between gap-2 px-2.5 py-2 bg-[#0c0f17] border-t border-white/10">
                <button
                  type="button"
                  onClick={onExpand}
                  className="flex-1 min-w-0 text-left cursor-pointer"
                >
                  <div className="text-xs font-bold truncate">{activeTitle}</div>
                  <div className="text-[10px] text-stone-400 truncate">{activeChannel}</div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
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

            {/* Playback & Navigation Bar */}
            {!isMinimized && (
              <>
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white/[0.05] border border-white/[0.08] rounded-2xl px-3 py-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onPrev}
                  className="min-h-[44px] px-3 rounded-xl bg-white/[0.07] hover:bg-white/[0.15] flex items-center gap-1.5 text-xs font-semibold cursor-pointer transition"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Önceki</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (related[0]) onSelectVideo(related[0]);
                    else onNext();
                  }}
                  className="min-h-[44px] px-3 rounded-xl bg-red-600 hover:bg-red-500 text-white flex items-center gap-1.5 text-xs font-semibold cursor-pointer transition"
                >
                  <span>Sıradaki</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  aria-label="Oynatıcıyı yenile"
                  className="min-w-[44px] min-h-[44px] rounded-xl bg-white/[0.07] hover:bg-white/[0.15] flex items-center justify-center text-stone-300 hover:text-white cursor-pointer transition"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setUseNoCookie((v) => !v)}
                  className="min-h-[40px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] text-xs font-medium text-stone-300 cursor-pointer transition"
                >
                  {useNoCookie ? 'Standart oynatıcı' : 'Alternatif oynatıcı'}
                </button>
                <a
                  href={externalWatchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] text-xs font-medium text-stone-200 inline-flex items-center gap-1.5 transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">YouTube&apos;da aç</span>
                </a>
              </div>
            </div>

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
              </div>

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

          {/* Right Column: Related / Up Next Videos */}
          {!isMinimized && (
          <aside className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-stone-400 px-0.5">
              Sıradaki videolar
            </h3>

            {loadingWatch && related.length === 0 ? (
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
                    <button
                      key={item.id}
                      type="button"
                      onPointerEnter={() => warmYtWatch(item.id)}
                      onTouchStart={() => warmYtWatch(item.id)}
                      onClick={() => onSelectVideo(item)}
                      className="press-card w-full flex items-start gap-2.5 p-1.5 rounded-xl hover:bg-white/[0.07] text-left cursor-pointer group"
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
