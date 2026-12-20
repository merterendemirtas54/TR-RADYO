import { setPlaybackAudioSession, startSharedKeepaliveAudio } from './backgroundAudio';

async function fetchMediaWithRetry(
  url: string,
  signal: AbortSignal,
  retries = 2
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { signal, cache: 'no-store' });
      if (res.ok) return res;
      if (res.status === 404 || res.status === 400) {
        throw new Error(`HTTP ${res.status}`);
      }
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      if (signal.aborted) throw err;
      lastErr = err;
    }
    if (attempt < retries) {
      await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('fetch-failed');
}

interface HlsSegment {
  url: string;
  startSec: number;
  durationSec: number;
}

interface ParsedVodPlaylist {
  initUrl: string | null;
  segments: HlsSegment[];
  totalDuration: number;
}

interface AacInitConfig {
  profile: number;
  sfIndex: number;
  chanCfg: number;
  defaultSampleSize: number;
}

interface WasmDecodedAudio {
  sampleRate: number;
  channelData: Float32Array[];
  samplesDecoded: number;
}

interface WasmAacDecoder {
  ready: Promise<void>;
  decode: (bytes: Uint8Array) => Promise<WasmDecodedAudio>;
  reset: () => Promise<void>;
  free: () => void;
}

export interface IosMusicEqCallbacks {
  onPlaying?: () => void;
  onBuffering?: () => void;
  onTimeUpdate?: (currentTime: number, duration: number) => void;
  onEnded?: () => void;
  onError?: (reason: string) => void;
}

const EQ_SPECS: Array<{ type: BiquadFilterType; freq: number; q?: number }> = [
  { type: 'lowshelf', freq: 100 },
  { type: 'peaking', freq: 300, q: 0.8 },
  { type: 'peaking', freq: 1000, q: 0.8 },
  { type: 'peaking', freq: 3000, q: 0.8 },
  { type: 'highshelf', freq: 7000 },
];

const DEFAULT_AAC_CONFIG: AacInitConfig = {
  profile: 1, // AAC-LC
  sfIndex: 4, // 44100 Hz
  chanCfg: 2, // Stereo
  defaultSampleSize: 0,
};

function readBoxName(bytes: Uint8Array, off: number): string {
  return String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
}

function parseInitMp4Config(initBytes: Uint8Array): AacInitConfig {
  const cfg: AacInitConfig = { ...DEFAULT_AAC_CONFIG };
  const dv = new DataView(initBytes.buffer, initBytes.byteOffset, initBytes.byteLength);

  for (let i = 0; i + 8 < initBytes.length; i++) {
    // esds -> DecoderSpecificInfo (tag 0x05) -> AudioSpecificConfig
    if (
      initBytes[i] === 0x65 &&
      initBytes[i + 1] === 0x73 &&
      initBytes[i + 2] === 0x64 &&
      initBytes[i + 3] === 0x73 &&
      i >= 4
    ) {
      const boxSz = dv.getUint32(i - 4);
      const end = Math.min(initBytes.length, boxSz >= 12 ? i - 4 + boxSz : initBytes.length);
      let p = i + 8; // skip 'esds' + version/flags
      while (p < end - 2) {
        const tag = initBytes[p++];
        let len = 0;
        for (let k = 0; k < 4 && p < end; k++) {
          const b = initBytes[p++];
          len = (len << 7) | (b & 0x7f);
          if ((b & 0x80) === 0) break;
        }
        if (tag === 0x03) {
          p += 3;
          continue;
        }
        if (tag === 0x04) {
          p += 13;
          continue;
        }
        if (tag === 0x05 && len >= 2 && p + 1 < end) {
          const b0 = initBytes[p];
          const b1 = initBytes[p + 1];
          const aot = (b0 >> 3) & 0x1f;
          cfg.sfIndex = ((b0 & 0x07) << 1) | ((b1 >> 7) & 0x01);
          cfg.chanCfg = (b1 >> 3) & 0x0f;
          cfg.profile = Math.max(0, Math.min(3, aot - 1));
          break;
        }
        p += len;
      }
    }
    // trex -> default_sample_size (offset 16 after 'trex' tag)
    if (
      initBytes[i] === 0x74 &&
      initBytes[i + 1] === 0x72 &&
      initBytes[i + 2] === 0x65 &&
      initBytes[i + 3] === 0x78 &&
      i + 20 <= initBytes.length
    ) {
      cfg.defaultSampleSize = dv.getUint32(i + 16);
    }
  }
  return cfg;
}

