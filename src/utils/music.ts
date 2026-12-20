import type { ChartSong, MusicTrack, YouTubeVideo, YouTubeVideoDetails } from '../types/radio';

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

const OFFICIAL_LABEL_PATTERN =
  /(netd\s*m[uü]zik|eva\s*records|pasaj\s*m[uü]zik|poll\s*production|dmc|dogan\s*music|do[gğ]ulu|avrupa\s*m[uü]zik|istanbul\s*plak|esen\s*m[uü]zik|ulus\s*m[uü]zik|muzikplay|m[uü]zikplay|kalan\s*m[uü]zik|dokuz\s*sekiz|seyhan\s*m[uü]zik|emre\s*m[uü]zik|bonus\s*m[uü]zik|samsun\s*demir|turkuola|t[uü]rk[uü]ola|uzelli|arda\s*m[uü]zik|gnl\s*entertainment|hypers\s*music|sony\s*music|universal\s*music|warner\s*music|atlantic\s*records|interscope|republic\s*records|columbia\s*records|rca\s*records|def\s*jam|island\s*records|epic\s*records|capitol\s*records|vevo\b|-\s*topic$)/i;

const FAN_UPLOAD_CHANNEL_PATTERN =
  /(lyrics?|s[oö]zleri|s[oö]zler|letra|7clouds|hd\s*kay[iı]t|m[uü]zik\s*a[sş][iı][gğ][iı]|music\s*world|sound\s*mason|music\s*audios|deep\s*feelings|remixsos|remix|mashup|cover|slowed|reverb|nightcore|karaoke|8d\s*audio|lofi|lo-fi|beats?|edits?\b|arabesk\s*design|fan\s*(club|page|channel)?|arsiv|ar[sş]iv|kar[iı][sş][iı]k)/i;

