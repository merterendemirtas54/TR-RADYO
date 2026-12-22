import express from 'express';
import fs from 'fs';
import http from 'http';
import https from 'https';
import net from 'net';
import path from 'path';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import { createStreamHealer, type HealerRadioStation } from './server/streamHealer.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const RADIO_HOSTS = ['de1', 'de2', 'nl1', 'at1', 'fi1'];

let stationsCache: { timestamp: number; data: unknown[] } | null = null;
const CACHE_TTL_MS = 10 * 60 * 1000;

function isPrivateIpAddress(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::' || lower === '0:0:0:0:0:0:0:1' || lower === '0:0:0:0:0:0:0:0') {
      return true;
    }
    if (/^(fc|fd)[0-9a-f]{0,2}:/i.test(lower) || /^fe[89ab][0-9a-f]?:/i.test(lower)) {
      return true;
    }
    if (lower.startsWith('::ffff:')) {
      const mapped = lower.slice(7);
      if (net.isIP(mapped) === 4) return isPrivateIpAddress(mapped);
      return true;
    }
    return false;
  }
  return false;
}

function isSafePublicUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    const unbracketed = host.replace(/^\[|\]$/g, '');
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^\d+$/.test(host) ||
      /^0x[0-9a-f]+$/i.test(host) ||
      isPrivateIpAddress(unbracketed)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function fetchPublicWithRedirects(
  initialUrl: URL,
  init: Omit<RequestInit, 'redirect'>,
  maxRedirects = 5
): Promise<{ response: Response; finalUrl: URL } | null> {
  let current = initialUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const response = await fetch(current.toString(), {
      ...init,
      redirect: 'manual',
    });
    const status = response.status;
    if (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) {
      const loc = response.headers.get('location');
      response.body?.cancel?.().catch(() => {});
      if (!loc || hop === maxRedirects) return null;
      const nextSafe = isSafePublicUrl(new URL(loc, current).toString());
      if (!nextSafe) return null;
      current = nextSafe;
      continue;
    }
    return { response, finalUrl: current };
  }
  return null;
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

  // Enrich flaky/resolution-locked Turkish TV channels with official signed live stream resolvers & reliable fallbacks
  const officialSlugByChannelKey: Record<string, string> = {
    atv: 'atvhd',
    now: 'nowtv',
    tv8: 'tv8',
    ahaber: 'ahaberhd',
    aspor: 'asporhd',
    apara: 'aparahd',
    a2tv: 'a2tv',
    minikago: 'minikago',
    minikacocuk: 'minikagococuk',
  };

  const enriched = Array.from(byName.values()).map((ch) => {
    const normKey = ch.name
      .toLowerCase()
      .replace(/\s+(hd|sd|fhd|uhd|4k)$/i, '')
      .replace(/[^a-z0-9çğıöşü]/gi, '')
      .replace(/ç/g, 'c')
      .replace(/ğ/g, 'g')
      .replace(/ı/g, 'i')
      .replace(/ö/g, 'o')
      .replace(/ş/g, 's')
      .replace(/ü/g, 'u');

    const officialSlug = officialSlugByChannelKey[normKey];
    if (officialSlug) {
      const officialUrl = `/api/tv/official/${officialSlug}.m3u8`;
      const extraAlts: string[] = [];
      if (officialSlug === 'atvhd') {
        extraAlts.push(
          'https://rnttwmjcin.turknet.ercdn.net/lcpmvefbyo/atv/atv_720p.m3u8',
          'https://rnttwmjcin.turknet.ercdn.net/lcpmvefbyo/atv/atv.m3u8'
        );
      } else if (officialSlug === 'nowtv') {
        extraAlts.push(
          'https://uycyyuuzyh.turknet.ercdn.net/nphindgytw/nowtv/nowtv_480p.m3u8',
          'https://uycyyuuzyh.turknet.ercdn.net/nphindgytw/nowtv/nowtv_360p.m3u8'
        );
      }
      const alts = Array.from(new Set([...extraAlts, ch.url, ...(ch.alts || [])]))
        .filter((u) => u && u !== officialUrl)
        .slice(0, 3);
      return { ...ch, url: officialUrl, alts };
    }

    if (normKey === 'tgrthaber') {
      const tgrtUrl = 'https://tgrthaber-live.daioncdn.net/tgrthaber/tgrthaber.m3u8';
      const alts = Array.from(new Set([ch.url, ...(ch.alts || [])]))
        .filter((u) => u && u !== tgrtUrl)
        .slice(0, 3);
      return { ...ch, url: tgrtUrl, alts };
    }

    const ercdnMatch = /^(https?:\/\/[^/]*ercdn\.net\/.+?\/[a-z0-9_-]+)_(?:1080p|720p|480p|360p)\.m3u8(\?.*)?$/i.exec(
      ch.url
    );
    if (!ercdnMatch) return ch;
    const masterUrl = `${ercdnMatch[1]}.m3u8${ercdnMatch[2] || ''}`.replace(/^http:\/\//i, 'https://');
    if (masterUrl === ch.url) return ch;
    const alts = Array.from(new Set([...(ch.alts || []), masterUrl])).filter((u) => u !== ch.url).slice(0, 3);
    return { ...ch, alts };
  });

  return enriched
    .filter((ch) => {
      const n = ch.name.toLowerCase();
      const id = ch.id.toLowerCase();
      return !/be\s*in\s*sports?\s*[1-4](?:\b|$)/i.test(n) && !/^beinsports[1-4](?:[^0-9]|$)/i.test(id);
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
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
  channelId?: string;
  channelAvatar?: string;
  thumbnail: string;
  duration?: string;
  views?: string;
  published?: string;
  isLive?: boolean;
  isShort?: boolean;
  officialArtist?: boolean;
  verified?: boolean;
}

interface YouTubeChannelItem {
  id: string;
  title: string;
  handle?: string;
  avatar: string;
  subscribers?: string;
  description?: string;
  verified?: boolean;
  url?: string;
}

interface YouTubeChannelDetails extends YouTubeChannelItem {
  banner?: string;
  videoCount?: string;
}

const YOUTUBE_CATEGORY_CONFIG: Record<string, { query: string; liveOnly?: boolean; sort?: string; date?: string }> = {
  all: { query: 'türkiye yeni videolar' },
  trendler: { query: 'türkiye', sort: 'views', date: 'week' },
  muzik: { query: 'türkçe müzik klipleri' },
  canli: { query: 'türkiye canlı yayın', liveOnly: true },
  haber: { query: 'son dakika haber türkiye' },
  spor: { query: 'türkiye spor özetleri' },
  eglence: { query: 'türkçe komedi eğlence' },
  oyun: { query: 'türkçe oyun videoları' },
  podcast: { query: 'türkçe podcast sohbet' },
  belgesel: { query: 'türkçe belgesel izle' },
  teknoloji: { query: 'teknoloji inceleme türkçe' },
  gezi: { query: 'türkiye yemek gezi vlog' },
  egitim: { query: 'türkçe bilim tarih eğitim' },
};

const ytSearchCache = new Map<
  string,
  {
    timestamp: number;
    videos: YouTubeVideoItem[];
    channels: YouTubeChannelItem[];
    shorts: YouTubeVideoItem[];
    continuation?: string;
  }
>();
const ytChannelCache = new Map<
  string,
  {
    timestamp: number;
    channel: YouTubeChannelDetails;
    videos: YouTubeVideoItem[];
    continuation?: string;
    availableTabs?: Array<'videos' | 'streams' | 'shorts'>;
  }
>();
const YT_CACHE_TTL_MS = 5 * 60 * 1000;
const YT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7',
  Cookie: 'SOCS=CAI; CONSENT=YES+cb.20230531-04-p0.tr+FX+1',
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

function extractYtJsonVar(html: string, varName: string): Record<string, unknown> | null {
  const marker = `var ${varName} = `;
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

function extractYtInitialData(html: string): Record<string, unknown> | null {
  return extractYtJsonVar(html, 'ytInitialData');
}

function ytRunsText(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const n = node as { simpleText?: unknown; content?: unknown; runs?: Array<{ text?: string }> };
  if (typeof n.simpleText === 'string') return n.simpleText;
  if (typeof n.content === 'string') return n.content;
  if (Array.isArray(n.runs)) return n.runs.map((r) => r.text || '').join('');
  return '';
}

function ytBrowseIdFromRuns(node: unknown): string | undefined {
  if (!node || typeof node !== 'object') return undefined;
  const runs = (node as { runs?: Array<{ navigationEndpoint?: { browseEndpoint?: { browseId?: string } } }> }).runs;
  if (!Array.isArray(runs)) return undefined;
  for (const r of runs) {
    const id = r.navigationEndpoint?.browseEndpoint?.browseId;
    if (id && /^UC[a-zA-Z0-9_-]{22}$/.test(id)) return id;
  }
  return undefined;
}

function parseYtSearchRenderer(
  v: Record<string, unknown>,
  fallbackChannel?: string,
  fallbackChannelId?: string,
  fallbackAvatar?: string
): YouTubeVideoItem | null {
  const id = String(v.videoId || '');
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) return null;
  const title = ytRunsText(v.title).trim();
  if (!title) return null;
  const channel = ytRunsText(v.ownerText) || ytRunsText(v.longBylineText) || ytRunsText(v.shortBylineText) || fallbackChannel || 'YouTube';
  const channelId =
    ytBrowseIdFromRuns(v.ownerText) ||
    ytBrowseIdFromRuns(v.longBylineText) ||
    ytBrowseIdFromRuns(v.shortBylineText) ||
    fallbackChannelId;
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
  const navUrl = String(
    (
      v.navigationEndpoint as { commandMetadata?: { webCommandMetadata?: { url?: string } } } | undefined
    )?.commandMetadata?.webCommandMetadata?.url || ''
  );
  const isShort = navUrl.includes('/shorts/');
  const isLive = Boolean(!isShort && (badgeLive || overlayLive || (!duration && !v.lengthText && !fallbackChannel)));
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
  const channelAvatar =
    sanitizeYtImageUrl(avatarThumbs[avatarThumbs.length - 1]?.url) || fallbackAvatar || undefined;

  const ownerBadges = Array.isArray(v.ownerBadges)
    ? (v.ownerBadges as Array<Record<string, unknown>>)
    : [];
  const officialArtist = ownerBadges.some((b) => {
    const style = String((b.metadataBadgeRenderer as { style?: string } | undefined)?.style || '');
    return style.includes('VERIFIED_ARTIST') || style.includes('OFFICIAL_ARTIST');
  });
  const verified = ownerBadges.some((b) => {
    const style = String((b.metadataBadgeRenderer as { style?: string } | undefined)?.style || '');
    return style.includes('VERIFIED') || style.includes('ARTIST');
  });

  return {
    id,
    title,
    channel,
    channelId,
    channelAvatar,
    thumbnail,
    duration: isShort ? 'Shorts' : duration,
    views,
    published,
    isLive,
    isShort: isShort || undefined,
    officialArtist: officialArtist || undefined,
    verified: verified || undefined,
  };
}

function parseYtChannelRenderer(c: Record<string, unknown>): YouTubeChannelItem | null {
  const id = String(c.channelId || '');
  if (!/^UC[a-zA-Z0-9_-]{22}$/.test(id)) return null;
  const title = ytRunsText(c.title).trim();
  if (!title) return null;

  const subA = ytRunsText(c.subscriberCountText).trim();
  const subB = ytRunsText(c.videoCountText).trim();
  let handle: string | undefined;
  let subscribers: string | undefined;

  if (subA.startsWith('@')) {
    handle = subA;
  } else if (subA) {
    subscribers = subA;
  }
  if (subB) {
    if (/abone|subscriber/i.test(subB)) subscribers = subB;
    else if (!subscribers) subscribers = subB;
  }
  const canonicalUrl = String(
    (c.navigationEndpoint as { browseEndpoint?: { canonicalBaseUrl?: string } } | undefined)
      ?.browseEndpoint?.canonicalBaseUrl || ''
  ).trim();
  if (!handle && canonicalUrl.startsWith('/@')) {
    try {
      handle = decodeURIComponent(canonicalUrl.slice(1));
    } catch {
      handle = canonicalUrl.slice(1);
    }
  }

  const thumbs = (c.thumbnail as { thumbnails?: Array<{ url?: string }> } | undefined)?.thumbnails || [];
  const avatar = sanitizeYtImageUrl(thumbs[thumbs.length - 1]?.url);
  const description = ytRunsText(c.descriptionSnippet).trim() || undefined;
  const badges = Array.isArray(c.ownerBadges) ? (c.ownerBadges as Array<Record<string, unknown>>) : [];
  const verified = badges.some((b) => {
    const style = String((b.metadataBadgeRenderer as { style?: string } | undefined)?.style || '');
    return style.includes('VERIFIED') || style.includes('ARTIST');
  });

  return {
    id,
    title,
    handle,
    avatar,
    subscribers,
    description,
    verified,
    url: canonicalUrl ? `https://www.youtube.com${canonicalUrl}` : `https://www.youtube.com/channel/${id}`,
  };
}

function parseYtShortsLockup(
  s: Record<string, unknown>,
  fallbackChannel?: string,
  fallbackChannelId?: string,
  fallbackAvatar?: string
): YouTubeVideoItem | null {
  const reel = (
    s.onTap as
      | { innertubeCommand?: { reelWatchEndpoint?: { videoId?: string; thumbnail?: { thumbnails?: Array<{ url?: string }> } } } }
      | undefined
  )?.innertubeCommand?.reelWatchEndpoint;
  const entityId = String(s.entityId || '').replace(/^shorts-shelf-item-/, '');
  const id = String(reel?.videoId || entityId);
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) return null;

  const overlayMeta = s.overlayMetadata as
    | { primaryText?: unknown; secondaryText?: unknown }
    | undefined;
  let title = ytRunsText(overlayMeta?.primaryText).trim();
  let views = ytRunsText(overlayMeta?.secondaryText).trim() || undefined;
  if (!title) {
    const acc = String(s.accessibilityText || '')
      .replace(/\s*-\s*kısa videoyu oynat$/i, '')
      .replace(/\s*-\s*play Short$/i, '')
      .trim();
    title = acc || 'YouTube Shorts';
  }

  const thumbs = reel?.thumbnail?.thumbnails || [];
  const thumbnail =
    sanitizeYtImageUrl(thumbs[thumbs.length - 1]?.url) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

  return {
    id,
    title,
    channel: fallbackChannel || 'YouTube Shorts',
    channelId: fallbackChannelId,
    channelAvatar: fallbackAvatar,
    thumbnail,
    duration: 'Shorts',
    views,
    isShort: true,
  };
}

function parseYtLockupViewModel(
  l: Record<string, unknown>,
  fallbackChannel?: string,
  fallbackChannelId?: string,
  fallbackAvatar?: string,
  allowCollectionWatch = false
): YouTubeVideoItem | null {
  let id = String(l.contentId || '');
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id) && allowCollectionWatch) {
    const tapWatchId = (
      l.rendererContext as
        | {
            commandContext?: {
              onTap?: {
                innertubeCommand?: {
                  watchEndpoint?: { videoId?: string };
                };
              };
            };
          }
        | undefined
    )?.commandContext?.onTap?.innertubeCommand?.watchEndpoint?.videoId;
    if (tapWatchId && /^[a-zA-Z0-9_-]{11}$/.test(tapWatchId)) {
      id = tapWatchId;
    }
  }
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) return null;
  const meta = (l.metadata as { lockupMetadataViewModel?: Record<string, unknown> } | undefined)
    ?.lockupMetadataViewModel;
  if (!meta) return null;
  const title = ytRunsText(meta.title).trim();
  if (!title) return null;

  const rows =
    (
      meta.metadata as
        | {
            contentMetadataViewModel?: {
              metadataRows?: Array<{ metadataParts?: Array<{ text?: { content?: string } }> }>;
            };
          }
        | undefined
    )?.contentMetadataViewModel?.metadataRows || [];

  const row0Text = rows[0]?.metadataParts?.[0]?.text?.content?.trim() || '';
  const row0IsStats = /\bgörüntüleme\b|\bviews?\b/i.test(row0Text);

  let channel = fallbackChannel || 'YouTube';
  let views: string | undefined;
  let published: string | undefined;

  if (row0IsStats) {
    views = row0Text || undefined;
    published = rows[0]?.metadataParts?.[1]?.text?.content?.trim() || undefined;
  } else {
    channel = row0Text || fallbackChannel || 'YouTube';
    const row1Parts = rows[1]?.metadataParts || [];
    views = row1Parts[0]?.text?.content?.trim() || undefined;
    published = row1Parts[1]?.text?.content?.trim() || undefined;
  }

  const contentImage = l.contentImage as
    | {
        thumbnailViewModel?: {
          image?: { sources?: Array<{ url?: string }> };
          overlays?: Array<{
            thumbnailBottomOverlayViewModel?: {
              badges?: Array<{ thumbnailBadgeViewModel?: { text?: string; badgeStyle?: string } }>;
            };
          }>;
        };
        collectionThumbnailViewModel?: {
          primaryThumbnail?: {
            thumbnailViewModel?: {
              image?: { sources?: Array<{ url?: string }> };
              overlays?: Array<{
                thumbnailBottomOverlayViewModel?: {
                  badges?: Array<{ thumbnailBadgeViewModel?: { text?: string; badgeStyle?: string } }>;
                };
              }>;
            };
          };
        };
      }
    | undefined;
  const thumbSources =
    contentImage?.thumbnailViewModel ||
    contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel;

  const sources = thumbSources?.image?.sources || [];
  const thumbnail =
    sanitizeYtImageUrl(sources[sources.length - 1]?.url) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

  const badge = thumbSources?.overlays?.[0]?.thumbnailBottomOverlayViewModel?.badges?.[0]?.thumbnailBadgeViewModel;
  const duration = badge?.text?.trim() || undefined;
  const isLive = Boolean(badge?.badgeStyle?.includes('LIVE') || /canl[ıi]|live/i.test(duration || ''));

  const avatarObj = (
    meta.image as
      | {
          decoratedAvatarViewModel?: {
            avatar?: { avatarViewModel?: { image?: { sources?: Array<{ url?: string }> } } };
            rendererContext?: { commandContext?: { onTap?: { innertubeCommand?: { browseEndpoint?: { browseId?: string } } } } };
          };
        }
      | undefined
  )?.decoratedAvatarViewModel;
  const avatarSources = avatarObj?.avatar?.avatarViewModel?.image?.sources || [];
  const channelAvatar = sanitizeYtImageUrl(avatarSources[avatarSources.length - 1]?.url) || fallbackAvatar || undefined;
  const extractedChannelId =
    avatarObj?.rendererContext?.commandContext?.onTap?.innertubeCommand?.browseEndpoint?.browseId;
  const channelId =
    (extractedChannelId && /^UC[a-zA-Z0-9_-]{22}$/.test(extractedChannelId) ? extractedChannelId : undefined) ||
    fallbackChannelId;

  return {
    id,
    title,
    channel,
    channelId,
    channelAvatar,
    thumbnail,
    duration: isLive ? undefined : duration,
    views,
    published,
    isLive,
  };
}