/**
 * Extracts raw AAC frames from an fMP4 (CMAF) segment and wraps each frame with a 7-byte ADTS
 * header so @wasm-audio-decoders/aac decodes it reliably on all iOS Safari versions (where
 * native decodeAudioData rejects fragmented MP4 segments).
 */
function fmp4SegmentToAdts(segBytes: Uint8Array, cfg: AacInitConfig): Uint8Array | null {
  const dv = new DataView(segBytes.buffer, segBytes.byteOffset, segBytes.byteLength);
  let moofOff = -1;
  let moofEnd = -1;
  let mdatDataOff = -1;
  let mdatEnd = -1;
  let off = 0;

  while (off + 8 <= segBytes.length) {
    let sz = dv.getUint32(off);
    let header = 8;
    if (sz === 1 && off + 16 <= segBytes.length) {
      sz = dv.getUint32(off + 8) * 4294967296 + dv.getUint32(off + 12);
      header = 16;
    } else if (sz === 0) {
      sz = segBytes.length - off;
    }
    if (sz < header || off + sz > segBytes.length) break;
    const name = readBoxName(segBytes, off);
    if (name === 'moof') {
      moofOff = off;
      moofEnd = off + sz;
    } else if (name === 'mdat') {
      mdatDataOff = off + header;
      mdatEnd = off + sz;
    }
    off += sz;
  }

  if (moofOff < 0 || mdatDataOff < 0) return null;

  const sampleSizes: number[] = [];
  let defaultSz = cfg.defaultSampleSize || 0;
  let trunDataOffset = -1;
  let hasDataOffset = false;

  const walkMoof = (start: number, end: number) => {
    let p = start;
    while (p + 8 <= end) {
      let sz = dv.getUint32(p);
      let header = 8;
      if (sz === 1 && p + 16 <= end) {
        sz = dv.getUint32(p + 8) * 4294967296 + dv.getUint32(p + 12);
        header = 16;
      } else if (sz === 0) {
        sz = end - p;
      }
      if (sz < header || p + sz > end) break;
      const name = readBoxName(segBytes, p);
      if (name === 'traf') {
        walkMoof(p + header, p + sz);
      } else if (name === 'tfhd' && p + header + 8 <= p + sz) {
        const flags =
          (segBytes[p + header + 1] << 16) |
          (segBytes[p + header + 2] << 8) |
          segBytes[p + header + 3];
        let q = p + header + 8;
        if (flags & 0x01) q += 8; // base_data_offset
        if (flags & 0x02) q += 4; // sample_description_index
        if (flags & 0x08) q += 4; // default_sample_duration
        if ((flags & 0x10) && q + 4 <= p + sz) {
          defaultSz = dv.getUint32(q);
        }
      } else if (name === 'trun' && p + header + 8 <= p + sz) {
        const flags =
          (segBytes[p + header + 1] << 16) |
          (segBytes[p + header + 2] << 8) |
          segBytes[p + header + 3];
        const count = dv.getUint32(p + header + 4);
        let q = p + header + 8;
        if ((flags & 0x01) && q + 4 <= p + sz) {
          hasDataOffset = true;
          trunDataOffset = dv.getInt32(q);
          q += 4;
        }
        if (flags & 0x04) q += 4; // first_sample_flags
        for (let i = 0; i < count && q <= p + sz; i++) {
          if (flags & 0x100) q += 4; // sample_duration
          let ssz = defaultSz;
          if ((flags & 0x200) && q + 4 <= p + sz) {
            ssz = dv.getUint32(q);
            q += 4;
          }
          if (flags & 0x400) q += 4; // sample_flags
          if (flags & 0x800) q += 4; // sample_composition_time_offset
          sampleSizes.push(ssz);
        }
      }
      p += sz;
    }
  };

  walkMoof(moofOff + 8, moofEnd);
  if (sampleSizes.length === 0) return null;

  let cursor = hasDataOffset ? moofOff + trunDataOffset : mdatDataOff;
  if (cursor < mdatDataOff || cursor >= mdatEnd) {
    cursor = mdatDataOff;
  }

  let totalBytes = 0;
  for (let i = 0; i < sampleSizes.length; i++) {
    totalBytes += 7 + sampleSizes[i];
  }
  const adts = new Uint8Array(totalBytes);
  let w = 0;
  const { profile, sfIndex, chanCfg } = cfg;

  for (let i = 0; i < sampleSizes.length; i++) {
    const s = sampleSizes[i];
    if (s <= 0 || cursor + s > mdatEnd) break;
    const fl = 7 + s;
    adts[w++] = 0xff;
    adts[w++] = 0xf1; // MPEG-4, layer 0, no CRC
    adts[w++] = (((profile & 3) << 6) | ((sfIndex & 0x0f) << 2) | ((chanCfg >> 2) & 1)) & 0xff;
    adts[w++] = (((chanCfg & 3) << 6) | ((fl >> 11) & 3)) & 0xff;
    adts[w++] = (fl >> 3) & 0xff;
    adts[w++] = (((fl & 7) << 5) | 0x1f) & 0xff;
    adts[w++] = 0xfc;
    adts.set(segBytes.subarray(cursor, cursor + s), w);
    w += s;
    cursor += s;
  }

  return w > 0 ? adts.subarray(0, w) : null;
}

