import http from 'http';
import https from 'https';

export interface HealerTvChannel {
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

export interface HealerRadioStation {
  stationuuid?: string;
  name?: string;
  url_resolved?: string;
  healthy?: boolean;
  [key: string]: unknown;
}

export interface TvOverride {
  url: string;
  alts?: string[];
  referer?: string;
  source: 'alt' | 'cdn-fix' | 'auto-directory';
  verifiedAt: number;
  expiresAt: number;
}

interface AutoResolverEntry {
  pageSlug: string;
  channelId: string;
  streamUrl: string;
  referer: string;
  expiresAt: number;
}

interface DirectoryEntry {
  normKey: string;
  name: string;
  slug: string;
}

export type SafePublicUrlFn = (rawUrl: string) => URL | null;
export type InferRefererFn = (parsedUrl: URL) => string | undefined;
export type ResolveOfficialFn = (
  slug: string,
  forceRefresh?: boolean
) => Promise<{ url: string; referer?: string } | null>;

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TV_CHECK_TTL_MS = 18 * 60 * 1000;
const TV_OVERRIDE_TTL_MS = 2 * 60 * 60 * 1000;
const TV_SWEEP_INTERVAL_MS = 20 * 60 * 1000;
const RADIO_CHECK_TTL_MS = 28 * 60 * 1000;
const RADIO_SWEEP_INTERVAL_MS = 30 * 60 * 1000;
const DIRECTORY_TTL_MS = 6 * 60 * 60 * 1000;

export function normTvKey(name: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/\s+(hd|sd|fhd|uhd|4k)$/i, '')
    .replace(/[^a-z0-9çğıöşü]/gi, '')
    .replace(/ç/g, 'c')
    .replace(/ğ/g, 'g')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ş/g, 's')
    .replace(/ü/g, 'u');
}