function collectSearchRenderers(
  nodes: Array<Record<string, unknown>>,
  videos: YouTubeVideoItem[],
  channels: YouTubeChannelItem[],
  shorts: YouTubeVideoItem[],
  seenVideos: Set<string>,
  seenChannels: Set<string>,
  seenShorts: Set<string>
): string | undefined {
  let continuation: string | undefined;

  const pushVideo = (parsed: YouTubeVideoItem | null) => {
    if (!parsed) return;
    if (parsed.isShort) {
      if (!seenShorts.has(parsed.id)) {
        seenShorts.add(parsed.id);
        shorts.push(parsed);
      }
    } else if (!seenVideos.has(parsed.id)) {
      seenVideos.add(parsed.id);
      videos.push(parsed);
    }
  };

  const visitItem = (item: Record<string, unknown>) => {
    if (item.videoRenderer) {
      pushVideo(parseYtSearchRenderer(item.videoRenderer as Record<string, unknown>));
    } else if (item.channelRenderer) {
      const parsed = parseYtChannelRenderer(item.channelRenderer as Record<string, unknown>);
      if (parsed && !seenChannels.has(parsed.id)) {
        seenChannels.add(parsed.id);
        channels.push(parsed);
      }
    } else if (item.lockupViewModel) {
      pushVideo(parseYtLockupViewModel(item.lockupViewModel as Record<string, unknown>));
    } else if (item.shortsLockupViewModel) {
      pushVideo(parseYtShortsLockup(item.shortsLockupViewModel as Record<string, unknown>));
    } else if (item.shelfRenderer) {
      const shelfContent = (item.shelfRenderer as { content?: Record<string, unknown> }).content;
      const shelfItems =
        (shelfContent?.verticalListRenderer as { items?: Array<Record<string, unknown>> } | undefined)?.items ||
        (shelfContent?.horizontalListRenderer as { items?: Array<Record<string, unknown>> } | undefined)?.items ||
        [];
      for (const sItem of shelfItems) visitItem(sItem);
    } else if (item.gridShelfViewModel) {
      const shelfItems =
        (item.gridShelfViewModel as { contents?: Array<Record<string, unknown>> }).contents || [];
      for (const sItem of shelfItems) visitItem(sItem);
    }
  };

  for (const node of nodes) {
    if (node.continuationItemRenderer) {
      const token = (
        node.continuationItemRenderer as {
          continuationEndpoint?: { continuationCommand?: { token?: string } };
        }
      ).continuationEndpoint?.continuationCommand?.token;
      if (token) continuation = token;
      continue;
    }
    if (node.itemSectionRenderer) {
      const items =
        (node.itemSectionRenderer as { contents?: Array<Record<string, unknown>> }).contents || [];
      for (const item of items) visitItem(item);
    } else {
      visitItem(node);
    }
  }

  return continuation;
}

function getSearchSp(
  type: string,
  sort: string,
  liveOnly: boolean,
  duration = 'all',
  date = 'all'
): string | null {
  if (type === 'channels') return 'EgIQAg%3D%3D';
  const bytes: number[] = [];
  const pushVarint = (field: number, val: number) => {
    bytes.push((field << 3) | 0);
    bytes.push(val);
  };
  if (sort === 'date') pushVarint(1, 2);
  else if (sort === 'views') pushVarint(1, 3);

  const f: number[] = [];
  if (date === 'today') f.push(0x08, 2);
  else if (date === 'week') f.push(0x08, 3);
  else if (date === 'month') f.push(0x08, 4);

  if (
    type === 'videos' ||
    liveOnly ||
    (duration && duration !== 'all') ||
    (date && date !== 'all')
  ) {
    f.push(0x10, 1);
  }
  if (duration === 'short') f.push(0x18, 1);
  else if (duration === 'medium') f.push(0x18, 3);
  else if (duration === 'long') f.push(0x18, 2);
  if (type === 'live' || liveOnly) f.push(0x40, 1);

  if (f.length > 0) {
    bytes.push((2 << 3) | 2, f.length, ...f);
  }
  if (bytes.length === 0) return null;
  return encodeURIComponent(Buffer.from(bytes).toString('base64'));
}

async function fetchYouTubeSearch(
  queryText: string,
  options: {
    type?: string;
    sort?: string;
    duration?: string;
    date?: string;
    liveOnly?: boolean;
    hasUserQuery?: boolean;
    continuation?: string;
  } = {}
): Promise<{
  videos: YouTubeVideoItem[];
  channels: YouTubeChannelItem[];
  shorts: YouTubeVideoItem[];
  continuation?: string;
}> {
  const {
    type = 'all',
    sort = 'relevance',
    duration = 'all',
    date = 'all',
    liveOnly = false,
    hasUserQuery = false,
    continuation,
  } = options;

  if (continuation) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
        method: 'POST',
        signal: controller.signal,
        headers: { ...YT_HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'tr', gl: 'TR' } },
          continuation,
        }),
      });
      clearTimeout(timeout);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const json = (await response.json()) as {
        onResponseReceivedCommands?: Array<{
          appendContinuationItemsAction?: { continuationItems?: Array<Record<string, unknown>> };
        }>;
      };
      const items = json.onResponseReceivedCommands?.[0]?.appendContinuationItemsAction?.continuationItems || [];
      const videos: YouTubeVideoItem[] = [];
      const channels: YouTubeChannelItem[] = [];
      const shorts: YouTubeVideoItem[] = [];
      const nextContinuation = collectSearchRenderers(
        items,
        videos,
        channels,
        shorts,
        new Set<string>(),
        new Set<string>(),
        new Set<string>()
      );
      return {
        videos: type === 'shorts' ? shorts : videos,
        channels: type === 'shorts' ? [] : channels,
        shorts,
        continuation: nextContinuation,
      };
    } catch (err) {
      clearTimeout(timeout);
      throw err;
    }
  }

  const effectiveQuery =
    type === 'shorts' && !/\bshorts\b/i.test(queryText) ? `${queryText} #shorts` : queryText;
  const spType = !hasUserQuery && type === 'all' && !liveOnly ? 'videos' : type;
  const sp = getSearchSp(spType, sort, liveOnly, duration, date);
  const cacheKey = `${type}:${spType}:${sort}:${duration}:${date}:${liveOnly ? '1' : '0'}:${effectiveQuery.toLowerCase()}`;
  const cached = ytSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < YT_CACHE_TTL_MS) {
    return {
      videos: type === 'shorts' ? cached.shorts : cached.videos,
      channels: type === 'shorts' ? [] : cached.channels,
      shorts: cached.shorts,
      continuation: cached.continuation,
    };
  }

  const params = new URLSearchParams({
    search_query: effectiveQuery,
    gl: 'TR',
    hl: 'tr',
  });
  let url = `https://www.youtube.com/results?${params.toString()}`;
  if (sp) {
    url += `&sp=${sp}`;
  }

  const parseInitialSearchData = (data: Record<string, unknown>) => {
    const contents =
      (
        data.contents as {
          twoColumnSearchResultsRenderer?: {
            primaryContents?: { sectionListRenderer?: { contents?: Array<Record<string, unknown>> } };
          };
        }
      )?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];

    const videos: YouTubeVideoItem[] = [];
    const channels: YouTubeChannelItem[] = [];
    const shorts: YouTubeVideoItem[] = [];
    const nextContinuation = collectSearchRenderers(
      contents,
      videos,
      channels,
      shorts,
      new Set<string>(),
      new Set<string>(),
      new Set<string>()
    );
    return { videos, channels, shorts, continuation: nextContinuation };
  };

  const fetchViaInnerTube = async () => {
    const innerCtrl = new AbortController();
    const innerTimer = setTimeout(() => innerCtrl.abort(), 8000);
    try {
      const innerRes = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
        method: 'POST',
        signal: innerCtrl.signal,
        headers: { ...YT_HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'tr', gl: 'TR' } },
          query: effectiveQuery,
          ...(sp ? { params: decodeURIComponent(sp) } : {}),
        }),
      });
      clearTimeout(innerTimer);
      if (!innerRes.ok) throw new Error(`InnerTube HTTP ${innerRes.status}`);
      const json = (await innerRes.json()) as Record<string, unknown>;
      return parseInitialSearchData(json);
    } catch (err) {
      clearTimeout(innerTimer);
      throw err;
    }
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    let parsed: {
      videos: YouTubeVideoItem[];
      channels: YouTubeChannelItem[];
      shorts: YouTubeVideoItem[];
      continuation?: string;
    } | null = null;

    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: YT_HEADERS,
      });
      clearTimeout(timeout);
      if (response.ok) {
        const html = await response.text();
        const data = extractYtInitialData(html);
        if (data) {
          parsed = parseInitialSearchData(data);
        }
      }
    } catch {
      clearTimeout(timeout);
    }

    if (!parsed || (parsed.videos.length === 0 && parsed.channels.length === 0 && parsed.shorts.length === 0)) {
      parsed = await fetchViaInnerTube();
    }

    if (ytSearchCache.size > 100) {
      const oldestKey = ytSearchCache.keys().next().value;
      if (oldestKey) ytSearchCache.delete(oldestKey);
    }
    ytSearchCache.set(cacheKey, {
      timestamp: Date.now(),
      videos: parsed.videos,
      channels: parsed.channels,
      shorts: parsed.shorts,
      continuation: parsed.continuation,
    });
    return {
      videos: type === 'shorts' ? parsed.shorts : parsed.videos,
      channels: type === 'shorts' ? [] : parsed.channels,
      shorts: parsed.shorts,
      continuation: parsed.continuation,
    };
  } catch (err) {
    clearTimeout(timeout);
    if (cached) {
      return {
        videos: type === 'shorts' ? cached.shorts : cached.videos,
        channels: type === 'shorts' ? [] : cached.channels,
        shorts: cached.shorts,
        continuation: cached.continuation,
      };
    }
    throw err;
  }
}