function resolveUri(raw: string, baseUrl: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith('/') || /^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  try {
    return new URL(trimmed, new URL(baseUrl, window.location.href)).toString();
  } catch {
    return trimmed;
  }
}

function parseVodHlsPlaylist(text: string, playlistUrl: string): ParsedVodPlaylist {
  const lines = text.split(/\r?\n/);
  let initUrl: string | null = null;
  const segments: HlsSegment[] = [];
  let pendingDur = 0;
  let runningStart = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-MAP:')) {
      const m = /URI="([^"]+)"/i.exec(line);
      if (m && m[1]) {
        initUrl = resolveUri(m[1], playlistUrl);
      }
      continue;
    }
    if (line.startsWith('#EXTINF:')) {
      const durStr = line.slice(8).split(',')[0];
      const parsed = parseFloat(durStr);
      pendingDur = Number.isFinite(parsed) && parsed > 0 ? parsed : 10;
      continue;
    }
    if (line.startsWith('#')) {
      continue;
    }
    const segDur = pendingDur > 0 ? pendingDur : 10;
    segments.push({
      url: resolveUri(line, playlistUrl),
      startSec: runningStart,
      durationSec: segDur,
    });
    runningStart += segDur;
    pendingDur = 0;
  }

  return {
    initUrl,
    segments,
    totalDuration: runningStart,
  };
}

class IosMusicEqEngine {
  private ctx: AudioContext | null = null;
  private preGain: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private filters: BiquadFilterNode[] = [];
  private activeNodes = new Set<AudioBufferSourceNode>();
  private fadeGain = 1;

  private aacDecoderPromise: Promise<WasmAacDecoder | null> | null = null;
  private aacDecodeLock: Promise<unknown> = Promise.resolve();

  private sessionSeq = 0;
  private abortController: AbortController | null = null;
  private playlist: ParsedVodPlaylist | null = null;
  private initConfig: AacInitConfig = { ...DEFAULT_AAC_CONFIG };
  private initBytes: Uint8Array | null = null;
  private decodedCache = new Map<number, AudioBuffer>();
  private progressiveBuffer: AudioBuffer | null = null;
  private isProgressive = false;

  private activeUrl = '';
  private knownDuration = 0;
  private isPlayingState = false;
  private isMutedState = false;
  private gains: number[] = [0, 0, 0, 0, 0];
  private callbacks: IosMusicEqCallbacks = {};

  private anchorCtxTime = 0;
  private anchorSongSec = 0;
  private pausedSongSec = 0;
  private nextSegmentIndex = 0;
  private nextScheduleCtxTime = 0;
  private scheduleGeneration = 0;
  private endedFired = false;
  private hasStartedPlayback = false;
  private tickTimer: number | null = null;
  private isPumping = false;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        const ctx = new AudioCtx();
        const preGain = ctx.createGain();
        preGain.gain.value = 0.88;
        const filters = EQ_SPECS.map((spec) => {
          const f = ctx.createBiquadFilter();
          f.type = spec.type;
          f.frequency.value = spec.freq;
          if (spec.q) f.Q.value = spec.q;
          f.gain.value = 0;
          return f;
        });
        const masterGain = ctx.createGain();
        masterGain.gain.value = this.isMutedState ? 0 : 1;

