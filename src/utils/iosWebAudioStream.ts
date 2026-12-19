type StreamCodec = 'mpeg' | 'aac';

export interface IosStreamCallbacks {
  onPlaying?: () => void;
  onBuffering?: () => void;
  onReconnecting?: () => void;
  onUnsupported?: (reason: string) => void;
  onError?: (reason: string) => void;
}

class UnsupportedStreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedStreamError';
  }
}

const WORKLET_PROCESSOR_NAME = 'ios-pcm-ring-processor';

const WORKLET_CODE = `
class IosPcmRingProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.cap = Math.max(16384, Math.floor(sampleRate * 48));
    this.leftBuf = new Float32Array(this.cap);
    this.rightBuf = new Float32Array(this.cap);
    this.readIdx = 0;
    this.writeIdx = 0;
    this.available = 0;
    this.started = false;
    this.initialStartThreshold = Math.floor(sampleRate * 0.85);
    this.startThreshold = this.initialStartThreshold;
    this.rebufferThreshold = Math.floor(sampleRate * 3.5);
    this.targetFillAfterOverflow = Math.floor(sampleRate * 24);
    this.levelTick = 0;

    this.port.onmessage = (e) => {
      const msg = e.data;
      if (!msg) return;
      if (msg.type === 'clear') {
        this.readIdx = 0;
        this.writeIdx = 0;
        this.available = 0;
        this.started = false;
        this.startThreshold = this.initialStartThreshold;
        return;
      }
      if (msg.type === 'push' && msg.left && msg.right) {
        const l = msg.left;
        const r = msg.right;
        const len = l.length;
        if (!len) return;
        if (this.available + len >= this.cap) {
          const drop = Math.max(0, this.available + len - this.targetFillAfterOverflow);
          const actualDrop = Math.min(this.available, drop);
          this.readIdx = (this.readIdx + actualDrop) % this.cap;
          this.available -= actualDrop;
        }
        const toWrite = Math.min(len, this.cap - 1);
        const startOffset = len - toWrite;
        for (let i = 0; i < toWrite; i++) {
          this.leftBuf[this.writeIdx] = l[startOffset + i];
          this.rightBuf[this.writeIdx] = r[startOffset + i];
          this.writeIdx = (this.writeIdx + 1) % this.cap;
        }
        this.available += toWrite;

        if (!this.started && this.available >= this.startThreshold) {
          this.started = true;
          this.startThreshold = this.rebufferThreshold;
          this.port.postMessage({ type: 'status', playing: true, buffering: false });
        }
      }
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const outL = out[0];
    const outR = out[1] || out[0];
    const frames = outL.length;

    if (!this.started) {
      outL.fill(0);
      if (outR !== outL) outR.fill(0);
    } else if (this.available < frames) {
      // Smoothly fade out remaining tail samples to prevent clicks on underrun
      const rem = this.available;
      for (let i = 0; i < rem; i++) {
        const gain = 1 - i / Math.max(1, rem);
        outL[i] = this.leftBuf[this.readIdx] * gain;
        if (outR !== outL) outR[i] = this.rightBuf[this.readIdx] * gain;
        this.readIdx = (this.readIdx + 1) % this.cap;
      }
      for (let i = rem; i < frames; i++) {
        outL[i] = 0;
        if (outR !== outL) outR[i] = 0;
      }
      this.available = 0;
      this.started = false;
      this.port.postMessage({ type: 'status', playing: false, buffering: true });
    } else {
      for (let i = 0; i < frames; i++) {
        outL[i] = this.leftBuf[this.readIdx];
        if (outR !== outL) outR[i] = this.rightBuf[this.readIdx];
        this.readIdx = (this.readIdx + 1) % this.cap;
      }
      this.available -= frames;
    }

    this.levelTick++;
    if (this.levelTick >= 40) {
      this.levelTick = 0;
      this.port.postMessage({ type: 'level', bufferedSeconds: this.available / sampleRate });
    }
    return true;
  }
}
registerProcessor('${WORKLET_PROCESSOR_NAME}', IosPcmRingProcessor);
`;

const workletRegisteredMap = new WeakMap<AudioContext, Promise<boolean>>();

function ensureWorkletRegistered(ctx: AudioContext): Promise<boolean> {
  const existing = workletRegisteredMap.get(ctx);
  if (existing) return existing;

  const promise = (async () => {
    if (!ctx.audioWorklet || typeof ctx.audioWorklet.addModule !== 'function') {
      return false;
    }
    let blobUrl = '';
    try {
      const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
      blobUrl = URL.createObjectURL(blob);
      await ctx.audioWorklet.addModule(blobUrl);
      return true;
    } catch {
      return false;
    } finally {
      if (blobUrl) {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // ignore
        }
      }
    }
  })();

  workletRegisteredMap.set(ctx, promise);
  return promise;
}