function collectChannelGridItems(
  grid: Array<Record<string, unknown>>,
  channelName?: string,
  channelId?: string,
  channelAvatar?: string
): { videos: YouTubeVideoItem[]; continuation?: string } {
  const videos: YouTubeVideoItem[] = [];
  const seen = new Set<string>();
  let continuation: string | undefined;

  const pushParsed = (parsed: YouTubeVideoItem | null) => {
    if (parsed && !seen.has(parsed.id)) {
      seen.add(parsed.id);
      videos.push(parsed);
    }
  };

  const visitNode = (node: unknown, depth = 0) => {
    if (!node || typeof node !== 'object' || depth > 8) return;
    if (Array.isArray(node)) {
      for (const el of node) visitNode(el, depth + 1);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (obj.continuationItemRenderer) {
      const token = (
        obj.continuationItemRenderer as {
          continuationEndpoint?: { continuationCommand?: { token?: string } };
        }
      ).continuationEndpoint?.continuationCommand?.token;
      if (token && !continuation) continuation = token;
      return;
    }
    if (obj.richItemRenderer) {
      visitNode((obj.richItemRenderer as { content?: unknown }).content, depth + 1);
      return;
    }
    if (obj.lockupViewModel) {
      pushParsed(
        parseYtLockupViewModel(
          obj.lockupViewModel as Record<string, unknown>,
          channelName,
          channelId,
          channelAvatar,
          true
        )
      );
      return;
    }
    if (obj.videoRenderer) {
      pushParsed(
        parseYtSearchRenderer(
          obj.videoRenderer as Record<string, unknown>,
          channelName,
          channelId,
          channelAvatar
        )
      );
      return;
    }
    if (obj.gridVideoRenderer) {
      pushParsed(
        parseYtSearchRenderer(
          obj.gridVideoRenderer as Record<string, unknown>,
          channelName,
          channelId,
          channelAvatar
        )
      );
      return;
    }
    if (obj.compactVideoRenderer) {
      pushParsed(
        parseYtSearchRenderer(
          obj.compactVideoRenderer as Record<string, unknown>,
          channelName,
          channelId,
          channelAvatar
        )
      );
      return;
    }
    if (obj.playlistVideoRenderer) {
      pushParsed(
        parseYtSearchRenderer(
          obj.playlistVideoRenderer as Record<string, unknown>,
          channelName,
          channelId,
          channelAvatar
        )
      );
      return;
    }
    if (obj.shortsLockupViewModel) {
      pushParsed(
        parseYtShortsLockup(
          obj.shortsLockupViewModel as Record<string, unknown>,
          channelName,
          channelId,
          channelAvatar
        )
      );
      return;
    }
    if (obj.reelItemRenderer) {
      const r = obj.reelItemRenderer as {
        videoId?: string;
        headline?: unknown;
        thumbnail?: { thumbnails?: Array<{ url?: string }> };
        viewCountText?: unknown;
      };
      const id = String(r.videoId || '');
      const title = ytRunsText(r.headline).trim();
      if (/^[a-zA-Z0-9_-]{11}$/.test(id) && title) {
        const thumbs = r.thumbnail?.thumbnails || [];
        pushParsed({
          id,
          title,
          channel: channelName || 'YouTube',
          channelId,
          channelAvatar,
          thumbnail: sanitizeYtImageUrl(thumbs[thumbs.length - 1]?.url) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
          views: ytRunsText(r.viewCountText).trim() || undefined,
          isShort: true,
        });
      }
      return;
    }
    if (obj.richGridRenderer) {
      visitNode((obj.richGridRenderer as { contents?: unknown }).contents, depth + 1);
    }
    if (obj.sectionListRenderer) {
      visitNode((obj.sectionListRenderer as { contents?: unknown }).contents, depth + 1);
    }
    if (obj.itemSectionRenderer) {
      visitNode((obj.itemSectionRenderer as { contents?: unknown }).contents, depth + 1);
    }
    if (obj.shelfRenderer) {
      visitNode((obj.shelfRenderer as { content?: unknown }).content, depth + 1);
    }
    if (obj.expandedShelfContentsRenderer) {
      visitNode((obj.expandedShelfContentsRenderer as { items?: unknown }).items, depth + 1);
    }
    if (obj.horizontalListRenderer) {
      visitNode((obj.horizontalListRenderer as { items?: unknown }).items, depth + 1);
    }
    if (obj.verticalListRenderer) {
      visitNode((obj.verticalListRenderer as { items?: unknown }).items, depth + 1);
    }
    if (obj.gridRenderer) {
      visitNode((obj.gridRenderer as { items?: unknown }).items, depth + 1);
    }
    if (obj.reelShelfRenderer) {
      visitNode((obj.reelShelfRenderer as { items?: unknown }).items, depth + 1);
    }
    if (obj.gridShelfViewModel) {
      visitNode((obj.gridShelfViewModel as { contents?: unknown }).contents, depth + 1);
    }
    if (obj.channelVideoPlayerRenderer) {
      const vp = obj.channelVideoPlayerRenderer as {
        videoId?: string;
        title?: unknown;
        viewCountText?: unknown;
        publishedTimeText?: unknown;
      };
      const id = String(vp.videoId || '');
      const title = ytRunsText(vp.title).trim();
      if (/^[a-zA-Z0-9_-]{11}$/.test(id) && title) {
        pushParsed({
          id,
          title,
          channel: channelName || 'YouTube',
          channelId,
          channelAvatar,
          thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
          views: ytRunsText(vp.viewCountText).trim() || undefined,
          published: ytRunsText(vp.publishedTimeText).trim() || undefined,
        });
      }
    }
  };

  visitNode(grid, 0);
  return { videos, continuation };
}

const YT_CHANNEL_TAB_PARAMS: Record<'videos' | 'shorts' | 'streams', string> = {
  videos: 'EgZ2aWRlb3PyBgQKAjoA',
  shorts: 'EgZzaG9ydHPyBgUKA5oBAA==',
  streams: 'EgdzdHJlYW1z8gYECgJ6AA==',
};

function parseYtChannelFromData(
  data: Record<string, unknown>,
  target: string
): {
  channel: YouTubeChannelDetails;
  videos: YouTubeVideoItem[];
  continuation?: string;
  availableTabs: Array<'videos' | 'streams' | 'shorts'>;
  homeVideos: YouTubeVideoItem[];
} {
  const metaChannel = (
    data.metadata as { channelMetadataRenderer?: Record<string, unknown> } | undefined
  )?.channelMetadataRenderer;
  const pageHeader = (
    data.header as {
      pageHeaderRenderer?: {
        pageTitle?: string;
        content?: { pageHeaderViewModel?: Record<string, unknown> };
      };
    } | undefined
  )?.pageHeaderRenderer;
  const phvm = pageHeader?.content?.pageHeaderViewModel;
  const c4Header = (data.header as { c4TabbedHeaderRenderer?: Record<string, unknown> } | undefined)
    ?.c4TabbedHeaderRenderer;

  const resolvedId =
    String(metaChannel?.externalId || c4Header?.channelId || (target.startsWith('UC') ? target : '')).trim() ||
    target;
  const title =
    ytRunsText((phvm?.title as { dynamicTextViewModel?: { text?: unknown } } | undefined)?.dynamicTextViewModel?.text).trim() ||
    pageHeader?.pageTitle?.trim() ||
    String(metaChannel?.title || c4Header?.title || target).trim();

  const metaRows =
    (
      phvm?.metadata as
        | {
            contentMetadataViewModel?: {
              metadataRows?: Array<{
                metadataParts?: Array<{ text?: { content?: string }; accessibilityLabel?: string }>;
              }>;
            };
          }
        | undefined
    )?.contentMetadataViewModel?.metadataRows || [];

  let handle: string | undefined = target.startsWith('@') ? target : undefined;
  let subscribers: string | undefined;
  let videoCount: string | undefined;

  for (const row of metaRows) {
    for (const part of row.metadataParts || []) {
      const txt = String(part.text?.content || '').trim();
      const acc = String(part.accessibilityLabel || '').trim();
      if (txt.startsWith('@')) handle = txt;
      if (acc && /abone|subscriber/i.test(acc)) {
        const subMatch = /^(.+?(?:abone|subscribers?))\b/i.exec(acc);
        const vidMatch = /,\s*([^,]*?video\w*)/i.exec(acc);
        if (subMatch) subscribers = subMatch[1].trim();
        if (vidMatch) videoCount = vidMatch[1].trim();
      } else if (/abone|subscriber/i.test(txt)) {
        subscribers = txt;
      } else if (/video/i.test(txt)) {
        videoCount = txt;
      }
    }
  }
  if (!subscribers && c4Header?.subscriberCountText) {
    subscribers = ytRunsText(c4Header.subscriberCountText).trim() || undefined;
  }

  const avatarSources =
    (
      phvm?.image as
        | {
            decoratedAvatarViewModel?: {
              avatar?: { avatarViewModel?: { image?: { sources?: Array<{ url?: string }> } } };
            };
          }
        | undefined
    )?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image?.sources ||
    (c4Header?.avatar as { thumbnails?: Array<{ url?: string }> } | undefined)?.thumbnails ||
    (metaChannel?.avatar as { thumbnails?: Array<{ url?: string }> } | undefined)?.thumbnails ||
    [];
  const avatar = sanitizeYtImageUrl(avatarSources[avatarSources.length - 1]?.url);

  const bannerSources =
    (
      phvm?.banner as
        | { imageBannerViewModel?: { image?: { sources?: Array<{ url?: string }> } } }
        | undefined
    )?.imageBannerViewModel?.image?.sources ||
    (c4Header?.banner as { thumbnails?: Array<{ url?: string }> } | undefined)?.thumbnails ||
    [];
  const banner = sanitizeYtImageUrl(bannerSources[bannerSources.length - 1]?.url) || undefined;

  const description =
    String(
      (phvm?.description as { descriptionPreviewViewModel?: { description?: { content?: string } } } | undefined)
        ?.descriptionPreviewViewModel?.description?.content ||
        metaChannel?.description ||
        ''
    ).trim() || undefined;

  const attachmentRuns =
    (
      phvm?.title as {
        dynamicTextViewModel?: {
          text?: {
            attachmentRuns?: Array<{
              element?: { type?: { imageType?: { image?: { sources?: Array<{ clientResource?: { imageName?: string } }> } } } };
            }>;
          };
        };
      } | undefined
    )?.dynamicTextViewModel?.text?.attachmentRuns || [];
  const verified = attachmentRuns.some(
    (r) => r.element?.type?.imageType?.image?.sources?.[0]?.clientResource?.imageName?.includes('CHECK')
  );

  const channelDetails: YouTubeChannelDetails = {
    id: resolvedId,
    title,
    handle,
    avatar,
    banner,
    subscribers,
    videoCount,
    description,
    verified,
    url: String(metaChannel?.channelUrl || `https://www.youtube.com/channel/${resolvedId}`),
  };

  const tabs =
    (
      data.contents as {
        twoColumnBrowseResultsRenderer?: {
          tabs?: Array<{
            tabRenderer?: {
              title?: string;
              selected?: boolean;
              content?: Record<string, unknown>;
              endpoint?: { commandMetadata?: { webCommandMetadata?: { url?: string } } };
            };
          }>;
        };
      }
    )?.twoColumnBrowseResultsRenderer?.tabs || [];

  const availableTabs: Array<'videos' | 'streams' | 'shorts'> = [];
  for (const t of tabs) {
    const tr = t.tabRenderer;
    if (!tr) continue;
    const tUrl = String(tr.endpoint?.commandMetadata?.webCommandMetadata?.url || '').toLowerCase();
    const tTitle = String(tr.title || '').toLowerCase();
    if (tUrl.endsWith('/videos') || tTitle === 'videolar' || tTitle === 'videos') {
      if (!availableTabs.includes('videos')) availableTabs.push('videos');
    } else if (tUrl.endsWith('/streams') || tTitle === 'canlı' || tTitle === 'live') {
      if (!availableTabs.includes('streams')) availableTabs.push('streams');
    } else if (tUrl.endsWith('/shorts') || tTitle === 'shorts') {
      if (!availableTabs.includes('shorts')) availableTabs.push('shorts');
    }
  }

  const activeTab = tabs.find((t) => t.tabRenderer?.selected)?.tabRenderer;
  const activeContent = activeTab?.content ? [activeTab.content] : [];
  const { videos, continuation: nextContinuation } = collectChannelGridItems(
    activeContent,
    channelDetails.title,
    channelDetails.id,
    channelDetails.avatar
  );

  const homeTab = tabs.find((t) => {
    const u = String(t.tabRenderer?.endpoint?.commandMetadata?.webCommandMetadata?.url || '').toLowerCase();
    const ttl = String(t.tabRenderer?.title || '').toLowerCase();
    return u.endsWith('/featured') || ttl === 'ana sayfa' || ttl === 'home';
  })?.tabRenderer;
  const homeVideos =
    homeTab && homeTab !== activeTab && homeTab.content
      ? collectChannelGridItems(
          [homeTab.content],
          channelDetails.title,
          channelDetails.id,
          channelDetails.avatar
        ).videos
      : [];

  return {
    channel: channelDetails,
    videos,
    continuation: nextContinuation,
    availableTabs,
    homeVideos,
  };
}

async function resolveYtChannelBrowseId(target: string): Promise<string | null> {
  if (/^UC[a-zA-Z0-9_-]{22}$/.test(target)) return target;
  if (!target.startsWith('@')) return null;
  try {
    const res = await fetch('https://www.youtube.com/youtubei/v1/navigation/resolve_url?prettyPrint=false', {
      method: 'POST',
      signal: AbortSignal.timeout(7000),
      headers: { ...YT_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'tr', gl: 'TR' } },
        url: `https://www.youtube.com/${target}`,
      }),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { endpoint?: { browseEndpoint?: { browseId?: string } } };
    const id = json.endpoint?.browseEndpoint?.browseId;
    return id && /^UC[a-zA-Z0-9_-]{22}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

async function fetchYtChannelInnerTube(
  browseId: string,
  tab?: 'videos' | 'streams' | 'shorts'
): Promise<Record<string, unknown> | null> {
  try {
    const body: Record<string, unknown> = {
      context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'tr', gl: 'TR' } },
      browseId,
    };
    if (tab && YT_CHANNEL_TAB_PARAMS[tab]) {
      body.params = YT_CHANNEL_TAB_PARAMS[tab];
    }
    const res = await fetch('https://www.youtube.com/youtubei/v1/browse?prettyPrint=false', {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: { ...YT_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function fetchYouTubeChannel(options: {
  target?: string;
  tab?: 'videos' | 'streams' | 'shorts';
  continuation?: string;
  channelNameHint?: string;
  channelIdHint?: string;
  channelAvatarHint?: string;
}): Promise<{
  channel?: YouTubeChannelDetails;
  videos: YouTubeVideoItem[];
  continuation?: string;
  availableTabs?: Array<'videos' | 'streams' | 'shorts'>;
}> {
  const { target = '', tab = 'videos', continuation, channelNameHint, channelIdHint, channelAvatarHint } = options;

  if (continuation) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch('https://www.youtube.com/youtubei/v1/browse?prettyPrint=false', {
        method: 'POST',
        signal: controller.signal,
        headers: { ...YT_HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'tr', gl: 'TR' } },
          continuation,
        }),
      });
      clearTimeout(timeout);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const json = (await response.json()) as {
        onResponseReceivedActions?: Array<{
          appendContinuationItemsAction?: { continuationItems?: Array<Record<string, unknown>> };
          reloadContinuationItemsCommand?: { continuationItems?: Array<Record<string, unknown>> };
        }>;
        onResponseReceivedCommands?: Array<{
          appendContinuationItemsAction?: { continuationItems?: Array<Record<string, unknown>> };
        }>;
      };
      const items: Array<Record<string, unknown>> = [];
      for (const act of json.onResponseReceivedActions || []) {
        if (Array.isArray(act.appendContinuationItemsAction?.continuationItems)) {
          items.push(...act.appendContinuationItemsAction!.continuationItems!);
        }
        if (Array.isArray(act.reloadContinuationItemsCommand?.continuationItems)) {
          items.push(...act.reloadContinuationItemsCommand!.continuationItems!);
        }
      }
      for (const cmd of json.onResponseReceivedCommands || []) {
        if (Array.isArray(cmd.appendContinuationItemsAction?.continuationItems)) {
          items.push(...cmd.appendContinuationItemsAction!.continuationItems!);
        }
      }
      return collectChannelGridItems(items, channelNameHint, channelIdHint, channelAvatarHint);
    } catch (err) {
      clearTimeout(timeout);
      throw err;
    }
  }

  const cacheKey = `${target.toLowerCase()}:${tab}`;
  const cached = ytChannelCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < YT_CACHE_TTL_MS) {
    return {
      channel: cached.channel,
      videos: cached.videos,
      continuation: cached.continuation,
      availableTabs: cached.availableTabs,
    };
  }

  const basePath = target.startsWith('@')
    ? `/${encodeURIComponent(target)}`
    : `/channel/${encodeURIComponent(target)}`;
  const url = `https://www.youtube.com${basePath}/${tab}?gl=TR&hl=tr`;

  let parsed: ReturnType<typeof parseYtChannelFromData> | null = null;
  let lastErr: unknown = null;

  // 1) Primary: Channel HTML page (includes exact rendered tab & metadata)
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(9000),
      headers: YT_HEADERS,
    });
    if (response.ok) {
      const html = await response.text();
      const data = extractYtInitialData(html);
      if (data) {
        parsed = parseYtChannelFromData(data, target);
      }
    }
  } catch (err) {
    lastErr = err;
  }

  // 2) Fallback: Direct InnerTube browse API (bypasses GDPR/HTML issues on cloud IPs)
  if (!parsed) {
    const browseId = await resolveYtChannelBrowseId(target);
    if (browseId) {
      const innerData = await fetchYtChannelInnerTube(browseId, tab);
      if (innerData) {
        parsed = parseYtChannelFromData(innerData, browseId);
      }
    }
  }

  if (!parsed) {
    if (cached) {
      return {
        channel: cached.channel,
        videos: cached.videos,
        continuation: cached.continuation,
        availableTabs: cached.availableTabs,
      };
    }
    throw lastErr instanceof Error ? lastErr : new Error('Kanal bilgileri alınamadı');
  }

  // 3) If requested "videos" tab came back empty (e.g. artist/music/home-only channels),
  // seamlessly pull videos from Ana Sayfa shelves so the channel never looks dead/restricted.
  let finalVideos = parsed.videos;
  let finalContinuation = parsed.continuation;
  if (finalVideos.length === 0 && tab === 'videos') {
    if (parsed.homeVideos.length > 0) {
      finalVideos = parsed.homeVideos;
      finalContinuation = undefined;
    } else if (/^UC[a-zA-Z0-9_-]{22}$/.test(parsed.channel.id)) {
      const homeData = await fetchYtChannelInnerTube(parsed.channel.id);
      if (homeData) {
        const homeParsed = parseYtChannelFromData(homeData, parsed.channel.id);
        if (homeParsed.videos.length > 0) {
          finalVideos = homeParsed.videos;
          finalContinuation = undefined;
        }
      }
    }
  }

  if (ytChannelCache.size > 60) {
    const oldestKey = ytChannelCache.keys().next().value;
    if (oldestKey) ytChannelCache.delete(oldestKey);
  }
  ytChannelCache.set(cacheKey, {
    timestamp: Date.now(),
    channel: parsed.channel,
    videos: finalVideos,
    continuation: finalContinuation,
    availableTabs: parsed.availableTabs,
  });

  return {
    channel: parsed.channel,
    videos: finalVideos,
    continuation: finalContinuation,
    availableTabs: parsed.availableTabs,
  };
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

    const oembedOk = oembedRes ? oembedRes.ok : true;
    const oembedData =
      oembedRes && oembedRes.ok
        ? ((await oembedRes.json().catch(() => null)) as {
            title?: string;
            author_name?: string;
            author_url?: string;
          } | null)
        : null;

    if (!watchRes.ok) {
      return {
        video: {
          id: videoId,
          title: oembedData?.title || 'YouTube Videosu',
          channel: oembedData?.author_name || 'YouTube',
          thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          embeddable: oembedOk,
        },
        related: [] as YouTubeVideoItem[],
      };
    }

    const html = await watchRes.text();
    const playerResp = extractYtJsonVar(html, 'ytInitialPlayerResponse') as
      | { playabilityStatus?: { playableInEmbed?: boolean; status?: string } }
      | null;
    const playableInEmbed = playerResp?.playabilityStatus?.playableInEmbed;
    const embeddable = typeof playableInEmbed === 'boolean' ? playableInEmbed : oembedOk;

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
    const ownerBrowseId = (
      owner?.navigationEndpoint as { browseEndpoint?: { browseId?: string } } | undefined
    )?.browseEndpoint?.browseId;
    const channelId =
      ownerBrowseId && /^UC[a-zA-Z0-9_-]{22}$/.test(ownerBrowseId)
        ? ownerBrowseId
        : ytBrowseIdFromRuns(owner?.title);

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
        channelId,
        channelAvatar,
        thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        views,
        published,
        subscribers,
        description,
        embeddable,
      },
      related: related.slice(0, 24),
    };
  } catch (err) {
    clearTimeout(timeout);
    throw err;
  }
}

