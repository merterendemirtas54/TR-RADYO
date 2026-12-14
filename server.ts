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