export function createStreamHealer(deps: {
  isSafePublicUrl: SafePublicUrlFn;
  inferHlsReferer: InferRefererFn;
  resolveOfficialTvStream: ResolveOfficialFn;
  getTvChannels: () => Promise<HealerTvChannel[]>;
  getStations: () => Promise<HealerRadioStation[]>;
}) {
  const { isSafePublicUrl, inferHlsReferer, resolveOfficialTvStream, getTvChannels, getStations } = deps;

  const tvHealthMap = new Map<string, { ok: boolean; checkedAt: number }>();
  const tvOverrides = new Map<string, TvOverride>();
  const autoTvResolvers = new Map<string, AutoResolverEntry>();
  const healingInFlight = new Map<string, Promise<void>>();
  const lastReactiveHealAt = new Map<string, number>();

  const radioHealthMap = new Map<string, { ok: boolean; checkedAt: number }>();

  let directoryCache: { fetchedAt: number; entries: DirectoryEntry[] } | null = null;
  let tvSweepRunning = false;
  let radioSweepRunning = false;

  async function fetchDirectory(): Promise<DirectoryEntry[]> {
    if (directoryCache && Date.now() - directoryCache.fetchedAt < DIRECTORY_TTL_MS) {
      return directoryCache.entries;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const resp = await fetch('https://www.canlitv.diy/tv8-izle-4', {
        signal: ctrl.signal,
        headers: { 'User-Agent': BROWSER_UA },
      });
      clearTimeout(timer);
      if (!resp.ok) return directoryCache?.entries || [];
      const html = await resp.text();
      const entries: DirectoryEntry[] = [];
      const seen = new Set<string>();
      const re = /<a\s+href="(\/[^"#?]+)"\s+title="[^"]*canlı izle"[^>]*>([^<]+)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = re.exec(html)) !== null) {
        const slug = match[1].trim();
        const name = match[2].trim();
        const normKey = normTvKey(name);
        if (normKey && !seen.has(normKey)) {
          seen.add(normKey);
          entries.push({ normKey, name, slug });
        }
      }
      if (entries.length > 0) {
        directoryCache = { fetchedAt: Date.now(), entries };
      }
      return entries;
    } catch {
      clearTimeout(timer);
      return directoryCache?.entries || [];
    }
  }

  async function fetchPlayerStreamFromPageSlug(pageSlug: string): Promise<AutoResolverEntry | null> {
    const safePage = isSafePublicUrl(`https://www.canlitv.diy${pageSlug}`);
    if (!safePage) return null;

    const ctrl1 = new AbortController();
    const t1 = setTimeout(() => ctrl1.abort(), 5000);
    try {
      const pageResp = await fetch(safePage.toString(), {
        signal: ctrl1.signal,
        headers: { 'User-Agent': BROWSER_UA },
      });
      clearTimeout(t1);
      if (!pageResp.ok) return null;
      const pageHtml = await pageResp.text();
      const kidMatch = /aktifKanal\s*=\s*(\d+)/.exec(pageHtml);
      if (!kidMatch) return null;
      const channelId = kidMatch[1];

      const ctrl2 = new AbortController();
      const t2 = setTimeout(() => ctrl2.abort(), 5000);
      try {
        const playerResp = await fetch(
          `https://www.canlitv.diy/player/index.php?id=${channelId}&mobile=0`,
          {
            signal: ctrl2.signal,
            headers: {
              'User-Agent': BROWSER_UA,
              Referer: safePage.toString(),
            },
          }
        );
        clearTimeout(t2);
        if (!playerResp.ok) return null;
        const playerHtml = await playerResp.text();

        let streamUrl = '';
        const oyMatch = /window\.OY\s*=\s*(\{[\s\S]*?\})\s*;/.exec(playerHtml);
        if (oyMatch) {
          try {
            const parsed = JSON.parse(oyMatch[1]) as { src?: unknown };
            if (typeof parsed.src === 'string') streamUrl = parsed.src.trim();
          } catch {
            // fallback regex
          }
        }
        if (!streamUrl) {
          const srcMatch = /"src"\s*:\s*"(https?:\\?\/\\?\/[^"]+\.m3u8[^"]*)"/i.exec(playerHtml);
          if (srcMatch) streamUrl = srcMatch[1].replace(/\\\//g, '/');
        }
        if (!streamUrl || streamUrl.startsWith('/') || !isSafePublicUrl(streamUrl)) {
          return null;
        }
        return {
          pageSlug,
          channelId,
          streamUrl,
          referer: 'https://www.canlitv.diy/',
          expiresAt: Date.now() + 5 * 60 * 1000,
        };
      } catch {
        clearTimeout(t2);
        return null;
      }
    } catch {
      clearTimeout(t1);
      return null;
    }
  }

  async function resolveAutoTvStream(
    autoKey: string,
    forceRefresh = false
  ): Promise<{ url: string; referer?: string } | null> {
    const cleanKey = normTvKey(autoKey.replace(/\.m3u8$/i, ''));
    const existing = autoTvResolvers.get(cleanKey);
    if (!existing) return null;
    if (!forceRefresh && Date.now() < existing.expiresAt) {
      return { url: existing.streamUrl, referer: existing.referer };
    }
    const fresh = await fetchPlayerStreamFromPageSlug(existing.pageSlug);
    if (fresh) {
      autoTvResolvers.set(cleanKey, fresh);
      return { url: fresh.streamUrl, referer: fresh.referer };
    }
    return { url: existing.streamUrl, referer: existing.referer };
  }

  async function fetchTextWithTimeout(
    targetUrl: URL,
    referer?: string,
    timeoutMs = 5500
  ): Promise<{ ok: boolean; finalUrl: URL; text: string } | null> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const ref = referer || inferHlsReferer(targetUrl);
      const headers: Record<string, string> = {
        'User-Agent': BROWSER_UA,
        Accept: '*/*',
      };
      if (ref) headers.Referer = ref;
      const resp = await fetch(targetUrl.toString(), {
        signal: ctrl.signal,
        redirect: 'follow',
        headers,
      });
      if (!resp.ok) {
        clearTimeout(timer);
        return null;
      }
      const finalUrl = isSafePublicUrl(resp.url || targetUrl.toString());
      if (!finalUrl) {
        clearTimeout(timer);
        return null;
      }
      const text = await resp.text();
      clearTimeout(timer);
      if (text.length > 2 * 1024 * 1024) return null;
      return { ok: true, finalUrl, text };
    } catch {
      clearTimeout(timer);
      return null;
    }
  }

  async function probeSegmentHeaders(targetUrl: URL, referer?: string, timeoutMs = 5500): Promise<boolean> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const ref = referer || inferHlsReferer(targetUrl);
      const headers: Record<string, string> = {
        'User-Agent': BROWSER_UA,
        Accept: '*/*',
      };
      if (ref) headers.Referer = ref;
      const resp = await fetch(targetUrl.toString(), {
        signal: ctrl.signal,
        redirect: 'follow',
        headers,
      });
      clearTimeout(timer);
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      const ok =
        resp.ok &&
        !ct.includes('text/html') &&
        !ct.includes('application/json') &&
        !ct.includes('text/plain');
      ctrl.abort();
      return ok;
    } catch {
      clearTimeout(timer);
      return false;
    }
  }

  async function verifyHlsPlayback(rawUrl: string, explicitReferer?: string): Promise<boolean> {
    let targetUrlStr = rawUrl;
    let referer = explicitReferer;

    if (rawUrl.startsWith('/api/tv/official/')) {
      const slug = rawUrl.slice('/api/tv/official/'.length).split('?')[0];
      const resolved = await resolveOfficialTvStream(slug);
      if (!resolved) return false;
      targetUrlStr = resolved.url;
      referer = resolved.referer || referer;
    } else if (rawUrl.startsWith('/api/tv/auto/')) {
      const key = rawUrl.slice('/api/tv/auto/'.length).split('?')[0];
      const resolved = await resolveAutoTvStream(key);
      if (!resolved) return false;
      targetUrlStr = resolved.url;
      referer = resolved.referer || referer;
    }

    const safeStart = isSafePublicUrl(targetUrlStr);
    if (!safeStart) return false;

    const first = await fetchTextWithTimeout(safeStart, referer);
    if (!first || !first.text.includes('#EXTM3U')) return false;

    const mediaLines = first.text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    if (mediaLines.length === 0) return false;

    const isMaster =
      first.text.includes('#EXT-X-STREAM-INF') ||
      /\.m3u8?(\?|$)/i.test(mediaLines[0]);

    let segUrl: URL | null = null;
    if (isMaster) {
      const variantCandidates = mediaLines.slice(0, 2);
      for (const variantLine of variantCandidates) {
        let subUrl: URL;
        try {
          subUrl = new URL(variantLine, first.finalUrl);
        } catch {
          continue;
        }
        const safeSub = isSafePublicUrl(subUrl.toString());
        if (!safeSub) continue;
        const second = await fetchTextWithTimeout(safeSub, referer);
        if (!second || !second.text.includes('#EXTM3U')) continue;
        const segLines = second.text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith('#'));
        if (segLines.length === 0) continue;
        const latestSeg = segLines[segLines.length - 1];
        try {
          const candidateSeg = new URL(latestSeg, second.finalUrl);
          if (isSafePublicUrl(candidateSeg.toString())) {
            segUrl = candidateSeg;
            break;
          }
        } catch {
          // ignore
        }
      }
    } else {
      const latestSeg = mediaLines[mediaLines.length - 1];
      try {
        const candidateSeg = new URL(latestSeg, first.finalUrl);
        if (isSafePublicUrl(candidateSeg.toString())) {
          segUrl = candidateSeg;
        }
      } catch {
        // ignore
      }
    }

    if (!segUrl) return false;
    return probeSegmentHeaders(segUrl, referer);
  }

  function buildCdnRepairCandidates(rawUrls: string[]): string[] {
    const repairs: string[] = [];
    const seen = new Set(rawUrls);
    const push = (u: string) => {
      if (u && !seen.has(u) && isSafePublicUrl(u)) {
        seen.add(u);
        repairs.push(u);
      }
    };

    for (const raw of rawUrls) {
      if (!raw || raw.startsWith('/')) continue;
      if (raw.startsWith('http://')) {
        push(raw.replace(/^http:\/\//i, 'https://'));
      }
      try {
        const parsed = new URL(raw);
        if (parsed.hostname.toLowerCase().endsWith('.daioncdn.net') && parsed.searchParams.has('sid')) {
          const clean = new URL(raw);
          clean.searchParams.delete('sid');
          push(clean.toString());
          const masterPath = clean.pathname.replace(/_(?:1080p|720p|480p|360p)\.m3u8$/i, '.m3u8');
          if (masterPath !== clean.pathname) {
            const masterUrl = new URL(clean.toString());
            masterUrl.pathname = masterPath;
            push(masterUrl.toString());
          }
        }
        const ercdnMatch = /^(https?:\/\/[^/]*ercdn\.net\/.+?\/[a-z0-9_-]+)_(?:1080p|720p|480p|360p)\.m3u8(\?.*)?$/i.exec(
          raw
        );
        if (ercdnMatch) {
          push(`${ercdnMatch[1]}.m3u8${ercdnMatch[2] || ''}`.replace(/^http:\/\//i, 'https://'));
          push(`${ercdnMatch[1]}_720p.m3u8${ercdnMatch[2] || ''}`.replace(/^http:\/\//i, 'https://'));
        }
      } catch {
        // ignore
      }
    }
    return repairs;
  }

  async function healTvChannel(ch: HealerTvChannel): Promise<void> {
    const key = normTvKey(ch.name);
    if (!key) return;
    const active = healingInFlight.get(key);
    if (active) return active;

    const run = (async () => {
      const currentOverride = tvOverrides.get(key);
      const effectiveUrl = currentOverride ? currentOverride.url : ch.url;
      const effectiveAlts = currentOverride?.alts || ch.alts || [];

      const primaryOk = await verifyHlsPlayback(effectiveUrl, currentOverride?.referer);
      if (primaryOk) {
        tvHealthMap.set(key, { ok: true, checkedAt: Date.now() });
        if (currentOverride) {
          currentOverride.verifiedAt = Date.now();
          currentOverride.expiresAt = Date.now() + TV_OVERRIDE_TTL_MS;
        }
        return;
      }

      // If an official/auto URL failed, try force-refreshing token first
      if (effectiveUrl.startsWith('/api/tv/official/')) {
        const slug = effectiveUrl.slice('/api/tv/official/'.length).split('?')[0];
        const refreshed = await resolveOfficialTvStream(slug, true);
        if (refreshed && (await verifyHlsPlayback(refreshed.url, refreshed.referer))) {
          tvHealthMap.set(key, { ok: true, checkedAt: Date.now() });
          return;
        }
      } else if (effectiveUrl.startsWith('/api/tv/auto/')) {
        const autoKey = effectiveUrl.slice('/api/tv/auto/'.length).split('?')[0];
        const refreshed = await resolveAutoTvStream(autoKey, true);
        if (refreshed && (await verifyHlsPlayback(refreshed.url, refreshed.referer))) {
          tvHealthMap.set(key, { ok: true, checkedAt: Date.now() });
          return;
        }
      }

      // Step 1: Test existing alt mirrors
      const allKnownUrls = Array.from(new Set([ch.url, ...effectiveAlts].filter(Boolean)));
      for (const alt of effectiveAlts) {
        if (!alt || alt === effectiveUrl) continue;
        if (await verifyHlsPlayback(alt)) {
          const nextAlts = allKnownUrls.filter((u) => u !== alt).slice(0, 3);
          tvOverrides.set(key, {
            url: alt,
            alts: nextAlts,
            source: 'alt',
            verifiedAt: Date.now(),
            expiresAt: Date.now() + TV_OVERRIDE_TTL_MS,
          });
          tvHealthMap.set(key, { ok: true, checkedAt: Date.now() });
          console.log(`[AutoHeal] TV "${ch.name}" -> alt stream promoted`);
          return;
        }
      }

      // Step 2: Test CDN repair candidates (e.g. stale Daion sid removal, master fallback)
      const repairs = buildCdnRepairCandidates(allKnownUrls);
      for (const repaired of repairs) {
        if (await verifyHlsPlayback(repaired)) {
          const nextAlts = allKnownUrls.filter((u) => u !== repaired).slice(0, 3);
          tvOverrides.set(key, {
            url: repaired,
            alts: nextAlts,
            source: 'cdn-fix',
            verifiedAt: Date.now(),
            expiresAt: Date.now() + TV_OVERRIDE_TTL_MS,
          });
          tvHealthMap.set(key, { ok: true, checkedAt: Date.now() });
          console.log(`[AutoHeal] TV "${ch.name}" -> CDN URL repaired`);
          return;
        }
      }

      // Step 3: Live directory fallback discovery
      const dir = await fetchDirectory();
      const dirHit = dir.find((entry) => entry.normKey === key);
      if (dirHit) {
        const discovered = await fetchPlayerStreamFromPageSlug(dirHit.slug);
        if (discovered && (await verifyHlsPlayback(discovered.streamUrl, discovered.referer))) {
          autoTvResolvers.set(key, discovered);
          const autoUrl = `/api/tv/auto/${key}.m3u8`;
          const nextAlts = allKnownUrls.filter((u) => u !== autoUrl).slice(0, 3);
          tvOverrides.set(key, {
            url: autoUrl,
            alts: nextAlts,
            referer: discovered.referer,
            source: 'auto-directory',
            verifiedAt: Date.now(),
            expiresAt: Date.now() + TV_OVERRIDE_TTL_MS,
          });
          tvHealthMap.set(key, { ok: true, checkedAt: Date.now() });
          console.log(`[AutoHeal] TV "${ch.name}" -> directory source added`);
          return;
        }
      }

      tvHealthMap.set(key, { ok: false, checkedAt: Date.now() });
    })();

    healingInFlight.set(key, run);
    try {
      await run;
    } finally {
      healingInFlight.delete(key);
    }
  }

  async function runTvSweep(): Promise<void> {
    if (tvSweepRunning) return;
    tvSweepRunning = true;
    try {
      const channels = await getTvChannels();
      const now = Date.now();
      const pending = channels.filter((ch) => {
        const health = tvHealthMap.get(normTvKey(ch.name));
        return !health || now - health.checkedAt >= TV_CHECK_TTL_MS;
      });

      const BATCH_SIZE = 5;
      for (let i = 0; i < pending.length; i += BATCH_SIZE) {
        const batch = pending.slice(i, i + BATCH_SIZE);
        await Promise.all(batch.map((ch) => healTvChannel(ch).catch(() => {})));
        await new Promise((r) => setTimeout(r, 150));
      }
      const okCount = Array.from(tvHealthMap.values()).filter((v) => v.ok).length;
      console.log(`[AutoHeal] TV sweep done: ${okCount}/${channels.length} verified (${tvOverrides.size} auto-healed)`);
    } catch {
      // ignore sweep failure
    } finally {
      tvSweepRunning = false;
    }
  }

  function applyTvOverrides(channels: HealerTvChannel[]): HealerTvChannel[] {
    if (tvOverrides.size === 0) return channels;
    const now = Date.now();
    return channels.map((ch) => {
      const key = normTvKey(ch.name);
      const ov = tvOverrides.get(key);
      if (!ov || now >= ov.expiresAt) return ch;
      const alts = ov.alts && ov.alts.length > 0 ? ov.alts : ch.alts;
      return { ...ch, url: ov.url, alts };
    });
  }

  function reportFailingTvUrl(rawUrl: string): void {
    if (!rawUrl) return;
    const now = Date.now();
    void getTvChannels()
      .then((channels) => {
        const target = channels.find((ch) => {
          const ov = tvOverrides.get(normTvKey(ch.name));
          const primary = ov ? ov.url : ch.url;
          return primary === rawUrl || (ch.alts || []).includes(rawUrl);
        });
        if (!target) return;
        const key = normTvKey(target.name);
        const last = lastReactiveHealAt.get(key) || 0;
        if (now - last < 2 * 60 * 1000) return;
        lastReactiveHealAt.set(key, now);
        void healTvChannel(target);
      })
      .catch(() => {});
  }

  function probeRadioUrl(rawUrl: string, redirectDepth = 0): Promise<boolean> {
    return new Promise((resolve) => {
      if (redirectDepth > 3) {
        resolve(false);
        return;
      }
      const target = isSafePublicUrl(rawUrl);
      if (!target) {
        resolve(false);
        return;
      }
      const mod = target.protocol === 'https:' ? https : http;
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };

      const req = mod.request(
        {
          hostname: target.hostname,
          port: target.port || (target.protocol === 'https:' ? 443 : 80),
          path: `${target.pathname}${target.search}`,
          method: 'GET',
          insecureHTTPParser: true,
          rejectUnauthorized: false,
          timeout: 4500,
          headers: {
            'User-Agent': 'Lavf/60.16.100',
            Accept: '*/*',
            Connection: 'close',
            'Icy-MetaData': '0',
          },
        },
        (res) => {
          const code = res.statusCode || 0;
          const loc = res.headers.location;
          if ([301, 302, 303, 307, 308].includes(code) && loc) {
            res.destroy();
            req.destroy();
            try {
              const next = new URL(loc, target).toString();
              void probeRadioUrl(next, redirectDepth + 1).then(finish);
              return;
            } catch {
              finish(false);
              return;
            }
          }
          const ct = String(res.headers['content-type'] || '').toLowerCase();
          const ok =
            code >= 200 &&
            code < 300 &&
            !ct.includes('text/html') &&
            !ct.includes('application/json');
          res.destroy();
          req.destroy();
          finish(ok);
        }
      );

      req.on('timeout', () => {
        req.destroy();
        finish(false);
      });
      req.on('error', () => {
        finish(false);
      });
      req.end();
    });
  }

  async function runRadioSweep(): Promise<void> {
    if (radioSweepRunning) return;
    radioSweepRunning = true;
    try {
      const stations = await getStations();
      const now = Date.now();
      const uniqueUrls: string[] = [];
      const seen = new Set<string>();
      for (const s of stations) {
        const u = typeof s.url_resolved === 'string' ? s.url_resolved : '';
        if (!u || seen.has(u)) continue;
        seen.add(u);
        const h = radioHealthMap.get(u);
        if (!h || now - h.checkedAt >= RADIO_CHECK_TTL_MS) {
          uniqueUrls.push(u);
        }
      }

      const BATCH_SIZE = 4;
      for (let i = 0; i < uniqueUrls.length; i += BATCH_SIZE) {
        const batch = uniqueUrls.slice(i, i + BATCH_SIZE);
        await Promise.all(
          batch.map(async (u) => {
            const ok = await probeRadioUrl(u);
            radioHealthMap.set(u, { ok, checkedAt: Date.now() });
          })
        );
        await new Promise((r) => setTimeout(r, 200));
      }
      const okCount = Array.from(radioHealthMap.values()).filter((v) => v.ok).length;
      console.log(`[AutoHeal] Radio sweep done: ${okCount}/${radioHealthMap.size} streams reachable`);
    } catch {
      // ignore
    } finally {
      radioSweepRunning = false;
    }
  }

  function annotateStationHealth<T extends HealerRadioStation>(stations: T[]): T[] {
    if (radioHealthMap.size === 0) return stations;
    return stations.map((s) => {
      const u = typeof s.url_resolved === 'string' ? s.url_resolved : '';
      const h = u ? radioHealthMap.get(u) : undefined;
      if (!h) return s;
      return { ...s, healthy: h.ok };
    });
  }

  function reportRadioHealth(rawUrl: string, ok: boolean): void {
    if (!rawUrl) return;
    radioHealthMap.set(rawUrl, { ok, checkedAt: Date.now() });
  }

  function startBackgroundSchedulers(): void {
    setTimeout(() => {
      void runTvSweep();
      setInterval(() => {
        void runTvSweep();
      }, TV_SWEEP_INTERVAL_MS);
    }, 10000);

    setTimeout(() => {
      void runRadioSweep();
      setInterval(() => {
        void runRadioSweep();
      }, RADIO_SWEEP_INTERVAL_MS);
    }, 40000);
  }

  return {
    startBackgroundSchedulers,
    applyTvOverrides,
    resolveAutoTvStream,
    reportFailingTvUrl,
    annotateStationHealth,
    reportRadioHealth,
    runTvSweep,
    getHealthSnapshot: () => ({
      tvChecked: tvHealthMap.size,
      tvOk: Array.from(tvHealthMap.values()).filter((v) => v.ok).length,
      tvHealed: Array.from(tvOverrides.entries()).map(([k, v]) => ({
        key: k,
        source: v.source,
        url: v.url,
      })),
      radioChecked: radioHealthMap.size,
      radioOk: Array.from(radioHealthMap.values()).filter((v) => v.ok).length,
    }),
  };
}
