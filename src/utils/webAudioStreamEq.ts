export interface WebAudioEqStreamOptions {
  url: string;
  ctx: AudioContext;
  targetNode: AudioNode;
  onStarted: () => void;
  onError: () => void;
}

export interface WebAudioEqStreamHandle {
  stop: () => void;
}

type StreamCodec = 'aac' | 'mp3';

const MPEG_BITRATES_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MPEG_BITRATES_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const MPEG_SAMPLE_RATES = [
  [11025, 12000, 8000],
  [0, 0, 0],
  [22050, 24000, 16000],
  [44100, 48000, 32000],
];

function isAdtsHeaderAt(buf: Uint8Array, i: number): number {
  if (i + 7 > buf.length) return 0;
  if (buf[i] !== 0xff || (buf[i + 1] & 0xf6) !== 0xf0) return 0;
  const srIdx = (buf[i + 2] >> 2) & 0x0f;
  if (srIdx >= 13) return 0;
  const len = ((buf[i + 3] & 0x03) << 11) | (buf[i + 4] << 3) | ((buf[i + 5] & 0xe0) >> 5);
  return len >= 7 && len <= 8192 ? len : 0;
}

function isMp3HeaderAt(buf: Uint8Array, i: number): number {
  if (i + 4 > buf.length) return 0;
  if (buf[i] !== 0xff || (buf[i + 1] & 0xe0) !== 0xe0) return 0;
  const ver = (buf[i + 1] >> 3) & 3;
  const layer = (buf[i + 1] >> 1) & 3;
  const brIdx = (buf[i + 2] >> 4) & 15;
  const srIdx = (buf[i + 2] >> 2) & 3;
  const pad = (buf[i + 2] >> 1) & 1;
  if (ver === 1 || layer !== 1 || brIdx === 0 || brIdx === 15 || srIdx >= 3) return 0;
  const sr = MPEG_SAMPLE_RATES[ver][srIdx];
  const br = (ver === 3 ? MPEG_BITRATES_V1[brIdx] : MPEG_BITRATES_V2[brIdx]) * 1000;
  if (!sr || !br) return 0;
  const flen = Math.floor(((ver === 3 ? 144 : 72) * br) / sr) + pad;
  return flen >= 24 && flen <= 4096 ? flen : 0;
}

function countConsecutiveFrames(buf: Uint8Array, codec: StreamCodec): number {
  const check = codec === 'aac' ? isAdtsHeaderAt : isMp3HeaderAt;
  let best = 0;
  const limit = Math.min(buf.length, 4096);
  for (let start = 0; start < limit; start++) {
    const firstLen = check(buf, start);
    if (!firstLen) continue;
    let count = 1;
    let pos = start + firstLen;
    while (pos < buf.length && count < 8) {
      const nextLen = check(buf, pos);
      if (!nextLen) break;
      count++;
      pos += nextLen;
    }
    if (count > best) best = count;
    if (best >= 5) return best;
  }
  return best;
}

function extractFrames(
  buf: Uint8Array,
  codec: StreamCodec
): { frames: Uint8Array[]; remainder: Uint8Array } {
  const check = codec === 'aac' ? isAdtsHeaderAt : isMp3HeaderAt;
  const frames: Uint8Array[] = [];
  let i = 0;
  while (i < buf.length) {
    const len = check(buf, i);
    if (!len) {
      i++;
      continue;
    }
    // Need full frame + at least 2 bytes of next syncword to confirm boundary cleanly
    if (i + len + 2 > buf.length) {
      break;
    }
    const nextLen = check(buf, i + len);
    if (nextLen > 0) {
      frames.push(buf.slice(i, i + len));
      i += len;
    } else if (i + len + 7 <= buf.length) {
      // False sync byte — advance 1 byte and resync
      i++;
    } else {
      break;
    }
  }
  return { frames, remainder: buf.slice(i) };
}

function concatFrames(frames: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const f of frames) total += f.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const f of frames) {
    out.set(f, offset);
    offset += f.length;
  }
  return out;
}

function extractMonoWindow(buf: AudioBuffer, start: number, len: number): Float32Array {
  const out = new Float32Array(len);
  const chCount = buf.numberOfChannels;
  const safeStart = Math.max(0, Math.min(buf.length - len, start));
  for (let c = 0; c < chCount; c++) {
    const data = buf.getChannelData(c);
    for (let i = 0; i < len; i++) {
      out[i] += data[safeStart + i] / chCount;
    }
  }
  return out;
}

