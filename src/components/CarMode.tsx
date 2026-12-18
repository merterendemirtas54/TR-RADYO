import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Car,
  Heart,
  Loader2,
  Mic,
  MicOff,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { RadioStation } from '../types/radio';
import { useScrollLock } from '../utils/scrollLock';
import { StationLogo } from './StationLogo';

interface CarModeProps {
  open: boolean;
  station: RadioStation | null;
  presetStations: RadioStation[];
  allStations?: RadioStation[];
  isPlaying: boolean;
  isLoading?: boolean;
  statusLabel?: string;
  isMuted: boolean;
  isFavorite: boolean;
  nowPlayingSong: string;
  onClose: () => void;
  onSelectStation: (station: RadioStation) => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleMute: () => void;
  onToggleFavorite: () => void;
}

interface SpeechRecognitionAlternativeLike {
  transcript?: string;
}

interface SpeechRecognitionResultLike {
  0?: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results?: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstanceLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

function foldTr(text: string): string {
  return String(text || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ç/g, 'c')
    .replace(/ğ/g, 'g')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ş/g, 's')
    .replace(/ü/g, 'u')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const CarMode: React.FC<CarModeProps> = ({
  open,
  station,
  presetStations,
  allStations = [],
  isPlaying,
  isLoading = false,
  statusLabel = 'Yükleniyor…',
  isMuted,
  isFavorite,
  nowPlayingSong,
  onClose,
  onSelectStation,
  onTogglePlay,
  onPrev,
  onNext,
  onToggleMute,
  onToggleFavorite,
}) => {
  useScrollLock(open);

  const touchStartRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const lastTapRef = useRef<number>(0);
  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);

  const [listening, setListening] = useState(false);
  const [voiceFeedback, setVoiceFeedback] = useState<string>('');
  const [swipeFeedback, setSwipeFeedback] = useState<string>('');

