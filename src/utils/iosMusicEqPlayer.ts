import { setPlaybackAudioSession, startSharedKeepaliveAudio } from './backgroundAudio';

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

/**
 * Clears tfdt.baseMediaDecodeTime inside moof->traf boxes (in place on a copied buffer)
 * so WebKit/CoreMedia decodeAudioData treats any standalone init+m4s segment as starting at 0s
 * instead of rejecting it or inserting minutes of leading silence.
 */
function resetFmp4Tfdt(bytes: Uint8Array): void {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const walk = (start: number, end: number) => {
    let off = start;
    while (off + 8 <= end) {
      let sz = dv.getUint32(off);
      const t0 = bytes[off + 4];
      const t1 = bytes[off + 5];
      const t2 = bytes[off + 6];
      const t3 = bytes[off + 7];
      let header = 8;
      if (sz === 1 && off + 16 <= end) {
        const hi = dv.getUint32(off + 8);
        const lo = dv.getUint32(off + 12);
        sz = hi * 4294967296 + lo;
        header = 16;
      } else if (sz === 0) {
        sz = end - off;
      }
      if (sz < header || off + sz > end) break;
      const boxEnd = off + sz;
      const isMoof = t0 === 0x6d && t1 === 0x6f && t2 === 0x6f && t3 === 0x66;
      const isTraf = t0 === 0x74 && t1 === 0x72 && t2 === 0x61 && t3 === 0x66;
      const isTfdt = t0 === 0x74 && t1 === 0x66 && t2 === 0x64 && t3 === 0x74;
      if (isMoof || isTraf) {
        walk(off + header, boxEnd);
      } else if (isTfdt) {
        const ver = bytes[off + header];
        if (ver === 1 && off + header + 12 <= boxEnd) {
          dv.setUint32(off + header + 4, 0);
          dv.setUint32(off + header + 8, 0);
        } else if (ver === 0 && off + header + 8 <= boxEnd) {
          dv.setUint32(off + header + 4, 0);
        }
      }
      off = boxEnd;
    }
  };
  walk(0, bytes.byteLength);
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
  private filters: BiquadFilterNode[] = [];
  private activeNodes = new Set<AudioBufferSourceNode>();

  private sessionSeq = 0;
  private abortController: AbortController | null = null;
  private playlist: ParsedVodPlaylist | null = null;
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
        try {
          const limiter = ctx.createDynamicsCompressor();
          limiter.threshold.value = -2;
          limiter.knee.value = 6;
          limiter.ratio.value = 12;
          limiter.attack.value = 0.002;
          limiter.release.value = 0.08;
          last.connect(limiter);
          limiter.connect(masterGain);
        } catch {
          last.connect(masterGain);
        }
        masterGain.connect(ctx.destination);

        this.ctx = ctx;
        this.preGain = preGain;
        this.filters = filters;
        this.masterGain = masterGain;
        this.applyGainsToNodes();
      } catch {
        return null;
      }
    }
    return this.ctx;
  }

  public unlockFromGesture(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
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

  public setMuted(muted: boolean): void {
    this.isMutedState = muted;
    if (this.masterGain && this.ctx) {
      try {
        this.masterGain.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.01);
      } catch {
        this.masterGain.gain.value = muted ? 0 : 1;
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
          this.nextScheduleCtxTime - ctx.currentTime < 18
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
    this.knownDuration = options.knownDuration && options.knownDuration > 0 ? options.knownDuration : 0;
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
        const res = await fetch(url, { signal, cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = await res.arrayBuffer();
        if (seq !== this.sessionSeq || signal.aborted) return;
        const decoded = await this.decodeBuffer(ctx, buf);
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
      const res = await fetch(playlistUrl, { signal, cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      let text = await res.text();
      if (seq !== this.sessionSeq || signal.aborted) return;

      // Resolve master playlist if present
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
        const vRes = await fetch(playlistUrl, { signal, cache: 'no-store' });
        if (!vRes.ok) throw new Error(`HTTP ${vRes.status}`);
        text = await vRes.text();
        if (seq !== this.sessionSeq || signal.aborted) return;
      }

      const parsed = parseVodHlsPlaylist(text, playlistUrl);
      if (parsed.segments.length === 0) throw new Error('empty-playlist');
      this.playlist = parsed;
      this.knownDuration = parsed.totalDuration;

      if (parsed.initUrl) {
        const initRes = await fetch(parsed.initUrl, { signal, cache: 'no-store' });
        if (!initRes.ok) throw new Error(`init HTTP ${initRes.status}`);
        this.initBytes = new Uint8Array(await initRes.arrayBuffer());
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

  private decodeBuffer(ctx: AudioContext, raw: ArrayBuffer): Promise<AudioBuffer> {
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

    const res = await fetch(seg.url, { signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`seg HTTP ${res.status}`);
    const segBytes = new Uint8Array(await res.arrayBuffer());
    if (seq !== this.sessionSeq || signal.aborted) return null;

    let payload: ArrayBuffer;
    if (this.initBytes && this.initBytes.byteLength > 0) {
      const merged = new Uint8Array(this.initBytes.byteLength + segBytes.byteLength);
      merged.set(this.initBytes, 0);
      merged.set(segBytes, this.initBytes.byteLength);
      resetFmp4Tfdt(merged);
      payload = merged.buffer;
    } else {
      const copy = new Uint8Array(segBytes.byteLength);
      copy.set(segBytes, 0);
      resetFmp4Tfdt(copy);
      payload = copy.buffer;
    }

    const decoded = await this.decodeBuffer(this.ctx, payload);
    if (seq !== this.sessionSeq || signal.aborted) return null;

    if (this.decodedCache.size >= 4) {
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
        if (this.nextScheduleCtxTime > 0 && this.nextScheduleCtxTime - ctx.currentTime > 20) {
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
            isLastSeg &&
            seq === this.sessionSeq &&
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
