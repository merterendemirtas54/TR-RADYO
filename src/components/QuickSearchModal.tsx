import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Radio, Search, Tv, X } from 'lucide-react';
import type { RadioStation, TvChannel } from '../types/radio';
import { StationLogo } from './StationLogo';
import { TvLogo } from './TvLogo';

interface QuickSearchModalProps {
  open: boolean;
  stations: RadioStation[];
  tvChannels: TvChannel[];
  hideWeakStreams: boolean;
  onClose: () => void;
  onPlayStation: (station: RadioStation) => void;
  onOpenTv: (channel: TvChannel) => void;
}

const QuickSearchModalInner: React.FC<QuickSearchModalProps> = ({
  open,
  stations,
  tvChannels,
  hideWeakStreams,
  onClose,
  onPlayStation,
  onOpenTv,
}) => {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  const { matchedRadios, matchedTv } = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr-TR');
    const sourceRadios = hideWeakStreams
      ? stations.filter((s) => s.healthy !== false)
      : stations;

    if (!q) {
      const topRadios = [...sourceRadios]
        .sort((a, b) => (b.clickcount || 0) - (a.clickcount || 0))
        .slice(0, 6);
      const topTv = tvChannels.slice(0, 4);
      return { matchedRadios: topRadios, matchedTv: topTv };
    }

    const r = sourceRadios
      .filter(
        (s) =>
          s.name.toLocaleLowerCase('tr-TR').includes(q) ||
          s.state.toLocaleLowerCase('tr-TR').includes(q) ||
          s.tags.toLocaleLowerCase('tr-TR').includes(q)
      )
      .slice(0, 12);
    const t = tvChannels
      .filter(
        (c) =>
          c.name.toLocaleLowerCase('tr-TR').includes(q) ||
          c.categoryLabel.toLocaleLowerCase('tr-TR').includes(q)
      )
      .slice(0, 8);
    return { matchedRadios: r, matchedTv: t };
  }, [query, stations, tvChannels, hideWeakStreams]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-[max(4rem,calc(env(safe-area-inset-top)+2rem))] pb-6 bg-black/50 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Hızlı arama"
        onClick={(e) => e.stopPropagation()}
        className="glass-dock w-full max-w-lg rounded-[28px] border overflow-hidden shadow-2xl animate-scale-in text-slate-900 dark:text-white"
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-900/[0.08] dark:border-white/[0.1]">
          <Search className="w-4.5 h-4.5 text-rose-500 shrink-0" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Radyo veya TV kanalı ara…"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            className="flex-1 min-w-0 bg-transparent text-base outline-none placeholder:text-slate-400"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Aramayı kapat"
            className="min-w-[36px] min-h-[36px] rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.1] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto overscroll-contain p-3 space-y-4">
          {matchedRadios.length === 0 && matchedTv.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Sonuç bulunamadı
            </div>
          ) : (
            <>
              {matchedRadios.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 px-2 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <Radio className="w-3.5 h-3.5" />
                    <span>{query.trim() ? 'Radyolar' : 'Popüler Radyolar'}</span>
                  </div>
                  <div className="space-y-1">
                    {matchedRadios.map((st) => (
                      <button
                        key={`qs-r-${st.stationuuid}`}
                        type="button"
                        onClick={() => {
                          onPlayStation(st);
                          onClose();
                        }}
                        className="w-full flex items-center gap-3 p-2 rounded-2xl hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.08] text-left transition-colors cursor-pointer"
                      >
                        <div className="w-10 h-10 rounded-xl overflow-hidden shrink-0">
                          <StationLogo station={st} eager className="p-0.5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold truncate">{st.name}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {[st.state, st.bitrate ? `${st.bitrate} kbps` : '']
                              .filter(Boolean)
                              .join(' · ') || 'Türkiye'}
                          </div>
                        </div>
                        <Play className="w-4 h-4 text-rose-500 fill-current shrink-0 mr-1" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {matchedTv.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 px-2 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <Tv className="w-3.5 h-3.5" />
                    <span>{query.trim() ? 'Canlı TV' : 'Öne Çıkan TV'}</span>
                  </div>
                  <div className="space-y-1">
                    {matchedTv.map((ch) => (
                      <button
                        key={`qs-tv-${ch.id}`}
                        type="button"
                        onClick={() => {
                          onOpenTv(ch);
                          onClose();
                        }}
                        className="w-full flex items-center gap-3 p-2 rounded-2xl hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.08] text-left transition-colors cursor-pointer"
                      >
                        <div className="w-10 h-10 rounded-xl overflow-hidden shrink-0 bg-white/90">
                          <TvLogo channel={ch} eager className="p-0.5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold truncate">{ch.name}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {ch.categoryLabel || 'Canlı TV'}
                          </div>
                        </div>
                        <Play className="w-4 h-4 text-rose-500 fill-current shrink-0 mr-1" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export const QuickSearchModal = React.memo(QuickSearchModalInner);
