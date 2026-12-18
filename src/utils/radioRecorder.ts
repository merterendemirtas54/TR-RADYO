import type { RadioRecording } from '../types/radio';

const DB_NAME = 'radyo_recordings_db';
const STORE_NAME = 'recordings';

function openRecordingsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB error'));
  });
}

export async function saveRecordingToDb(rec: RadioRecording): Promise<void> {
  const db = await openRecordingsDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(rec);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Save failed'));
    };
  });
}

export async function loadRecordingsFromDb(): Promise<RadioRecording[]> {
  try {
    const db = await openRecordingsDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        db.close();
        const items = Array.isArray(req.result) ? (req.result as RadioRecording[]) : [];
        items.sort((a, b) => b.createdAt - a.createdAt);
        resolve(items);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    });
  } catch {
    return [];
  }
}

export async function deleteRecordingFromDb(id: string): Promise<void> {
  try {
    const db = await openRecordingsDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // ignore
  }
}

function encodeWavBlob(chunksL: Float32Array[], chunksR: Float32Array[], sampleRate: number): Blob {
  const totalSamples = chunksL.reduce((sum, a) => sum + a.length, 0);
  const numChannels = 2;
  const bytesPerSample = 2;
  const dataSize = totalSamples * numChannels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let c = 0; c < chunksL.length; c++) {
    const l = chunksL[c];
    const r = chunksR[c];
    for (let i = 0; i < l.length; i++) {
      const sL = Math.max(-1, Math.min(1, l[i]));
      const sR = Math.max(-1, Math.min(1, r[i]));
      view.setInt16(offset, sL < 0 ? sL * 0x8000 : sL * 0x7fff, true);
      view.setInt16(offset + 2, sR < 0 ? sR * 0x8000 : sR * 0x7fff, true);
      offset += 4;
    }
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export interface ActiveRecordingSession {
  stop: () => Promise<{ blob: Blob; mimeType: string; durationSec: number }>;
}

export function startNodeRecording(
  ctx: AudioContext,
  tapNode: AudioNode
): ActiveRecordingSession | null {
  const startedAt = Date.now();

  // Try native MediaRecorder with MediaStreamAudioDestinationNode first
  if (
    typeof MediaRecorder !== 'undefined' &&
    typeof ctx.createMediaStreamDestination === 'function'
  ) {
    try {
      const dest = ctx.createMediaStreamDestination();
      tapNode.connect(dest);
      const candidates = [
        'audio/mp4;codecs=mp4a.40.2',
        'audio/mp4',
        'audio/webm;codecs=opus',
        'audio/webm',
      ];
      const supportedMime =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? candidates.find((m) => MediaRecorder.isTypeSupported(m)) || ''
          : '';
      const recorder = supportedMime
        ? new MediaRecorder(dest.stream, { mimeType: supportedMime })
        : new MediaRecorder(dest.stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.start(1000);

      return {
        stop: () =>
          new Promise((resolve) => {
            recorder.onstop = () => {
              try {
                tapNode.disconnect(dest);
              } catch {
                // ignore
              }
              dest.stream.getTracks().forEach((t) => t.stop());
              const mime = recorder.mimeType || supportedMime || 'audio/webm';
              const blob = new Blob(chunks, { type: mime });
              const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
              resolve({ blob, mimeType: mime, durationSec });
            };
            if (recorder.state !== 'inactive') {
              recorder.stop();
            } else {
              const mime = recorder.mimeType || supportedMime || 'audio/webm';
              resolve({
                blob: new Blob(chunks, { type: mime }),
                mimeType: mime,
                durationSec: Math.max(1, Math.round((Date.now() - startedAt) / 1000)),
              });
            }
          }),
      };
    } catch {
      // fall through to PCM WAV capture
    }
  }

  // Fallback: direct stereo PCM WAV tap via ScriptProcessorNode
  try {
    const proc = ctx.createScriptProcessor(4096, 2, 2);
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;
    const chunksL: Float32Array[] = [];
    const chunksR: Float32Array[] = [];
    proc.onaudioprocess = (ev) => {
      const inL = ev.inputBuffer.getChannelData(0);
      const inR = ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : inL;
      chunksL.push(new Float32Array(inL));
      chunksR.push(new Float32Array(inR));
    };
    tapNode.connect(proc);
    proc.connect(silentGain);
    silentGain.connect(ctx.destination);

    return {
      stop: async () => {
        try {
          tapNode.disconnect(proc);
          proc.disconnect();
          silentGain.disconnect();
        } catch {
          // ignore
        }
        const blob = encodeWavBlob(chunksL, chunksR, ctx.sampleRate || 44100);
        const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        return { blob, mimeType: 'audio/wav', durationSec };
      },
    };
  } catch {
    return null;
  }
}

export function formatRecordingDuration(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