let cachedSilentWavUrl: string | null = null;

export function getSilentKeepaliveWavUrl(): string {
  if (cachedSilentWavUrl) return cachedSilentWavUrl;
  const sampleRate = 8000;
  const numSamples = 480000; // 60 seconds of literal zero-amplitude 8-bit PCM to avoid frequent loop seeks on iOS
  const dataSize = numSamples;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true); // 8-bit unsigned
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  const pcm = new Uint8Array(buffer, 44);
  pcm.fill(0x80); // 128 = 0 amplitude in 8-bit unsigned WAV

  const blob = new Blob([buffer], { type: 'audio/wav' });
  cachedSilentWavUrl = URL.createObjectURL(blob);
  return cachedSilentWavUrl;
}

function skipId3Header(bytes: Uint8Array): number {
  if (
    bytes.length >= 10 &&
    bytes[0] === 0x49 && // I
    bytes[1] === 0x44 && // D
    bytes[2] === 0x33 // 3
  ) {
    const size =
      ((bytes[6] & 0x7f) << 21) |
      ((bytes[7] & 0x7f) << 14) |
      ((bytes[8] & 0x7f) << 7) |
      (bytes[9] & 0x7f);
    const hasFooter = (bytes[5] & 0x10) !== 0;
    return 10 + size + (hasFooter ? 10 : 0);
  }
  return 0;
}

function sniffCodecFromBytes(bytes: Uint8Array, contentTypeHint: string): StreamCodec | null {
  const ct = contentTypeHint.toLowerCase();
  if (ct.includes('aac') || ct.includes('aacp')) return 'aac';

  const start = Math.min(bytes.length, skipId3Header(bytes));
  const limit = Math.max(0, bytes.length - 7);
  for (let i = start; i < limit; i++) {
    if (bytes[i] !== 0xff) continue;
    const b1 = bytes[i + 1];
    if ((b1 & 0xf0) !== 0xf0) continue;

    // Layer bits: 00 = ADTS AAC, non-zero = MPEG audio
    const layer = (b1 >> 1) & 0x03;
    if (layer === 0) {
      const frameLen =
        ((bytes[i + 3] & 0x03) << 11) |
        (bytes[i + 4] << 3) |
        ((bytes[i + 5] >> 5) & 0x07);
      if (frameLen >= 7) {
        if (i + frameLen + 1 < bytes.length) {
          if (bytes[i + frameLen] === 0xff && (bytes[i + frameLen + 1] & 0xf6) === 0xf0) {
            return 'aac';
          }
        } else if (bytes.length > 256) {
          return 'aac';
        }
      }
    } else if ((b1 & 0xe0) === 0xe0) {
      return 'mpeg';
    }
  }

  if (ct.includes('mpeg') || ct.includes('mp3')) return 'mpeg';
  if (start > 0 && bytes.length >= start) return 'mpeg';
  return null;
}

