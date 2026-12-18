import type { ChartSong, MusicTrack, YouTubeVideo } from '../types/radio';

const NOISE_PATTERNS = [
  /\((?:official\s*(?:music\s*)?(?:video|audio|visualizer|lyric\s*video|lyrics|klip|hd|4k)|lyrics?|audio|video\s*klip|yeni\s*şarkı|prod\.?[^)]*|ft\.?[^)]*|feat\.?[^)]*|live|canlı|akustik|acoustic|explicit|hq|hd|4k|remix\s*audio)\)/gi,
  /\[(?:official\s*(?:music\s*)?(?:video|audio|visualizer|lyric\s*video|lyrics|klip|hd|4k)|lyrics?|audio|video\s*klip|yeni\s*şarkı|prod\.?[^\]]*|explicit|hq|hd|4k)\]/gi,
  /\|\s*(?:official|video\s*klip|klip|audio|lyrics|netd\s*müzik|müzik).*$/gi,
];

function cleanChannelName(channel: string): string {
  return (channel || '')
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\s*Official$/i, '')
    .replace(/VEVO$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function parseMusicTitle(rawTitle: string, channelName: string): { artist: string; title: string } {
  let cleaned = (rawTitle || '').trim();
  for (const re of NOISE_PATTERNS) {
    cleaned = cleaned.replace(re, ' ');
  }
  cleaned = cleaned.replace(/\s{2,}/g, ' ').replace(/\s*[|•–—-]\s*$/, '').trim();

  const sepMatch = cleaned.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (sepMatch) {
    const left = sepMatch[1].trim();
    const right = sepMatch[2].trim();
    if (left && right) {
      return { artist: left, title: right };
    }
  }
  return {
    artist: cleanChannelName(channelName) || 'Sanatçı',
    title: cleaned || rawTitle.trim() || 'Şarkı',
  };
}

export function youtubeVideoToMusicTrack(v: YouTubeVideo): MusicTrack {
  const { artist, title } = parseMusicTitle(v.title, v.channel);
  return {
    id: `yt:${v.id}`,
    title,
    artist,
    artwork: v.thumbnail || `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/hqdefault.jpg`,
    duration: v.duration,
    views: v.views,
    source: 'youtube',
    ytId: v.id,
  };
}

export function chartSongToFallbackTrack(song: ChartSong): MusicTrack {
  return {
    id: `chart:${song.id}`,
    title: song.title,
    artist: song.artist,
    artwork: song.artwork,
    source: 'preview',
    previewUrl: song.previewUrl,
  };
}

export function formatTrackTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function getMusicSearchKey(artist: string, title: string): string {
  return `${artist} - ${title}`.trim().toLocaleLowerCase('tr-TR');
}

const resolvedChartCache = new Map<string, MusicTrack>();
const embeddableCache = new Map<string, boolean>();

export function rememberBadYtId(ytId: string) {
  if (ytId) embeddableCache.set(ytId, false);
}

export async function isVideoEmbeddable(videoId: string): Promise<boolean> {
  if (!videoId) return false;
  const cached = embeddableCache.get(videoId);
  if (typeof cached === 'boolean') return cached;
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`/api/youtube/watch?id=${encodeURIComponent(videoId)}`, {
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (!res.ok) return true; // inconclusive -> let iframe try
    const data = (await res.json()) as { video?: { embeddable?: boolean } };
    const ok = data?.video?.embeddable !== false;
    embeddableCache.set(videoId, ok);
    return ok;
  } catch {
    return true; // inconclusive -> let iframe try
  }
}

async function pickFirstEmbeddable(
  candidates: MusicTrack[],
  preferredTitle?: string
): Promise<MusicTrack | null> {
  if (candidates.length === 0) return null;
  const ordered = preferredTitle
    ? [
        ...candidates.filter((t) =>
          t.title.toLocaleLowerCase('tr-TR').includes(preferredTitle.toLocaleLowerCase('tr-TR'))
        ),
        ...candidates.filter(
          (t) =>
            !t.title.toLocaleLowerCase('tr-TR').includes(preferredTitle.toLocaleLowerCase('tr-TR'))
        ),
      ]
    : candidates;

  const top = ordered.slice(0, 5);
  const checks = await Promise.all(
    top.map((t) => (t.ytId ? isVideoEmbeddable(t.ytId) : Promise.resolve(false)))
  );
  const idx = checks.findIndex(Boolean);
  if (idx >= 0) return top[idx];
  return null;
}

export async function searchMusicTracks(query: string): Promise<MusicTrack[]> {
  const clean = query.trim();
  if (!clean) return [];
  const res = await fetch(
    `/api/youtube/search?q=${encodeURIComponent(clean)}&type=videos`
  );
  if (!res.ok) throw new Error('music-search-failed');
  const data = (await res.json()) as { videos?: YouTubeVideo[] };
  const videos = Array.isArray(data.videos) ? data.videos : [];
  return videos
    .filter((v) => v && v.id && !v.isLive && !v.isShort)
    .slice(0, 24)
    .map(youtubeVideoToMusicTrack);
}

export async function findAlternateEmbeddableTrack(
  artist: string,
  title: string,
  excludeIds: Set<string>
): Promise<MusicTrack | null> {
  const queries = [
    `${artist} ${title} audio`,
    `${artist} ${title} lyrics`,
    `${artist} ${title}`,
  ];
  for (const q of queries) {
    try {
      const results = await searchMusicTracks(q);
      const filtered = results.filter((t) => t.ytId && !excludeIds.has(t.ytId));
      const picked = await pickFirstEmbeddable(filtered, title);
      if (picked && picked.ytId) return picked;
    } catch {
      // try next query
    }
  }
  return null;
}

export async function resolveFullTrackForChartSong(song: ChartSong): Promise<MusicTrack> {
  const cacheKey = song.id || `${song.artist}::${song.title}`;
  const cached = resolvedChartCache.get(cacheKey);
  if (cached && (!cached.ytId || embeddableCache.get(cached.ytId) !== false)) return cached;

  try {
    const tracks = await searchMusicTracks(`${song.artist} ${song.title} official audio`);
    let picked = await pickFirstEmbeddable(tracks, song.title);
    if (!picked && tracks.length > 0) {
      const exclude = new Set(tracks.map((t) => t.ytId).filter(Boolean) as string[]);
      picked = await findAlternateEmbeddableTrack(song.artist, song.title, exclude);
    }
    if (picked) {
      const merged: MusicTrack = {
        ...picked,
        id: `chart:${song.id}`,
        title: song.title,
        artist: song.artist,
        artwork: song.artwork || picked.artwork,
        previewUrl: song.previewUrl,
      };
      resolvedChartCache.set(cacheKey, merged);
      return merged;
    }
  } catch {
    // Fallback to preview below
  }

  return chartSongToFallbackTrack(song);
}

export async function resolveFullTrackByQuery(
  query: string,
  meta?: { title?: string; artist?: string; artwork?: string; id?: string; previewUrl?: string }
): Promise<MusicTrack | null> {
  const cacheKey = meta?.id || `q:${query.toLocaleLowerCase('tr-TR')}`;
  const cached = resolvedChartCache.get(cacheKey);
  if (cached && (!cached.ytId || embeddableCache.get(cached.ytId) !== false)) return cached;

  try {
    const tracks = await searchMusicTracks(`${query} official audio`);
    let picked = await pickFirstEmbeddable(tracks, meta?.title);
    if (!picked && meta?.artist && meta?.title) {
      const exclude = new Set(tracks.map((t) => t.ytId).filter(Boolean) as string[]);
      picked = await findAlternateEmbeddableTrack(meta.artist, meta.title, exclude);
    }
    if (picked) {
      const merged: MusicTrack = {
        ...picked,
        id: meta?.id || picked.id,
        title: meta?.title || picked.title,
        artist: meta?.artist || picked.artist,
        artwork: meta?.artwork || picked.artwork,
        previewUrl: meta?.previewUrl,
      };
      resolvedChartCache.set(cacheKey, merged);
      return merged;
    }
  } catch {
    // ignore
  }
  return null;
}

// Minimal singleton loader for the official YouTube IFrame Player API
export interface YTPlayerInstance {
  loadVideoById: (videoId: string) => void;
  cueVideoById: (videoId: string) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  setVolume: (vol: number) => void;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    options: {
      videoId?: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (ev: { target: YTPlayerInstance }) => void;
        onStateChange?: (ev: { data: number; target: YTPlayerInstance }) => void;
        onError?: (ev: { data: number; target: YTPlayerInstance }) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YTNamespace> | null = null;

export function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('No window'));
  }
  if (window.YT && typeof window.YT.Player === 'function') {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    const timeout = window.setTimeout(() => {
      ytApiPromise = null;
      reject(new Error('YouTube API timeout'));
    }, 15000);

    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeout);
      if (typeof prevReady === 'function') prevReady();
      if (window.YT && typeof window.YT.Player === 'function') {
        resolve(window.YT);
      } else {
        ytApiPromise = null;
        reject(new Error('YouTube API unavailable'));
      }
    };

    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timeout);
        ytApiPromise = null;
        reject(new Error('YouTube API script error'));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}
