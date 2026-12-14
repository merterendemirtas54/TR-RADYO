import type { CustomStationRecord, RadioStation } from '../types/radio';

export const PROVINCES = [
  'Adana', 'Adıyaman', 'Afyonkarahisar', 'Ağrı', 'Aksaray', 'Amasya', 'Ankara', 'Antalya',
  'Ardahan', 'Artvin', 'Aydın', 'Balıkesir', 'Bartın', 'Batman', 'Bayburt', 'Bilecik',
  'Bingöl', 'Bitlis', 'Bolu', 'Burdur', 'Bursa', 'Çanakkale', 'Çankırı', 'Çorum',
  'Denizli', 'Diyarbakır', 'Düzce', 'Edirne', 'Elazığ', 'Erzincan', 'Erzurum', 'Eskişehir',
  'Gaziantep', 'Giresun', 'Gümüşhane', 'Hakkari', 'Hatay', 'Iğdır', 'Isparta', 'İstanbul',
  'İzmir', 'Kahramanmaraş', 'Karabük', 'Karaman', 'Kars', 'Kastamonu', 'Kayseri', 'Kilis',
  'Kırıkkale', 'Kırklareli', 'Kırşehir', 'Kocaeli', 'Konya', 'Kütahya', 'Malatya', 'Manisa',
  'Mardin', 'Mersin', 'Muğla', 'Muş', 'Nevşehir', 'Niğde', 'Ordu', 'Osmaniye', 'Rize',
  'Sakarya', 'Samsun', 'Şanlıurfa', 'Siirt', 'Sinop', 'Sivas', 'Şırnak', 'Tekirdağ',
  'Tokat', 'Trabzon', 'Tunceli', 'Uşak', 'Van', 'Yalova', 'Yozgat', 'Zonguldak',
];

export const GENRES = [
  { id: 'all', label: 'Tüm türler' },
  { id: 'pop', label: 'Pop' },
  { id: 'rock', label: 'Rock' },
  { id: 'haber', label: 'Haber' },
  { id: 'arabesk', label: 'Arabesk' },
  { id: 'türkü', label: 'Türkü' },
  { id: 'slow', label: 'Slow' },
  { id: 'rap', label: 'Rap' },
  { id: 'klasik', label: 'Klasik' },
  { id: 'elektronik', label: 'Elektronik' },
] as const;

const fold = (t: string): string =>
  String(t || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ç/g, 'c')
    .replace(/ğ/g, 'g')
    .replace(/ı/g, 'i')
    .replace(/i̇/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ş/g, 's')
    .replace(/ü/g, 'u')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const PROVINCE_TABLE = PROVINCES.map((p) => ({ p, k: fold(p) }));
const PROVINCE_ALIAS: Record<string, string> = {
  afyon: 'Afyonkarahisar',
  maras: 'Kahramanmaraş',
  'k maras': 'Kahramanmaraş',
  urfa: 'Şanlıurfa',
  antep: 'Gaziantep',
  icel: 'Mersin',
  izmit: 'Kocaeli',
  adapazari: 'Sakarya',
};

export function normCity(stateRaw: string, nameRaw: string): string {
  const st = fold(stateRaw);
  if (st) {
    const hit = PROVINCE_TABLE.find(
      (t) => st === t.k || st.startsWith(t.k + ' ') || st.endsWith(' ' + t.k) || st.includes(' ' + t.k + ' ')
    );
    if (hit) return hit.p;
    if (PROVINCE_ALIAS[st]) return PROVINCE_ALIAS[st];
  }
  const nm = ' ' + fold(nameRaw) + ' ';
  const hit = PROVINCE_TABLE.find((t) => t.k.length >= 4 && nm.includes(' ' + t.k + ' '));
  if (hit) return hit.p;
  for (const a of Object.keys(PROVINCE_ALIAS)) {
    if (nm.includes(' ' + a + ' ')) return PROVINCE_ALIAS[a];
  }
  return '';
}

const UPPER_ACRONYMS = new Set(['FM', 'TRT', 'NTV', 'TV', 'TGRT', 'KTU', 'ODTÜ', 'ODTU', 'DJ', 'XL', 'HT', 'TSR', 'VOT', 'LP', 'A']);