function findBestAnchorOffset(
  buf: AudioBuffer,
  anchor: Float32Array,
  minCenter: number,
  maxCenter: number
): number | null {
  const half = Math.floor(anchor.length / 2);
  const lo = Math.max(half, minCenter);
  const hi = Math.min(buf.length - anchor.length + half, maxCenter);
  if (hi <= lo) return null;

  let anchorEnergy = 0;
  for (let i = 0; i < anchor.length; i++) {
    anchorEnergy += anchor[i] * anchor[i];
  }
  if (anchorEnergy < 1e-4) return null;

  const mono = new Float32Array(buf.length);
  const chCount = buf.numberOfChannels;
  for (let c = 0; c < chCount; c++) {
    const ch = buf.getChannelData(c);
    const limit = Math.min(buf.length, hi + half);
    for (let i = Math.max(0, lo - half); i < limit; i++) {
      mono[i] += ch[i] / chCount;
    }
  }

  const scoreAt = (center: number): number => {
    const base = center - half;
    let dot = 0;
    let norm = 0;
    for (let i = 0; i < anchor.length; i += 2) {
      const a = anchor[i];
      const b = mono[base + i];
      dot += a * b;
      norm += b * b;
    }
    if (norm < 1e-5) return -1;
    return dot / Math.sqrt((anchorEnergy * 0.5) * norm);
  };

  let bestCenter = -1;
  let bestScore = -1;
  for (let c = lo; c <= hi; c += 4) {
    const s = scoreAt(c);
    if (s > bestScore) {
      bestScore = s;
      bestCenter = c;
    }
  }
  if (bestCenter === -1) return null;

  const refineLo = Math.max(lo, bestCenter - 6);
  const refineHi = Math.min(hi, bestCenter + 6);
  for (let c = refineLo; c <= refineHi; c++) {
    const s = scoreAt(c);
    if (s > bestScore) {
      bestScore = s;
      bestCenter = c;
    }
  }

  return bestScore >= 0.72 ? bestCenter : null;
}

function applyFadeIn(buf: AudioBuffer, startSample: number, fadeLen: number): void {
  const safeStart = Math.max(0, startSample);
  const end = Math.min(buf.length, safeStart + fadeLen);
  const actual = end - safeStart;
  if (actual <= 1) return;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const ch = buf.getChannelData(c);
    for (let i = 0; i < actual; i++) {
      ch[safeStart + i] *= i / actual;
    }
  }
}

function applyFadeOut(buf: AudioBuffer, endSample: number, fadeLen: number): void {
  const safeEnd = Math.min(buf.length, endSample);
  const start = Math.max(0, safeEnd - fadeLen);
  const actual = safeEnd - start;
  if (actual <= 1) return;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const ch = buf.getChannelData(c);
    for (let i = 0; i < actual; i++) {
      ch[start + i] *= 1 - i / actual;
    }
  }
}