  const voiceSupported = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }, []);

  useEffect(() => {
    if (!open) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      setListening(false);
      setVoiceFeedback('');
      setSwipeFeedback('');
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const showSwipeHint = useCallback((msg: string) => {
    setSwipeFeedback(msg);
    window.setTimeout(() => {
      setSwipeFeedback((cur) => (cur === msg ? '' : cur));
    }, 1500);
  }, []);

  const handleVoiceCommand = useCallback(
    (rawTranscript: string) => {
      const cmd = foldTr(rawTranscript);
      if (!cmd) return;

      if (/\b(dur|durdur|duraklat|kapat)\b/.test(cmd)) {
        if (isPlaying || isLoading) onTogglePlay();
        setVoiceFeedback(`"${rawTranscript}" · Duraklatıldı`);
        return;
      }
      if (/\b(oynat|cal|devam|baslat)\b/.test(cmd)) {
        if (!isPlaying && !isLoading) onTogglePlay();
        setVoiceFeedback(`"${rawTranscript}" · Oynatılıyor`);
        return;
      }
      if (/\b(sonraki|ileri|gec|degistir)\b/.test(cmd)) {
        onNext();
        setVoiceFeedback(`"${rawTranscript}" · Sonraki istasyon`);
        return;
      }
      if (/\b(onceki|geri)\b/.test(cmd)) {
        onPrev();
        setVoiceFeedback(`"${rawTranscript}" · Önceki istasyon`);
        return;
      }
      if (/\b(sesi ac|ses ac)\b/.test(cmd)) {
        if (isMuted) onToggleMute();
        setVoiceFeedback(`"${rawTranscript}" · Ses açıldı`);
        return;
      }
      if (/\b(sessiz|sustur|sesi kapat|ses kapat)\b/.test(cmd)) {
        if (!isMuted) onToggleMute();
        setVoiceFeedback(`"${rawTranscript}" · Sessize alındı`);
        return;
      }
      if (/\b(favori|begen|favorile)\b/.test(cmd)) {
        onToggleFavorite();
        setVoiceFeedback(`"${rawTranscript}" · Favori güncellendi`);
        return;
      }

      const cleanedQuery = cmd.replace(/\b(ac|cal|dinle|radyosu|radyoyu)\b/g, ' ').replace(/\s+/g, ' ').trim();
      const pool = allStations.length > 0 ? allStations : presetStations;
      if (cleanedQuery.length >= 2 && pool.length > 0) {
        const exact = pool.find((s) => foldTr(s.name) === cleanedQuery);
        const starts = pool.find((s) => foldTr(s.name).startsWith(cleanedQuery));
        const contains = pool.find((s) => foldTr(s.name).includes(cleanedQuery));
        const match = exact || starts || contains;
        if (match) {
          onSelectStation(match);
          setVoiceFeedback(`${match.name} açılıyor`);
          return;
        }
      }
      setVoiceFeedback(`Anlaşılmadı: "${rawTranscript}"`);
    },
    [
      allStations,
      isLoading,
      isMuted,
      isPlaying,
      onNext,
      onPrev,
      onSelectStation,
      onToggleFavorite,
      onToggleMute,
      onTogglePlay,
      presetStations,
    ]
  );

  const toggleVoiceListening = useCallback(() => {
    if (!voiceSupported) {
      setVoiceFeedback('Bu tarayıcı sesli komutu desteklemiyor');
      return;
    }
    if (listening && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      setListening(false);
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) return;

    try {
      const rec = new Ctor();
      rec.lang = 'tr-TR';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.continuous = false;
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript || '';
        if (transcript) {
          handleVoiceCommand(transcript);
        }
      };
      rec.onerror = () => {
        setListening(false);
        setVoiceFeedback('Ses algılanamadı, tekrar dene');
      };
      rec.onend = () => {
        setListening(false);
      };
      recognitionRef.current = rec;
      setVoiceFeedback('Dinleniyor… ("sonraki", "dur", "Kral FM aç")');
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      setVoiceFeedback('Mikrofon başlatılamadı');
    }
  }, [handleVoiceCommand, listening, voiceSupported]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sürüş modu"
      className="fixed inset-0 z-50 flex flex-col justify-between bg-[#06080d] text-white px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain"
    >
      {/* Top Bar */}
      <div className="w-full max-w-2xl mx-auto flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 text-rose-400 font-bold text-sm">
          <Car className="w-5 h-5" />
          <span>Sürüş Modu</span>
        </div>

        <div className="flex items-center gap-2">
          {voiceSupported && (
            <button
              type="button"
              onClick={toggleVoiceListening}
              aria-label={listening ? 'Sesli komutu durdur' : 'Sesli komut'}
              className={`min-h-[48px] px-4 rounded-2xl font-bold text-sm flex items-center gap-2 cursor-pointer transition ${
                listening
                  ? 'bg-rose-600 text-white shadow-lg shadow-rose-600/35 animate-pulse'
                  : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
            >
              {listening ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5 opacity-80" />}
              <span>{listening ? 'Dinliyor…' : 'Sesli Komut'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="min-h-[48px] px-4 rounded-2xl bg-white/10 hover:bg-white/20 text-white font-bold text-sm flex items-center gap-2 cursor-pointer transition"
          >
            <X className="w-5 h-5" />
            <span>Çıkış</span>
          </button>
        </div>
      </div>

      {/* Main Active Station Display — supports horizontal swipe (Prev/Next) & double-tap (Play/Pause) */}
      <div
        className="w-full max-w-2xl mx-auto my-auto py-4 flex flex-col items-center text-center select-none touch-pan-y"
        onTouchStart={(e) => {
          const t = e.touches[0];
          if (!t) return;
          touchStartRef.current = { x: t.clientX, y: t.clientY, t: Date.now() };
        }}
        onTouchEnd={(e) => {
          const start = touchStartRef.current;
          touchStartRef.current = null;
          const t = e.changedTouches[0];
          if (!start || !t) return;
          const dx = t.clientX - start.x;
          const dy = t.clientY - start.y;
          const elapsed = Date.now() - start.t;

          if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4 && elapsed < 650) {
            if (dx < 0) {
              onNext();
              showSwipeHint('Sonraki istasyon');
            } else {
              onPrev();
              showSwipeHint('Önceki istasyon');
            }
            return;
          }

          if (Math.abs(dx) < 15 && Math.abs(dy) < 15 && elapsed < 300) {
            const now = Date.now();
            if (now - lastTapRef.current < 320) {
              lastTapRef.current = 0;
              onTogglePlay();
              showSwipeHint(isPlaying ? 'Duraklatıldı' : 'Oynatılıyor');
            } else {
              lastTapRef.current = now;
            }
          }
        }}
      >
        {(voiceFeedback || swipeFeedback) && (
          <div className="mb-3 px-3.5 py-1.5 rounded-xl bg-white/10 text-xs font-semibold text-amber-300">
            {swipeFeedback || voiceFeedback}
          </div>
        )}

        {station ? (
          <>
            <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-3xl overflow-hidden shadow-2xl border-2 border-white/20">
              <StationLogo station={station} eager className="p-1.5" />
            </div>

            <h2 className="mt-4 text-3xl sm:text-4xl font-extrabold tracking-tight line-clamp-2 text-balance">
              {station.name}
            </h2>

            <p className="mt-2 min-h-[1.5rem] text-base sm:text-lg font-medium text-slate-300 line-clamp-1">
              {isLoading ? (
                <span className="text-amber-400">{statusLabel}</span>
              ) : nowPlayingSong ? (
                `♪ ${nowPlayingSong}`
              ) : isPlaying ? (
                'Canlı yayın çalıyor'
              ) : (
                'Duraklatıldı'
              )}
            </p>
          </>
        ) : (
          <div className="py-6">
            <h2 className="text-2xl font-extrabold">Bir istasyon seç</h2>
            <p className="mt-1 text-slate-400 text-sm">Aşağıdaki hızlı erişim butonlarından başlatabilirsin.</p>
          </div>
        )}

        {/* Oversized Transport Controls */}
        <div className="mt-6 w-full flex items-center justify-center gap-4 sm:gap-6">
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={isMuted ? 'Sesi aç' : 'Sessize al'}
            className={`w-16 h-16 rounded-2xl flex items-center justify-center transition active:scale-95 cursor-pointer ${
              isMuted ? 'bg-amber-500 text-slate-950' : 'bg-white/10 hover:bg-white/20 text-white'
            }`}
          >
            {isMuted ? <VolumeX className="w-7 h-7" /> : <Volume2 className="w-7 h-7" />}
          </button>

          <button
            type="button"
            onClick={onPrev}
            aria-label="Önceki istasyon"
            className="w-18 h-18 sm:w-20 sm:h-20 rounded-3xl bg-white/12 hover:bg-white/20 flex items-center justify-center transition active:scale-95 cursor-pointer"
          >
            <SkipBack className="w-9 h-9 fill-current" />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying || isLoading ? 'Duraklat' : 'Oynat'}
            className="w-24 h-24 sm:w-28 sm:h-28 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow-2xl shadow-rose-600/40 transition active:scale-95 cursor-pointer"
          >
            {isLoading ? (
              <Loader2 className="w-11 h-11 animate-spin" />
            ) : isPlaying ? (
              <Pause className="w-11 h-11 fill-current" />
            ) : (
              <Play className="w-11 h-11 fill-current ml-1" />
            )}
          </button>

          <button
            type="button"
            onClick={onNext}
            aria-label="Sonraki istasyon"
            className="w-18 h-18 sm:w-20 sm:h-20 rounded-3xl bg-white/12 hover:bg-white/20 flex items-center justify-center transition active:scale-95 cursor-pointer"
          >
            <SkipForward className="w-9 h-9 fill-current" />
          </button>

          <button
            type="button"
            onClick={onToggleFavorite}
            aria-label={isFavorite ? 'Favorilerden çıkar' : 'Favorilere ekle'}
            className={`w-16 h-16 rounded-2xl flex items-center justify-center transition active:scale-95 cursor-pointer ${
              isFavorite ? 'bg-rose-600/25 text-rose-400 border border-rose-500/40' : 'bg-white/10 hover:bg-white/20 text-white'
            }`}
          >
            <Heart className={`w-7 h-7 ${isFavorite ? 'fill-current' : ''}`} />
          </button>
        </div>

        <p className="mt-4 text-[11px] text-slate-500">
          Sağa/sola kaydır: istasyon değiştir · Çift dokun: oynat/duraklat
        </p>
      </div>

      {/* Quick Presets Grid */}
      {presetStations.length > 0 && (
        <div className="w-full max-w-2xl mx-auto pt-3">
          <div className="text-xs font-semibold text-slate-400 mb-2.5">
            Hızlı İstasyonlar
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {presetStations.slice(0, 6).map((preset) => {
              const active = station?.stationuuid === preset.stationuuid;
              return (
                <button
                  key={preset.stationuuid}
                  type="button"
                  onClick={() => onSelectStation(preset)}
                  className={`min-h-[64px] px-3.5 py-2.5 rounded-2xl flex items-center gap-3 text-left transition active:scale-97 cursor-pointer border ${
                    active
                      ? 'bg-rose-600 border-rose-400 text-white shadow-lg'
                      : 'bg-white/10 border-white/10 hover:bg-white/15 text-white'
                  }`}
                >
                  <div className="w-10 h-10 rounded-xl overflow-hidden shrink-0">
                    <StationLogo station={preset} eager className="p-0.5" />
                  </div>
                  <span className="text-sm sm:text-base font-bold leading-tight line-clamp-2">
                    {preset.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