function cleanStationDisplayName(raw: string): string {
  let s = String(raw || '')
    .trim()
    .replace(/^[\s([]*\d{2,3}\s*[.,]\s*\d{1,2}\s*(mhz|fm)?\s*[)\]]*\s*[-–—:|]*\s*/i, '')
    .replace(/\s*[-–—:|]*\s*\d{2,3}\s*[.,]\s*\d{1,2}\s*(mhz|fm)?\s*$/i, '')
    .replace(/^[\s([]*\d{2,3}\s*[)\]]\s*[-–—:|]*\s*/, '')
    .replace(/\b\d+\s*kbps\b/gi, '')
    .replace(/\b(mp3|aac\+?|hq|hd)\b/gi, '')
    .replace(/\s+(32|48|56|64|96|112|128|160|192|256|320)$/i, '')
    .replace(/\s+[.,\-–—:|]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  s = s.replace(/power\s*t[uü]rk/gi, 'Power Türk');
  return s;
}

function formatDisplayTitle(raw: string): string {
  const s = cleanStationDisplayName(raw);
  if (!s) return '';
  const isAllUpper = s === s.toLocaleUpperCase('tr-TR') && /[A-ZÇĞİÖŞÜ]/.test(s);
  const isAllLower = s === s.toLocaleLowerCase('tr-TR') && /[a-zçğıöşü]/.test(s);

  return s
    .split(' ')
    .map((word) => {
      if (!word) return word;
      const upper = word.toLocaleUpperCase('tr-TR');
      if (UPPER_ACRONYMS.has(upper)) return upper;
      if (isAllUpper || isAllLower || word === word.toLocaleLowerCase('tr-TR')) {
        const lower = word.toLocaleLowerCase('tr-TR');
        return lower.charAt(0).toLocaleUpperCase('tr-TR') + lower.slice(1);
      }
      return word;
    })
    .join(' ')
    .trim();
}

function foldAscii(t: string): string {
  return String(t || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ç/g, 'c')
    .replace(/ğ/g, 'g')
    .replace(/ı/g, 'i')
    .replace(/i̇/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ş/g, 's')
    .replace(/ü/g, 'u');
}

function stationDedupKey(rawName: string): string {
  const cleaned = foldAscii(cleanStationDisplayName(rawName))
    .replace(/\bnumber\s+one\b/g, 'number1')
    .replace(/\bradio\b/g, 'radyo')
    .replace(/\b(turkey|turkiye|tr|canli|live|official|resmi|yayini|yayin)\b/g, ' ')
    .replace(/['’`"]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const core = tokens.filter((tok, idx) => {
    if (tokens.length <= 1) return true;
    if (tok === 'radyo') return false;
    if (tok === 'fm' && idx === tokens.length - 1) return false;
    return true;
  });

  return (core.length > 0 ? core : tokens).join('');
}

function displayNameScore(raw: string, formatted: string): number {
  let score = 0;
  const orig = raw.trim();
  const isAllUpper = orig === orig.toLocaleUpperCase('tr-TR') && /[A-ZÇĞİÖŞÜ]/.test(orig);
  const isAllLower = orig === orig.toLocaleLowerCase('tr-TR') && /[a-zçğıöşü]/.test(orig);
  if (!isAllUpper && !isAllLower) score += 4;
  if (/[çğıöşüÇĞİÖŞÜ]/.test(formatted)) score += 3;
  if (formatted.includes(' ')) score += 2;
  if (!/\b(turkey|türkiye|turkiye|kbps)\b/i.test(orig)) score += 2;
  return score;
}

export function normalizeStations(
  rawData: Partial<RadioStation>[],
  customRecords: CustomStationRecord[]
): RadioStation[] {
  const cleanedList: (RadioStation & { _rawName: string })[] = rawData
    .filter((s) => typeof s.url_resolved === 'string' && /^https?:\/\//i.test(s.url_resolved))
    .map((s) => {
      const rawName = String(s.name || '').trim();
      const formatted = formatDisplayTitle(rawName) || rawName;
      return {
        stationuuid: String(s.stationuuid || ''),
        name: formatted,
        _rawName: rawName,
        url_resolved: String(s.url_resolved || ''),
        favicon: sanitizeFavicon(s.favicon),
        homepage: String(s.homepage || ''),
        tags: String(s.tags || ''),
        bitrate: Number(s.bitrate) || 0,
        codec: String(s.codec || ''),
        state: normCity(String(s.state || ''), formatted),
        clickcount: Number(s.clickcount) || 0,
        votes: Number(s.votes) || 0,
      };
    });

  const normUrl = (s: RadioStation) =>
    s.url_resolved.toLowerCase().replace(/^https?:\/\//, '').replace(/[?#].*$/, '').replace(/\/+$/, '');

  const isBetterStream = (a: RadioStation, b: RadioStation) => {
    if (a.bitrate !== b.bitrate) return a.bitrate > b.bitrate;
    const aHttps = a.url_resolved.startsWith('https://') ? 1 : 0;
    const bHttps = b.url_resolved.startsWith('https://') ? 1 : 0;
    if (aHttps !== bHttps) return aHttps > bHttps;
    if (a.clickcount !== b.clickcount) return a.clickcount > b.clickcount;
    return a.votes > b.votes;
  };

  const mergeMetadata = (
    winner: RadioStation & { _rawName?: string },
    loser: RadioStation & { _rawName?: string }
  ): RadioStation & { _rawName?: string } => {
    const winScore = displayNameScore(winner._rawName || winner.name, winner.name);
    const loseScore = displayNameScore(loser._rawName || loser.name, loser.name);
    return {
      ...winner,
      name: loseScore > winScore ? loser.name : winner.name,
      _rawName: loseScore > winScore ? loser._rawName : winner._rawName,
      favicon: winner.favicon || loser.favicon,
      homepage: winner.homepage || loser.homepage,
      tags: winner.tags || loser.tags,
      state: winner.state || loser.state,
      clickcount: Math.max(winner.clickcount, loser.clickcount),
      votes: Math.max(winner.votes, loser.votes),
    };
  };

  const altMap: Record<string, string[]> = {};
  const byName = new Map<string, RadioStation & { _rawName?: string }>();

  for (const s of cleanedList) {
    const key = stationDedupKey(s._rawName || s.name);
    if (!key) continue;
    (altMap[key] = altMap[key] || []).push(s.url_resolved);
    const prev = byName.get(key);
    if (!prev) {
      byName.set(key, s);
    } else if (isBetterStream(s, prev)) {
      byName.set(key, mergeMetadata(s, prev));
    } else {
      byName.set(key, mergeMetadata(prev, s));
    }
  }

  const byUrl = new Map<string, RadioStation & { _rawName?: string }>();
  for (const s of byName.values()) {
    const key = normUrl(s);
    const prev = byUrl.get(key);
    if (!prev) {
      byUrl.set(key, s);
    } else if (isBetterStream(s, prev)) {
      byUrl.set(key, mergeMetadata(s, prev));
    } else {
      byUrl.set(key, mergeMetadata(prev, s));
    }
  }

  let merged: RadioStation[] = Array.from(byUrl.values()).map(({ _rawName: _ignored, ...rest }) => rest);

  const seenUrls = new Set(merged.map(normUrl));
  const customStations: RadioStation[] = customRecords.map((c) => ({
    stationuuid: c.id,
    name: c.name,
    url_resolved: c.url,
    favicon: c.logo || '',
    homepage: '',
    tags: c.tags || '',
    state: c.city || '',
    bitrate: 0,
    clickcount: 0,
    votes: 0,
    codec: '',
    _custom: true,
  }));

  for (const c of customStations) {
    const u = normUrl(c);
    if (!seenUrls.has(u)) {
      seenUrls.add(u);
      merged.push(c);
    }
  }

  const byDisplay = new Map<string, RadioStation>();
  for (const s of merged) {
    const k = stationDedupKey(s.name) || s.name.trim().toLocaleLowerCase('tr-TR');
    if (!k) continue;
    const prev = byDisplay.get(k);
    if (!prev) {
      byDisplay.set(k, s);
    } else if (s._custom && !prev._custom) {
      byDisplay.set(k, s);
    } else if (!prev._custom && isBetterStream(s, prev)) {
      byDisplay.set(k, s);
    }
  }

  merged = Array.from(byDisplay.values());
  for (const s of merged) {
    const key = stationDedupKey(s.name);
    s._alts = Array.from(new Set((altMap[key] || []).filter((u) => u !== s.url_resolved))).slice(0, 4);
    const clean = s.name.trim().replace(/^[^A-Za-z0-9çğıöşüÇĞİÖŞÜ]+/, '');
    s._key = clean || s.name;
    const f = s._key.charAt(0).toLocaleUpperCase('tr-TR');
    s._letter = /[A-ZÇĞİÖŞÜ]/.test(f) ? f : '#';
  }

  merged.sort((a, b) => {
    if (a._letter === '#' && b._letter !== '#') return 1;
    if (b._letter === '#' && a._letter !== '#') return -1;
    return (a._key || '').localeCompare(b._key || '', 'tr', { sensitivity: 'base', numeric: true });
  });

  return merged;
}

const TILE_COLORS = ['#2d6a4f', '#1d4e89', '#7b2cbf', '#b5651d', '#9d174d', '#0f766e', '#c2410c', '#4338ca'];

export function getStationHue(name: string): number {
  let hash = 0;
  for (const ch of name || '') {
    hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  }
  return hash % 360;
}

export function getStationColor(name: string): string {
  let hash = 0;
  for (const ch of name || '') {
    hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  }
  return TILE_COLORS[hash % TILE_COLORS.length];
}

export function tileDataUrl(name: string): string {
  const letter = ((name || '?').trim().charAt(0).toLocaleUpperCase('tr-TR') || '?').replace(/[<>&"']/g, '');
  const color = getStationColor(name);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect width="128" height="128" fill="${color}"/><text x="64" y="86" font-family="Plus Jakarta Sans,-apple-system,Helvetica,Arial,sans-serif" font-size="64" font-weight="800" fill="#fff" text-anchor="middle">${letter}</text></svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

const BLOCKED_FAVICON_HOSTS =
  /(^|\.)(ui-avatars\.com|radyotvonline\.(com|net)|yayindakiler\.com|liderhost\.com\.tr|netyayin\.net|streamtheworld\.com|zeno\.fm|turkhosted\.com|sinirsizhost\.com|radyositesihazir\.com|radyotelekom\.com\.tr|netmedya\.net|ozelip\.com|ercdn\.net|yayin\.com\.tr|instagram\.com|facebook\.com|youtube\.com|youtu\.be|twitter\.com|x\.com|tiktok\.com|t\.me|linktr\.ee|radyodinle\.(com|one)|canliradyodinle\.(com|fm)|canlikurtceradyodinle\.com|radyodinletv\.com|radyo\.in)$/i;

const STREAM_URL_RE = /\.(mp3|aac|aacp|m3u8|pls|ogg|wav|flac)(\?|#|$)|\/(stream|chunklist|playlist|listen)(\/|\?|;|$)|;stream/i;

function sanitizeFavicon(raw: unknown): string {
  let f = String(raw ?? '').trim();
  if (!f || f === 'null' || f === 'undefined') return '';
  if (f.startsWith('//')) f = 'https:' + f;
  f = f.replace(/^http:\/\//i, 'https://');
  if (!/^https:\/\//i.test(f)) return '';
  if (STREAM_URL_RE.test(f)) return '';
  try {
    const u = new URL(f);
    if (/ui-avatars\.com$/i.test(u.hostname)) return '';
    if (/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) return '';
    if (u.port && u.port !== '443' && u.port !== '80') return '';
    if (/\/favicon\.ico$/i.test(u.pathname) && BLOCKED_FAVICON_HOSTS.test(u.hostname)) {
      return '';
    }
    return f;
  } catch {
    return '';
  }
}

function getHomepageLogoHost(homepage: string): string | null {
  const raw = String(homepage || '').trim();
  if (!raw || raw === 'null' || raw === 'undefined') return null;
  if (STREAM_URL_RE.test(raw)) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) return null;
    if (u.port && u.port !== '443' && u.port !== '80') return null;
    if (BLOCKED_FAVICON_HOSTS.test(u.hostname)) return null;
    return u.hostname;
  } catch {
    return null;
  }
}

export function getLogoSources(station: RadioStation): string[] {
  const out: string[] = [];
  const fav = sanitizeFavicon(station.favicon);
  if (fav) {
    out.push(fav);
  }
  const host = getHomepageLogoHost(station.homepage);
  if (host) {
    out.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
  }
  out.push(tileDataUrl(station.name));
  return out;
}

export function getPlayableUrl(rawUrl: string, forceProxy = false): string {
  if (forceProxy || /^http:\/\//i.test(rawUrl)) {
    return `/api/stream?url=${encodeURIComponent(rawUrl)}`;
  }
  return rawUrl;
}

export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h} sa ${m} dk`;
  if (m > 0) return `${m} dk`;
  return `${seconds} sn`;
}
