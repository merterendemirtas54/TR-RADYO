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
const inFlightChartMap = new Map<string, Promise<MusicTrack>>();
const badYtIds = new Set<string>();

export function rememberBadYtId(ytId: string) {
  if (ytId) badYtIds.add(ytId);
}

export function getCachedChartTrack(song: ChartSong): MusicTrack | null {
  const cacheKey = song.id || `${song.artist}::${song.title}`;
  const cached = resolvedChartCache.get(cacheKey);
  if (cached && cached.ytId && !badYtIds.has(cached.ytId)) return cached;
  return null;
}

const BAD_TITLE_WORDS = /\b(1\s*saat|1\s*hour|10\s*hour|karaoke|instrumental|enstrümantal|slowed|reverb|sped\s*up|nightcore|8d\s*audio|bass\s*boosted|piano\s*cover|guitar\s*cover|cover|parody|parodi|reaction|tepki|teaser|fragman|shorts?)\b/i;

function scoreCandidate(track: MusicTrack, artist?: string, title?: string): number {
  if (!track.ytId || badYtIds.has(track.ytId)) return -9999;
  const raw = `${track.artist} ${track.title}`.toLocaleLowerCase('tr-TR');
  let score = 0;

  // Strongly penalize unwanted long/cover/remix variants unless user asked for them
  if (BAD_TITLE_WORDS.test(raw)) score -= 80;
  if (/\bremix\b/i.test(raw) && !(title && /\bremix\b/i.test(title))) score -= 35;
  if (/\b(live|canlı\s*performans|konser)\b/i.test(raw) && !(title && /\b(live|canlı)\b/i.test(title))) score -= 20;

  // Match title & artist tokens
  if (title) {
    const tLow = title.toLocaleLowerCase('tr-TR').trim();
    if (tLow && raw.includes(tLow)) score += 45;
  }
  if (artist) {
    const firstArtist = artist.split(/[,&xX]/)[0].toLocaleLowerCase('tr-TR').trim();
    if (firstArtist && raw.includes(firstArtist)) score += 25;
  }

  // Prefer official audio / lyrics uploads (usually fastest & fewest embed restrictions)
  if (/official\s*audio|topic/i.test(raw)) score += 18;
  else if (/lyric|sözleri/i.test(raw)) score += 12;
  else if (/official\s*music|official\s*video/i.test(raw)) score += 10;

  // Reasonable song duration (1:00 to 9:59)
  if (track.duration) {
    const parts = track.duration.split(':').map(Number);
    if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      const secs = parts[0] * 60 + parts[1];
      if (secs >= 60 && secs <= 600) score += 15;
      else if (secs > 900) score -= 50;
    } else if (parts.length === 3) {
      score -= 60;
    }
  }
  return score;
}

function pickBestCandidate(candidates: MusicTrack[], artist?: string, title?: string): MusicTrack | null {
  const valid = candidates.filter((t) => t.ytId && !badYtIds.has(t.ytId));
  if (valid.length === 0) return null;
  let best = valid[0];
  let bestScore = scoreCandidate(best, artist, title);
  for (let i = 1; i < valid.length; i++) {
    const s = scoreCandidate(valid[i], artist, title);
    if (s > bestScore) {
      bestScore = s;
      best = valid[i];
    }
  }
  return best;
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
      const filtered = results.filter((t) => t.ytId && !excludeIds.has(t.ytId) && !badYtIds.has(t.ytId));
      const picked = pickBestCandidate(filtered, artist, title);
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
  if (cached && cached.ytId && !badYtIds.has(cached.ytId)) return cached;

  const existing = inFlightChartMap.get(cacheKey);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const tracks = await searchMusicTracks(`${song.artist} ${song.title} official audio`);
      const picked = pickBestCandidate(tracks, song.artist, song.title);
      if (picked && picked.ytId) {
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
    } finally {
      inFlightChartMap.delete(cacheKey);
    }
    return chartSongToFallbackTrack(song);
  })();

  inFlightChartMap.set(cacheKey, promise);
  return promise;
}

/**
 * Gently warms up the top N chart songs one at a time in the background
 * so tapping popular songs feels instant without competing with user actions.
 */
export function prefetchChartTracks(songs: ChartSong[], limit = 4, shouldStop?: () => boolean): void {
  const targets = songs.slice(0, limit).filter((s) => !getCachedChartTrack(s));
  if (targets.length === 0) return;

  let cursor = 0;
  const worker = async () => {
    while (cursor < targets.length) {
      if (shouldStop?.()) return;
      const song = targets[cursor++];
      if (!song) break;
      try {
        await resolveFullTrackForChartSong(song);
      } catch {
        // ignore prefetch errors
      }
    }
  };
  void worker();
}

export async function resolveFullTrackByQuery(
  query: string,
  meta?: { title?: string; artist?: string; artwork?: string; id?: string; previewUrl?: string }
): Promise<MusicTrack | null> {
  const cacheKey = meta?.id || `q:${query.toLocaleLowerCase('tr-TR')}`;
  const cached = resolvedChartCache.get(cacheKey);
  if (cached && cached.ytId && !badYtIds.has(cached.ytId)) return cached;

  try {
    const tracks = await searchMusicTracks(`${query} official audio`);
    const picked = pickBestCandidate(tracks, meta?.artist, meta?.title);
    if (picked && picked.ytId) {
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
