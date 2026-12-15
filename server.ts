import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const RADIO_HOSTS = ['de1', 'de2', 'nl1', 'at1', 'fi1'];

let stationsCache: { timestamp: number; data: unknown[] } | null = null;
const CACHE_TTL_MS = 10 * 60 * 1000;

function isSafePublicUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^0\./.test(host)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function fetchTurkishStations(): Promise<unknown[]> {
  if (stationsCache && Date.now() - stationsCache.timestamp < CACHE_TTL_MS) {
    return stationsCache.data;
  }

  for (const host of RADIO_HOSTS) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const apiUrl = `https://${host}.api.radio-browser.info/json/stations/bycountrycodeexact/TR?hidebroken=true&order=clickcount&reverse=true&limit=1500`;
      const response = await fetch(apiUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'TurkiyeRadyolariPWA/1.0',
          Accept: 'application/json',
        },
      });
      clearTimeout(timeout);
      if (!response.ok) continue;
      const data = await response.json();
      if (Array.isArray(data) && data.length > 0) {
        const slim = data.map((s: Record<string, unknown>) => ({
          stationuuid: s.stationuuid,
          name: s.name,
          url_resolved: s.url_resolved,
          favicon: s.favicon,
          homepage: s.homepage,
          tags: s.tags,
          bitrate: s.bitrate,
          codec: s.codec,
          state: s.state,
          clickcount: s.clickcount,
          votes: s.votes,
        }));
        stationsCache = { timestamp: Date.now(), data: slim };
        return slim;
      }
    } catch {
      clearTimeout(timeout);
    }
  }

  if (stationsCache) {
    return stationsCache.data;
  }
  throw new Error('Radio Browser API mirrors unreachable');
}

interface RawTvChannel {
  id: string;
  name: string;
  url: string;
  logo: string;
  group: string;
  quality: string;
  geoBlocked?: boolean;
  not247?: boolean;
  alts?: string[];
}

let tvCache: { timestamp: number; data: RawTvChannel[] } | null = null;
const TV_CACHE_TTL_MS = 15 * 60 * 1000;

function parseExtinfAttr(line: string, attr: string): string {
  const re = new RegExp(`${attr}="([^"]*)"`, 'i');
  const m = re.exec(line);
  return m ? m[1].trim() : '';
}

function qualityScore(q: string): number {
  const m = /(\d{3,4})p/i.exec(q);
  return m ? Number(m[1]) : 0;
}

function parseTurkishM3u(m3uText: string): RawTvChannel[] {
  const lines = m3uText.split(/\r?\n/);
  const rawList: RawTvChannel[] = [];
  let pendingInfo = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      pendingInfo = line;
      continue;
    }
    if (line.startsWith('#')) {
      continue;
    }
    if (pendingInfo && /^https?:\/\//i.test(line)) {
      const safeStream = isSafePublicUrl(line);
      if (safeStream) {
        const commaIdx = pendingInfo.lastIndexOf(',');
        const rawTitle = commaIdx >= 0 ? pendingInfo.slice(commaIdx + 1).trim() : '';
        const qualityMatch = /\((\d{3,4}p)\)/i.exec(rawTitle);
        const quality = qualityMatch ? qualityMatch[1] : '';
        const geoBlocked = /\[Geo-blocked\]/i.test(rawTitle);
        const not247 = /\[Not 24\/7\]/i.test(rawTitle);
        const cleanName = rawTitle
          .replace(/\((\d{3,4}p|Turkiye|Türkiye)\)/gi, '')
          .replace(/\[(Geo-blocked|Not 24\/7)\]/gi, '')
          .replace(/\s+/g, ' ')
          .trim();

        const tvgId = parseExtinfAttr(pendingInfo, 'tvg-id');
        const tvgLogo = parseExtinfAttr(pendingInfo, 'tvg-logo');
        const groupTitle = parseExtinfAttr(pendingInfo, 'group-title') || 'General';
        const safeLogo = tvgLogo && isSafePublicUrl(tvgLogo)
          ? (tvgLogo.startsWith('http://') ? `/api/logo?url=${encodeURIComponent(tvgLogo)}` : tvgLogo)
          : '';

        if (cleanName) {
          rawList.push({
            id: tvgId || `tv-${rawList.length + 1}`,
            name: cleanName,
            url: safeStream.toString(),
            logo: safeLogo,
            group: groupTitle,
            quality,
            geoBlocked,
            not247,
          });
        }
      }
      pendingInfo = '';
    } else {
      pendingInfo = '';
    }
  }

  // Deduplicate by normalized name while preserving alternatives
  const byName = new Map<string, RawTvChannel>();
  for (const ch of rawList) {
    const key = ch.name.toLowerCase().replace(/\s+(hd|sd|fhd|uhd|4k)$/i, '').replace(/[^a-z0-9çğıöşü]/gi, '');
    if (!key) continue;
    const prev = byName.get(key);
    if (!prev) {
      byName.set(key, { ...ch, alts: [] });
    } else {
      const chBetter =
        qualityScore(ch.quality) > qualityScore(prev.quality) ||
        (qualityScore(ch.quality) === qualityScore(prev.quality) &&
          ch.url.startsWith('https://') &&
          !prev.url.startsWith('https://'));

      if (chBetter) {
        const alts = Array.from(new Set([prev.url, ...(prev.alts || [])])).filter((u) => u !== ch.url).slice(0, 3);
        byName.set(key, {
          ...ch,
          logo: ch.logo || prev.logo,
          group: ch.group !== 'Undefined' ? ch.group : prev.group,
          alts,
        });
      } else {
        prev.logo = prev.logo || ch.logo;
        const alts = Array.from(new Set([...(prev.alts || []), ch.url])).filter((u) => u !== prev.url).slice(0, 3);
        prev.alts = alts;
      }
    }
  }

  return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}