        let last: AudioNode = preGain;
        for (const f of filters) {
          last.connect(f);
          last = f;
        }
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.72;
        try {
          const limiter = ctx.createDynamicsCompressor();
          limiter.threshold.value = -2;
          limiter.knee.value = 6;
          limiter.ratio.value = 12;
          limiter.attack.value = 0.002;
          limiter.release.value = 0.08;
          last.connect(limiter);
          limiter.connect(analyser);
          limiter.connect(masterGain);
        } catch {
          last.connect(analyser);
          last.connect(masterGain);
        }
        masterGain.connect(ctx.destination);

        this.ctx = ctx;
        this.preGain = preGain;
        this.filters = filters;
        ctx.addEventListener('statechange', () => {
          if (this.isPlayingState && ctx.state !== 'running') {
            startSharedKeepaliveAudio();
            setPlaybackAudioSession();
            ctx.resume().catch(() => {});
          }
        });
        this.masterGain = masterGain;
        this.analyser = analyser;
        this.applyGainsToNodes();
      } catch {
        return null;
      }
    }
    return this.ctx;
  }

  private getAacDecoder(): Promise<WasmAacDecoder | null> {
    if (!this.aacDecoderPromise) {
      this.aacDecoderPromise = (async () => {
        try {
          const mod = await import('@wasm-audio-decoders/aac');
          const dec = new mod.AACDecoder() as unknown as WasmAacDecoder;
          await dec.ready;
          return dec;
        } catch {
          this.aacDecoderPromise = null;
          return null;
        }
      })();
    }
    return this.aacDecoderPromise;
  }

  private decodeAdtsSerialized(adts: Uint8Array): Promise<WasmDecodedAudio | null> {
    const run = async (): Promise<WasmDecodedAudio | null> => {
      const dec = await this.getAacDecoder();
      if (!dec) return null;
      try {
        await dec.reset();
        const result = await dec.decode(adts);
        if (!result || result.samplesDecoded <= 0 || !result.channelData.length) {
          return null;
        }
        // Copy channel data out of WASM heap so subsequent decodes never overwrite cached buffers
        const copies = result.channelData.map((ch) => new Float32Array(ch));
        return {
          sampleRate: result.sampleRate,
          channelData: copies,
          samplesDecoded: result.samplesDecoded,
        };
      } catch {
        return null;
      }
    };
    const next = this.aacDecodeLock.then(run, run);
    this.aacDecodeLock = next.catch(() => {});
    return next;
  }

  public unlockFromGesture(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    setPlaybackAudioSession();
    if (ctx.state !== 'running') {
      ctx.resume().catch(() => {});
    }
    try {
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // ignore
    }
    // Pre-warm WASM AAC decoder right on tap so EQ switch feels instant
    void this.getAacDecoder();
  }

  public get isActive(): boolean {
    return this.activeUrl !== '';
  }

  public getCurrentTime(): number {
    if (!this.isPlayingState || !this.ctx || !this.hasStartedPlayback) {
      return Math.max(0, this.pausedSongSec);
    }
    const elapsed = Math.max(0, this.ctx.currentTime - this.anchorCtxTime);
    const total = this.getDuration();
    const cur = this.anchorSongSec + elapsed;
    return total > 0 ? Math.min(cur, total) : cur;
  }

  public getDuration(): number {
    if (this.playlist && this.playlist.totalDuration > 0) {
      return this.playlist.totalDuration;
    }
    if (this.progressiveBuffer && this.progressiveBuffer.duration > 0) {
      return this.progressiveBuffer.duration;
    }
    return this.knownDuration;
  }

  private applyGainsToNodes(): void {
    const ctx = this.ctx;
    if (!ctx || this.filters.length === 0) return;
    for (let i = 0; i < this.filters.length; i++) {
      const scale = i === 0 || i === 4 ? 1.5 : 1.4;
      const raw = Number(this.gains[i] ?? 0);
      const nextGain = Math.max(-24, Math.min(24, raw * scale));
      try {
        this.filters[i].gain.setTargetAtTime(nextGain, ctx.currentTime, 0.015);
      } catch {
        this.filters[i].gain.value = nextGain;
      }
    }
  }

  public setEqualizer(gains: number[], isActive: boolean): void {
    this.gains = isActive && Array.isArray(gains) ? gains.slice(0, 5) : [0, 0, 0, 0, 0];
    this.applyGainsToNodes();
    if (this.ctx && this.ctx.state !== 'running' && this.isPlayingState) {
      this.ctx.resume().catch(() => {});
    }
  }

  public getAnalyser(): AnalyserNode | null {
    return this.analyser;
  }

  public setFadeGain(ratio: number): void {
    this.fadeGain = Math.max(0, Math.min(1, ratio));
    if (this.masterGain && this.ctx) {
      const target = this.isMutedState ? 0 : this.fadeGain;
      try {
        this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.04);
      } catch {
        this.masterGain.gain.value = target;
      }
    }
  }

  public setMuted(muted: boolean): void {
    this.isMutedState = muted;
    if (this.masterGain && this.ctx) {
      const target = muted ? 0 : this.fadeGain;
      try {
        this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.01);
      } catch {
        this.masterGain.gain.value = target;
      }
    }
  }

  private stopScheduledNodes(): void {
    this.scheduleGeneration++;
    this.activeNodes.forEach((node) => {
      try {
        node.onended = null;
        node.stop(0);
      } catch {
        // ignore
      }
      try {
        node.disconnect();
      } catch {
        // ignore
      }
    });
    this.activeNodes.clear();
  }

  private stopTickTimer(): void {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private startTickTimer(): void {
    this.stopTickTimer();
    this.tickTimer = window.setInterval(() => {
      if (!this.isPlayingState || !this.activeUrl) return;
      const ctx = this.ctx;
      if (ctx && ctx.state !== 'running') {
        ctx.resume().catch(() => {});
      }
      const cur = this.getCurrentTime();
      const total = this.getDuration();
      if (this.hasStartedPlayback) {
        this.callbacks.onTimeUpdate?.(cur, total);
      }
      if (!this.isProgressive && this.playlist && !this.endedFired) {
        const segCount = this.playlist.segments.length;
        if (
          this.nextSegmentIndex < segCount &&
          ctx &&
          this.nextScheduleCtxTime - ctx.currentTime < 60
        ) {
          void this.pumpSchedule(this.sessionSeq, this.scheduleGeneration);
        }
        if (
          this.nextSegmentIndex >= segCount &&
          this.hasStartedPlayback &&
          this.activeNodes.size === 0 &&
          total > 0 &&
          cur >= total - 2.0
        ) {
          this.endedFired = true;
          this.isPlayingState = false;
          this.stopTickTimer();
          this.callbacks.onEnded?.();
        }
      } else if (
        this.isProgressive &&
        this.progressiveBuffer &&
        this.hasStartedPlayback &&
        !this.endedFired &&
        this.activeNodes.size === 0 &&
        cur >= this.progressiveBuffer.duration - 1.0
      ) {
        this.endedFired = true;
        this.isPlayingState = false;
        this.stopTickTimer();
        this.callbacks.onEnded?.();
      }
    }, 250);
  }

  public stop(): void {
    this.sessionSeq++;
    this.activeUrl = '';
    this.isPlayingState = false;
    this.hasStartedPlayback = false;
    this.endedFired = false;
    this.isPumping = false;
    this.stopTickTimer();
    this.stopScheduledNodes();
    if (this.abortController) {
      try {
        this.abortController.abort();
      } catch {
        // ignore
      }
      this.abortController = null;
    }
    this.playlist = null;
    this.initBytes = null;
    this.initConfig = { ...DEFAULT_AAC_CONFIG };
    this.decodedCache.clear();
    this.progressiveBuffer = null;
    this.isProgressive = false;
    this.pausedSongSec = 0;
    this.anchorSongSec = 0;
    this.callbacks = {};
  }

  public pause(): void {
    if (!this.activeUrl) return;
    if (this.isPlayingState) {
      this.pausedSongSec = this.getCurrentTime();
    }
    this.isPlayingState = false;
    this.hasStartedPlayback = false;
    this.stopTickTimer();
    this.stopScheduledNodes();
  }

  public resume(): void {
    if (!this.activeUrl || this.isPlayingState) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    setPlaybackAudioSession();
    startSharedKeepaliveAudio();
    if (ctx.state !== 'running') {
      ctx.resume().catch(() => {});
    }
    this.isPlayingState = true;
    this.endedFired = false;
    if (this.playlist || this.progressiveBuffer) {
      this.scheduleFrom(this.pausedSongSec);
      this.startTickTimer();
    }
  }

  public seek(sec: number): void {
    const total = this.getDuration();
    const clamped = Math.max(0, total > 0 ? Math.min(sec, Math.max(0, total - 0.1)) : sec);
    this.pausedSongSec = clamped;
    this.anchorSongSec = clamped;
    this.endedFired = false;
    if (!this.activeUrl) return;
    this.stopScheduledNodes();
    this.hasStartedPlayback = false;
    if (this.isPlayingState && (this.playlist || this.progressiveBuffer)) {
      this.scheduleFrom(clamped);
      this.startTickTimer();
    } else {
      this.callbacks.onTimeUpdate?.(clamped, total);
    }
  }

  public start(options: {
    url: string;
    isHls: boolean;
    startSec?: number;
    knownDuration?: number;
    gains: number[];
    muted: boolean;
    autoplay: boolean;
    callbacks: IosMusicEqCallbacks;
  }): void {
    this.stop();
    const seq = this.sessionSeq;
    const controller = new AbortController();
    this.abortController = controller;
    this.activeUrl = options.url;
    this.knownDuration =
      options.knownDuration && options.knownDuration > 0 ? options.knownDuration : 0;
    this.isMutedState = options.muted;
    this.gains = Array.isArray(options.gains) ? options.gains.slice(0, 5) : [0, 0, 0, 0, 0];
    this.callbacks = options.callbacks;
    this.isPlayingState = options.autoplay;
    this.pausedSongSec = Math.max(0, options.startSec || 0);
    this.anchorSongSec = this.pausedSongSec;
    this.isProgressive = !options.isHls;

    const ctx = this.ensureContext();
    if (!ctx) {
      options.callbacks.onError?.('AudioContext unavailable');
      return;
    }
    this.applyGainsToNodes();
    this.setMuted(options.muted);
    if (options.autoplay) {
      setPlaybackAudioSession();
      startSharedKeepaliveAudio();
      if (ctx.state !== 'running') {
        ctx.resume().catch(() => {});
      }
      options.callbacks.onBuffering?.();
    }
    void this.getAacDecoder();
    void this.loadAndBegin(seq, controller.signal, options.url, options.isHls, this.pausedSongSec);
  }

  private async loadAndBegin(
    seq: number,
    signal: AbortSignal,
    url: string,
    isHls: boolean,
    startSec: number
  ): Promise<void> {
    try {
      const ctx = this.ensureContext();
      if (!ctx) throw new Error('no-ctx');

      if (!isHls) {
        const res = await fetchMediaWithRetry(url, signal, 2);
        const buf = await res.arrayBuffer();
        if (seq !== this.sessionSeq || signal.aborted) return;
        const decoded = await this.decodeNativeBuffer(ctx, buf);
        if (seq !== this.sessionSeq || signal.aborted) return;
        this.progressiveBuffer = decoded;
        this.knownDuration = decoded.duration;
        this.callbacks.onTimeUpdate?.(startSec, decoded.duration);
        if (this.isPlayingState) {
          this.scheduleFrom(startSec);
          this.startTickTimer();
        }
        return;
      }

      let playlistUrl = url;
      const res = await fetchMediaWithRetry(playlistUrl, signal, 2);
      let text = await res.text();
      if (seq !== this.sessionSeq || signal.aborted) return;

      if (text.includes('#EXT-X-STREAM-INF')) {
        const lines = text.split(/\r?\n/);
        let picked: string | null = null;
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
            for (let j = i + 1; j < lines.length; j++) {
              const cand = lines[j].trim();
              if (cand && !cand.startsWith('#')) {
                picked = resolveUri(cand, playlistUrl);
                break;
              }
            }
            if (picked) break;
          }
        }
        if (!picked) throw new Error('no-hls-variant');
        playlistUrl = picked;
        const vRes = await fetchMediaWithRetry(playlistUrl, signal, 2);
        text = await vRes.text();
        if (seq !== this.sessionSeq || signal.aborted) return;
      }

      const parsed = parseVodHlsPlaylist(text, playlistUrl);
      if (parsed.segments.length === 0) throw new Error('empty-playlist');
      this.playlist = parsed;
      this.knownDuration = parsed.totalDuration;

      if (parsed.initUrl) {
        const initRes = await fetchMediaWithRetry(parsed.initUrl, signal, 2);
        this.initBytes = new Uint8Array(await initRes.arrayBuffer());
        this.initConfig = parseInitMp4Config(this.initBytes);
        if (seq !== this.sessionSeq || signal.aborted) return;
      }

      this.callbacks.onTimeUpdate?.(startSec, parsed.totalDuration);
      if (this.isPlayingState) {
        this.scheduleFrom(startSec);
        this.startTickTimer();
      }
    } catch (err) {
      if (seq !== this.sessionSeq || signal.aborted) return;
      this.callbacks.onError?.(err instanceof Error ? err.message : 'ios-eq-load-failed');
    }
  }

  private decodeNativeBuffer(ctx: AudioContext, raw: ArrayBuffer): Promise<AudioBuffer> {
    return new Promise((resolve, reject) => {
      try {
        const p = ctx.decodeAudioData(
          raw,
          (decoded) => resolve(decoded),
          (err) => reject(err || new Error('decode-failed'))
        );
        if (p && typeof p.then === 'function') {
          p.then(resolve, reject);
        }
      } catch (err) {
        reject(err);
      }
    });
  }

  private buildAudioBuffer(ctx: AudioContext, pcm: WasmDecodedAudio): AudioBuffer {
    const chCount = Math.max(1, Math.min(2, pcm.channelData.length));
    const buf = ctx.createBuffer(chCount, pcm.samplesDecoded, pcm.sampleRate);
    for (let ch = 0; ch < chCount; ch++) {
      buf.getChannelData(ch).set(pcm.channelData[ch]);
    }
    return buf;
  }

  private async getSegmentBuffer(
    seq: number,
    index: number,
    signal: AbortSignal
  ): Promise<AudioBuffer | null> {
    const cached = this.decodedCache.get(index);
    if (cached) return cached;
    if (!this.playlist || !this.ctx) return null;
    const seg = this.playlist.segments[index];
    if (!seg) return null;

    const res = await fetchMediaWithRetry(seg.url, signal, 2);
    const segBytes = new Uint8Array(await res.arrayBuffer());
    if (seq !== this.sessionSeq || signal.aborted) return null;

    let decoded: AudioBuffer | null = null;

    // Primary path on iOS: extract raw AAC frames from fMP4 -> ADTS -> WASM AACDecoder
    // (Completely bypasses Apple Safari's fragmented MP4 decodeAudioData limitations!)
    const adts = fmp4SegmentToAdts(segBytes, this.initConfig);
    if (adts) {
      const pcm = await this.decodeAdtsSerialized(adts);
      if (seq !== this.sessionSeq || signal.aborted) return null;
      if (pcm && this.ctx) {
        decoded = this.buildAudioBuffer(this.ctx, pcm);
      }
    }

    // Fallback for non-fMP4 segments (e.g. MP3/ADTS chunks)
    if (!decoded && this.ctx) {
      const copy = new Uint8Array(segBytes.byteLength);
      copy.set(segBytes, 0);
      decoded = await this.decodeNativeBuffer(this.ctx, copy.buffer);
      if (seq !== this.sessionSeq || signal.aborted) return null;
    }

    if (!decoded) {
      throw new Error('segment-decode-empty');
    }

    if (this.decodedCache.size >= 8) {
      const firstKey = this.decodedCache.keys().next().value;
      if (firstKey !== undefined) this.decodedCache.delete(firstKey);
    }
    this.decodedCache.set(index, decoded);
    return decoded;
  }

  private scheduleFrom(startSec: number): void {
    const ctx = this.ctx;
    const preGain = this.preGain;
    if (!ctx || !preGain) return;

    this.stopScheduledNodes();
    const schedGen = this.scheduleGeneration;
    this.pausedSongSec = startSec;
    this.anchorSongSec = startSec;
    this.hasStartedPlayback = false;
    this.endedFired = false;

    if (this.isProgressive && this.progressiveBuffer) {
      const buf = this.progressiveBuffer;
      const offset = Math.max(0, Math.min(startSec, Math.max(0, buf.duration - 0.05)));
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(preGain);
      const startAt = ctx.currentTime + 0.04;
      this.activeNodes.add(src);
      const progSeq = this.sessionSeq;
      src.onended = () => {
        this.activeNodes.delete(src);
        try {
          src.disconnect();
        } catch {
          // ignore
        }
        if (
          progSeq === this.sessionSeq &&
          schedGen === this.scheduleGeneration &&
          this.isPlayingState &&
          !this.endedFired
        ) {
          this.endedFired = true;
          this.isPlayingState = false;
          this.stopTickTimer();
          this.callbacks.onEnded?.();
        }
      };
      this.anchorCtxTime = startAt;
      this.anchorSongSec = offset;
      this.hasStartedPlayback = true;
      src.start(startAt, offset);
      this.callbacks.onPlaying?.();
      return;
    }

    if (!this.playlist || this.playlist.segments.length === 0) return;

    let segIdx = this.playlist.segments.length - 1;
    for (let i = 0; i < this.playlist.segments.length; i++) {
      const s = this.playlist.segments[i];
      if (startSec < s.startSec + s.durationSec) {
        segIdx = i;
        break;
      }
    }

    this.nextSegmentIndex = segIdx;
    this.nextScheduleCtxTime = 0;
    this.callbacks.onBuffering?.();
    const intraOffset = Math.max(0, startSec - this.playlist.segments[segIdx].startSec);
    void this.pumpSchedule(this.sessionSeq, schedGen, intraOffset);
  }

  private async pumpSchedule(
    seq: number,
    schedGen: number,
    initialIntraOffset = 0
  ): Promise<void> {
    if (this.isPumping) return;
    const ctx = this.ctx;
    const preGain = this.preGain;
    const playlist = this.playlist;
    const controller = this.abortController;
    if (!ctx || !preGain || !playlist || !controller) return;

    this.isPumping = true;
    let firstOffset = initialIntraOffset;

    try {
      while (
        seq === this.sessionSeq &&
        schedGen === this.scheduleGeneration &&
        this.isPlayingState &&
        !controller.signal.aborted &&
        this.nextSegmentIndex < playlist.segments.length
      ) {
        if (this.nextScheduleCtxTime > 0 && this.nextScheduleCtxTime - ctx.currentTime > 75) {
          break;
        }
        const idx = this.nextSegmentIndex;
        const buf = await this.getSegmentBuffer(seq, idx, controller.signal);
        if (
          !buf ||
          seq !== this.sessionSeq ||
          schedGen !== this.scheduleGeneration ||
          !this.isPlayingState ||
          controller.signal.aborted
        ) {
          break;
        }

        const offset = firstOffset > 0 ? Math.min(firstOffset, Math.max(0, buf.duration - 0.05)) : 0;
        firstOffset = 0;

        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(preGain);

        const now = ctx.currentTime;
        const when =
          this.nextScheduleCtxTime > now + 0.02 ? this.nextScheduleCtxTime : now + 0.05;

        this.activeNodes.add(src);
        const isLastSeg = idx === playlist.segments.length - 1;
        src.onended = () => {
          this.activeNodes.delete(src);
          try {
            src.disconnect();
          } catch {
            // ignore
          }
          if (
            seq === this.sessionSeq &&
            schedGen === this.scheduleGeneration &&
            this.isPlayingState &&
            !this.endedFired
          ) {
            if (isLastSeg) {
              this.endedFired = true;
              this.isPlayingState = false;
              this.stopTickTimer();
              this.callbacks.onEnded?.();
            } else if (this.nextSegmentIndex < playlist.segments.length) {
              // Drive scheduling from the audio thread so background timer throttling never starves playback
              void this.pumpSchedule(seq, schedGen);
            }
          }
        };

        src.start(when, offset);
        const playedDur = Math.max(0.05, buf.duration - offset);
        this.nextScheduleCtxTime = when + playedDur;
        this.nextSegmentIndex = idx + 1;

        if (!this.hasStartedPlayback) {
          this.anchorCtxTime = when;
          this.anchorSongSec = playlist.segments[idx].startSec + offset;
          this.hasStartedPlayback = true;
          this.callbacks.onPlaying?.();
        }
      }
    } catch (err) {
      if (
        seq === this.sessionSeq &&
        schedGen === this.scheduleGeneration &&
        !controller.signal.aborted
      ) {
        this.callbacks.onError?.(err instanceof Error ? err.message : 'ios-eq-seg-failed');
      }
    } finally {
      this.isPumping = false;
    }
  }
}

export const iosMusicEqPlayer = new IosMusicEqEngine();