async function readIcyTitle(streamUrl: URL): Promise<string | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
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

    reader = response.body.getReader();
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
    if (reader) {
      reader.cancel().catch(() => {});
    }
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  let streamHealer!: ReturnType<typeof createStreamHealer>;

  app.get('/api/stations', async (_req, res) => {
    try {
      const stations = await fetchTurkishStations();
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({ stations: streamHealer.annotateStationHealth(stations as HealerRadioStation[]) });
    } catch {
      res.status(502).json({ error: 'İstasyon listesi alınamadı' });
    }
  });

  app.get('/api/tv', async (_req, res) => {
    try {
      const channels = await fetchTurkishTvChannels();
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({ channels: streamHealer.applyTvOverrides(channels) });
    } catch {
      res.status(502).json({ error: 'TV kanalları alınamadı' });
    }
  });

  app.get('/api/health/streams', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(streamHealer.getHealthSnapshot());
  });

  const officialTvCache = new Map<string, { url: string; referer?: string; expiresAt: number }>();
  const TURKUVAZ_SLUGS = new Set([
    'atvhd',
    'ahaberhd',
    'asporhd',
    'aparahd',
    'a2tv',
    'minikago',
    'minikagococuk',
  ]);

  async function resolveOfficialTvStream(
    slug: string,
    forceRefresh = false
  ): Promise<{ url: string; referer?: string } | null> {
    const cleanSlug = slug.replace(/\.m3u8$/i, '').toLowerCase();
    const cached = officialTvCache.get(cleanSlug);
    if (!forceRefresh && cached && Date.now() < cached.expiresAt) {
      return { url: cached.url, referer: cached.referer };
    }

    if (cleanSlug === 'tgrthaber') {
      return { url: 'https://tgrthaber-live.daioncdn.net/tgrthaber/tgrthaber.m3u8' };
    }

    if (TURKUVAZ_SLUGS.has(cleanSlug)) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5000);
      try {
        const target = `https://trkvz-live.ercdn.net/${cleanSlug}/${cleanSlug}.m3u8`;
        const resp = await fetch(
          `https://securevideotoken.tmgrup.com.tr/webtv/secure?url=${encodeURIComponent(target)}`,
          {
            signal: ctrl.signal,
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Referer: 'https://www.atv.com.tr/',
            },
          }
        );
        clearTimeout(t);
        if (!resp.ok) return null;
        const json = (await resp.json()) as { Success?: boolean; Url?: string };
        if (json?.Success && typeof json.Url === 'string' && isSafePublicUrl(json.Url)) {
          const entry = {
            url: json.Url,
            referer: 'https://www.atv.com.tr/',
            expiresAt: Date.now() + 20 * 60 * 1000,
          };
          officialTvCache.set(cleanSlug, entry);
          return { url: entry.url, referer: entry.referer };
        }
      } catch {
        clearTimeout(t);
      }
      return null;
    }

    if (cleanSlug === 'nowtv') {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5000);
      try {
        const resp = await fetch('https://www.nowtv.com.tr/canli-yayin', {
          signal: ctrl.signal,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          },
        });
        clearTimeout(t);
        if (!resp.ok) return null;
        const html = await resp.text();
        const m = /https:\/\/nowtv\.daioncdn\.net\/nowtv\/nowtv\.m3u8[^"'\s<>]*/i.exec(html);
        const rawMatch = m ? m[0].replace(/&amp;/g, '&') : '';
        if (rawMatch && isSafePublicUrl(rawMatch)) {
          const entry = {
            url: rawMatch,
            referer: 'https://www.nowtv.com.tr/',
            expiresAt: Date.now() + 20 * 60 * 1000,
          };
          officialTvCache.set(cleanSlug, entry);
          return { url: entry.url, referer: entry.referer };
        }
      } catch {
        clearTimeout(t);
      }
      return null;
    }

    if (cleanSlug === 'tv8') {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5000);
      try {
        const resp = await fetch('https://www.canlitv.diy/player/index.php?id=10924&mobile=0', {
          signal: ctrl.signal,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Referer: 'https://www.canlitv.diy/tv8-izle-4',
          },
        });
        clearTimeout(t);
        if (!resp.ok) return null;
        const html = await resp.text();
        let streamUrl = '';
        const oyMatch = /window\.OY\s*=\s*(\{[\s\S]*?\})\s*;/.exec(html);
        if (oyMatch) {
          try {
            const parsed = JSON.parse(oyMatch[1]) as { src?: unknown };
            if (typeof parsed.src === 'string') streamUrl = parsed.src.trim();
          } catch {
            // fallback to regex below
          }
        }
        if (!streamUrl) {
          const srcMatch = /"src"\s*:\s*"(https?:\\?\/\\?\/[^"]+\.m3u8[^"]*)"/i.exec(html);
          if (srcMatch) streamUrl = srcMatch[1].replace(/\\\//g, '/');
        }
        if (streamUrl && isSafePublicUrl(streamUrl)) {
          const entry = {
            url: streamUrl,
            referer: 'https://www.canlitv.diy/',
            expiresAt: Date.now() + 5 * 60 * 1000,
          };
          officialTvCache.set(cleanSlug, entry);
          return { url: entry.url, referer: entry.referer };
        }
      } catch {
        clearTimeout(t);
      }
      return null;
    }

    return null;
  }

  function mapUpstreamUrlToOfficialSlug(rawUrl: string): string | null {
    if (/^https?:\/\/rnttwmjcin\.turknet\.ercdn\.net\/lcpmvefbyo\/atv\/atv(?:_\d+p)?\.m3u8$/i.test(rawUrl)) {
      return 'atvhd';
    }
    if (/^https?:\/\/uycyyuuzyh\.turknet\.ercdn\.net\/nphindgytw\/nowtv\/nowtv(?:_\d+p)?\.m3u8$/i.test(rawUrl)) {
      return 'nowtv';
    }
    if (/^https?:\/\/canli\.tgrthaber\.com\/tgrt\.m3u8$/i.test(rawUrl)) {
      return 'tgrthaber';
    }
    if (/^https?:\/\/rnttwmjcin\.turknet\.ercdn\.net\/lcpmvefbyo\/ahaber\/ahaber(?:_\d+p)?\.m3u8$/i.test(rawUrl)) {
      return 'ahaberhd';
    }
    if (/^https?:\/\/rnttwmjcin\.turknet\.ercdn\.net\/lcpmvefbyo\/aspor\/aspor(?:_\d+p)?\.m3u8$/i.test(rawUrl)) {
      return 'asporhd';
    }
    if (/^https?:\/\/rnttwmjcin\.turknet\.ercdn\.net\/lcpmvefbyo\/apara\/apara(?:_\d+p)?\.m3u8$/i.test(rawUrl)) {
      return 'aparahd';
    }
    if (/^https?:\/\/rnttwmjcin\.turknet\.ercdn\.net\/lcpmvefbyo\/a2tv\/a2tv(?:_\d+p)?\.m3u8$/i.test(rawUrl)) {
      return 'a2tv';
    }
    if (/^https?:\/\/rnttwmjcin\.turknet\.ercdn\.net\/lcpmvefbyo\/minikago\/minikago(?:_\d+p)?\.m3u8$/i.test(rawUrl)) {
      return 'minikago';
    }
    if (
      /^https?:\/\/rnttwmjcin\.turknet\.ercdn\.net\/lcpmvefbyo\/minikago_cocuk\/minikago_cocuk(?:_\d+p)?\.m3u8$/i.test(
        rawUrl
      )
    ) {
      return 'minikagococuk';
    }
    return null;
  }

  function inferHlsReferer(parsedUrl: URL): string | undefined {
    const h = parsedUrl.hostname.toLowerCase();
    if (h === 'trkvz-live.ercdn.net' || h.endsWith('.tmgrup.com.tr')) {
      return 'https://www.atv.com.tr/';
    }
    if (h === 'nowtv.daioncdn.net' || h === 'nowtv-live.daioncdn.net') {
      return 'https://www.nowtv.com.tr/';
    }
    if (h.endsWith('.canlitv.fun') || h === 'canlitv.fun') {
      return 'https://www.canlitv.diy/';
    }
    return undefined;
  }

  streamHealer = createStreamHealer({
    isSafePublicUrl,
    inferHlsReferer,
    resolveOfficialTvStream,
    getTvChannels: fetchTurkishTvChannels,
    getStations: async () => (await fetchTurkishStations()) as HealerRadioStation[],
  });

  async function proxyHlsTarget(
    safeUrl: URL,
    req: express.Request,
    res: express.Response,
    explicitReferer?: string,
    deferErrorResponse = false
  ): Promise<boolean> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    req.socket?.setKeepAlive?.(true, 10000);
    res.socket?.setKeepAlive?.(true, 10000);
    res.on('close', () => {
      clearTimeout(timeout);
      if (!res.writableEnded) controller.abort();
    });

    const referer = explicitReferer || inferHlsReferer(safeUrl);
    const reqHeaders: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: '*/*',
    };
    if (referer) reqHeaders.Referer = referer;

    try {
      const fetched = await fetchPublicWithRedirects(safeUrl, {
        signal: controller.signal,
        headers: reqHeaders,
      });

      const upstream = fetched?.response;
      const finalUrl = fetched?.finalUrl || null;
      if (!upstream || !finalUrl || !upstream.ok || !upstream.body) {
        clearTimeout(timeout);
        if (!deferErrorResponse) {
          res.status(502).send('HLS upstream unavailable');
        }
        return false;
      }

      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      const isMediaStream =
        ct.startsWith('audio/') ||
        ct === 'video/mp2t' ||
        ct === 'application/octet-stream';
      const isPlaylist =
        !isMediaStream &&
        (ct.includes('mpegurl') ||
          ct.includes('m3u') ||
          /\.m3u8?(\?|$)/i.test(finalUrl.pathname));

      if (isPlaylist) {
        let text = await upstream.text();
        clearTimeout(timeout);
        if (text.length > 5 * 1024 * 1024) {
          res.status(502).send('Playlist too large');
          return false;
        }
        // Safely trim huge unencrypted live DVR media playlists (e.g. TRT 14,400-segment 24h playlist)
        // to the latest 24 segments while advancing #EXT-X-MEDIA-SEQUENCE so rewriting stays fast.
        if (
          text.includes('#EXTINF:') &&
          !text.includes('#EXT-X-ENDLIST') &&
          !text.includes('#EXT-X-KEY') &&
          !text.includes('#EXT-X-MAP') &&
          !text.includes('#EXT-X-DISCONTINUITY')
        ) {
          const allLines = text.split(/\r?\n/);
          const segStartIdx: number[] = [];
          let firstHeaderEnd = -1;
          for (let i = 0; i < allLines.length; i++) {
            const t = allLines[i].trim();
            if (t.startsWith('#EXTINF:')) {
              if (firstHeaderEnd < 0) firstHeaderEnd = i;
              segStartIdx.push(i);
            }
          }
          const KEEP_SEGMENTS = 24;
          if (segStartIdx.length > 40 && firstHeaderEnd >= 0) {
            const dropCount = segStartIdx.length - KEEP_SEGMENTS;
            const keepFrom = segStartIdx[dropCount];
            const headerLines = allLines.slice(0, firstHeaderEnd).map((hLine) => {
              const m = /^#EXT-X-MEDIA-SEQUENCE:(\d+)/i.exec(hLine.trim());
              if (!m) return hLine;
              return `#EXT-X-MEDIA-SEQUENCE:${Number(m[1]) + dropCount}`;
            });
            text = [...headerLines, ...allLines.slice(keepFrom)].join('\n');
          }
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
        return true;
      }

      clearTimeout(timeout);
      res.setHeader('Content-Type', ct || 'video/mp2t');
      res.setHeader('Cache-Control', 'public, max-age=30');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('X-Accel-Buffering', 'no');
      res.socket?.setNoDelay(true);
      res.flushHeaders?.();

      const reader = upstream.body.getReader();
      try {
        while (!controller.signal.aborted && !res.writableEnded && !res.destroyed) {
          let chunkTimer: ReturnType<typeof setTimeout> | undefined;
          const readPromise = reader.read();
          const stallPromise = new Promise<{ value?: Uint8Array; done: boolean }>((_, reject) => {
            chunkTimer = setTimeout(() => reject(new Error('hls-chunk-stall')), 12000);
          });

          let result: { value?: Uint8Array; done: boolean };
          try {
            result = await Promise.race([readPromise, stallPromise]);
          } finally {
            if (chunkTimer) clearTimeout(chunkTimer);
          }

          if (result.done) break;
          if (result.value && !res.writableEnded && !res.destroyed) {
            const ok = res.write(result.value);
            if (!ok) {
              await new Promise<void>((resolve) => {
                const onDone = () => {
                  res.off('drain', onDone);
                  res.off('close', onDone);
                  resolve();
                };
                res.once('drain', onDone);
                res.once('close', onDone);
              });
            }
          }
        }
      } finally {
        reader.cancel().catch(() => {});
        if (!res.writableEnded) res.end();
      }
      return true;
    } catch {
      clearTimeout(timeout);
      controller.abort();
      if (!res.headersSent) {
        if (!deferErrorResponse) {
          res.status(502).send('HLS connection failed');
        }
      } else if (!res.writableEnded) {
        res.end();
      }
      return res.headersSent;
    }
  }

  app.get('/api/tv/auto/:key', async (req, res) => {
    const rawKey = typeof req.params.key === 'string' ? req.params.key : '';
    const resolved = await streamHealer.resolveAutoTvStream(rawKey);
    if (!resolved) {
      res.status(404).send('Auto channel stream unavailable');
      return;
    }
    const targetUrl = isSafePublicUrl(resolved.url);
    if (!targetUrl) {
      res.status(502).send('Invalid auto stream URL');
      return;
    }
    const served = await proxyHlsTarget(targetUrl, req, res, resolved.referer, true);
    if (!served && !res.headersSent) {
      const refreshed = await streamHealer.resolveAutoTvStream(rawKey, true);
      const refreshedTarget = refreshed ? isSafePublicUrl(refreshed.url) : null;
      if (refreshed && refreshedTarget && refreshed.url !== resolved.url) {
        const retryServed = await proxyHlsTarget(refreshedTarget, req, res, refreshed.referer, false);
        if (!retryServed) streamHealer.reportFailingTvUrl(`/api/tv/auto/${rawKey}`);
        return;
      }
      streamHealer.reportFailingTvUrl(`/api/tv/auto/${rawKey}`);
      res.status(502).send('Auto channel stream unavailable');
    }
  });

  app.get('/api/tv/official/:slug', async (req, res) => {
    const rawSlug = typeof req.params.slug === 'string' ? req.params.slug : '';
    const cleanSlug = rawSlug.replace(/\.m3u8$/i, '').toLowerCase();
    const resolved = await resolveOfficialTvStream(cleanSlug);
    if (!resolved) {
      streamHealer.reportFailingTvUrl(`/api/tv/official/${cleanSlug}.m3u8`);
      res.status(404).send('Official channel stream unavailable');
      return;
    }
    const targetUrl = isSafePublicUrl(resolved.url);
    if (!targetUrl) {
      res.status(502).send('Invalid official stream URL');
      return;
    }
    const served = await proxyHlsTarget(targetUrl, req, res, resolved.referer, true);
    if (!served && !res.headersSent) {
      const refreshed = await resolveOfficialTvStream(cleanSlug, true);
      const refreshedTarget = refreshed ? isSafePublicUrl(refreshed.url) : null;
      if (refreshed && refreshedTarget && refreshed.url !== resolved.url) {
        const retryServed = await proxyHlsTarget(refreshedTarget, req, res, refreshed.referer, false);
        if (!retryServed) streamHealer.reportFailingTvUrl(`/api/tv/official/${cleanSlug}.m3u8`);
        return;
      }
      streamHealer.reportFailingTvUrl(`/api/tv/official/${cleanSlug}.m3u8`);
      res.status(502).send('Official channel stream unavailable');
    }
  });

  app.get('/api/hls', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    if (rawUrl.startsWith('/api/tv/official/')) {
      const slugPart = rawUrl.slice('/api/tv/official/'.length).split('?')[0];
      const resolved = await resolveOfficialTvStream(slugPart);
      if (resolved) {
        const target = isSafePublicUrl(resolved.url);
        if (target) {
          await proxyHlsTarget(target, req, res, resolved.referer);
          return;
        }
      }
    } else if (rawUrl.startsWith('/api/tv/auto/')) {
      const keyPart = rawUrl.slice('/api/tv/auto/'.length).split('?')[0];
      const resolved = await streamHealer.resolveAutoTvStream(keyPart);
      if (resolved) {
        const target = isSafePublicUrl(resolved.url);
        if (target) {
          await proxyHlsTarget(target, req, res, resolved.referer);
          return;
        }
      }
    }

    const safeUrl = isSafePublicUrl(rawUrl);
    if (!safeUrl) {
      res.status(400).send('Invalid HLS URL');
      return;
    }

    const mappedSlug = mapUpstreamUrlToOfficialSlug(safeUrl.toString());
    if (mappedSlug) {
      const resolved = await resolveOfficialTvStream(mappedSlug);
      if (resolved) {
        const officialTarget = isSafePublicUrl(resolved.url);
        if (officialTarget) {
          await proxyHlsTarget(officialTarget, req, res, resolved.referer);
          return;
        }
      }
    }

    const served = await proxyHlsTarget(safeUrl, req, res);
    if (!served) {
      streamHealer.reportFailingTvUrl(rawUrl);
    }
  });

  app.get('/api/youtube/search', async (req, res) => {
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
    const rawCat = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : 'all';
    const rawType = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : 'all';
    const rawSort = typeof req.query.sort === 'string' ? req.query.sort.trim().toLowerCase() : 'relevance';
    const rawDuration = typeof req.query.duration === 'string' ? req.query.duration.trim().toLowerCase() : 'all';
    const rawDate = typeof req.query.date === 'string' ? req.query.date.trim().toLowerCase() : 'all';
    const continuation = typeof req.query.continuation === 'string' ? req.query.continuation.trim() : '';

    if (continuation && !/^[a-zA-Z0-9%_=+/.-]{10,4000}$/.test(continuation)) {
      res.status(400).json({ error: 'Geçersiz devam belirteci' });
      return;
    }

    const type = ['all', 'videos', 'channels', 'live', 'shorts'].includes(rawType) ? rawType : 'all';
    const sort = ['relevance', 'date', 'views'].includes(rawSort) ? rawSort : 'relevance';
    const duration = ['all', 'short', 'medium', 'long'].includes(rawDuration) ? rawDuration : 'all';
    const date = ['all', 'today', 'week', 'month'].includes(rawDate) ? rawDate : 'all';
    const catConfig = YOUTUBE_CATEGORY_CONFIG[rawCat] || YOUTUBE_CATEGORY_CONFIG.all;

    const searchQuery = rawQuery || catConfig.query;
    const liveOnly = !rawQuery && Boolean(catConfig.liveOnly);
    const effectiveSort = sort === 'relevance' && !rawQuery && catConfig.sort ? catConfig.sort : sort;
    const effectiveDate = date === 'all' && !rawQuery && catConfig.date ? catConfig.date : date;

    try {
      const result = await fetchYouTubeSearch(searchQuery, {
        type,
        sort: effectiveSort,
        duration,
        date: effectiveDate,
        liveOnly,
        hasUserQuery: Boolean(rawQuery),
        continuation: continuation || undefined,
      });
      res.setHeader('Cache-Control', 'public, max-age=180');
      res.json(result);
    } catch {
      res.status(502).json({ error: 'YouTube videoları yüklenemedi' });
    }
  });

  app.get('/api/youtube/channel', async (req, res) => {
    const rawTarget = typeof req.query.target === 'string' ? req.query.target.trim().slice(0, 100) : '';
    const rawTab = typeof req.query.tab === 'string' ? req.query.tab.trim().toLowerCase() : 'videos';
    const continuation = typeof req.query.continuation === 'string' ? req.query.continuation.trim() : '';
    const channelNameHint = typeof req.query.name === 'string' ? req.query.name.trim().slice(0, 120) : undefined;
    const channelIdHint =
      typeof req.query.channelId === 'string' && /^UC[a-zA-Z0-9_-]{22}$/.test(req.query.channelId.trim())
        ? req.query.channelId.trim()
        : undefined;
    const channelAvatarHint = sanitizeYtImageUrl(req.query.avatar) || undefined;

    if (continuation) {
      if (!/^[a-zA-Z0-9%_=+/.-]{10,4000}$/.test(continuation)) {
        res.status(400).json({ error: 'Geçersiz devam belirteci' });
        return;
      }
      try {
        const result = await fetchYouTubeChannel({
          continuation,
          channelNameHint,
          channelIdHint,
          channelAvatarHint,
        });
        res.setHeader('Cache-Control', 'public, max-age=180');
        res.json(result);
      } catch {
        res.status(502).json({ error: 'Kanal videoları devamı yüklenemedi' });
      }
      return;
    }

    const validChannelId = /^UC[a-zA-Z0-9_-]{22}$/.test(rawTarget);
    const validHandle = /^@[\p{L}\p{N}_.-]{2,80}$/u.test(rawTarget);
    if (!validChannelId && !validHandle) {
      res.status(400).json({ error: 'Geçersiz YouTube kanal kimliği' });
      return;
    }

    const tab: 'videos' | 'streams' | 'shorts' =
      rawTab === 'streams' || rawTab === 'shorts' ? rawTab : 'videos';

    try {
      const result = await fetchYouTubeChannel({ target: rawTarget, tab });
      res.setHeader('Cache-Control', 'public, max-age=180');
      res.json(result);
    } catch {
      res.status(502).json({ error: 'Kanal bilgileri yüklenemedi' });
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

  const detectImageMime = (buf: Buffer, headerCt: string): string | null => {
    const ct = headerCt.toLowerCase().split(';')[0].trim();
    if (ct.startsWith('image/')) return ct;
    if (buf.length < 4) return null;
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
    if (
      buf.length >= 12 &&
      buf.toString('ascii', 0, 4) === 'RIFF' &&
      buf.toString('ascii', 8, 12) === 'WEBP'
    ) {
      return 'image/webp';
    }
    if (buf[0] === 0x00 && buf[1] === 0x00 && (buf[2] === 0x01 || buf[2] === 0x02) && buf[3] === 0x00) {
      return 'image/x-icon';
    }
    const head = buf.slice(0, 256).toString('utf8').trimStart().toLowerCase();
    if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) {
      return 'image/svg+xml';
    }
    return null;
  };

  const fetchLogoAsset = async (target: URL, timeoutMs = 4500) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const fetched = await fetchPublicWithRedirects(target, {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
          Referer: `${target.origin}/`,
        },
      });
      clearTimeout(timer);
      const upstream = fetched?.response;
      const finalSafe = fetched?.finalUrl || null;
      if (!upstream || !finalSafe || !upstream.ok) return null;
      const arr = await upstream.arrayBuffer();
      if (arr.byteLength < 100 || arr.byteLength > 1024 * 1024) return null;
      const buf = Buffer.from(arr);
      const mime = detectImageMime(buf, upstream.headers.get('content-type') || '');
      if (!mime) return null;
      return { buf, mime };
    } catch {
      clearTimeout(timer);
      return null;
    }
  };

  const siteLogoCache = new Map<string, { ts: number; asset: { buf: Buffer; mime: string } | null }>();

  app.get('/api/logo', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const safeUrl = isSafePublicUrl(rawUrl);
    if (!safeUrl) {
      res.status(400).end();
      return;
    }
    const asset = await fetchLogoAsset(safeUrl, 4500);
    if (!asset) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', asset.mime);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(asset.buf);
  });

  app.get('/api/site-logo', async (req, res) => {
    const rawHost = typeof req.query.host === 'string' ? req.query.host.trim().toLowerCase() : '';
    if (!rawHost || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(rawHost)) {
      res.status(400).end();
      return;
    }
    const baseHttps = isSafePublicUrl(`https://${rawHost}`);
    if (!baseHttps) {
      res.status(400).end();
      return;
    }

    const cached = siteLogoCache.get(rawHost);
    if (cached && Date.now() - cached.ts < 24 * 60 * 60 * 1000) {
      if (!cached.asset) {
        res.status(404).end();
        return;
      }
      res.setHeader('Content-Type', cached.asset.mime);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(cached.asset.buf);
      return;
    }

    const candidates: URL[] = [];
    const pushCandidate = (raw: string, base: URL) => {
      try {
        const u = new URL(raw, base);
        const safe = isSafePublicUrl(u.toString());
        if (safe && !candidates.some((c) => c.toString() === safe.toString())) {
          candidates.push(safe);
        }
      } catch {
        // ignore
      }
    };

    // Probe homepage HTML for apple-touch-icon, icon, or og:image
    for (const proto of ['https', 'http']) {
      const pageUrl = isSafePublicUrl(`${proto}://${rawHost}/`);
      if (!pageUrl) continue;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      try {
        const pageRes = await fetch(pageUrl.toString(), {
          signal: controller.signal,
          redirect: 'follow',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          },
        });
        clearTimeout(timer);
        if (pageRes.ok) {
          const finalPage = isSafePublicUrl(pageRes.url || pageUrl.toString()) || pageUrl;
          const html = (await pageRes.text()).slice(0, 65536);
          const linkMatches = [...html.matchAll(/<link\b[^>]*>/gi)];
          const prioritized: { rank: number; href: string }[] = [];
          for (const m of linkMatches) {
            const tag = m[0];
            const rel = (/rel=["']([^"']+)["']/i.exec(tag)?.[1] || '').toLowerCase();
            const href = /href=["']([^"']+)["']/i.exec(tag)?.[1] || '';
            if (!href) continue;
            if (rel.includes('apple-touch-icon')) prioritized.push({ rank: 1, href });
            else if (rel.includes('icon')) prioritized.push({ rank: 2, href });
          }
          const ogImg =
            /<meta\b[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["'][^>]*>/i.exec(html)?.[1] ||
            /<meta\b[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["'][^>]*>/i.exec(html)?.[1];
          if (ogImg) prioritized.push({ rank: 3, href: ogImg });
          prioritized.sort((a, b) => a.rank - b.rank);
          for (const item of prioritized) pushCandidate(item.href, finalPage);
          pushCandidate('/apple-touch-icon.png', finalPage);
          pushCandidate('/favicon.ico', finalPage);
          break;
        }
      } catch {
        clearTimeout(timer);
      }
    }

    pushCandidate(`https://${rawHost}/apple-touch-icon.png`, baseHttps);
    pushCandidate(`https://${rawHost}/favicon.ico`, baseHttps);
    pushCandidate(`https://icons.duckduckgo.com/ip3/${encodeURIComponent(rawHost)}.ico`, baseHttps);

    let winner: { buf: Buffer; mime: string } | null = null;
    for (const cand of candidates.slice(0, 6)) {
      const asset = await fetchLogoAsset(cand, 3200);
      if (asset && asset.buf.length >= 300) {
        winner = asset;
        break;
      }
    }

    if (siteLogoCache.size > 1000) {
      const oldest = siteLogoCache.keys().next().value;
      if (oldest) siteLogoCache.delete(oldest);
    }
    siteLogoCache.set(rawHost, { ts: Date.now(), asset: winner });

    if (!winner) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', winner.mime);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(winner.buf);
  });

  app.get('/api/stream', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const safeUrl = isSafePublicUrl(rawUrl);
    if (!safeUrl) {
      res.status(400).send('Invalid stream URL');
      return;
    }

    const controller = new AbortController();
    req.socket?.setKeepAlive?.(true, 10000);
    res.socket?.setKeepAlive?.(true, 10000);
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    const openUpstreamNode = (target: URL, redirectDepth = 0): Promise<Response | null> =>
      new Promise((resolve) => {
        if (controller.signal.aborted || redirectDepth > 3) {
          resolve(null);
          return;
        }
        const mod = target.protocol === 'https:' ? https : http;
        const reqOpts: https.RequestOptions = {
          hostname: target.hostname,
          port: target.port || (target.protocol === 'https:' ? 443 : 80),
          path: `${target.pathname}${target.search}`,
          method: 'GET',
          insecureHTTPParser: true,
          rejectUnauthorized: false,
          timeout: 5500,
          headers: {
            'User-Agent': 'Lavf/60.16.100',
            Accept: '*/*',
            Connection: 'keep-alive',
            'Icy-MetaData': '0',
          },
        };
        const nodeReq = mod.request(reqOpts, (nodeRes) => {
          const code = nodeRes.statusCode || 0;
          const loc = nodeRes.headers.location;
          if ([301, 302, 303, 307, 308].includes(code) && loc) {
            nodeReq.destroy();
            try {
              const nextUrl = new URL(loc, target);
              const nextSafe = isSafePublicUrl(nextUrl.toString());
              if (nextSafe) {
                resolve(openUpstreamNode(nextSafe, redirectDepth + 1));
                return;
              }
            } catch {
              // ignore
            }
            resolve(null);
            return;
          }
          if (code < 200 || code >= 300) {
            nodeReq.destroy();
            resolve(null);
            return;
          }
          const hdrs = new Headers();
          for (const [k, v] of Object.entries(nodeRes.headers)) {
            if (typeof v === 'string') hdrs.set(k, v);
            else if (Array.isArray(v)) hdrs.set(k, v.join(', '));
          }
          const onAbort = () => nodeReq.destroy();
          controller.signal.addEventListener('abort', onAbort, { once: true });
          nodeRes.on('close', () => controller.signal.removeEventListener('abort', onAbort));
          const webStream = Readable.toWeb(nodeRes) as unknown as ReadableStream<Uint8Array>;
          resolve(new Response(webStream, { status: code, headers: hdrs }));
        });
        nodeReq.on('error', () => resolve(null));
        nodeReq.on('timeout', () => {
          nodeReq.destroy();
          resolve(null);
        });
        const onParentAbort = () => nodeReq.destroy();
        if (controller.signal.aborted) {
          nodeReq.destroy();
          resolve(null);
          return;
        }
        controller.signal.addEventListener('abort', onParentAbort, { once: true });
        nodeReq.on('close', () => controller.signal.removeEventListener('abort', onParentAbort));
        nodeReq.end();
      });

    const openUpstream = async (target: URL, depth = 0): Promise<Response | null> => {
      const connectController = new AbortController();
      const onParentAbort = () => connectController.abort();
      controller.signal.addEventListener('abort', onParentAbort, { once: true });
      const connectTimer = setTimeout(() => connectController.abort(), 5000);

      let upstream: Response | null = null;
      let resolvedFinalUrl = target.toString();
      try {
        upstream = await fetch(target.toString(), {
          signal: connectController.signal,
          redirect: 'follow',
          headers: {
            'User-Agent': 'Lavf/60.16.100',
            Accept: '*/*',
            Connection: 'keep-alive',
            'Icy-MetaData': '0',
          },
        });
        resolvedFinalUrl = upstream.url || target.toString();
      } catch (err) {
        const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
        const code = String(cause?.code || '');
        const msg = String(cause?.message || (err instanceof Error ? err.message : ''));
        const isIcyOrTlsError =
          code === 'HPE_INVALID_CONSTANT' ||
          code.startsWith('ERR_TLS_') ||
          code === 'CERT_HAS_EXPIRED' ||
          code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
          code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
          code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
          /HPE_INVALID_CONSTANT|certificate|SSL|TLS/i.test(msg);
        if (isIcyOrTlsError && !controller.signal.aborted) {
          upstream = await openUpstreamNode(target);
        }
      } finally {
        clearTimeout(connectTimer);
        controller.signal.removeEventListener('abort', onParentAbort);
      }

      if (!upstream) return null;
      const finalSafe = isSafePublicUrl(resolvedFinalUrl);
      if (!finalSafe || !upstream.ok || !upstream.body) return null;

      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      const isPlaylistResponse =
        !ct.startsWith('audio/') &&
        !ct.startsWith('video/') &&
        (ct.includes('scpls') || ct.includes('mpegurl') || /\.(pls|m3u)(\?|$)/i.test(finalSafe.pathname));
      if (depth < 2 && isPlaylistResponse) {
        const text = await upstream.text();
        const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        let pickedUrl: string | null = null;
        for (const line of lines) {
          if (line.startsWith('#')) continue;
          const plsMatch = /^File\d+=(https?:\/\/[^\s"'<>]+)/i.exec(line);
          if (plsMatch) {
            pickedUrl = plsMatch[1];
            break;
          }
          const directMatch = /^(https?:\/\/[^\s"'<>]+)/i.exec(line);
          if (directMatch) {
            pickedUrl = directMatch[1];
            break;
          }
        }
        if (pickedUrl) {
          const nextSafe = isSafePublicUrl(pickedUrl);
          if (nextSafe) return openUpstream(nextSafe, depth + 1);
        }
        return null;
      }
      if (ct.includes('text/html')) {
        await upstream.body.cancel().catch(() => {});
        return null;
      }
      return upstream;
    };

    try {
      const upstream = await openUpstream(safeUrl);
      if (!upstream || !upstream.body) {
        streamHealer.reportRadioHealth(rawUrl, false);
        if (!res.headersSent) res.status(502).send('Stream unavailable');
        return;
      }
      streamHealer.reportRadioHealth(rawUrl, true);

      const rawCt = upstream.headers.get('content-type') || '';
      const contentType =
        rawCt && !rawCt.toLowerCase().includes('text/html') ? rawCt : 'audio/mpeg';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
      res.setHeader('Accept-Ranges', 'none');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('X-Accel-Buffering', 'no');
      res.socket?.setNoDelay(true);
      res.flushHeaders?.();

      const reader = upstream.body.getReader();
      const pump = async () => {
        try {
          while (!controller.signal.aborted && !res.writableEnded && !res.destroyed) {
            let chunkTimer: ReturnType<typeof setTimeout> | undefined;
            const readPromise = reader.read();
            const timeoutPromise = new Promise<{ value?: Uint8Array; done: boolean }>((_, reject) => {
              chunkTimer = setTimeout(() => reject(new Error('upstream-stall')), 20000);
            });

            let result: { value?: Uint8Array; done: boolean };
            try {
              result = await Promise.race([readPromise, timeoutPromise]);
            } finally {
              if (chunkTimer) clearTimeout(chunkTimer);
            }

            if (result.done) break;
            if (result.value && !res.writableEnded && !res.destroyed) {
              const ok = res.write(result.value);
              if (!ok) {
                await new Promise<void>((resolve) => {
                  const onDone = () => {
                    res.off('drain', onDone);
                    res.off('close', onDone);
                    resolve();
                  };
                  res.once('drain', onDone);
                  res.once('close', onDone);
                });
              }
            }
          }
        } catch {
          controller.abort();
        } finally {
          reader.cancel().catch(() => {});
          if (!res.writableEnded) res.end();
        }
      };
      pump().catch(() => {});
    } catch {
      if (!res.headersSent) {
        res.status(502).send('Stream connection failed');
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  const decodeHtmlEntities = (raw: string): string =>
    raw
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
      .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#039;|&apos;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const normalizeEpgChannelKey = (raw: string): string =>
    raw
      .toLowerCase()
      .replace(/yayin-akisi/g, '')
      .replace(/ğ/g, 'g')
      .replace(/ü/g, 'u')
      .replace(/ş/g, 's')
      .replace(/ı/g, 'i')
      .replace(/ö/g, 'o')
      .replace(/ç/g, 'c')
      .replace(/\b(hd|fhd|uhd|4k|sd|tv|tr|turkiye|turkey)\b/g, '')
      .replace(/[^a-z0-9]/g, '');

  const EPG_SLUG_ALIASES: Record<string, string> = {
    now: 'fox-yayin-akisi',
    fox: 'fox-yayin-akisi',
    trt1: 'trt-1-yayin-akisi',
    trthaber: 'trt-haber-yayin-akisi',
    trtspor: 'trt-spor-yayin-akisi',
    trtcocuk: 'trt-cocuk-yayin-akisi',
    trtbelgesel: 'trt-belgesel-yayin-akisi',
    trtmuzik: 'trt-muzik-yayin-akisi',
    kanald: 'kanal-d-yayin-akisi',
    show: 'show-tv-yayin-akisi',
    showtv: 'show-tv-yayin-akisi',
    star: 'star-tv-yayin-akisi',
    startv: 'star-tv-yayin-akisi',
    atv: 'atv-yayin-akisi',
    tv8: 'tv8-yayin-akisi',
    tv85: 'tv8-5-yayin-akisi',
    kanal7: 'kanal-7-yayin-akisi',
    beyaz: 'beyaz-tv-yayin-akisi',
    beyaztv: 'beyaz-tv-yayin-akisi',
    ahaber: 'a-haber-yayin-akisi',
    aspor: 'a-spor-yayin-akisi',
    a2: 'a2-tv-yayin-akisi',
    ntv: 'ntv-yayin-akisi',
    cnnturk: 'cnn-turk-yayin-akisi',
    haberturk: 'haberturk-yayin-akisi',
    sozcu: 'szc-tv-yayin-akisi',
    halk: 'halk-tv-yayin-akisi',
    tele1: 'tele1-yayin-akisi',
    tlc: 'tlc-yayin-akisi',
    dmax: 'dmax-yayin-akisi',
    cnbce: 'cnbc-e-yayin-akisi',
    teve2: 'teve2-yayin-akisi',
    tv360: '360-yayin-akisi',
    '360': '360-yayin-akisi',
    tv100: 'tv100-yayin-akisi',
    tgrthaber: 'tgrt-haber-yayin-akisi',
    bloomberght: 'bloomberg-ht-yayin-akisi',
    beinsportshaber: 'bein-sports-haber-yayin-akisi',
  };

  interface EpgNowEntry {
    slug: string;
    channelKey: string;
    currentTitle: string;
    currentTime: string;
    progress: number;
    nextTitle: string;
    nextInfo: string;
  }

  let epgNowCache: { ts: number; items: EpgNowEntry[] } | null = null;
  const epgScheduleCache = new Map<string, { ts: number; items: { time: string; title: string; category?: string; isLive?: boolean }[] }>();

  app.get('/api/tv/epg', async (_req, res) => {
    if (epgNowCache && Date.now() - epgNowCache.ts < 5 * 60 * 1000) {
      res.json({ items: epgNowCache.items });
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    try {
      const r = await fetch('https://www.tvyayinakisi.com/yayinda-olanlar/', {
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; TurkiyeRadyolari/1.0)',
          Accept: 'text/html,*/*',
        },
      });
      clearTimeout(timer);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const html = await r.text();
      const items: EpgNowEntry[] = [];
      const itemRegex = /<a href="https:\/\/www\.tvyayinakisi\.com\/([a-z0-9-]+)" class="item"[^>]*>([\s\S]*?)<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = itemRegex.exec(html)) !== null) {
        const slug = m[1];
        const block = m[2];
        const curBlock = /<div class="current">([\s\S]*?)<div class="next">/i.exec(block)?.[1] || block;
        const nextBlock = /<div class="next">([\s\S]*)$/i.exec(block)?.[1] || '';
        const currentTime = decodeHtmlEntities(/<p class="time">([\s\S]*?)<\/p>/i.exec(curBlock)?.[1] || '');
        const progressMatch = /style="width:\s*(\d+)%/i.exec(curBlock);
        const progress = progressMatch ? Math.min(100, Math.max(0, Number(progressMatch[1]))) : 0;
        const currentTitle = decodeHtmlEntities(/<p class="name">([\s\S]*?)<\/p>/i.exec(curBlock)?.[1] || '');
        const nextTitle = decodeHtmlEntities(/<p class="name">([\s\S]*?)<\/p>/i.exec(nextBlock)?.[1] || '');
        const nextInfo = decodeHtmlEntities(/<p class="info">([\s\S]*?)<\/p>/i.exec(nextBlock)?.[1] || '');
        if (currentTitle) {
          items.push({
            slug,
            channelKey: normalizeEpgChannelKey(slug),
            currentTitle,
            currentTime,
            progress,
            nextTitle,
            nextInfo,
          });
        }
      }
      if (items.length > 0) {
        epgNowCache = { ts: Date.now(), items };
      }
      res.json({ items });
    } catch {
      clearTimeout(timer);
      res.json({ items: epgNowCache?.items || [] });
    }
  });

  app.get('/api/tv/epg/schedule', async (req, res) => {
    const rawSlug = typeof req.query.slug === 'string' ? req.query.slug.trim().toLowerCase() : '';
    const rawName = typeof req.query.name === 'string' ? req.query.name.trim() : '';

    const candidateSlugs: string[] = [];
    if (rawSlug && /^[a-z0-9-]+$/.test(rawSlug)) {
      candidateSlugs.push(rawSlug);
    }
    if (rawName) {
      const key = normalizeEpgChannelKey(rawName);
      if (EPG_SLUG_ALIASES[key]) candidateSlugs.push(EPG_SLUG_ALIASES[key]);
      const dashed = rawName
        .toLowerCase()
        .replace(/ğ/g, 'g')
        .replace(/ü/g, 'u')
        .replace(/ş/g, 's')
        .replace(/ı/g, 'i')
        .replace(/ö/g, 'o')
        .replace(/ç/g, 'c')
        .replace(/\b(hd|fhd|uhd|4k|sd)\b/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      if (dashed) {
        candidateSlugs.push(`${dashed}-yayin-akisi`);
        candidateSlugs.push(`${dashed}-tv-yayin-akisi`);
      }
    }

    const uniqueSlugs = Array.from(new Set(candidateSlugs)).filter((s) => /^[a-z0-9-]+$/.test(s));
    for (const slug of uniqueSlugs) {
      const cached = epgScheduleCache.get(slug);
      if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
        res.json({ slug, items: cached.items });
        return;
      }
    }

    for (const slug of uniqueSlugs) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 7000);
      try {
        const r = await fetch(`https://www.tvyayinakisi.com/${encodeURIComponent(slug)}`, {
          signal: ctrl.signal,
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TurkiyeRadyolari/1.0)' },
        });
        clearTimeout(timer);
        if (!r.ok) continue;
        const html = await r.text();
        const items: { time: string; title: string; category?: string; isLive?: boolean }[] = [];
        const liRegex = /<li class="channel-flow-list__item([^"]*)"[\s\S]*?<time>([\s\S]*?)<\/time>[\s\S]*?<div class="title">([\s\S]*?)<\/li>/gi;
        let m: RegExpExecArray | null;
        while ((m = liRegex.exec(html)) !== null) {
          const isLive = m[1].includes('--live');
          const time = decodeHtmlEntities(m[2]).replace(/\s*:\s*/g, ':');
          const rawTitleBlock = m[3];
          const category = decodeHtmlEntities(/class="program-type-badge"[^>]*>([\s\S]*?)<\/a>/i.exec(rawTitleBlock)?.[1] || '');
          const title = decodeHtmlEntities(
            rawTitleBlock.replace(/<span[^>]*data-nosnippet="true"[\s\S]*?<\/span>/gi, '').replace(/<span aria-label="canlı">[\s\S]*?<\/span>/gi, '')
          );
          if (time && title) {
            items.push({ time, title, category: category || undefined, isLive });
          }
        }
        if (items.length > 0) {
          epgScheduleCache.set(slug, { ts: Date.now(), items });
          res.json({ slug, items });
          return;
        }
      } catch {
        clearTimeout(timer);
      }
    }

    res.json({ slug: uniqueSlugs[0] || '', items: [] });
  });

  const lyricsCache = new Map<
    string,
    { ts: number; data: { trackName: string; artistName: string; albumName?: string; artwork?: string; plainLyrics?: string; syncedLyrics?: string } | null }
  >();

  app.get('/api/lyrics', async (req, res) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!rawQ || rawQ.length < 2) {
      res.status(400).json({ error: 'Missing query' });
      return;
    }
    const cleanQ = rawQ.replace(/\s+/g, ' ').slice(0, 160);
    const cacheKey = cleanQ.toLowerCase();
    const cached = lyricsCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 60 * 60 * 1000) {
      res.json({ result: cached.data });
      return;
    }

    const parts = cleanQ.split(/\s+[-–—]\s+/);
    const artistHint = parts.length >= 2 ? parts[0].trim() : '';
    const trackHint = parts.length >= 2 ? parts.slice(1).join(' - ').trim() : cleanQ;

    try {
      const [lrcRes, itunesRes] = await Promise.allSettled([
        fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(cleanQ)}`, {
          headers: { 'User-Agent': 'TurkiyeRadyolariPWA/1.0' },
          signal: AbortSignal.timeout(6000),
        }).then((r) => (r.ok ? r.json() : [])),
        fetch(
          `https://itunes.apple.com/search?term=${encodeURIComponent(cleanQ)}&country=tr&media=music&limit=1`,
          { signal: AbortSignal.timeout(5000) }
        ).then((r) => (r.ok ? r.json() : { results: [] })),
      ]);

      const lrcList =
        lrcRes.status === 'fulfilled' && Array.isArray(lrcRes.value)
          ? (lrcRes.value as {
              trackName?: string;
              artistName?: string;
              albumName?: string;
              plainLyrics?: string;
              syncedLyrics?: string;
            }[])
          : [];
      const bestLrc = lrcList.find((x) => x.plainLyrics || x.syncedLyrics) || lrcList[0];

      const itunesItem =
        itunesRes.status === 'fulfilled' && Array.isArray((itunesRes.value as { results?: unknown[] })?.results)
          ? ((itunesRes.value as { results: Record<string, unknown>[] }).results[0] ?? null)
          : null;
      const rawArtwork =
        itunesItem && typeof itunesItem.artworkUrl100 === 'string'
          ? itunesItem.artworkUrl100.replace('100x100bb', '300x300bb')
          : undefined;

      const result =
        bestLrc || itunesItem
          ? {
              trackName:
                bestLrc?.trackName ||
                (typeof itunesItem?.trackName === 'string' ? itunesItem.trackName : trackHint),
              artistName:
                bestLrc?.artistName ||
                (typeof itunesItem?.artistName === 'string' ? itunesItem.artistName : artistHint),
              albumName:
                bestLrc?.albumName ||
                (typeof itunesItem?.collectionName === 'string' ? itunesItem.collectionName : undefined),
              artwork: rawArtwork,
              plainLyrics: bestLrc?.plainLyrics || undefined,
              syncedLyrics: bestLrc?.syncedLyrics || undefined,
            }
          : null;

      if (lyricsCache.size > 400) {
        const firstKey = lyricsCache.keys().next().value;
        if (firstKey) lyricsCache.delete(firstKey);
      }
      lyricsCache.set(cacheKey, { ts: Date.now(), data: result });
      res.json({ result });
    } catch {
      res.json({ result: null });
    }
  });

  let trChartsCache: { ts: number; songs: unknown[] } | null = null;

  app.get('/api/charts/tr', async (_req, res) => {
    if (trChartsCache && Date.now() - trChartsCache.ts < 15 * 60 * 1000) {
      res.json({ songs: trChartsCache.songs });
      return;
    }
    try {
      const r = await fetch('https://itunes.apple.com/tr/rss/topsongs/limit=25/json', {
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const json = (await r.json()) as {
        feed?: {
          entry?: Array<Record<string, unknown>>;
        };
      };
      const entries = Array.isArray(json.feed?.entry) ? json.feed.entry : [];
      const songs = entries.map((entry, idx) => {
        const idObj = entry.id as { attributes?: { 'im:id'?: string } } | undefined;
        const nameObj = entry['im:name'] as { label?: string } | undefined;
        const artistObj = entry['im:artist'] as { label?: string } | undefined;
        const collectionObj = entry['im:collection'] as
          | { 'im:name'?: { label?: string } }
          | undefined;
        const catObj = entry.category as { attributes?: { label?: string } } | undefined;
        const images = Array.isArray(entry['im:image'])
          ? (entry['im:image'] as Array<{ label?: string }>)
          : [];
        const rawArt = images[images.length - 1]?.label || images[0]?.label || '';
        const artwork = rawArt.replace(/\/\d+x\d+bb\./, '/300x300bb.');

        const linksRaw = Array.isArray(entry.link)
          ? (entry.link as Array<{ attributes?: { rel?: string; type?: string; href?: string } }>)
          : [];
        const previewObj = linksRaw.find(
          (l) =>
            l.attributes?.rel === 'enclosure' ||
            String(l.attributes?.type || '').startsWith('audio/')
        );

        return {
          id: String(idObj?.attributes?.['im:id'] || `tr-chart-${idx + 1}`),
          rank: idx + 1,
          title: String(nameObj?.label || 'Şarkı'),
          artist: String(artistObj?.label || 'Sanatçı'),
          album: collectionObj?.['im:name']?.label
            ? String(collectionObj['im:name'].label)
            : undefined,
          genre: catObj?.attributes?.label ? String(catObj.attributes.label) : undefined,
          artwork,
          previewUrl: previewObj?.attributes?.href ? String(previewObj.attributes.href) : undefined,
        };
      });

      if (songs.length > 0) {
        trChartsCache = { ts: Date.now(), songs };
      }
      res.json({ songs });
    } catch {
      res.status(502).json({ error: 'Türkiye listesi yüklenemedi' });
    }
  });

  // ---- Direct full-length Music Audio Stream Resolver & Safe HLS Proxy ----
  // Enables genuine native <audio> playback on iOS/Android lock screens without YouTube iframe suspension.
  const SC_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  let scClientIdCache: { id: string; ts: number } | null = null;
  const scTrackMetaCache = new Map<
    string,
    { transcodingUrl: string; protocol: 'hls' | 'progressive'; durationSec: number; ts: number }
  >();
  const scResolveCache = new Map<
    string,
    { ts: number; data: { found: boolean; hlsUrl?: string; mp3Url?: string; scId?: string; durationSec?: number; title?: string; user?: string } }
  >();
  const scPlaylistCache = new Map<string, { ts: number; rawM3u8Url: string }>();

  const isAllowedScMediaUrl = (rawUrl: string): string | null => {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:') return null;
      const host = parsed.hostname.toLowerCase();
      if (
        host.endsWith('.soundcloud.cloud') ||
        host === 'soundcloud.cloud' ||
        host.endsWith('.sndcdn.com') ||
        host === 'sndcdn.com'
      ) {
        return parsed.toString();
      }
      return null;
    } catch {
      return null;
    }
  };

  const normalizeMusicText = (input: string): string =>
    (input || '')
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

  const SC_BAD_VARIANT_RULES: Array<{ allowRe: RegExp; badRe: RegExp }> = [
    { allowRe: /remix|remiks|rmx/i, badRe: /(^|[^a-z0-9])(remix|remiks|rmx|club\s*mix|deep\s*house|house\s*mix|trap\s*remix|drill|techno|afro|slap\s*house)([^a-z0-9]|$)/i },
    { allowRe: /mix|mashup|megamix|potpori/i, badRe: /(^|[^a-z0-9])(mix|mashup|megamix|potpori|medley|nonstop|non-stop|mixtape)([^a-z0-9]|$)/i },
    { allowRe: /cover|ai/i, badRe: /(^|[^a-z0-9])(cover|ai\s*cover|yapay\s*zeka|tribute|parody|parodi|remake|rework|flip|bootleg|edit)([^a-z0-9]|$)/i },
    { allowRe: /slowed|reverb|sped\s*up|speed\s*up|nightcore/i, badRe: /(slowed|reverb|sped\s*up|speed\s*up|nightcore|chipmunk|8d|432\s*hz|bass\s*boosted|lo-?fi)/i },
    { allowRe: /karaoke|instrumental|enstrumantal|sozsuz|beat/i, badRe: /(karaoke|instrumental|enstrumantal|sozsuz|type\s*beat|acapella|a\s*cappella)/i },
    { allowRe: /live|canli|konser|akustik|acoustic|unplugged/i, badRe: /(^|[^a-z0-9])(live|canli|konser|concert|unplugged|akustik|acoustic|session)([^a-z0-9]|$)/i },
    { allowRe: /versiyon|version/i, badRe: /(^|[^a-z0-9])(versiyon|version|extended|radio\s*edit|demo)([^a-z0-9]|$)/i },
  ];

  const getScClientId = async (forceRefresh = false): Promise<string | null> => {
    if (!forceRefresh && scClientIdCache && Date.now() - scClientIdCache.ts < 6 * 60 * 60 * 1000) {
      return scClientIdCache.id;
    }
    try {
      const pageRes = await fetch('https://soundcloud.com/discover', {
        headers: { 'User-Agent': SC_UA },
        signal: AbortSignal.timeout(7000),
      });
      if (!pageRes.ok) return null;
      const html = await pageRes.text();
      const scripts = [...html.matchAll(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"']+\.js/g)].map((m) => m[0]);
      for (const scriptUrl of scripts.slice(-6).reverse()) {
        try {
          const js = await fetch(scriptUrl, { signal: AbortSignal.timeout(6000) }).then((r) => r.text());
          const match = js.match(/client_id:"([a-zA-Z0-9]{32})"/);
          if (match?.[1]) {
            scClientIdCache = { id: match[1], ts: Date.now() };
            return match[1];
          }
        } catch {
          // try next script bundle
        }
      }
    } catch {
      // ignore
    }
    return null;
  };

  interface ScTrackCandidate {
    id?: number;
    title?: string;
    duration?: number;
    policy?: string;
    streamable?: boolean;
    user?: { username?: string; verified?: boolean };
    media?: {
      transcodings?: Array<{
        url?: string;
        format?: { protocol?: string; mime_type?: string };
      }>;
    };
    playback_count?: number;
  }

  const pickBestScTrack = (
    items: ScTrackCandidate[],
    query: string,
    artistHint: string,
    titleHint: string,
    targetDurSec: number | null
  ): { track: ScTrackCandidate; transcodingUrl: string; protocol: 'hls' | 'progressive' } | null => {
    const normAllowed = normalizeMusicText(`${query} ${titleHint}`);
    const normArtist = normalizeMusicText(artistHint.split(/[,&xX]/)[0] || '');
    const normTitle = normalizeMusicText(titleHint);
    const normQueryWords = normalizeMusicText(query).split(' ').filter((w) => w.length >= 2);

    let best: { track: ScTrackCandidate; transcodingUrl: string; protocol: 'hls' | 'progressive'; score: number } | null = null;

    for (const item of items) {
      if (!item || !item.id || item.streamable === false) continue;
      if (item.policy && /SNIP|BLOCK/i.test(item.policy)) continue;
      const durSec = typeof item.duration === 'number' ? Math.round(item.duration / 1000) : 0;
      if (durSec < 65 || durSec > 480) continue;

      const transcodings = Array.isArray(item.media?.transcodings) ? item.media!.transcodings! : [];
      const progressive = transcodings.find(
        (tr) => tr?.url && tr.format?.protocol === 'progressive' && !/encrypted/i.test(String(tr.format?.protocol))
      );
      const hlsAac = transcodings.find(
        (tr) => tr?.url && tr.format?.protocol === 'hls' && /mp4/i.test(String(tr.format?.mime_type || ''))
      );
      const hlsAny = transcodings.find(
        (tr) => tr?.url && tr.format?.protocol === 'hls' && !/encrypted/i.test(String(tr.format?.protocol))
      );
      const chosen = progressive || hlsAac || hlsAny;
      if (!chosen?.url || !chosen.format?.protocol) continue;
      const protocol = chosen.format.protocol === 'progressive' ? 'progressive' : 'hls';

      const rawTitle = String(item.title || '');
      const rawUser = String(item.user?.username || '');
      const normItemTitle = normalizeMusicText(rawTitle);
      const normItemCombined = normalizeMusicText(`${rawUser} ${rawTitle}`);

      // Strict non-original variant filter
      let isBadVariant = false;
      for (const rule of SC_BAD_VARIANT_RULES) {
        if (rule.badRe.test(normItemTitle) && !rule.allowRe.test(normAllowed)) {
          isBadVariant = true;
          break;
        }
      }
      if (isBadVariant) continue;
      // Reject obvious mashups ("song A x song B") when query doesn't contain x
      if (/\s+x\s+/i.test(rawTitle) && !/\s+x\s+/i.test(`${query} ${titleHint} ${artistHint}`)) {
        continue;
      }

      // Strict duration guard when target duration is known (prevents remakes/snippets/wrong songs)
      let score = 0;
      if (targetDurSec && targetDurSec >= 60) {
        const diff = Math.abs(durSec - targetDurSec);
        const maxAllowed = Math.max(22, Math.round(targetDurSec * 0.14));
        if (diff > maxAllowed) continue;
        if (diff <= 5) score += 50;
        else if (diff <= 12) score += 30;
        else score += 10;
      } else if (durSec >= 110 && durSec <= 360) {
        score += 18;
      }

      // Title / Artist matching
      if (normTitle && normItemTitle.includes(normTitle)) score += 60;
      else if (normTitle && normItemCombined.includes(normTitle)) score += 35;
      else if (normTitle) continue;

      if (normArtist && normItemCombined.includes(normArtist)) score += 45;
      if (!normTitle && normQueryWords.length > 0) {
        const hits = normQueryWords.filter((w) => normItemCombined.includes(w)).length;
        if (hits < Math.ceil(normQueryWords.length * 0.6)) continue;
        score += hits * 18;
      }

      if (item.user?.verified) score += 25;
      if (normArtist && normalizeMusicText(rawUser).includes(normArtist)) score += 30;
      if (protocol === 'progressive') score += 8;
      if (typeof item.playback_count === 'number' && item.playback_count > 50000) score += 12;

      if (!best || score > best.score) {
        best = { track: item, transcodingUrl: chosen.url, protocol, score };
      }
    }

    if (!best || best.score < 35) return null;
    return { track: best.track, transcodingUrl: best.transcodingUrl, protocol: best.protocol };
  };

  app.get('/api/music/stream-resolve', async (req, res) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const artistHint = typeof req.query.artist === 'string' ? req.query.artist.trim() : '';
    const titleHint = typeof req.query.title === 'string' ? req.query.title.trim() : '';
    const rawDur = typeof req.query.dur === 'string' ? Number(req.query.dur) : NaN;
    const targetDurSec = Number.isFinite(rawDur) && rawDur >= 45 && rawDur <= 600 ? Math.round(rawDur) : null;

    const searchQ = rawQ || `${artistHint} ${titleHint}`.trim();
    if (!searchQ || searchQ.length < 2) {
      res.status(400).json({ found: false });
      return;
    }

    const cacheKey = `${normalizeMusicText(searchQ)}|${targetDurSec || 0}`;
    const cached = scResolveCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 30 * 60 * 1000) {
      res.setHeader('Cache-Control', 'public, max-age=600');
      res.json(cached.data);
      return;
    }

    try {
      let clientId = await getScClientId(false);
      if (!clientId) {
        res.json({ found: false });
        return;
      }

      const doSearch = async (cid: string) =>
        fetch(
          `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(searchQ)}&limit=18&client_id=${encodeURIComponent(cid)}`,
          { headers: { 'User-Agent': SC_UA }, signal: AbortSignal.timeout(7000) }
        );

      let sr = await doSearch(clientId);
      if (sr.status === 401 || sr.status === 403) {
        clientId = await getScClientId(true);
        if (!clientId) {
          res.json({ found: false });
          return;
        }
        sr = await doSearch(clientId);
      }
      if (!sr.ok) {
        res.json({ found: false });
        return;
      }

      const sd = (await sr.json()) as { collection?: ScTrackCandidate[] };
      const picked = pickBestScTrack(
        Array.isArray(sd.collection) ? sd.collection : [],
        searchQ,
        artistHint,
        titleHint,
        targetDurSec
      );

      if (!picked || !picked.track.id) {
        const miss = { found: false };
        if (scResolveCache.size > 400) {
          const first = scResolveCache.keys().next().value;
          if (first) scResolveCache.delete(first);
        }
        scResolveCache.set(cacheKey, { ts: Date.now(), data: miss });
        res.json(miss);
        return;
      }

      const scId = String(picked.track.id);
      const durationSec = typeof picked.track.duration === 'number' ? Math.round(picked.track.duration / 1000) : 0;
      scTrackMetaCache.set(scId, {
        transcodingUrl: picked.transcodingUrl,
        protocol: picked.protocol,
        durationSec,
        ts: Date.now(),
      });

      const payload =
        picked.protocol === 'progressive'
          ? {
              found: true,
              scId,
              mp3Url: `/api/music/hls?id=${encodeURIComponent(scId)}&mode=mp3`,
              durationSec,
              title: picked.track.title,
              user: picked.track.user?.username,
            }
          : {
              found: true,
              scId,
              hlsUrl: `/api/music/hls?id=${encodeURIComponent(scId)}`,
              durationSec,
              title: picked.track.title,
              user: picked.track.user?.username,
            };

      if (scResolveCache.size > 400) {
        const first = scResolveCache.keys().next().value;
        if (first) scResolveCache.delete(first);
      }
      scResolveCache.set(cacheKey, { ts: Date.now(), data: payload });
      res.setHeader('Cache-Control', 'public, max-age=600');
      res.json(payload);
    } catch {
      res.json({ found: false });
    }
  });

  app.get('/api/music/hls', async (req, res) => {
    const scId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    const mode = typeof req.query.mode === 'string' ? req.query.mode.trim() : 'hls';
    if (!/^\d{3,16}$/.test(scId)) {
      res.status(400).send('Invalid track id');
      return;
    }

    const meta = scTrackMetaCache.get(scId);
    if (!meta) {
      res.status(404).send('Track expired');
      return;
    }

    try {
      let signedUrl: string | null = null;
      const cachedPl = scPlaylistCache.get(scId);
      if (cachedPl && Date.now() - cachedPl.ts < 5 * 60 * 1000) {
        signedUrl = cachedPl.rawM3u8Url;
      } else {
        let clientId = await getScClientId(false);
        if (!clientId) {
          res.status(502).send('Client unavailable');
          return;
        }
        let infoRes = await fetch(`${meta.transcodingUrl}?client_id=${encodeURIComponent(clientId)}`, {
          headers: { 'User-Agent': SC_UA },
          signal: AbortSignal.timeout(7000),
        });
        if (infoRes.status === 401 || infoRes.status === 403) {
          clientId = await getScClientId(true);
          if (clientId) {
            infoRes = await fetch(`${meta.transcodingUrl}?client_id=${encodeURIComponent(clientId)}`, {
              headers: { 'User-Agent': SC_UA },
              signal: AbortSignal.timeout(7000),
            });
          }
        }
        if (!infoRes.ok) {
          res.status(502).send('Transcoding fetch failed');
          return;
        }
        const infoJson = (await infoRes.json()) as { url?: string };
        signedUrl = infoJson.url ? isAllowedScMediaUrl(infoJson.url) : null;
        if (signedUrl) {
          if (scPlaylistCache.size > 300) {
            const first = scPlaylistCache.keys().next().value;
            if (first) scPlaylistCache.delete(first);
          }
          scPlaylistCache.set(scId, { ts: Date.now(), rawM3u8Url: signedUrl });
        }
      }

      if (!signedUrl) {
        res.status(502).send('Invalid upstream media URL');
        return;
      }

      if (mode === 'mp3' || meta.protocol === 'progressive') {
        res.redirect(302, `/api/music/seg?u=${encodeURIComponent(signedUrl)}`);
        return;
      }

      const m3u8Res = await fetch(signedUrl, {
        headers: { 'User-Agent': SC_UA },
        signal: AbortSignal.timeout(8000),
      });
      if (!m3u8Res.ok) {
        scPlaylistCache.delete(scId);
        res.status(502).send('Playlist fetch failed');
        return;
      }
      const rawText = await m3u8Res.text();
      const rewritten = rawText
        .replace(/URI="([^"]+)"/g, (_m, uri: string) => {
          const safe = isAllowedScMediaUrl(uri);
          return safe ? `URI="/api/music/seg?u=${encodeURIComponent(safe)}"` : `URI="${uri}"`;
        })
        .split(/\r?\n/)
        .map((line) => {
          const t = line.trim();
          if (t.startsWith('https://')) {
            const safe = isAllowedScMediaUrl(t);
            return safe ? `/api/music/seg?u=${encodeURIComponent(safe)}` : line;
          }
          return line;
        })
        .join('\n');

      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.send(rewritten);
    } catch {
      res.status(502).send('Audio playlist error');
    }
  });

  app.get('/api/music/seg', async (req, res) => {
    const rawU = typeof req.query.u === 'string' ? req.query.u : '';
    const safeUrl = isAllowedScMediaUrl(rawU);
    if (!safeUrl) {
      res.status(400).send('Disallowed URL');
      return;
    }
    try {
      const headers: Record<string, string> = { 'User-Agent': SC_UA };
      if (typeof req.headers.range === 'string') {
        headers.Range = req.headers.range;
      }
      const upstream = await fetch(safeUrl, {
        headers,
        signal: AbortSignal.timeout(12000),
      });
      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).end();
        return;
      }
      res.status(upstream.status);
      const ct = upstream.headers.get('content-type');
      if (ct) res.setHeader('Content-Type', ct);
      const cr = upstream.headers.get('content-range');
      if (cr) res.setHeader('Content-Range', cr);
      const cl = upstream.headers.get('content-length');
      if (cl) res.setHeader('Content-Length', cl);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=3600');

      const ab = await upstream.arrayBuffer();
      res.send(Buffer.from(ab));
    } catch {
      res.status(502).end();
    }
  });

  const isProd =
    process.env.NODE_ENV === 'production' ||
    process.env.RENDER === 'true' ||
    Boolean(process.env.RENDER_SERVICE_ID);
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'registerSW.js' ||
            base === 'manifest.webmanifest'
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT} (${isProd ? 'production' : 'development'})`);
    streamHealer.startBackgroundSchedulers();
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