function demuxMpegTsAudio(tsBytes: Uint8Array): Uint8Array {
  let startOffset = 0;
  while (startOffset + 188 < tsBytes.length) {
    if (tsBytes[startOffset] === 0x47 && tsBytes[startOffset + 188] === 0x47) {
      break;
    }
    startOffset++;
  }
  if (tsBytes[startOffset] !== 0x47) return tsBytes;

  const chunks: Uint8Array[] = [];
  let totalLen = 0;
  let audioPid = -1;

  for (let i = startOffset; i + 188 <= tsBytes.length; i += 188) {
    if (tsBytes[i] !== 0x47) continue;
    const pid = ((tsBytes[i + 1] & 0x1f) << 8) | tsBytes[i + 2];
    if (pid === 0 || pid === 0x1fff) continue;

    const afc = (tsBytes[i + 3] >> 4) & 0x03;
    if (afc === 0 || afc === 2) continue;

    let pos = i + 4;
    if (afc === 3) {
      const adaptLen = tsBytes[pos];
      pos += 1 + adaptLen;
      if (pos >= i + 188) continue;
    }

    const pusi = (tsBytes[i + 1] & 0x40) !== 0;
    if (pusi) {
      if (
        pos + 9 <= i + 188 &&
        tsBytes[pos] === 0x00 &&
        tsBytes[pos + 1] === 0x00 &&
        tsBytes[pos + 2] === 0x01
      ) {
        const streamId = tsBytes[pos + 3];
        if (streamId >= 0xc0 && streamId <= 0xdf) {
          audioPid = pid;
          const pesHeaderDataLen = tsBytes[pos + 8] || 0;
          pos += 9 + pesHeaderDataLen;
          if (pos < i + 188) {
            const slice = tsBytes.subarray(pos, i + 188);
            chunks.push(slice);
            totalLen += slice.length;
          }
        }
      }
    } else if (pid === audioPid && pos < i + 188) {
      const slice = tsBytes.subarray(pos, i + 188);
      chunks.push(slice);
      totalLen += slice.length;
    }
  }

  if (totalLen === 0) return new Uint8Array(0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

class FallbackRingBuffer {
  private sampleRate: number;
  private cap: number;
  private leftBuf: Float32Array;
  private rightBuf: Float32Array;
  private readIdx = 0;
  private writeIdx = 0;
  private available = 0;
  private started = false;
  private initialStartThreshold: number;
  private startThreshold: number;
  private rebufferThreshold: number;
  private targetFillAfterOverflow: number;
  private onStatus?: (playing: boolean, buffering: boolean) => void;

  constructor(sampleRate: number, onStatus?: (playing: boolean, buffering: boolean) => void) {
    this.sampleRate = Math.max(8000, sampleRate || 48000);
    this.cap = Math.max(16384, Math.floor(this.sampleRate * 48));
    this.leftBuf = new Float32Array(this.cap);
    this.rightBuf = new Float32Array(this.cap);
    this.initialStartThreshold = Math.floor(this.sampleRate * 0.85);
    this.startThreshold = this.initialStartThreshold;
    this.rebufferThreshold = Math.floor(this.sampleRate * 3.5);
    this.targetFillAfterOverflow = Math.floor(this.sampleRate * 24);
    this.onStatus = onStatus;
  }

  get bufferedSeconds(): number {
    return this.available / this.sampleRate;
  }

  clear() {
    this.readIdx = 0;
    this.writeIdx = 0;
    this.available = 0;
    this.started = false;
    this.startThreshold = this.initialStartThreshold;
  }

  push(l: Float32Array, r: Float32Array) {
    const len = l.length;
    if (!len) return;
    if (this.available + len >= this.cap) {
      const drop = Math.max(0, this.available + len - this.targetFillAfterOverflow);
      const actualDrop = Math.min(this.available, drop);
      this.readIdx = (this.readIdx + actualDrop) % this.cap;
      this.available -= actualDrop;
    }
    const toWrite = Math.min(len, this.cap - 1);
    const startOffset = len - toWrite;
    for (let i = 0; i < toWrite; i++) {
      this.leftBuf[this.writeIdx] = l[startOffset + i];
      this.rightBuf[this.writeIdx] = r[startOffset + i];
      this.writeIdx = (this.writeIdx + 1) % this.cap;
    }
    this.available += toWrite;

    if (!this.started && this.available >= this.startThreshold) {
      this.started = true;
      this.startThreshold = this.rebufferThreshold;
      this.onStatus?.(true, false);
    }
  }

  pull(outL: Float32Array, outR: Float32Array) {
    const frames = outL.length;
    if (!this.started) {
      outL.fill(0);
      outR.fill(0);
      return;
    }
    if (this.available < frames) {
      const rem = this.available;
      for (let i = 0; i < rem; i++) {
        const gain = 1 - i / Math.max(1, rem);
        outL[i] = this.leftBuf[this.readIdx] * gain;
        outR[i] = this.rightBuf[this.readIdx] * gain;
        this.readIdx = (this.readIdx + 1) % this.cap;
      }
      for (let i = rem; i < frames; i++) {
        outL[i] = 0;
        outR[i] = 0;
      }
      this.available = 0;
      this.started = false;
      this.onStatus?.(false, true);
      return;
    }
    for (let i = 0; i < frames; i++) {
      outL[i] = this.leftBuf[this.readIdx];
      outR[i] = this.rightBuf[this.readIdx];
      this.readIdx = (this.readIdx + 1) % this.cap;
    }
    this.available -= frames;
  }
}

export class IosWebAudioStreamPlayer {
  private ctx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private fallbackRing: FallbackRingBuffer | null = null;
  private abortController: AbortController | null = null;
  private sessionSeq = 0;
  private bufferedSeconds = 0;
  private activeCallbacks: IosStreamCallbacks = {};
  private hasReportedPlaying = false;
  private isPlayingState = false;
  private awaitingPlayingAck = false;
  private resamplerInRate = 0;
  private resamplerPos = 0;
  private hasPrevSample = false;
  private prevSampleL = 0;
  private prevSampleR = 0;
  private outputReadyPromise: Promise<void> | null = null;
  private decodersWarmed = false;

  public get isActive(): boolean {
    return this.abortController !== null;
  }

  public get isPlaying(): boolean {
    return this.isPlayingState;
  }

  public async attachOutput(ctx: AudioContext, destinationNode: AudioNode): Promise<void> {
    if (this.ctx === ctx && (this.workletNode || this.scriptNode)) {
      return;
    }
    this.detachOutput();
    this.ctx = ctx;

    const workletReady = await ensureWorkletRegistered(ctx);
    if (this.ctx !== ctx) return;

    if (workletReady && typeof AudioWorkletNode !== 'undefined') {
      try {
        const node = new AudioWorkletNode(ctx, WORKLET_PROCESSOR_NAME, {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        node.port.onmessage = (e) => {
          const msg = e.data;
          if (!msg) return;
          if (msg.type === 'level') {
            this.bufferedSeconds = Number(msg.bufferedSeconds || 0);
          } else if (msg.type === 'status') {
            this.handleRingStatus(Boolean(msg.playing), Boolean(msg.buffering));
          }
        };
        node.connect(destinationNode);
        this.workletNode = node;
        return;
      } catch {
        // fall through to ScriptProcessorNode fallback
      }
    }

    const ring = new FallbackRingBuffer(ctx.sampleRate, (playing, buffering) => {
      this.handleRingStatus(playing, buffering);
    });
    const sp = ctx.createScriptProcessor(4096, 0, 2);
    sp.onaudioprocess = (ev) => {
      const outL = ev.outputBuffer.getChannelData(0);
      const outR =
        ev.outputBuffer.numberOfChannels > 1 ? ev.outputBuffer.getChannelData(1) : outL;
      ring.pull(outL, outR);
      this.bufferedSeconds = ring.bufferedSeconds;
    };
    sp.connect(destinationNode);
    this.fallbackRing = ring;
    this.scriptNode = sp;
  }

  public detachOutput(): void {
    if (this.workletNode) {
      try {
        this.workletNode.port.postMessage({ type: 'clear' });
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }
    if (this.scriptNode) {
      try {
        this.scriptNode.onaudioprocess = null;
        this.scriptNode.disconnect();
      } catch {
        // ignore
      }
      this.scriptNode = null;
    }
    this.fallbackRing?.clear();
    this.fallbackRing = null;
    this.ctx = null;
    this.bufferedSeconds = 0;
  }

  private handleRingStatus(playing: boolean, buffering: boolean) {
    if (!this.abortController) return;
    if (playing) {
      this.isPlayingState = true;
      this.hasReportedPlaying = true;
      this.awaitingPlayingAck = false;
      this.activeCallbacks.onPlaying?.();
    } else if (buffering && this.hasReportedPlaying) {
      this.isPlayingState = false;
      this.activeCallbacks.onBuffering?.();
    }
  }

  private resetResampler() {
    this.resamplerInRate = 0;
    this.resamplerPos = 0;
    this.hasPrevSample = false;
    this.prevSampleL = 0;
    this.prevSampleR = 0;
  }

  private clearRing() {
    this.bufferedSeconds = 0;
    this.resetResampler();
    if (this.workletNode) {
      try {
        this.workletNode.port.postMessage({ type: 'clear' });
      } catch {
        // ignore
      }
    }
    this.fallbackRing?.clear();
  }

  private pushPcm(channelData: Float32Array[], sampleRate: number) {
    const ctx = this.ctx;
    if (!ctx || !channelData || channelData.length === 0) return;
    const rawL = channelData[0];
    if (!rawL || rawL.length === 0) return;
    const rawR = channelData.length > 1 && channelData[1]?.length ? channelData[1] : rawL;

    let outL: Float32Array;
    let outR: Float32Array;
    const targetRate = ctx.sampleRate || 48000;

    if (!sampleRate || sampleRate === targetRate) {
      this.resetResampler();
      outL = new Float32Array(rawL);
      outR = new Float32Array(rawR);
    } else {
      if (this.resamplerInRate !== sampleRate) {
        this.resamplerInRate = sampleRate;
        this.resamplerPos = 0;
        this.hasPrevSample = false;
        this.prevSampleL = 0;
        this.prevSampleR = 0;
      }

      const ratio = sampleRate / targetRate;
      const inLen = rawL.length;
      let pos = this.hasPrevSample ? this.resamplerPos : 0;
      const maxOut = Math.max(1, Math.ceil((inLen + 1) / ratio) + 2);
      const tmpL = new Float32Array(maxOut);
      const tmpR = new Float32Array(maxOut);
      let outCount = 0;

      if (this.hasPrevSample) {
        while (pos < 0 && outCount < maxOut) {
          const frac = pos + 1;
          tmpL[outCount] = this.prevSampleL + (rawL[0] - this.prevSampleL) * frac;
          tmpR[outCount] = this.prevSampleR + (rawR[0] - this.prevSampleR) * frac;
          outCount++;
          pos += ratio;
        }
      }

      while (pos < inLen - 1 && outCount < maxOut) {
        const idx0 = Math.floor(pos);
        const frac = pos - idx0;
        const s0L = rawL[idx0];
        const s1L = rawL[idx0 + 1];
        const s0R = rawR[idx0];
        const s1R = rawR[idx0 + 1];
        tmpL[outCount] = s0L + (s1L - s0L) * frac;
        tmpR[outCount] = s0R + (s1R - s0R) * frac;
        outCount++;
        pos += ratio;
      }

      this.hasPrevSample = true;
      this.prevSampleL = rawL[inLen - 1];
      this.prevSampleR = rawR[inLen - 1];
      this.resamplerPos = pos - inLen;

      if (outCount === 0) return;
      outL = tmpL.subarray(0, outCount);
      outR = tmpR.subarray(0, outCount);
    }

    if (this.workletNode) {
      try {
        const copyL = outL.length === outL.buffer.byteLength / 4 ? outL : new Float32Array(outL);
        const copyR = outR.length === outR.buffer.byteLength / 4 ? outR : new Float32Array(outR);
        this.workletNode.port.postMessage(
          { type: 'push', left: copyL, right: copyR },
          [copyL.buffer, copyR.buffer]
        );
      } catch {
        // ignore
      }
    } else if (this.fallbackRing) {
      this.fallbackRing.push(outL, outR);
    }

    if (this.awaitingPlayingAck && this.isPlayingState && this.abortController) {
      this.awaitingPlayingAck = false;
      this.activeCallbacks.onPlaying?.();
    }
  }

  public stop(): void {
    this.sessionSeq++;
    this.isPlayingState = false;
    this.hasReportedPlaying = false;
    this.awaitingPlayingAck = false;
    if (this.abortController) {
      try {
        this.abortController.abort();
      } catch {
        // ignore
      }
      this.abortController = null;
    }
    this.activeCallbacks = {};
    this.clearRing();
  }

  public start(
    url: string,
    isHls: boolean,
    ctx: AudioContext,
    destinationNode: AudioNode,
    callbacks: IosStreamCallbacks
  ): void {
    this.stop();
    const seq = this.sessionSeq;
    const controller = new AbortController();
    this.abortController = controller;
    this.activeCallbacks = callbacks;
    this.hasReportedPlaying = false;
    this.isPlayingState = false;
    this.awaitingPlayingAck = true;

    void this.runSession(seq, controller, url, isHls, ctx, destinationNode, callbacks);
  }

  public warmDecoders(): void {
    if (this.decodersWarmed) return;
    this.decodersWarmed = true;
    void import('@wasm-audio-decoders/aac').catch(() => {});
    void import('mpg123-decoder').catch(() => {});
  }

  private async runSession(
    seq: number,
    controller: AbortController,
    url: string,
    isHls: boolean,
    ctx: AudioContext,
    destinationNode: AudioNode,
    callbacks: IosStreamCallbacks
  ): Promise<void> {
    try {
      this.warmDecoders();
      if (ctx.state !== 'running') {
        void ctx.resume().catch(() => {});
      }
      const outputPromise = this.attachOutput(ctx, destinationNode).then(() => {
        if (this.sessionSeq === seq && !controller.signal.aborted) {
          this.clearRing();
        }
      });
      this.outputReadyPromise = outputPromise;

      if (isHls) {
        await this.pumpHlsWithRetries(seq, controller, url, callbacks);
      } else {
        await this.pumpProgressiveWithRetries(seq, controller, url, callbacks);
      }
    } catch (err) {
      if (this.sessionSeq !== seq || controller.signal.aborted) return;
      if (err instanceof UnsupportedStreamError) {
        callbacks.onUnsupported?.(err.message);
      } else {
        callbacks.onError?.(err instanceof Error ? err.message : 'Stream failed');
      }
    }
  }

  private async createDecoder(codec: StreamCodec) {
    if (codec === 'aac') {
      const { AACDecoder } = await import('@wasm-audio-decoders/aac');
      const dec = new AACDecoder();
      await dec.ready;
      return {
        codec: 'aac' as const,
        decode: async (bytes: Uint8Array) => dec.decode(bytes),
        free: () => {
          try {
            dec.free();
          } catch {
            // ignore
          }
        },
      };
    }

    const { MPEGDecoder } = await import('mpg123-decoder');
    const dec = new MPEGDecoder({ enableGapless: false });
    await dec.ready;
    return {
      codec: 'mpeg' as const,
      decode: async (bytes: Uint8Array) => dec.decode(bytes),
      free: () => {
        try {
          dec.free();
        } catch {
          // ignore
        }
      },
    };
  }

  private async fetchWithTimeout(
    url: string,
    parentSignal: AbortSignal,
    timeoutMs = 7000
  ): Promise<Response> {
    const reqController = new AbortController();
    const onParentAbort = () => reqController.abort();
    if (parentSignal.aborted) {
      reqController.abort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
    const timer = window.setTimeout(() => reqController.abort(), timeoutMs);
    try {
      return await fetch(url, { signal: reqController.signal, cache: 'no-store' });
    } finally {
      window.clearTimeout(timer);
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  }

  private async readWithStallTimeout(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    timeoutMs = 7500
  ): Promise<{ value?: Uint8Array; done: boolean }> {
    let timer: number | undefined;
    try {
      return await Promise.race([
        reader.read(),
        new Promise<{ value?: Uint8Array; done: boolean }>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error('stream-read-stall')), timeoutMs);
        }),
      ]);
    } finally {
      if (timer !== undefined) window.clearTimeout(timer);
    }
  }

  private async waitBackpressure(seq: number, signal: AbortSignal, maxBuffered = 5.0) {
    while (this.sessionSeq === seq && !signal.aborted && this.bufferedSeconds > maxBuffered) {
      await new Promise((r) => setTimeout(r, 80));
    }
  }

  private async pumpProgressiveWithRetries(
    seq: number,
    controller: AbortController,
    baseUrl: string,
    callbacks: IosStreamCallbacks
  ): Promise<void> {
    let retries = 0;
    const maxRetries = 6;

    while (this.sessionSeq === seq && !controller.signal.aborted) {
      const attemptUrl =
        retries > 0 && baseUrl.startsWith('/api/stream?')
          ? `${baseUrl}&_r=${Date.now()}`
          : baseUrl;

      let playedSamples = 0;
      try {
        playedSamples = await this.pumpProgressiveOnce(seq, controller.signal, attemptUrl);
        if (this.sessionSeq !== seq || controller.signal.aborted) return;
        retries = playedSamples > 44100 * 12 ? 1 : retries + 1;
      } catch (err) {
        if (this.sessionSeq !== seq || controller.signal.aborted) return;
        if (err instanceof UnsupportedStreamError) throw err;
        retries += 1;
      }

      if (retries > maxRetries) {
        throw new Error('Stream connection lost');
      }

      this.awaitingPlayingAck = true;
      callbacks.onReconnecting?.();
      const delayMs = retries === 1 ? 200 : Math.min(2000, retries * 450);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }

  private async pumpProgressiveOnce(
    seq: number,
    signal: AbortSignal,
    url: string
  ): Promise<number> {
    const res = await this.fetchWithTimeout(url, signal, 6500);
    if (!res.ok || !res.body) {
      if (res.status >= 400 && res.status < 600) {
        throw new UnsupportedStreamError(`HTTP ${res.status}`);
      }
      throw new Error(`HTTP ${res.status}`);
    }

    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html') || ct.includes('ogg') || ct.includes('flac')) {
      throw new UnsupportedStreamError(`Unsupported Content-Type: ${ct}`);
    }

    const reader = res.body.getReader();
    let decoder: Awaited<ReturnType<IosWebAudioStreamPlayer['createDecoder']>> | null = null;
    let probeChunks: Uint8Array[] = [];
    let probeLen = 0;
    let batchChunks: Uint8Array[] = [];
    let batchLen = 0;
    let bytesSeen = 0;
    let totalSamples = 0;

    const flushBatch = async () => {
      if (!decoder || batchLen === 0) return;
      let payload: Uint8Array;
      if (batchChunks.length === 1) {
        payload = batchChunks[0];
      } else {
        payload = new Uint8Array(batchLen);
        let offset = 0;
        for (const c of batchChunks) {
          payload.set(c, offset);
          offset += c.length;
        }
      }
      batchChunks = [];
      batchLen = 0;

      const decoded = await decoder.decode(payload);
      if (this.sessionSeq !== seq || signal.aborted) return;

      if (decoded.samplesDecoded > 0) {
        if (this.outputReadyPromise) {
          await this.outputReadyPromise;
          this.outputReadyPromise = null;
          if (this.sessionSeq !== seq || signal.aborted) return;
        }
        totalSamples += decoded.samplesDecoded;
        this.pushPcm(decoded.channelData, decoded.sampleRate);
        await this.waitBackpressure(seq, signal, 20.0);
      } else if (totalSamples === 0 && bytesSeen > 65536) {
        throw new UnsupportedStreamError('No decodable frames found');
      }
    };

    try {
      while (this.sessionSeq === seq && !signal.aborted) {
        const { value, done } = await this.readWithStallTimeout(reader, 16000);
        if (done) {
          await flushBatch();
          break;
        }
        if (!value || value.length === 0) continue;

        bytesSeen += value.length;

        if (!decoder) {
          probeChunks.push(value);
          probeLen += value.length;

          const combined = new Uint8Array(probeLen);
          let off = 0;
          for (const c of probeChunks) {
            combined.set(c, off);
            off += c.length;
          }

          const detected = sniffCodecFromBytes(combined, ct);
          if (!detected && probeLen < 768) {
            continue;
          }

          const chosenCodec: StreamCodec = detected || (ct.includes('aac') ? 'aac' : 'mpeg');
          decoder = await this.createDecoder(chosenCodec);
          if (this.sessionSeq !== seq || signal.aborted) break;

          const decoded = await decoder.decode(combined);
          probeChunks = [];
          probeLen = 0;

          if (decoded.samplesDecoded > 0) {
            if (this.outputReadyPromise) {
              await this.outputReadyPromise;
              this.outputReadyPromise = null;
              if (this.sessionSeq !== seq || signal.aborted) break;
            }
            totalSamples += decoded.samplesDecoded;
            this.pushPcm(decoded.channelData, decoded.sampleRate);
          }
          continue;
        }

        batchChunks.push(value);
        batchLen += value.length;

        // Zero-delay per-packet decode until buffered >2.5s, then coalesce small TCP packets to ~4 KB
        const minBatchBytes = this.hasReportedPlaying && this.bufferedSeconds >= 2.5 ? 4096 : 1;
        if (batchLen >= minBatchBytes) {
          await flushBatch();
        }
      }
      return totalSamples;
    } finally {
      try {
        reader.cancel().catch(() => {});
      } catch {
        // ignore
      }
      decoder?.free();
    }
  }

  private async pumpHlsWithRetries(
    seq: number,
    controller: AbortController,
    playlistUrl: string,
    callbacks: IosStreamCallbacks
  ): Promise<void> {
    let retries = 0;
    const maxRetries = 6;
    const seenSegments = new Set<string>();
    const seenOrder: string[] = [];

    while (this.sessionSeq === seq && !controller.signal.aborted) {
      try {
        const playedSamples = await this.pumpHlsOnce(
          seq,
          controller.signal,
          playlistUrl,
          seenSegments,
          seenOrder
        );
        if (this.sessionSeq !== seq || controller.signal.aborted) return;
        retries = playedSamples > 44100 * 12 ? 1 : retries + 1;
      } catch (err) {
        if (this.sessionSeq !== seq || controller.signal.aborted) return;
        if (err instanceof UnsupportedStreamError) throw err;
        retries += 1;
      }

      if (retries > maxRetries) {
        throw new Error('HLS stream lost');
      }

      this.awaitingPlayingAck = true;
      callbacks.onReconnecting?.();
      await new Promise((r) => setTimeout(r, Math.min(2000, retries * 450)));
    }
  }

  private resolvePlaylistUri(line: string, basePlaylistUrl: string): string {
    const trimmed = line.trim();
    if (trimmed.startsWith('/api/hls?') || /^https?:\/\//i.test(trimmed)) {
      return trimmed;
    }
    try {
      return new URL(trimmed, new URL(basePlaylistUrl, window.location.href)).toString();
    } catch {
      return trimmed;
    }
  }

  private async pumpHlsOnce(
    seq: number,
    signal: AbortSignal,
    initialUrl: string,
    seenSegments: Set<string>,
    seenOrder: string[]
  ): Promise<number> {
    let mediaPlaylistUrl = initialUrl;

    // Resolve master playlist if needed
    const firstRes = await this.fetchWithTimeout(mediaPlaylistUrl, signal, 6500);
    if (!firstRes.ok) throw new UnsupportedStreamError(`HLS HTTP ${firstRes.status}`);
    let playlistText = await firstRes.text();

    if (playlistText.includes('#EXT-X-STREAM-INF')) {
      const lines = playlistText.split(/\r?\n/);
      let picked: string | null = null;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
          for (let j = i + 1; j < lines.length; j++) {
            const candidate = lines[j].trim();
            if (candidate && !candidate.startsWith('#')) {
              picked = this.resolvePlaylistUri(candidate, mediaPlaylistUrl);
              break;
            }
          }
          if (picked) break;
        }
      }
      if (!picked) throw new UnsupportedStreamError('No HLS variant found');
      mediaPlaylistUrl = picked;
      const variantRes = await this.fetchWithTimeout(mediaPlaylistUrl, signal, 6500);
      if (!variantRes.ok) throw new UnsupportedStreamError(`HLS variant HTTP ${variantRes.status}`);
      playlistText = await variantRes.text();
    }

    let decoder: Awaited<ReturnType<IosWebAudioStreamPlayer['createDecoder']>> | null = null;
    let firstPoll = true;
    let totalSamples = 0;

    try {
      while (this.sessionSeq === seq && !signal.aborted) {
        if (!firstPoll) {
          let polledText: string | null = null;
          let lastPollStatus = 0;
          for (let pollAttempt = 0; pollAttempt < 3; pollAttempt++) {
            if (this.sessionSeq !== seq || signal.aborted) return totalSamples;
            try {
              const pollRes = await this.fetchWithTimeout(mediaPlaylistUrl, signal, 6500);
              if (pollRes.ok) {
                polledText = await pollRes.text();
                break;
              }
              lastPollStatus = pollRes.status;
            } catch {
              if (this.sessionSeq !== seq || signal.aborted) return totalSamples;
            }
            if (pollAttempt < 2) {
              await new Promise((r) => setTimeout(r, 400 * (pollAttempt + 1)));
            }
          }
          if (polledText === null) {
            throw new Error(`HLS poll HTTP ${lastPollStatus || 'network'}`);
          }
          playlistText = polledText;
        }

        if (
          /#EXT-X-KEY:(?!.*METHOD=NONE)/i.test(playlistText) ||
          /#EXT-X-MAP:/i.test(playlistText)
        ) {
          throw new UnsupportedStreamError('Encrypted or fMP4 HLS stream');
        }

        const targetDurMatch = playlistText.match(/#EXT-X-TARGETDURATION:(\d+)/i);
        const targetDurSec = targetDurMatch ? Math.max(1, Number(targetDurMatch[1])) : 3;

        const segments: string[] = [];
        for (const rawLine of playlistText.split(/\r?\n/)) {
          const line = rawLine.trim();
          if (!line || line.startsWith('#')) continue;
          segments.push(this.resolvePlaylistUri(line, mediaPlaylistUrl));
        }

        const maxSeenCap = Math.max(24, segments.length * 3);
        const rememberSeen = (url: string) => {
          if (seenSegments.has(url)) return;
          seenSegments.add(url);
          seenOrder.push(url);
          while (seenOrder.length > maxSeenCap) {
            const oldest = seenOrder.shift();
            if (oldest) seenSegments.delete(oldest);
          }
        };

        let toFetch: string[];
        let isInitialStartupBatch = false;
        if (firstPoll) {
          firstPoll = false;
          if (seenSegments.size === 0) {
            isInitialStartupBatch = true;
            const keepCount = Math.min(segments.length, 2);
            const startIdx = Math.max(0, segments.length - keepCount);
            for (let i = 0; i < startIdx; i++) {
              rememberSeen(segments[i]);
            }
            toFetch = segments.slice(startIdx);
          } else {
            toFetch = segments.filter((u) => !seenSegments.has(u));
          }
        } else {
          toFetch = segments.filter((u) => !seenSegments.has(u));
        }

        const fetchSegmentWithRetry = async (segUrl: string) => {
          let segRes: Response | null = null;
          let permanentGone = false;
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              const r = await this.fetchWithTimeout(segUrl, signal, 8500);
              if (r.ok) {
                segRes = r;
                break;
              }
              if (r.status === 404 || r.status === 410) {
                permanentGone = true;
                break;
              }
            } catch {
              if (signal.aborted || this.sessionSeq !== seq) break;
            }
            if (attempt < 2) {
              await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
            }
          }
          return { segRes, permanentGone };
        };

        // Pre-fire initial 2 segments in parallel so seg[0] plays immediately while seg[1] already buffers
        const preflightPromises =
          isInitialStartupBatch && toFetch.length > 1
            ? toFetch.map((segUrl) => fetchSegmentWithRetry(segUrl))
            : null;

        for (let idx = 0; idx < toFetch.length; idx++) {
          const segUrl = toFetch[idx];
          if (this.sessionSeq !== seq || signal.aborted) break;

          if (!preflightPromises) {
            await this.waitBackpressure(seq, signal, 20.0);
            if (this.sessionSeq !== seq || signal.aborted) break;
          }

          const { segRes, permanentGone } = preflightPromises
            ? await preflightPromises[idx]
            : await fetchSegmentWithRetry(segUrl);

          if (segRes || permanentGone) {
            rememberSeen(segUrl);
          } else {
            continue;
          }

          if (!segRes) continue;
          const rawBytes = new Uint8Array(await segRes.arrayBuffer());
          if (rawBytes.length === 0) continue;

          const isTs =
            rawBytes[0] === 0x47 && (rawBytes.length < 189 || rawBytes[188] === 0x47);
          const audioBytes = isTs ? demuxMpegTsAudio(rawBytes) : rawBytes;
          if (audioBytes.length === 0) continue;

          if (!decoder) {
            const detected = sniffCodecFromBytes(audioBytes, segRes.headers.get('content-type') || '');
            decoder = await this.createDecoder(detected || 'aac');
            if (this.sessionSeq !== seq || signal.aborted) break;
          }

          const decoded = await decoder.decode(audioBytes);
          if (decoded.samplesDecoded > 0) {
            if (this.outputReadyPromise) {
              await this.outputReadyPromise;
              this.outputReadyPromise = null;
              if (this.sessionSeq !== seq || signal.aborted) break;
            }
            totalSamples += decoded.samplesDecoded;
            this.pushPcm(decoded.channelData, decoded.sampleRate);
          }
        }

        if (playlistText.includes('#EXT-X-ENDLIST')) break;

        const lowBuffer = this.bufferedSeconds < 5.0;
        const waitMs = lowBuffer
          ? Math.min(750, Math.max(350, targetDurSec * 150))
          : toFetch.length === 0
            ? Math.min(1000, Math.max(450, targetDurSec * 200))
            : Math.max(500, Math.min(1800, targetDurSec * 300));
        await new Promise((r) => setTimeout(r, waitMs));
      }
      return totalSamples;
    } finally {
      decoder?.free();
    }
  }
}