async function fetchTurkishTvChannels(): Promise<RawTvChannel[]> {
  if (tvCache && Date.now() - tvCache.timestamp < TV_CACHE_TTL_MS) {
    return tvCache.data;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch('https://iptv-org.github.io/iptv/countries/tr.m3u', {
      signal: controller.signal,
      headers: {
        'User-Agent': 'TurkiyeRadyolariPWA/1.0',
        Accept: 'text/plain,*/*',
      },
    });
    clearTimeout(timeout);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    const parsed = parseTurkishM3u(text);
    if (parsed.length > 0) {
      tvCache = { timestamp: Date.now(), data: parsed };
      return parsed;
    }
    throw new Error('Empty TV list');
  } catch (err) {
    clearTimeout(timeout);
    if (tvCache) return tvCache.data;
    throw err;
  }
}

interface YouTubeVideoItem {
  id: string;
  title: string;
  channel: string;
  channelAvatar?: string;
  thumbnail: string;
  duration?: string;
  views?: string;
  published?: string;
  isLive?: boolean;
}

const YOUTUBE_CATEGORY_CONFIG: Record<string, { query: string; liveOnly?: boolean }> = {
  all: { query: 'türkiye popüler videolar' },
  muzik: { query: 'türkçe müzik klipleri' },
  canli: { query: 'türkiye canlı yayın', liveOnly: true },
  haber: { query: 'son dakika haber türkiye' },
  spor: { query: 'türkiye spor özetleri' },
  eglence: { query: 'türkçe komedi eğlence' },
  oyun: { query: 'türkçe oyun videoları' },
  podcast: { query: 'türkçe podcast sohbet' },
  belgesel: { query: 'türkçe belgesel izle' },
  teknoloji: { query: 'teknoloji inceleme türkçe' },
};

const ytSearchCache = new Map<string, { timestamp: number; videos: YouTubeVideoItem[] }>();
const YT_CACHE_TTL_MS = 5 * 60 * 1000;
const YT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7',
  Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+667',
};

function sanitizeYtImageUrl(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const normalized = s.startsWith('//') ? `https:${s}` : s;
  try {
    const u = new URL(normalized);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    if (!/(^|\.)(ytimg\.com|ggpht\.com|googleusercontent\.com)$/i.test(u.hostname)) return '';
    return u.protocol === 'http:' ? normalized.replace(/^http:/, 'https:') : normalized;
  } catch {
    return '';
  }
}