export function startWebAudioEqStream(options: WebAudioEqStreamOptions): WebAudioEqStreamHandle {
  const { url, ctx, targetNode, onStarted, onError } = options;
  const controller = new AbortController();
  const activeSources = new Set<AudioBufferSourceNode>();
  let stopped = false;
  let startedNotified = false;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    controller.abort();
    activeSources.forEach((src) => {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    });
    activeSources.clear();
  };

  (async () => {
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok || !response.body || stopped) {
        if (!stopped) onError();
        return;
      }

      const ct = (response.headers.get('content-type') || '').toLowerCase();
      let codec: StreamCodec | null = null;
      if (ct.includes('aac')) codec = 'aac';
      else if (ct.includes('mpeg') || ct.includes('mp3')) codec = 'mp3';

      const reader = response.body.getReader();
      let pending: Uint8Array = new Uint8Array(0);
      let frameQueue: Uint8Array[] = [];
      let overlapTail: Uint8Array[] = [];
      let prevAnchor: Float32Array | null = null;
      let nextStartTime = 0;
      let fallbackOverlapDurationSec = 0.14;

      const OVERLAP_FRAMES = 14;
      const BATCH_NEW_FRAMES = 44;
      const FADE_SAMPLES = 64;

      while (!stopped) {
        // Backpressure so we stay ~1.5-2.8s buffered ahead without hoarding memory
        if (startedNotified && nextStartTime - ctx.currentTime > 2.6) {
          const waitMs = Math.min(700, Math.max(120, (nextStartTime - ctx.currentTime - 1.8) * 1000));
          await new Promise((r) => setTimeout(r, waitMs));
          if (stopped) break;
        }

        const { value, done } = await reader.read();
        if (done || !value || stopped) break;

        const merged = new Uint8Array(pending.length + value.length);
        merged.set(pending, 0);
        merged.set(value, pending.length);
        pending = merged;

        if (!codec) {
          if (pending.length < 4096) continue;
          const aacHits = countConsecutiveFrames(pending, 'aac');
          const mp3Hits = countConsecutiveFrames(pending, 'mp3');
          if (aacHits >= 4 || mp3Hits >= 4) {
            codec = aacHits >= mp3Hits ? 'aac' : 'mp3';
          } else if (pending.length > 32768) {
            throw new Error('Unsupported codec for WebAudio EQ');
          } else {
            continue;
          }
        }

        const extracted = extractFrames(pending, codec);
        pending = extracted.remainder;
        if (extracted.frames.length > 0) {
          frameQueue.push(...extracted.frames);
        }

        const neededNew = prevAnchor === null ? BATCH_NEW_FRAMES + OVERLAP_FRAMES : BATCH_NEW_FRAMES;
        while (!stopped && frameQueue.length >= neededNew) {
          if (ctx.state !== 'running') {
            await ctx.resume().catch(() => {});
          }

          const newFrames = frameQueue.slice(0, neededNew);
          frameQueue = frameQueue.slice(neededNew);

          const batchFrames = prevAnchor === null ? newFrames : [...overlapTail, ...newFrames];
          overlapTail = batchFrames.slice(-OVERLAP_FRAMES);

          const rawBytes = concatFrames(batchFrames);
          const arrayBuf = new ArrayBuffer(rawBytes.byteLength);
          new Uint8Array(arrayBuf).set(rawBytes);

          let decoded: AudioBuffer;
          try {
            decoded = await ctx.decodeAudioData(arrayBuf);
          } catch {
            // Skip a corrupted batch and re-anchor on next batch
            prevAnchor = null;
            overlapTail = [];
            continue;
          }
          if (stopped) break;

          const sr = decoded.sampleRate;
          const tailKeepSamples = Math.round(0.14 * sr);

          let startSample = 0;
          if (prevAnchor !== null) {
            const minSearch = Math.round(0.025 * sr);
            const maxSearch = Math.min(decoded.length - tailKeepSamples - 256, Math.round(0.55 * sr));
            const matched = findBestAnchorOffset(decoded, prevAnchor, minSearch, maxSearch);
            const cutInPrevOverlap =
              matched !== null
                ? matched
                : Math.min(maxSearch, Math.max(minSearch, Math.round(fallbackOverlapDurationSec * sr)));
            startSample = Math.max(0, cutInPrevOverlap - FADE_SAMPLES);
          }

          const cutSample = Math.max(
            startSample + Math.round(0.2 * sr),
            decoded.length - tailKeepSamples
          );
          if (cutSample <= startSample + FADE_SAMPLES * 2) continue;

          // Estimate where overlapTail begins in the NEXT buffer's timeline for fallback
          const approxTailSamples = Math.round(
            (OVERLAP_FRAMES / Math.max(1, batchFrames.length)) * decoded.length
          );
          fallbackOverlapDurationSec = Math.max(
            0.05,
            (approxTailSamples - tailKeepSamples) / sr
          );

          prevAnchor =
            cutSample >= 512 && cutSample + 512 <= decoded.length
              ? extractMonoWindow(decoded, cutSample - 512, 1024)
              : null;

          if (startSample > 0) {
            applyFadeIn(decoded, startSample, FADE_SAMPLES);
          }
          applyFadeOut(decoded, cutSample, FADE_SAMPLES);

          const src = ctx.createBufferSource();
          src.buffer = decoded;
          src.connect(targetNode);
          activeSources.add(src);
          src.onended = () => {
            activeSources.delete(src);
            try {
              src.disconnect();
            } catch {
              // ignore
            }
          };

          const playStart =
            !startedNotified || nextStartTime < ctx.currentTime + 0.015
              ? ctx.currentTime + 0.04
              : nextStartTime;
          const playDur = (cutSample - startSample) / sr;
          src.start(playStart, startSample / sr, playDur);
          nextStartTime = playStart + (cutSample - startSample - FADE_SAMPLES) / sr;

          if (!startedNotified) {
            startedNotified = true;
            onStarted();
          }
        }
      }

      if (!stopped) onError();
    } catch {
      if (!stopped) onError();
    }
  })();

  return { stop };
}
