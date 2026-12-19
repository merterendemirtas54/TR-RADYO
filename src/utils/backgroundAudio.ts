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