function extractYtInitialData(html: string): Record<string, unknown> | null {
  const marker = 'var ytInitialData = ';
  const idx = html.indexOf(marker);
  if (idx === -1) return null;
  const start = idx + marker.length;
  const end = html.indexOf(';</script>', start);
  if (end === -1) return null;
  try {
    return JSON.parse(html.slice(start, end)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function ytRunsText(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const n = node as { simpleText?: unknown; content?: unknown; runs?: Array<{ text?: string }> };
  if (typeof n.simpleText === 'string') return n.simpleText;
  if (typeof n.content === 'string') return n.content;
  if (Array.isArray(n.runs)) return n.runs.map((r) => r.text || '').join('');
  return '';
}

function parseYtSearchRenderer(v: Record<string, unknown>): YouTubeVideoItem | null {
  const id = String(v.videoId || '');
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) return null;
  const title = ytRunsText(v.title).trim();
  if (!title) return null;
  const channel = ytRunsText(v.ownerText) || ytRunsText(v.longBylineText) || 'YouTube';
  const duration = ytRunsText(v.lengthText).trim() || undefined;
  const badges = Array.isArray(v.badges) ? (v.badges as Array<Record<string, unknown>>) : [];
  const badgeLive = badges.some((b) => {
    const style = String((b.metadataBadgeRenderer as { style?: string } | undefined)?.style || '');
    const label = String((b.metadataBadgeRenderer as { label?: string } | undefined)?.label || '');
    return style.includes('LIVE') || /canl[ıi]|live/i.test(label);
  });
  const thumbOverlays = Array.isArray(v.thumbnailOverlays)
    ? (v.thumbnailOverlays as Array<Record<string, unknown>>)
    : [];
  const overlayLive = thumbOverlays.some((o) => {
    const st = (o.thumbnailOverlayTimeStatusRenderer as { style?: string } | undefined)?.style;
    return st === 'LIVE';
  });
  const isLive = Boolean(badgeLive || overlayLive || !duration);
  const views = ytRunsText(v.shortViewCountText) || ytRunsText(v.viewCountText) || undefined;
  const published = ytRunsText(v.publishedTimeText) || undefined;

  const thumbs = (v.thumbnail as { thumbnails?: Array<{ url?: string }> } | undefined)?.thumbnails || [];
  const rawThumb = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  const thumbnail = sanitizeYtImageUrl(rawThumb) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

  const avatarThumbs =
    (
      v.channelThumbnailSupportedRenderers as
        | { channelThumbnailWithLinkRenderer?: { thumbnail?: { thumbnails?: Array<{ url?: string }> } } }
        | undefined
    )?.channelThumbnailWithLinkRenderer?.thumbnail?.thumbnails || [];
  const channelAvatar = sanitizeYtImageUrl(avatarThumbs[avatarThumbs.length - 1]?.url) || undefined;

  return {
    id,
    title,
    channel,
    channelAvatar,
    thumbnail,
    duration,
    views,
    published,
    isLive,
  };
}

function parseYtLockupViewModel(l: Record<string, unknown>): YouTubeVideoItem | null {
  const id = String(l.contentId || '');
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) return null;
  const meta = (l.metadata as { lockupMetadataViewModel?: Record<string, unknown> } | undefined)
    ?.lockupMetadataViewModel;
  if (!meta) return null;
  const title = ytRunsText(meta.title).trim();
  if (!title) return null;

  const rows =
    (
      meta.metadata as
        | { contentMetadataViewModel?: { metadataRows?: Array<{ metadataParts?: Array<{ text?: { content?: string } }> }> } }
        | undefined
    )?.contentMetadataViewModel?.metadataRows || [];

  const channel = rows[0]?.metadataParts?.[0]?.text?.content?.trim() || 'YouTube';
  const row1Parts = rows[1]?.metadataParts || [];
  const views = row1Parts[0]?.text?.content?.trim() || undefined;
  const published = row1Parts[1]?.text?.content?.trim() || undefined;

  const thumbSources =
    (
      l.contentImage as
        | {
            thumbnailViewModel?: {
              image?: { sources?: Array<{ url?: string }> };
              overlays?: Array<{
                thumbnailBottomOverlayViewModel?: {
                  badges?: Array<{ thumbnailBadgeViewModel?: { text?: string; badgeStyle?: string } }>;
                };
              }>;
            };
          }
        | undefined
    )?.thumbnailViewModel;

  const sources = thumbSources?.image?.sources || [];
  const thumbnail =
    sanitizeYtImageUrl(sources[sources.length - 1]?.url) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

  const badge = thumbSources?.overlays?.[0]?.thumbnailBottomOverlayViewModel?.badges?.[0]?.thumbnailBadgeViewModel;
  const duration = badge?.text?.trim() || undefined;
  const isLive = Boolean(badge?.badgeStyle?.includes('LIVE') || /canl[ıi]|live/i.test(duration || ''));

  const avatarSources =
    (
      meta.image as
        | { decoratedAvatarViewModel?: { avatar?: { avatarViewModel?: { image?: { sources?: Array<{ url?: string }> } } } } }
        | undefined
    )?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image?.sources || [];
  const channelAvatar = sanitizeYtImageUrl(avatarSources[avatarSources.length - 1]?.url) || undefined;

  return {
    id,
    title,
    channel,
    channelAvatar,
    thumbnail,
    duration: isLive ? undefined : duration,
    views,
    published,
    isLive,
  };
}

async function fetchYouTubeSearch(queryText: string, liveOnly = false): Promise<YouTubeVideoItem[]> {
  const cacheKey = `${liveOnly ? 'live:' : ''}${queryText.toLowerCase()}`;
  const cached = ytSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < YT_CACHE_TTL_MS) {
    return cached.videos;
  }

  const params = new URLSearchParams({
    search_query: queryText,
    gl: 'TR',
    hl: 'tr',
  });
  if (liveOnly) {
    params.set('sp', 'EgJAAQ%3D%3D');
  }
  const url = `https://www.youtube.com/results?${params.toString().replace('sp=EgJAAQ%253D%253D', 'sp=EgJAAQ%3D%3D')}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: YT_HEADERS,
    });
    clearTimeout(timeout);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const html = await response.text();
    const data = extractYtInitialData(html);
    if (!data) throw new Error('ytInitialData missing');

    const contents =
      (
        data.contents as {
          twoColumnSearchResultsRenderer?: {
            primaryContents?: { sectionListRenderer?: { contents?: Array<Record<string, unknown>> } };
          };
        }
      )?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];

    const videos: YouTubeVideoItem[] = [];
    const seen = new Set<string>();
    for (const sec of contents) {
      const items =
        (sec.itemSectionRenderer as { contents?: Array<Record<string, unknown>> } | undefined)?.contents || [];
      for (const item of items) {
        if (item.videoRenderer) {
          const parsed = parseYtSearchRenderer(item.videoRenderer as Record<string, unknown>);
          if (parsed && !seen.has(parsed.id)) {
            seen.add(parsed.id);
            videos.push(parsed);
          }
        }
      }
    }

    if (ytSearchCache.size > 100) {
      const oldestKey = ytSearchCache.keys().next().value;
      if (oldestKey) ytSearchCache.delete(oldestKey);
    }
    ytSearchCache.set(cacheKey, { timestamp: Date.now(), videos });
    return videos;
  } catch (err) {
    clearTimeout(timeout);
    if (cached) return cached.videos;
    throw err;
  }
}

async function fetchYouTubeWatchDetails(videoId: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&gl=TR&hl=tr`;
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`
    )}&format=json`;

    const [watchRes, oembedRes] = await Promise.all([
      fetch(watchUrl, { signal: controller.signal, headers: YT_HEADERS }),
      fetch(oembedUrl, { signal: controller.signal }).catch(() => null),
    ]);
    clearTimeout(timeout);

    const embeddable = oembedRes ? oembedRes.ok : true;
    const oembedData =
      oembedRes && oembedRes.ok
        ? ((await oembedRes.json().catch(() => null)) as { title?: string; author_name?: string } | null)
        : null;

    if (!watchRes.ok) {
      return {
        video: {
          id: videoId,
          title: oembedData?.title || 'YouTube Videosu',
          channel: oembedData?.author_name || 'YouTube',
          thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          embeddable,
        },
        related: [] as YouTubeVideoItem[],
      };
    }

    const html = await watchRes.text();
    const data = extractYtInitialData(html);
    const twoCol = data?.contents as
      | {
          twoColumnWatchNextResults?: {
            results?: { results?: { contents?: Array<Record<string, unknown>> } };
            secondaryResults?: { secondaryResults?: { results?: Array<Record<string, unknown>> } };
          };
        }
      | undefined;

    const primary = twoCol?.twoColumnWatchNextResults?.results?.results?.contents || [];
    const pInfo = primary[0]?.videoPrimaryInfoRenderer as Record<string, unknown> | undefined;
    const sInfo = primary[1]?.videoSecondaryInfoRenderer as Record<string, unknown> | undefined;

    const owner = (sInfo?.owner as { videoOwnerRenderer?: Record<string, unknown> } | undefined)?.videoOwnerRenderer;
    const avatarThumbs =
      (owner?.thumbnail as { thumbnails?: Array<{ url?: string }> } | undefined)?.thumbnails || [];

    const title = ytRunsText(pInfo?.title).trim() || oembedData?.title || 'YouTube Videosu';
    const views =
      ytRunsText(
        (pInfo?.viewCount as { videoViewCountRenderer?: { viewCount?: unknown } } | undefined)
          ?.videoViewCountRenderer?.viewCount
      ).trim() || undefined;
    const published = ytRunsText(pInfo?.dateText).trim() || undefined;
    const channel = ytRunsText(owner?.title).trim() || oembedData?.author_name || 'YouTube';
    const subscribers = ytRunsText(owner?.subscriberCountText).trim() || undefined;
    const channelAvatar = sanitizeYtImageUrl(avatarThumbs[avatarThumbs.length - 1]?.url) || undefined;
    const description = ytRunsText(sInfo?.attributedDescription).trim() || undefined;

    const secResults = twoCol?.twoColumnWatchNextResults?.secondaryResults?.secondaryResults?.results || [];
    const related: YouTubeVideoItem[] = [];
    const seen = new Set<string>([videoId]);

    const collectItem = (item: Record<string, unknown>) => {
      if (item.lockupViewModel) {
        const parsed = parseYtLockupViewModel(item.lockupViewModel as Record<string, unknown>);
        if (parsed && !seen.has(parsed.id)) {
          seen.add(parsed.id);
          related.push(parsed);
        }
      } else if (item.compactVideoRenderer) {
        const parsed = parseYtSearchRenderer(item.compactVideoRenderer as Record<string, unknown>);
        if (parsed && !seen.has(parsed.id)) {
          seen.add(parsed.id);
          related.push(parsed);
        }
      }
    };

    for (const sec of secResults) {
      if (sec.itemSectionRenderer) {
        const inner = (sec.itemSectionRenderer as { contents?: Array<Record<string, unknown>> }).contents || [];
        for (const item of inner) collectItem(item);
      } else {
        collectItem(sec);
      }
    }

    return {
      video: {
        id: videoId,
        title,
        channel,
        channelAvatar,
        thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        views,
        published,
        subscribers,
        description,
        embeddable,
      },
      related: related.slice(0, 20),
    };
  } catch (err) {
    clearTimeout(timeout);
    throw err;
  }
}

