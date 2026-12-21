import type { CustomStationRecord, RadioStation, RawTvChannel, TvChannel } from '../types/radio';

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
    const aHealth = a.healthy === false ? 0 : a.healthy === true ? 2 : 1;
    const bHealth = b.healthy === false ? 0 : b.healthy === true ? 2 : 1;
    if (aHealth !== bHealth) return aHealth > bHealth;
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
      byDisplay.set(k, mergeMetadata(s, prev));
    } else if (!prev._custom && isBetterStream(s, prev)) {
      byDisplay.set(k, mergeMetadata(s, prev));
    } else if (!prev._custom) {
      byDisplay.set(k, mergeMetadata(prev, s));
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

export function getStationMonogram(name: string): string {
  const cleaned = String(name || '')
    .replace(/^\d{2,3}[.,]\d{1,2}\s*/, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    const first = words[0].charAt(0);
    const second = words[1].charAt(0);
    return `${first}${second}`.toLocaleUpperCase('tr-TR');
  }
  if (words.length === 1) {
    return words[0].slice(0, 2).toLocaleUpperCase('tr-TR');
  }
  return 'FM';
}

export function isWhiteLogoHint(url: string): boolean {
  return /(logowhite|white[-_]?logo|beyaz|inverse|negatif)/i.test(url || '');
}

const BLOCKED_FAVICON_HOSTS =
  /(^|\.)(ui-avatars\.com|i\.karnavalcdn\.com|api\.karnaval\.com|turkuvazradyolar\.com|demo\.radyoviva\.com\.tr|static\.wikia\.nocookie\.net|radyotvonline\.(com|net)|yayindakiler\.com|liderhost\.com\.tr|netyayin\.net|streamtheworld\.com|zeno\.fm|turkhosted\.com|sinirsizhost\.com|radyositesihazir\.com|radyotelekom\.com\.tr|netmedya\.net|ozelip\.com|ercdn\.net|yayin\.com\.tr|instagram\.com|facebook\.com|youtube\.com|youtu\.be|twitter\.com|x\.com|tiktok\.com|t\.me|linktr\.ee|radyodinle\.(com|one)|canliradyodinle\.(com|fm)|canlikurtceradyodinle\.com|radyodinletv\.com|radyo\.in)$/i;

const STREAM_URL_RE = /\.(mp3|aac|aacp|m3u8|pls|ogg|wav|flac)(\?|#|$)|\/(stream|chunklist|playlist|listen)(\/|\?|;|$)|;stream/i;

function sanitizeFavicon(raw: unknown): string {
  let f = String(raw ?? '').trim().split(/["'<>]/)[0].trim();
  if (!f || f === 'null' || f === 'undefined') return '';
  if (f.startsWith('//')) f = 'https:' + f;
  if (!/^https?:\/\//i.test(f)) return '';
  if (STREAM_URL_RE.test(f)) return '';
  try {
    const u = new URL(f);
    if (BLOCKED_FAVICON_HOSTS.test(u.hostname)) {
      if (/\/favicon\.ico$/i.test(u.pathname) || /ui-avatars\.com|i\.karnavalcdn\.com|api\.karnaval\.com|turkuvazradyolar\.com|demo\.radyoviva\.com\.tr|wikia\.nocookie\.net/i.test(u.hostname)) {
        return '';
      }
    }
    if (/damarturkfm\.com$/i.test(u.hostname) && /\/favicon\.ico$/i.test(u.pathname)) return '';
    // Bare homepage URL accidentally stored in favicon (e.g. https://turkiyemfm.com)
    if ((u.pathname === '/' || u.pathname === '') && !u.search) return '';
    if (/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) return '';
    if (u.port && u.port !== '443' && u.port !== '80') return '';
    if (u.protocol === 'http:') {
      return `/api/logo?url=${encodeURIComponent(f)}`;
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

const KNOWN_STATION_LOGOS: [RegExp, string][] = [
  [/\bsuper\s*fm\b/, 'https://mediacdns.karnaval.com/media/station_media/2/logos/android_default_logo.png'],
  [/\bjoy\s*turk\b/, 'https://mediacdns.karnaval.com/media/station_media/4/logos/android_default_logo.png'],
  [/\bjoy\s*fm\b/, 'https://mediacdns.karnaval.com/media/station_media/3/logos/android_default_logo.png'],
  [/\bmetro\s*fm\b/, 'https://mediacdns.karnaval.com/media/station_media/1/logos/android_default_logo.png'],
  [/\bvirgin\b/, '/assets/aistudio/image_425b44b4.jpeg'],
  [/\bfenomen\b/, 'https://cdn.radyofenomen.com/image/200x200/u/Channels/v2/logo_20.png'],
  [/\bpower\s*(fm|turk|pop|love|xl|deep|dance|r\s*b|smooth|greek|italia)?\b/, 'https://www.powerapp.com.tr/i/favicov2/apple-icon-120x120.png?v=817'],
  [/\bkral\s*fm\b/, 'https://cdn1.kralmuzik.com.tr/media/content/19-05/17/kralfm.png'],
  [/\bkral\s*pop\b/, 'https://www.kralmuzik.com.tr/app/themes/kral/assets/images/kralmuzik_logo.png?v=2'],
  [/\bslow\s*turk\b/, 'https://www.slowturk.com.tr/images/android-icon-192x192.png'],
  [/\balem\s*fm\b/, 'https://www.alemfm.com/assets/img/alemfm-apple-touch-icon.png'],
  [/\bbaba\s*radyo\b/, 'https://www.babaradyo.com/wp-content/uploads/2025/01/cropped-baba-radyo-23-180x180.png'],
  [/\bradyo\s*7\b/, 'https://cdn.kanal7.com/radyo7//application/assets/home/common/images/apple-touch-icon-114x114.png'],
  [/\bvoyage\b/, 'https://www.radyovoyage.com/media/rdwlpzdt/voyage_dunya-poz.png'],
  [/\bakra\b/, 'https://akra.media/apple-touch-icon.png'],
  [/\bshow\s*radyo\b/, 'https://i.showradyo.com.tr/2/96/96/images/2025/07/28/show-radyo-logo-siyah-kare-1080x1080-3FlYmzPm.jpg'],
  [/\bbest\s*fm\b/, 'https://www.google.com/s2/favicons?domain=bestfm.com.tr&sz=128'],
  [/\bradyo\s*d\b/, 'https://www.google.com/s2/favicons?domain=radyod.com&sz=128'],
  [/\bkafa\s*radyo\b/, 'https://www.google.com/s2/favicons?domain=kafaradyo.com&sz=128'],
  [/\ba\s*haber\b/, 'https://www.google.com/s2/favicons?domain=ahaber.com.tr&sz=128'],
  [/\ba\s*spor\b|\baspor\b/, 'https://www.google.com/s2/favicons?domain=aspor.com.tr&sz=128'],
  [/\ba\s*para\b/, 'https://i.tmgrup.com.tr/apara/site/v1/i/favicon.png'],
  [/\bnumber\s*(1|one)\b/, 'https://www.google.com/s2/favicons?domain=numberone.com.tr&sz=128'],
  [/\bradyo\s*viva\b/, 'https://www.google.com/s2/favicons?domain=radyoviva.com.tr&sz=128'],
  [/\bntv\s*radyo\b/, 'https://www.google.com/s2/favicons?domain=ntvradyo.com.tr&sz=128'],
  [/\bcnn\s*turk\b/, 'https://www.google.com/s2/favicons?domain=cnnturk.com&sz=128'],
  [/\bhaberturk\b/, 'https://www.google.com/s2/favicons?domain=haberturk.com&sz=128'],
  [/\btgrt\b/, 'https://www.google.com/s2/favicons?domain=tgrtfm.com.tr&sz=128'],
  [/\blalegul\b/, 'https://www.google.com/s2/favicons?domain=lalegulfm.com.tr&sz=128'],
  [/\bdiyanet\b/, 'https://www.google.com/s2/favicons?domain=diyanetradyo.com&sz=128'],
  [/\bradyo\s*eksen\b/, 'https://www.google.com/s2/favicons?domain=radioeksen.com&sz=128'],
  [/\bradyo\s*alaturka\b/, 'https://www.google.com/s2/favicons?domain=radyoalaturka.com.tr&sz=128'],
  [/\blig\s*radyo\b/, 'https://www.google.com/s2/favicons?domain=ligradyo.com.tr&sz=128'],
  [/\bradyo\s*spor\b/, 'https://www.google.com/s2/favicons?domain=radyospor.com&sz=128'],
  [/\bradyo\s*45\s*lik\b|\b45lik\b/, 'https://www.google.com/s2/favicons?domain=radyo45lik.com&sz=128'],
  [/\bpal\s*(fm|station|nostalji|doga|dance)?\b/, 'https://ik.imagekit.io/eywz9hvpg/pal/media/site_settings/favicon.ico'],
  [/\btrt\b/, 'https://www.google.com/s2/favicons?domain=trtdinle.com&sz=128'],
  [/\bseymen\b/, 'https://www.google.com/s2/favicons?domain=radyoseymen.com.tr&sz=128'],
  [/\bdamar\s*t[uü]rk\b/, '/assets/aistudio/IMG_0402_7e38f2d8.png'],
];

function getKnownStationLogo(name: string): string | null {
  const key = foldAscii(name).replace(/[^a-z0-9]+/g, ' ').trim();
  for (const [re, url] of KNOWN_STATION_LOGOS) {
    if (re.test(key)) return url;
  }
  return null;
}

export function getLogoSources(station: RadioStation): string[] {
  const out: string[] = [];
  const pushUnique = (u: string | null | undefined) => {
    if (u && !out.includes(u)) out.push(u);
  };

  const known = getKnownStationLogo(station.name);
  let fav = sanitizeFavicon(station.favicon);

  // Filter out generic directory site favicons (e.g. canliradyodinle, radyodinle) that don't match the station
  if (fav && /(canliradyodinle|radyodinle|radyodinletv|canlikurtceradyodinle)/i.test(fav)) {
    const nameSlug = foldAscii(station.name).replace(/[^a-z0-9]/g, '');
    const favSlug = foldAscii(fav);
    if (!nameSlug || (!favSlug.includes(nameSlug) && !nameSlug.includes(favSlug.slice(0, 5)))) {
      fav = '';
    }
  }

  // Always prefer local custom station logo overrides (or verified known logo over generic site icons / white hints)
  if (known && (known.startsWith('/assets/') || !fav || isWhiteLogoHint(fav) || /site_media\/icons/i.test(fav))) {
    pushUnique(known);
  }
  if (fav && !isWhiteLogoHint(fav)) {
    pushUnique(fav);
    if (/^https:\/\//i.test(fav) && !/google\.com\/s2\/favicons/i.test(fav)) {
      pushUnique(`/api/logo?url=${encodeURIComponent(fav)}`);
    }
  }
  pushUnique(known);
  if (fav && isWhiteLogoHint(fav)) {
    pushUnique(fav);
  }

  const host = getHomepageLogoHost(station.homepage);
  if (host && !/(canliradyodinle|radyodinle|radyodinletv|canlikurtceradyodinle)/i.test(host)) {
    pushUnique(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
    pushUnique(`/api/site-logo?host=${encodeURIComponent(host)}`);
  }

  return out;
}

export function isSameOriginUrl(url: string): boolean {
  if (!url) return false;
  if (url.startsWith('/') || url.startsWith('blob:')) return true;
  if (typeof window === 'undefined') return false;
  try {
    return new URL(url, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  if (/Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1) return true;
  return false;
}

export function getPlayableUrl(rawUrl: string, forceProxy = false): string {
  const isHls = /\.m3u8(\?|#|$)/i.test(rawUrl);
  if (isHls) {
    return forceProxy ? `/api/hls?url=${encodeURIComponent(rawUrl)}` : rawUrl;
  }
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

export const TV_CATEGORIES = [
  { id: 'all', label: 'Tüm kanallar' },
  { id: 'genel', label: 'Ulusal & Genel' },
  { id: 'haber', label: 'Haber' },
  { id: 'spor', label: 'Spor' },
  { id: 'sinema', label: 'Dizi & Sinema' },
  { id: 'belgesel', label: 'Belgesel' },
  { id: 'cocuk', label: 'Çocuk' },
  { id: 'muzik', label: 'Müzik' },
  { id: 'ekonomi', label: 'Ekonomi' },
  { id: 'eglence', label: 'Eğlence & Kültür' },
  { id: 'dini', label: 'Dini' },
] as const;

export function mapTvGroupToCategory(rawGroup: string): { category: string; categoryLabel: string } {
  const tokens = String(rawGroup || '')
    .toLowerCase()
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const t of tokens) {
    if (t === 'news') return { category: 'haber', categoryLabel: 'Haber' };
    if (t === 'sports') return { category: 'spor', categoryLabel: 'Spor' };
    if (t === 'documentary') return { category: 'belgesel', categoryLabel: 'Belgesel' };
    if (t === 'kids' || t === 'animation') return { category: 'cocuk', categoryLabel: 'Çocuk' };
    if (t === 'movies' || t === 'series') return { category: 'sinema', categoryLabel: 'Dizi & Sinema' };
    if (t === 'music') return { category: 'muzik', categoryLabel: 'Müzik' };
    if (t === 'business') return { category: 'ekonomi', categoryLabel: 'Ekonomi' };
    if (t === 'religious') return { category: 'dini', categoryLabel: 'Dini' };
    if (
      t === 'entertainment' ||
      t === 'lifestyle' ||
      t === 'culture' ||
      t === 'education' ||
      t === 'travel' ||
      t === 'outdoor'
    ) {
      return { category: 'eglence', categoryLabel: 'Eğlence & Kültür' };
    }
  }
  return { category: 'genel', categoryLabel: 'Ulusal & Genel' };
}

export function normalizeTvChannels(rawChannels: Partial<RawTvChannel>[]): TvChannel[] {
  const out: TvChannel[] = [];
  const seen = new Set<string>();
  for (const c of rawChannels) {
    const id = String(c.id || '').trim();
    const name = String(c.name || '').trim();
    const url = String(c.url || '').trim();
    if (!id || !name || !/^(?:https?:\/\/|\/api\/)/i.test(url)) continue;
    if (/be\s*in\s*sports?\s*[1-4](?:\b|$)/i.test(name) || /^beinsports[1-4](?:[^0-9]|$)/i.test(id)) {
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    const { category, categoryLabel } = mapTvGroupToCategory(String(c.group || ''));
    const rawLogo = String(c.logo || '').trim();
    const logo = rawLogo.startsWith('http://')
      ? `/api/logo?url=${encodeURIComponent(rawLogo)}`
      : rawLogo;
    out.push({
      id,
      name,
      url,
      logo,
      category,
      categoryLabel,
      quality: String(c.quality || ''),
      geoBlocked: Boolean(c.geoBlocked),
      not247: Boolean(c.not247),
      alts: Array.isArray(c.alts) ? c.alts.filter((u): u is string => typeof u === 'string') : [],
    });
  }
  return out;
}

export function parseTvM3uFallback(m3uText: string): RawTvChannel[] {
  const lines = m3uText.split(/\r?\n/);
  const list: RawTvChannel[] = [];
  let pending = '';
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      pending = line;
      continue;
    }
    if (line.startsWith('#')) continue;
    if (pending && /^https?:\/\//i.test(line)) {
      const commaIdx = pending.lastIndexOf(',');
      const titleRaw = commaIdx >= 0 ? pending.slice(commaIdx + 1).trim() : '';
      const qMatch = /\((\d{3,4}p)\)/i.exec(titleRaw);
      const cleanName = titleRaw
        .replace(/\((\d{3,4}p|Turkiye|Türkiye)\)/gi, '')
        .replace(/\[(Geo-blocked|Not 24\/7)\]/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
      const idMatch = /tvg-id="([^"]*)"/i.exec(pending);
      const logoMatch = /tvg-logo="([^"]*)"/i.exec(pending);
      const groupMatch = /group-title="([^"]*)"/i.exec(pending);
      if (cleanName) {
        list.push({
          id: idMatch?.[1]?.trim() || `tv-${list.length + 1}`,
          name: cleanName,
          url: line,
          logo: logoMatch?.[1]?.trim() || '',
          group: groupMatch?.[1]?.trim() || 'General',
          quality: qMatch?.[1] || '',
          geoBlocked: /\[Geo-blocked\]/i.test(titleRaw),
          not247: /\[Not 24\/7\]/i.test(titleRaw),
        });
      }
      pending = '';
    } else {
      pending = '';
    }
  }
  return list;
}

export const YOUTUBE_CATEGORIES = [
  { id: 'all', label: 'Tümü' },
  { id: 'trendler', label: 'Trendler' },
  { id: 'muzik', label: 'Müzik' },
  { id: 'canli', label: 'Canlı' },
  { id: 'haber', label: 'Haber' },
  { id: 'spor', label: 'Spor' },
  { id: 'eglence', label: 'Eğlence' },
  { id: 'oyun', label: 'Oyun' },
  { id: 'podcast', label: 'Podcast' },
  { id: 'belgesel', label: 'Belgesel' },
  { id: 'teknoloji', label: 'Teknoloji' },
  { id: 'gezi', label: 'Yemek & Gezi' },
  { id: 'egitim', label: 'Bilim & Eğitim' },
] as const;

export function extractYouTubeVideoId(input: string): string | null {
  const trimmed = String(input || '').trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const u = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = u.hostname.toLowerCase().replace(/^www\.|^m\./, '');
    if (host === 'youtu.be') {
      const candidate = u.pathname.split('/').filter(Boolean)[0] || '';
      return /^[a-zA-Z0-9_-]{11}$/.test(candidate) ? candidate : null;
    }
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const v = u.searchParams.get('v') || '';
      if (/^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = u.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') && parts[1]) {
        return /^[a-zA-Z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function extractYouTubeChannelTarget(input: string): string | null {
  const trimmed = String(input || '').trim();
  if (!trimmed) return null;
  if (/^@[\p{L}\p{N}_.-]{2,80}$/u.test(trimmed)) return trimmed;
  if (/^UC[a-zA-Z0-9_-]{22}$/.test(trimmed)) return trimmed;
  if (!/youtube\.com/i.test(trimmed)) return null;
  try {
    const u = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = u.hostname.toLowerCase().replace(/^www\.|^m\./, '');
    if (host !== 'youtube.com') return null;
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length === 0) return null;
    if (parts[0].startsWith('@') && /^@[\p{L}\p{N}_.-]{2,80}$/u.test(decodeURIComponent(parts[0]))) {
      return decodeURIComponent(parts[0]);
    }
    if (parts[0] === 'channel' && parts[1] && /^UC[a-zA-Z0-9_-]{22}$/.test(parts[1])) {
      return parts[1];
    }
  } catch {
    return null;
  }
  return null;
}

const SKIP_RADIO_TAGS = new Set([
  'turkey',
  'turkiye',
  'türkiye',
  'tr',
  'rest-europe',
  'europe',
  'avrupa',
  'vot',
  'voice of türkiye',
  'voice of turkey',
  "türkiye'nin sesi",
  'türkiyenin sesi',
  'turk',
  'turkish',
  'türk',
  'türkçe',
  'turkce',
  'local radio',
  'national radio',
  'public radio',
  'community radio',
  'internet radio',
  'online radio',
  'web radio',
  'radio',
  'radyo',
  'fm',
  'am',
  'dab',
  'mp3',
  'aac',
  'aac+',
  'flac',
  'lossless',
  'stereo',
  'hd',
  'hq',
  'live',
  'stream',
  'broadcast',
  'international',
  'multilingual',
]);

const CITY_TAG_KEYS = new Set([
  ...PROVINCE_TABLE.map((p) => p.k),
  ...Object.keys(PROVINCE_ALIAS),
]);

const STATION_TAG_TRANSLATIONS: Record<string, string> = {
  news: 'Haber',
  'local news': 'Yerel Haber',
  'world news': 'Dünya Haberleri',
  'breaking news': 'Son Dakika',
  haber: 'Haber',
  haberler: 'Haber',
  'news talk': 'Haber & Sohbet',
  talk: 'Sohbet',
  'talk radio': 'Sohbet',
  sohbet: 'Sohbet',
  sports: 'Spor',
  sport: 'Spor',
  football: 'Futbol',
  futbol: 'Futbol',
  spor: 'Spor',
  business: 'Ekonomi',
  economy: 'Ekonomi',
  finance: 'Ekonomi',
  ekonomi: 'Ekonomi',
  classical: 'Klasik',
  'classic music': 'Klasik',
  'klasik müzik': 'Klasik',
  klasik: 'Klasik',
  'classic rock': 'Klasik Rock',
  'classic hits': 'Klasik Hit',
  'greatest hits': 'Klasik Hit',
  pop: 'Pop',
  'turkish pop': 'Pop',
  'türkçe pop': 'Pop',
  'pop music': 'Pop',
  'pop rock': 'Pop Rock',
  'top 40': 'Pop',
  top40: 'Pop',
  hits: 'Pop',
  chart: 'Pop',
  charts: 'Pop',
  'adult contemporary': 'Pop',
  'hot adult contemporary': 'Pop',
  'turkish music': 'Türkçe Müzik',
  'türkçe müzik': 'Türkçe Müzik',
  music: 'Müzik',
  müzik: 'Müzik',
  rock: 'Rock',
  'turkish rock': 'Rock',
  alternative: 'Alternatif',
  'alternative rock': 'Alternatif Rock',
  indie: 'Alternatif',
  'indie rock': 'Alternatif Rock',
  metal: 'Metal',
  'heavy metal': 'Heavy Metal',
  folk: 'Türkü',
  'folk music': 'Türkü',
  'turkish folk': 'Türkü',
  'traditional music': 'Türkü',
  'regional music': 'Türkü',
  'halk müziği': 'Türkü',
  'türk halk müziği': 'Türkü',
  türkü: 'Türkü',
  arabesk: 'Arabesk',
  arabesque: 'Arabesk',
  'arabesk fantazi': 'Arabesk',
  fantazi: 'Arabesk',
  islamic: 'Dini',
  islam: 'Dini',
  religion: 'Dini',
  religious: 'Dini',
  dini: 'Dini',
  quran: "Kur'an-ı Kerim",
  kuran: "Kur'an-ı Kerim",
  "kur'an-ı kerim": "Kur'an-ı Kerim",
  ilahi: 'İlahi',
  electronic: 'Elektronik',
  electronica: 'Elektronik',
  electro: 'Elektronik',
  elektronik: 'Elektronik',
  dance: 'Dans',
  club: 'Dans',
  clubbing: 'Dans',
  edm: 'Dans',
  dans: 'Dans',
  house: 'House',
  'deep house': 'Deep House',
  'tech house': 'Tech House',
  'progressive house': 'House',
  'nu disco': 'Disko',
  disco: 'Disko',
  techno: 'Elektronik',
  trance: 'Elektronik',
  dub: 'Elektronik',
  downtempo: 'Dinlendirici',
  jazz: 'Caz',
  'smooth jazz': 'Caz',
  caz: 'Caz',
  blues: 'Blues',
  chill: 'Dinlendirici',
  chillout: 'Dinlendirici',
  lounge: 'Dinlendirici',
  ambient: 'Dinlendirici',
  relaxing: 'Dinlendirici',
  'easy listening': 'Hafif Müzik',
  nostalgia: 'Nostalji',
  nostalgic: 'Nostalji',
  nostalji: 'Nostalji',
  oldies: 'Nostalji',
  retro: 'Nostalji',
  gold: 'Nostalji',
  '70s': "70'ler",
  '80s': "80'ler",
  '90s': "90'lar",
  '00s': "2000'ler",
  '2000s': "2000'ler",
  slow: 'Slow',
  love: 'Slow',
  romantic: 'Slow',
  romantik: 'Slow',
  rap: 'Rap',
  'hip hop': 'Rap',
  'hip-hop': 'Rap',
  hiphop: 'Rap',
  'turkish rap': 'Rap',
  'r&b': 'R&B',
  rnb: 'R&B',
  soul: 'Soul',
  funk: 'Funk',
  culture: 'Kültür',
  education: 'Eğitim',
  kültür: 'Kültür',
  eğitim: 'Eğitim',
  entertainment: 'Eğlence',
  eğlence: 'Eğlence',
  world: 'Dünya Müziği',
  'world music': 'Dünya Müziği',
  ethnic: 'Dünya Müziği',
  etnik: 'Dünya Müziği',
  country: 'Country',
  acoustic: 'Akustik',
  acustic: 'Akustik',
  akustik: 'Akustik',
  variety: 'Karışık',
  mix: 'Karışık',
  mixed: 'Karışık',
  eclectic: 'Karışık',
  karışık: 'Karışık',
  kids: 'Çocuk',
  children: 'Çocuk',
  çocuk: 'Çocuk',
  kurdish: 'Kürtçe',
  'kurdish songs': 'Kürtçe',
  'oyun havası': 'Oyun Havası',
};

export function translateStationTag(rawTag: string): string {
  const cleaned = String(rawTag || '').trim();
  if (!cleaned) return '';
  const lower = cleaned.toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ');
  const folded = fold(lower);

  if (SKIP_RADIO_TAGS.has(lower) || SKIP_RADIO_TAGS.has(folded) || CITY_TAG_KEYS.has(folded)) {
    return '';
  }
  if (STATION_TAG_TRANSLATIONS[lower]) {
    return STATION_TAG_TRANSLATIONS[lower];
  }
  if (STATION_TAG_TRANSLATIONS[folded]) {
    return STATION_TAG_TRANSLATIONS[folded];
  }
  return lower.charAt(0).toLocaleUpperCase('tr-TR') + lower.slice(1);
}

export function getTurkishStationTags(rawTags: string, limit = 4): string[] {
  if (!rawTags) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const parts = String(rawTags).split(/[,،;|/]+/);
  for (const part of parts) {
    const tr = translateStationTag(part);
    if (!tr) continue;
    const key = tr.toLocaleLowerCase('tr-TR');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tr);
    if (out.length >= limit) break;
  }
  return out;
}

export function getPrimaryTurkishStationTag(rawTags: string): string {
  return getTurkishStationTags(rawTags, 1)[0] || '';
}

export function formatTurkishStationTags(rawTags: string, limit = 4): string {
  return getTurkishStationTags(rawTags, limit).join(', ');
}

export function stationMatchesGenre(rawTags: string, genreId: string): boolean {
  if (!genreId || genreId === 'all') return true;
  const g = genreId.toLocaleLowerCase('tr-TR');
  const rawLower = String(rawTags || '').toLocaleLowerCase('tr-TR');
  if (rawLower.includes(g)) return true;
  const translated = getTurkishStationTags(rawTags, 10);
  return translated.some((t) => t.toLocaleLowerCase('tr-TR').includes(g));
}

