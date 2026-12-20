import { getSilentKeepaliveWavUrl } from './iosWebAudioStream';

let sharedKeepaliveEl: HTMLAudioElement | null = null;
let activeWakeLock: WakeLockSentinel | null = null;

export function setPlaybackAudioSession(): void {
  if (typeof navigator === 'undefined') return;
  try {
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (nav.audioSession && nav.audioSession.type !== 'playback') {
      nav.audioSession.type = 'playback';
    }
  } catch {
    // ignore unsupported audioSession
  }
}

export function startSharedKeepaliveAudio(): void {
  if (typeof document === 'undefined') return;
  setPlaybackAudioSession();
  try {
    if (!sharedKeepaliveEl) {
      const el = document.createElement('audio');
      el.setAttribute('playsinline', 'true');
      el.setAttribute('webkit-playsinline', 'true');
      el.preload = 'auto';
      el.loop = true;
      el.volume = 0.01;
      el.className = 'hidden';
      el.setAttribute('aria-hidden', 'true');
      el.src = getSilentKeepaliveWavUrl();
      document.body.appendChild(el);
      sharedKeepaliveEl = el;
    }
    if (sharedKeepaliveEl.paused) {
      sharedKeepaliveEl.muted = false;
      sharedKeepaliveEl.volume = 0.01;
      sharedKeepaliveEl.play().catch(() => {});
    }
  } catch {
    // ignore autoplay restriction errors
  }
}

export function stopSharedKeepaliveAudio(): void {
  if (!sharedKeepaliveEl) return;
  try {
    if (!sharedKeepaliveEl.paused) {
      sharedKeepaliveEl.pause();
    }
  } catch {
    // ignore
  }
}

export function isWakeLockSupported(): boolean {
  return typeof navigator !== 'undefined' && 'wakeLock' in navigator;
}

export async function requestScreenWakeLock(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return false;
  if (activeWakeLock && !activeWakeLock.released) return true;
  try {
    const nav = navigator as Navigator & {
      wakeLock: { request: (type: 'screen') => Promise<WakeLockSentinel> };
    };
    const sentinel = await nav.wakeLock.request('screen');
    activeWakeLock = sentinel;
    sentinel.addEventListener('release', () => {
      if (activeWakeLock === sentinel) activeWakeLock = null;
    });
    return true;
  } catch {
    return false;
  }
}

export async function releaseScreenWakeLock(): Promise<void> {
  if (!activeWakeLock) return;
  try {
    await activeWakeLock.release();
  } catch {
    // ignore
  } finally {
    activeWakeLock = null;
  }
}

export function isAppleTouchDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iP(ad|hone|od)/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

let sharedMusicAudioEl: HTMLAudioElement | null = null;

/**
 * Persistent top-level <audio> element used for full-length Music HLS/MP3 playback.
 * Reusing the exact same DOM element keeps iOS Safari's lock-screen audio session unlocked
 * across async track resolves and automatic track-to-track transitions.
 */
export function getSharedMusicAudioEl(): HTMLAudioElement | null {
  if (typeof document === 'undefined') return null;
  if (!sharedMusicAudioEl) {
    const el = document.createElement('audio');
    el.id = 'trplus-music-native-audio';
    el.setAttribute('playsinline', 'true');
    el.setAttribute('webkit-playsinline', 'true');
    el.preload = 'auto';
    el.className = 'hidden';
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
    sharedMusicAudioEl = el;
  }
  return sharedMusicAudioEl;
}

export function unlockSharedMusicAudio(): void {
  if (typeof document === 'undefined') return;
  setPlaybackAudioSession();
  const el = getSharedMusicAudioEl();
  if (!el) return;
  if (el.paused && !el.getAttribute('data-active-src')) {
    try {
      el.src = getSilentKeepaliveWavUrl();
      el.volume = 0.01;
      el.play().catch(() => {});
    } catch {
      // ignore
    }
  }
}

export function stopSharedMusicAudio(): void {
  if (!sharedMusicAudioEl) return;
  try {
    sharedMusicAudioEl.pause();
    sharedMusicAudioEl.removeAttribute('src');
    sharedMusicAudioEl.removeAttribute('data-active-src');
    sharedMusicAudioEl.load();
  } catch {
    // ignore
  }
}

interface MusicEqGraph {
  ctx: AudioContext;
  filters: BiquadFilterNode[];
  analyser: AnalyserNode;
}

let musicEqGraph: MusicEqGraph | null = null;

function ensureMusicEqGraph(el: HTMLAudioElement): MusicEqGraph | null {
  if (musicEqGraph) return musicEqGraph;
  if (isAppleTouchDevice() || typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    const ctx = new AudioCtx();
    const source = ctx.createMediaElementSource(el);
    const preGain = ctx.createGain();
    preGain.gain.value = 0.88;
    const specs: Array<{ type: BiquadFilterType; freq: number; q?: number }> = [
      { type: 'lowshelf', freq: 100 },
      { type: 'peaking', freq: 300, q: 0.8 },
      { type: 'peaking', freq: 1000, q: 0.8 },
      { type: 'peaking', freq: 3000, q: 0.8 },
      { type: 'highshelf', freq: 7000 },
    ];
    const filters = specs.map((spec) => {
      const f = ctx.createBiquadFilter();
      f.type = spec.type;
      f.frequency.value = spec.freq;
      if (spec.q) f.Q.value = spec.q;
      f.gain.value = 0;
      return f;
    });

    source.connect(preGain);
    let lastNode: AudioNode = preGain;
    for (const f of filters) {
      lastNode.connect(f);
      lastNode = f;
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
      lastNode.connect(limiter);
      limiter.connect(analyser);
      limiter.connect(ctx.destination);
    } catch {
      lastNode.connect(analyser);
      lastNode.connect(ctx.destination);
    }

    musicEqGraph = { ctx, filters, analyser };
    return musicEqGraph;
  } catch {
    return null;
  }
}

export function getMusicAnalyser(): AnalyserNode | null {
  return musicEqGraph ? musicEqGraph.analyser : null;
}

export function setSharedMusicFadeGain(ratio: number): void {
  const clamped = Math.max(0, Math.min(1, ratio));
  if (sharedMusicAudioEl) {
    try {
      sharedMusicAudioEl.volume = clamped;
    } catch {
      // ignore
    }
  }
}

export function applyMusicEqualizer(gains: number[], isActive: boolean): boolean {
  if (isAppleTouchDevice()) return false;
  const el = getSharedMusicAudioEl();
  if (!el) return false;
  // Lazily attach Web Audio graph only when a non-flat EQ curve is requested (or already attached)
  if (!musicEqGraph && !isActive) return false;
  const graph = ensureMusicEqGraph(el);
  if (!graph) return false;
  for (let i = 0; i < graph.filters.length; i++) {
    const scale = i === 0 || i === 4 ? 1.5 : 1.4;
    const raw = isActive ? Number(gains[i] ?? 0) : 0;
    const nextGain = Math.max(-24, Math.min(24, raw * scale));
    try {
      graph.filters[i].gain.setTargetAtTime(nextGain, graph.ctx.currentTime, 0.015);
    } catch {
      graph.filters[i].gain.value = nextGain;
    }
  }
  if (graph.ctx.state !== 'running' && !el.paused) {
    graph.ctx.resume().catch(() => {});
  }
  return true;
}

export function resumeMusicEqualizer(): void {
  if (!musicEqGraph) return;
  if (musicEqGraph.ctx.state !== 'running') {
    musicEqGraph.ctx.resume().catch(() => {});
  }
}