const VARIANT_RULES: Array<{ allowRe: RegExp; badRe: RegExp }> = [
  { allowRe: /remix|remiks|rmx/i, badRe: /(^|[^a-z0-9])(remix|remiks|rmx|club\s*mix|deep\s*house|house\s*mix|trap\s*remix|drill\s*remix|techno\s*remix)([^a-z0-9]|$)/i },
  { allowRe: /mix|mashup|megamix|potpori|medley|non\s*-?\s*stop/i, badRe: /(^|[^a-z0-9])(mix|mashup|megamix|potpori|medley|nonstop|non-stop|mixtape)([^a-z0-9]|$)/i },
  { allowRe: /cover|ai\s*cover|yapay\s*zeka/i, badRe: /(^|[^a-z0-9])(cover|ai\s*cover|yapay\s*zeka|ai\s*versiyon|piano\s*cover|guitar\s*cover|tribute|parody|parodi)([^a-z0-9]|$)/i },
  { allowRe: /slowed|reverb|sped\s*up|speed\s*up|nightcore/i, badRe: /(slowed|reverb|sped\s*up|speed\s*up|nightcore|chipmunk|8d\s*audio|432\s*hz|bass\s*boosted|lo-?fi)/i },
  { allowRe: /karaoke|instrumental|enstr[uü]mantal|sozsuz|s[oö]zs[uü]z|beat/i, badRe: /(karaoke|instrumental|enstrumantal|sozsuz|type\s*beat|fl\s*studio|ableton|fon\s*muzik)/i },
  { allowRe: /live|canl[iı]|konser|concert|unplugged|akustik|acoustic|session/i, badRe: /(^|[^a-z0-9])(live|canli|konser|concert|unplugged|akustik|acoustic|session|rock'n\s*coke|mtv\s*vmas)([^a-z0-9]|$)/i },
  { allowRe: /versiyon|version|edit|bootleg|rework|remake|extended/i, badRe: /(^|[^a-z0-9])(versiyon|version|bootleg|flip|rework|remake|extended|edit\s*audio|audio\s*edit|reupload|unofficial|fan\s*made)([^a-z0-9]|$)/i },
  { allowRe: /1\s*saat|hour|playlist|alb[uü]m|album|derleme|full/i, badRe: /(1\s*saat|1\s*hour|10\s*hour|full\s*album|tam\s*album|playlist|karisik|derleme|en\s*iyi\s*20\d\d|en\s*cok\s*dinlenen|\d+\s*dakika|\d+\s*sarki)/i },
  { allowRe: /teaser|fragman|reaction|tepki|shorts?/i, badRe: /(^|[^a-z0-9])(teaser|fragman|reaction|tepki|shorts?|tiktok|choreography)([^a-z0-9]|$)/i },
];

function normalizeForMatch(input: string): string {
  return (input || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseDurationSeconds(duration?: string): number | null {
  if (!duration) return null;
  const parts = duration.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function hasDisallowedVariant(titleAndChannel: string, allowedContext: string): boolean {
  const normText = normalizeForMatch(titleAndChannel);
  const normAllowed = normalizeForMatch(allowedContext);
  for (const rule of VARIANT_RULES) {
    if (rule.badRe.test(normText) && !rule.allowRe.test(normAllowed)) {
      return true;
    }
  }
  return false;
}

function isOfficialChannelSignal(v: YouTubeVideo, artist?: string): {
  authentic: boolean;
  bonus: number;
} {
  const rawChannel = (v.channel || '').trim();
  const normChannel = normalizeForMatch(rawChannel);
  const cleanArtist = artist ? normalizeForMatch(artist.split(/[,&xX]/)[0]) : '';
  const isTopic = /\s*-\s*topic$/i.test(rawChannel);
  const isVevo = /vevo$/i.test(rawChannel) || normChannel.includes('vevo');
  const isLabel = OFFICIAL_LABEL_PATTERN.test(rawChannel);
  const isFanChannel = FAN_UPLOAD_CHANNEL_PATTERN.test(rawChannel) && !v.officialArtist && !isTopic && !isVevo;
  const channelMatchesArtist =
    Boolean(cleanArtist && cleanArtist.length >= 2) &&
    (normChannel === cleanArtist ||
      normChannel.replace(/\s*-\s*topic$/, '').replace(/\s*official$/, '').trim() === cleanArtist ||
      normChannel.includes(cleanArtist));

  if (v.officialArtist) {
    return { authentic: true, bonus: channelMatchesArtist ? 140 : 115 };
  }
  if (isTopic) {
    return { authentic: true, bonus: channelMatchesArtist ? 135 : 105 };
  }
  if (isVevo) {
    return { authentic: true, bonus: channelMatchesArtist ? 120 : 95 };
  }
  if (channelMatchesArtist && !isFanChannel) {
    return { authentic: true, bonus: 85 };
  }
  if (isLabel && !isFanChannel) {
    return { authentic: true, bonus: v.verified ? 78 : 62 };
  }
  if (v.verified && !isFanChannel) {
    return { authentic: true, bonus: 46 };
  }
  return { authentic: false, bonus: isFanChannel ? -90 : -15 };
}

function scoreRawVideo(v: YouTubeVideo, artist?: string, title?: string, userQuery?: string): number {
  if (!v.id || badYtIds.has(v.id)) return -9999;
  const combinedRaw = `${v.channel || ''} ${v.title || ''}`;
  const normCombined = normalizeForMatch(combinedRaw);
  const normTitle = normalizeForMatch(v.title || '');
  const allowedContext = `${title || ''} ${userQuery || ''}`;
  const normAllowed = normalizeForMatch(allowedContext);

  let score = 0;

  // 1. Channel authenticity comes FIRST (beats fake "(Official Audio)" reuploads!)
  const auth = isOfficialChannelSignal(v, artist);
  score += auth.bonus;

  // 2. Reject/penalize non-original variants unless explicitly requested
  for (const rule of VARIANT_RULES) {
    if (rule.badRe.test(normCombined) && !rule.allowRe.test(normAllowed)) {
      score -= 180;
    }
  }

  // Penalize fan lyric/sozleri uploads and drama/TV-series scene clips
  if (/(lyrics?|sozleri|sarki\s*soz|letra)/i.test(normTitle) && !v.officialArtist && !/lyrics?|soz/i.test(normAllowed)) {
    score -= 55;
  }
  if (/\b\d+\s*\.?\s*bolum\b/i.test(normTitle) && !/bolum/i.test(normAllowed)) {
    score -= 70;
  }

  // 3. Exact title & artist matching (Turkish-normalized)
  if (title) {
    const tNorm = normalizeForMatch(title);
    if (tNorm && normTitle.includes(tNorm)) score += 50;
    else if (tNorm && normCombined.includes(tNorm)) score += 30;
    else score -= 40;
  }
  if (artist) {
    const firstArtist = normalizeForMatch(artist.split(/[,&xX]/)[0]);
    if (firstArtist && normCombined.includes(firstArtist)) score += 28;
  } else if (userQuery) {
    const qNorm = normalizeForMatch(userQuery);
    const normChannel = normalizeForMatch(v.channel || '');
    if (qNorm && qNorm.length >= 3 && (normChannel === qNorm || normChannel.includes(qNorm))) {
      score += 65;
    }
  }

  // 4. Official title signals ONLY count on authentic channels (stops fake "Official Audio" uploaders!)
  if (auth.authentic) {
    if (/official\s*audio|\baudio\b/i.test(normTitle)) score += 24;
    else if (/official\s*music\s*video|official\s*video|resmi\s*klip/i.test(normTitle)) score += 18;
    else if (/official\s*visualizer/i.test(normTitle)) score += 14;
  }

  // 5. Realistic single-song duration
  const secs = parseDurationSeconds(v.duration);
  if (secs !== null) {
    if (secs >= 90 && secs <= 420) score += 20;
    else if (secs >= 65 && secs <= 480) score += 6;
    else if (secs > 600 || secs < 55) score -= 140;
    else score -= 45;
  }

  return score;
}

async function searchMusicRawVideos(query: string): Promise<YouTubeVideo[]> {
  const clean = query.trim();
  if (!clean) return [];
  const res = await fetch(
    `/api/youtube/search?q=${encodeURIComponent(clean)}&type=videos`
  );
  if (!res.ok) throw new Error('music-search-failed');
  const data = (await res.json()) as { videos?: YouTubeVideo[] };
  const videos = Array.isArray(data.videos) ? data.videos : [];
  return videos.filter((v) => v && v.id && !v.isLive && !v.isShort).slice(0, 30);
}

function pickBestRawVideo(
  videos: YouTubeVideo[],
  artist?: string,
  title?: string,
  userQuery?: string
): MusicTrack | null {
  const valid = videos.filter((v) => v.id && !badYtIds.has(v.id));
  if (valid.length === 0) return null;
  let best = valid[0];
  let bestScore = scoreRawVideo(best, artist, title, userQuery);
  for (let i = 1; i < valid.length; i++) {
    const s = scoreRawVideo(valid[i], artist, title, userQuery);
    if (s > bestScore) {
      bestScore = s;
      best = valid[i];
    }
  }
  return youtubeVideoToMusicTrack(best);
}

export async function searchMusicTracks(query: string): Promise<MusicTrack[]> {
  const rawVideos = await searchMusicRawVideos(query);
  const allowLong = /(1\s*saat|hour|mix|playlist|alb[uü]m|konser|full)/i.test(query);

  // Filter out obvious non-original uploads & long mixes/compilations unless user asked for them
  const cleanVideos = rawVideos.filter((v) => {
    if (!v.id || badYtIds.has(v.id)) return false;
    const secs = parseDurationSeconds(v.duration);
    if (!allowLong && secs !== null && (secs > 480 || secs < 65)) return false;
    if (hasDisallowedVariant(`${v.channel || ''} ${v.title || ''}`, query)) return false;
    return true;
  });

  const pool = cleanVideos.length >= 3 ? cleanVideos : rawVideos.filter((v) => v.id && !badYtIds.has(v.id));
  const ranked = [...pool].sort(
    (a, b) => scoreRawVideo(b, undefined, undefined, query) - scoreRawVideo(a, undefined, undefined, query)
  );
  return ranked.map(youtubeVideoToMusicTrack);
}

export async function findAlternateEmbeddableTrack(
  artist: string,
  title: string,
  excludeIds: Set<string>
): Promise<MusicTrack | null> {
  const queries = [
    `${artist} ${title}`,
    `${artist} ${title} audio`,
    `${artist} ${title} official`,
  ];
  for (const q of queries) {
    try {
      const rawVideos = await searchMusicRawVideos(q);
      const filtered = rawVideos.filter(
        (v) => v.id && !excludeIds.has(v.id) && !badYtIds.has(v.id)
      );
      const picked = pickBestRawVideo(filtered, artist, title, `${artist} ${title}`);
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
      // Clean artist + title search avoids fake "(Official Audio)" reuploads & AI covers!
      const rawVideos = await searchMusicRawVideos(`${song.artist} ${song.title}`);
      const picked = pickBestRawVideo(rawVideos, song.artist, song.title, `${song.artist} ${song.title}`);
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
 * Speculatively resolves a single chart song when hovered/touched so tap-to-play is instantaneous.
 */
export function warmChartSong(song: ChartSong): void {
  if (!song) return;
  const cached = getCachedChartTrack(song);
  if (cached) {
    prefetchDirectAudioStream(cached);
    return;
  }
  void resolveFullTrackForChartSong(song)
    .then((resolved) => {
      if (resolved) prefetchDirectAudioStream(resolved);
    })
    .catch(() => {});
}

/**
 * Gently warms up the top N chart songs with bounded 2-way concurrency
 * so tapping popular songs feels instant without competing with user actions.
 */
export function prefetchChartTracks(songs: ChartSong[], limit = 5, shouldStop?: () => boolean): void {
  const targets = songs.slice(0, limit);
  if (targets.length === 0) return;

  void (async () => {
    for (const song of targets) {
      if (shouldStop?.()) return;
      try {
        const cached = getCachedChartTrack(song);
        const resolved = cached || (await resolveFullTrackForChartSong(song));
        if (resolved && !shouldStop?.()) {
          prefetchDirectAudioStream(resolved);
        }
      } catch {
        // ignore prefetch errors
      }
      await new Promise((r) => setTimeout(r, 180));
    }
  })();
}

export async function resolveFullTrackByQuery(
  query: string,
  meta?: { title?: string; artist?: string; artwork?: string; id?: string; previewUrl?: string }
): Promise<MusicTrack | null> {
  const cacheKey = meta?.id || `q:${query.toLocaleLowerCase('tr-TR')}`;
  const cached = resolvedChartCache.get(cacheKey);
  if (cached && cached.ytId && !badYtIds.has(cached.ytId)) return cached;

  try {
    const cleanQuery = query.replace(/\s+official\s+audio$/i, '').trim();
    const rawVideos = await searchMusicRawVideos(cleanQuery);
    const picked = pickBestRawVideo(rawVideos, meta?.artist, meta?.title, cleanQuery);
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

// Fast LRU cache & hover-prewarm for YouTube Watch details + related videos
export interface YtWatchPayload {
  video?: YouTubeVideoDetails;
  related?: YouTubeVideo[];
}

const ytWatchCache = new Map<string, YtWatchPayload>();
const ytWatchInFlight = new Map<string, Promise<YtWatchPayload | null>>();

export function getCachedYtWatch(videoId: string): YtWatchPayload | null {
  return ytWatchCache.get(videoId) || null;
}

export async function fetchYtWatchCached(videoId: string): Promise<YtWatchPayload | null> {
  if (!videoId) return null;
  const cached = ytWatchCache.get(videoId);
  if (cached) return cached;

  const existing = ytWatchInFlight.get(videoId);
  if (existing) return existing;

  const req = fetch(`/api/youtube/watch?id=${encodeURIComponent(videoId)}`)
    .then((res) => (res.ok ? (res.json() as Promise<YtWatchPayload>) : null))
    .then((data) => {
      if (data && (data.video || Array.isArray(data.related))) {
        if (ytWatchCache.size >= 40) {
          const oldest = ytWatchCache.keys().next().value;
          if (oldest) ytWatchCache.delete(oldest);
        }
        ytWatchCache.set(videoId, data);
      }
      return data;
    })
    .catch(() => null)
    .finally(() => {
      ytWatchInFlight.delete(videoId);
    });

  ytWatchInFlight.set(videoId, req);
  return req;
}

export function warmYtWatch(videoId: string): void {
  if (!videoId || ytWatchCache.has(videoId) || ytWatchInFlight.has(videoId)) return;
  void fetchYtWatchCached(videoId);
}

export interface YTPlayerChapter {
  seconds: number;
  label: string;
  title: string;
}

export function parseVideoChapters(description?: string): YTPlayerChapter[] {
  if (!description) return [];
  const chapters: YTPlayerChapter[] = [];
  const seen = new Set<number>();
  const lines = description.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.length > 140) continue;
    const match = /^(?:\[|\()?((?:\d{1,2}:)?\d{1,2}:\d{2})(?:\]|\))?\s*[-–—:|•]?\s*(.+)$/.exec(line);
    if (!match) continue;
    const timeStr = match[1];
    const title = match[2].replace(/^[-–—:|•\s]+/, '').trim();
    if (!title || title.length < 2) continue;
    const parts = timeStr.split(':').map(Number);
    if (parts.some((n) => !Number.isFinite(n))) continue;
    let seconds = 0;
    if (parts.length === 2) {
      seconds = parts[0] * 60 + parts[1];
    } else if (parts.length === 3) {
      seconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
    } else {
      continue;
    }
    if (seen.has(seconds)) continue;
    seen.add(seconds);
    chapters.push({ seconds, label: timeStr, title });
    if (chapters.length >= 25) break;
  }
  return chapters.length >= 2 ? chapters : [];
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
  setPlaybackRate?: (suggestedRate: number) => void;
  getPlaybackRate?: () => number;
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

export interface ResolvedAudioStream {
  found: boolean;
  scId?: string;
  hlsUrl?: string;
  mp3Url?: string;
  durationSec?: number;
  title?: string;
  user?: string;
}

const directAudioCache = new Map<string, ResolvedAudioStream>();
const directAudioInFlight = new Map<string, Promise<ResolvedAudioStream>>();

function getDirectAudioCacheKey(artist: string, title: string, durSec?: number | null): string {
  return `${normalizeForMatch(artist)}|${normalizeForMatch(title)}|${durSec || 0}`;
}

export function getCachedDirectAudioStream(track: MusicTrack): ResolvedAudioStream | null {
  const durSec = parseDurationSeconds(track.duration);
  const key = getDirectAudioCacheKey(track.artist, track.title, durSec);
  return directAudioCache.get(key) || null;
}

export async function resolveDirectAudioStream(
  track: MusicTrack,
  options?: { bypassCache?: boolean }
): Promise<ResolvedAudioStream> {
  const durSec = parseDurationSeconds(track.duration);
  const key = getDirectAudioCacheKey(track.artist, track.title, durSec);
  const bypass = Boolean(options?.bypassCache);
  if (!bypass) {
    const cached = directAudioCache.get(key);
    if (cached) return cached;

    const existing = directAudioInFlight.get(key);
    if (existing) return existing;
  } else {
    directAudioCache.delete(key);
  }

  const q = `${track.artist} ${track.title}`.trim();
  const params = new URLSearchParams({
    q,
    artist: track.artist || '',
    title: track.title || '',
  });
  if (durSec && durSec >= 45 && durSec <= 600) {
    params.set('dur', String(durSec));
  }
  if (bypass) {
    params.set('_t', String(Date.now()));
  }

  const req = fetch(`/api/music/stream-resolve?${params.toString()}`, {
    cache: bypass ? 'no-store' : 'default',
  })
    .then((res) => (res.ok ? (res.json() as Promise<ResolvedAudioStream>) : { found: false }))
    .then((data) => {
      if (data.found) {
        if (directAudioCache.size >= 150) {
          const first = directAudioCache.keys().next().value;
          if (first) directAudioCache.delete(first);
        }
        directAudioCache.set(key, data);
      } else if (!bypass) {
        directAudioCache.set(key, data);
      }
      return data;
    })
    .catch(() => ({ found: false }))
    .finally(() => {
      if (directAudioInFlight.get(key) === req) {
        directAudioInFlight.delete(key);
      }
    });

  if (!bypass) {
    directAudioInFlight.set(key, req);
  }
  return req;
}

export function prefetchDirectAudioStream(track: MusicTrack | null | undefined): void {
  if (!track) return;
  if (getCachedDirectAudioStream(track)) return;
  void resolveDirectAudioStream(track).catch(() => {});
}