async function readIcyTitle(streamUrl: URL): Promise<string | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch(streamUrl.toString(), {
      signal: controller.signal,
      headers: {
        'Icy-MetaData': '1',
        'User-Agent': 'TurkiyeRadyolariPWA/1.0',
      },
    });
    const metaint = Number(response.headers.get('icy-metaint'));
    if (!metaint || !Number.isFinite(metaint) || metaint > 262144 || !response.body) {
      controller.abort();
      return null;
    }

    const reader = response.body.getReader();
    let buffer = new Uint8Array(0);
    const appendChunk = (chunk: Uint8Array) => {
      const next = new Uint8Array(buffer.length + chunk.length);
      next.set(buffer);
      next.set(chunk, buffer.length);
      buffer = next;
    };

    while (buffer.length < metaint + 1) {
      const { value, done } = await reader.read();
      if (done || !value) {
        controller.abort();
        return null;
      }
      appendChunk(value);
    }

    const metaLength = buffer[metaint] * 16;
    if (metaLength === 0) {
      controller.abort();
      return null;
    }

    while (buffer.length < metaint + 1 + metaLength) {
      const { value, done } = await reader.read();
      if (done || !value) {
        controller.abort();
        return null;
      }
      appendChunk(value);
    }

    const metaSlice = buffer.slice(metaint + 1, metaint + 1 + metaLength);
    const metaText = new TextDecoder('utf-8').decode(metaSlice).replace(/\0+$/, '');
    const match = /StreamTitle='([^']*)'/.exec(metaText);
    controller.abort();
    const title = match ? match[1].trim() : '';
    return title && title !== '-' ? title : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/stations', async (_req, res) => {
    try {
      const stations = await fetchTurkishStations();
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({ stations });
    } catch {
      res.status(502).json({ error: 'İstasyon listesi alınamadı' });
    }
  });

  app.get('/api/tv', async (_req, res) => {
    try {
      const channels = await fetchTurkishTvChannels();
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({ channels });
    } catch {
      res.status(502).json({ error: 'TV kanalları alınamadı' });
    }
  });

  app.get('/api/hls', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const safeUrl = isSafePublicUrl(rawUrl);
    if (!safeUrl) {
      res.status(400).send('Invalid HLS URL');
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    req.on('close', () => {
      clearTimeout(timeout);
      controller.abort();
    });

    try {
      const upstream = await fetch(safeUrl.toString(), {
        signal: controller.signal,
        redirect: 'follow',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: '*/*',
        },
      });
      clearTimeout(timeout);

      const finalUrl = isSafePublicUrl(upstream.url || safeUrl.toString());
      if (!finalUrl || !upstream.ok || !upstream.body) {
        res.status(502).send('HLS upstream unavailable');
        return;
      }

      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      const isPlaylist =
        ct.includes('mpegurl') ||
        ct.includes('m3u') ||
        /\.m3u8?(\?|$)/i.test(finalUrl.pathname);

      if (isPlaylist) {
        const text = await upstream.text();
        if (text.length > 2 * 1024 * 1024) {
          res.status(502).send('Playlist too large');
          return;
        }
        const rewritten = text
          .split(/\r?\n/)
          .map((rawLine) => {
            const line = rawLine.trim();
            if (!line) return rawLine;
            if (line.startsWith('#')) {
              return rawLine.replace(/URI="([^"]+)"/gi, (full, relUri: string) => {
                try {
                  const abs = new URL(relUri, finalUrl).toString();
                  if (!isSafePublicUrl(abs)) return full;
                  return `URI="/api/hls?url=${encodeURIComponent(abs)}"`;
                } catch {
                  return full;
                }
              });
            }
            try {
              const abs = new URL(line, finalUrl).toString();
              if (!isSafePublicUrl(abs)) return rawLine;
              return `/api/hls?url=${encodeURIComponent(abs)}`;
            } catch {
              return rawLine;
            }
          })
          .join('\n');

        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.send(rewritten);
        return;
      }

      res.setHeader('Content-Type', ct || 'video/mp2t');
      res.setHeader('Cache-Control', 'public, max-age=30');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.flushHeaders?.();

      const reader = upstream.body.getReader();
      while (!controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          const ok = res.write(value);
          if (!ok) {
            await new Promise<void>((resolve) => res.once('drain', resolve));
          }
        }
      }
      if (!res.writableEnded) res.end();
    } catch {
      clearTimeout(timeout);
      if (!res.headersSent) {
        res.status(502).send('HLS connection failed');
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.get('/api/youtube/search', async (req, res) => {
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
    const rawCat = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : 'all';
    const catConfig = YOUTUBE_CATEGORY_CONFIG[rawCat] || YOUTUBE_CATEGORY_CONFIG.all;

    const searchQuery = rawQuery || catConfig.query;
    const liveOnly = !rawQuery && Boolean(catConfig.liveOnly);

    try {
      const videos = await fetchYouTubeSearch(searchQuery, liveOnly);
      res.setHeader('Cache-Control', 'public, max-age=180');
      res.json({ videos });
    } catch {
      res.status(502).json({ error: 'YouTube videoları yüklenemedi' });
    }
  });

  app.get('/api/youtube/suggest', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
    if (!q) {
      res.json({ suggestions: [] });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    try {
      const params = new URLSearchParams({
        client: 'firefox',
        ds: 'yt',
        hl: 'tr',
        gl: 'TR',
        q,
      });
      const response = await fetch(`https://suggestqueries.google.com/complete/search?${params.toString()}`, {
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!response.ok) {
        res.json({ suggestions: [] });
        return;
      }
      const data = (await response.json()) as [string, string[]];
      const suggestions = Array.isArray(data?.[1])
        ? data[1].filter((s): s is string => typeof s === 'string').slice(0, 8)
        : [];
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({ suggestions });
    } catch {
      clearTimeout(timeout);
      res.json({ suggestions: [] });
    }
  });

  app.get('/api/youtube/watch', async (req, res) => {
    const videoId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      res.status(400).json({ error: 'Geçersiz video kimliği' });
      return;
    }
    try {
      const details = await fetchYouTubeWatchDetails(videoId);
      res.setHeader('Cache-Control', 'public, max-age=180');
      res.json(details);
    } catch {
      res.status(502).json({ error: 'Video detayları alınamadı' });
    }
  });

  app.get('/api/icy', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const safeUrl = isSafePublicUrl(rawUrl);
    if (!safeUrl) {
      res.status(400).json({ song: null });
      return;
    }
    const song = await readIcyTitle(safeUrl);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ song });
  });

  app.get('/api/logo', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const safeUrl = isSafePublicUrl(rawUrl);
    if (!safeUrl) {
      res.status(400).end();
      return;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    try {
      const upstream = await fetch(safeUrl.toString(), {
        signal: controller.signal,
        headers: { 'User-Agent': 'TurkiyeRadyolariPWA/1.0' },
      });
      clearTimeout(timeout);
      if (!upstream.ok) {
        res.status(404).end();
        return;
      }
      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      if (!ct.startsWith('image/')) {
        res.status(404).end();
        return;
      }
      const arr = await upstream.arrayBuffer();
      if (arr.byteLength === 0 || arr.byteLength > 1024 * 1024) {
        res.status(404).end();
        return;
      }
      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(Buffer.from(arr));
    } catch {
      clearTimeout(timeout);
      if (!res.headersSent) res.status(404).end();
    }
  });

  app.get('/api/stream', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const safeUrl = isSafePublicUrl(rawUrl);
    if (!safeUrl) {
      res.status(400).send('Invalid stream URL');
      return;
    }

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    const openUpstream = async (target: URL, depth = 0): Promise<Response | null> => {
      const upstream = await fetch(target.toString(), {
        signal: controller.signal,
        headers: {
          'User-Agent': 'TurkiyeRadyolariPWA/1.0',
          Accept: '*/*',
        },
      });
      if (!upstream.ok || !upstream.body) return null;

      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      if (
        depth < 2 &&
        (ct.includes('scpls') || ct.includes('mpegurl') || /\.(pls|m3u)(\?|$)/i.test(target.pathname))
      ) {
        const text = await upstream.text();
        const match = text.match(/https?:\/\/[^\s"'<>]+/i);
        if (match) {
          const nextSafe = isSafePublicUrl(match[0]);
          if (nextSafe) return openUpstream(nextSafe, depth + 1);
        }
        return null;
      }
      return upstream;
    };

    try {
      const upstream = await openUpstream(safeUrl);
      if (!upstream || !upstream.body) {
        res.status(502).send('Stream unavailable');
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'audio/mpeg';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const reader = upstream.body.getReader();
      const pump = async () => {
        try {
          while (!controller.signal.aborted) {
            let chunkTimer: ReturnType<typeof setTimeout> | undefined;
            const readPromise = reader.read();
            const timeoutPromise = new Promise<{ value?: Uint8Array; done: boolean }>((_, reject) => {
              chunkTimer = setTimeout(() => reject(new Error('upstream-stall')), 10000);
            });

            let result: { value?: Uint8Array; done: boolean };
            try {
              result = await Promise.race([readPromise, timeoutPromise]);
            } finally {
              if (chunkTimer) clearTimeout(chunkTimer);
            }

            if (result.done) break;
            if (result.value) {
              const ok = res.write(result.value);
              if (!ok) {
                await new Promise<void>((resolve) => res.once('drain', resolve));
              }
            }
          }
        } catch {
          controller.abort();
        } finally {
          if (!res.writableEnded) res.end();
        }
      };
      await pump();
    } catch {
      if (!res.headersSent) {
        res.status(502).send('Stream connection failed');
      }
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
