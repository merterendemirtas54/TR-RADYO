import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BellRing,
  Check,
  Copy,
  Disc,
  Download,
  ExternalLink,
  FolderPlus,
  Heart,
  Music2,
  Pause,
  Play,
  Radio,
  Search,
  Trash2,
  Tv,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AlarmConfig,
  CustomStationRecord,
  FavoriteFolder,
  LikedSong,
  ListeningStats,
  RadioRecording,
  RadioStation,
  SongHistoryEntry,
  TvChannel,
  TvReminder,
} from '../types/radio';
import { formatFileSize, formatRecordingDuration } from '../utils/radioRecorder';
import { formatDuration, PROVINCES } from '../utils/turkish';
import { useScrollLock } from '../utils/scrollLock';

interface SheetShellProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

const SheetShell: React.FC<SheetShellProps> = ({ open, onClose, title, subtitle, children }) => {
  useScrollLock(open);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4 overscroll-none animate-fade-in"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full sm:max-w-md max-h-[86vh] overflow-y-auto overscroll-contain rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#171c24] text-slate-900 dark:text-white border border-slate-200 dark:border-white/10 shadow-2xl px-5 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-white/20 mx-auto mb-4 sm:hidden" />
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold tracking-tight">{title}</h2>
            {subtitle && (
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 leading-snug">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="min-w-[40px] min-h-[40px] -mr-1 flex items-center justify-center rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
};

/* ---------------- Sleep Timer Sheet ---------------- */
interface SleepTimerSheetProps {
  open: boolean;
  onClose: () => void;
  activeSleepEnd: number;
  fadeOut: boolean;
  onToggleFadeOut: (val: boolean) => void;
  onSetSleep: (minutes: number) => void;
}

export const SleepTimerSheet: React.FC<SleepTimerSheetProps> = ({
  open,
  onClose,
  activeSleepEnd,
  fadeOut,
  onToggleFadeOut,
  onSetSleep,
}) => {
  const [customMode, setCustomMode] = useState(false);
  const [customMinutes, setCustomMinutes] = useState('45');

  useEffect(() => {
    if (!open) setCustomMode(false);
  }, [open]);

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const n = parseInt(customMinutes, 10);
    if (n > 0 && n <= 720) {
      onSetSleep(n);
      onClose();
    }
  };

  return (
    <SheetShell
      open={open}
      onClose={onClose}
      title="Uyku zamanlayıcısı"
      subtitle="Süre dolunca radyo, TV veya YouTube yayını otomatik durur."
    >
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => onToggleFadeOut(!fadeOut)}
          className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-left cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Volume2 className="w-4 h-4 text-rose-500 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold">Yumuşak kapanış</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Son 15 saniyede sesi kademeli kısar
              </div>
            </div>
          </div>
          <span
            className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
              fadeOut ? 'bg-rose-600 justify-end' : 'bg-slate-300 dark:bg-white/20 justify-start'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-white shadow-xs" />
          </span>
        </button>

        <div className="grid grid-cols-2 gap-2.5">
          {[15, 30, 45, 60, 90, 120].map((min) => (
            <button
              key={min}
              type="button"
              onClick={() => {
                onSetSleep(min);
                onClose();
              }}
              className="min-h-[48px] rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 hover:bg-slate-100 dark:hover:bg-white/10 font-semibold text-sm transition cursor-pointer"
            >
              {min} dakika
            </button>
          ))}

          {!customMode ? (
            <button
              type="button"
              onClick={() => setCustomMode(true)}
              className="col-span-2 min-h-[48px] rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 hover:bg-slate-100 dark:hover:bg-white/10 font-semibold text-sm transition cursor-pointer"
            >
              Özel süre belirle…
            </button>
          ) : (
            <form onSubmit={handleCustomSubmit} className="col-span-2 flex gap-2">
              <input
                type="number"
                min={1}
                max={720}
                value={customMinutes}
                onChange={(e) => setCustomMinutes(e.target.value)}
                placeholder="Dakika (1–720)"
                className="flex-1 min-h-[48px] rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 px-4 text-sm outline-none focus:border-rose-500 tabular-nums"
                autoFocus
              />
              <button
                type="submit"
                className="min-h-[48px] px-5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm cursor-pointer"
              >
                Başlat
              </button>
            </form>
          )}

          {activeSleepEnd > 0 && (
            <button
              type="button"
              onClick={() => {
                onSetSleep(0);
                onClose();
              }}
              className="col-span-2 min-h-[48px] rounded-2xl border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 font-semibold text-sm hover:bg-rose-50 dark:hover:bg-rose-500/10 transition cursor-pointer"
            >
              Zamanlayıcıyı iptal et
            </button>
          )}
        </div>
      </div>
    </SheetShell>
  );
};

/* ---------------- Alarm Sheet ---------------- */
interface AlarmSheetProps {
  open: boolean;
  onClose: () => void;
  alarm: AlarmConfig | null;
  alarmTargetLabel: string | null;
  currentStation: RadioStation | null;
  lastTvChannel: TvChannel | null;
  stations: RadioStation[];
  tvChannels: TvChannel[];
  favorites: string[];
  onSaveAlarm: (config: {
    time: string;
    uuid: string;
    kind: 'radio' | 'tv';
    label: string;
    fadeIn: boolean;
    repeat: 'once' | 'daily';
  }) => void;
  onClearAlarm: () => void;
}

export const AlarmSheet: React.FC<AlarmSheetProps> = ({
  open,
  onClose,
  alarm,
  alarmTargetLabel,
  currentStation,
  lastTvChannel,
  stations,
  tvChannels,
  favorites,
  onSaveAlarm,
  onClearAlarm,
}) => {
  const [time, setTime] = useState(alarm?.time || '07:00');
  const [kind, setKind] = useState<'radio' | 'tv'>(alarm?.kind === 'tv' ? 'tv' : 'radio');
  const [selectedId, setSelectedId] = useState<string>('');
  const [selectedLabel, setSelectedLabel] = useState<string>('');
  const [fadeIn, setFadeIn] = useState<boolean>(alarm?.fadeIn !== false);
  const [repeat, setRepeat] = useState<'once' | 'daily'>(alarm?.repeat === 'once' ? 'once' : 'daily');
  const [pickerQuery, setPickerQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    setTime(alarm?.time || '07:00');
    const nextKind: 'radio' | 'tv' = alarm?.kind === 'tv' ? 'tv' : 'radio';
    setKind(nextKind);
    setFadeIn(alarm?.fadeIn !== false);
    setRepeat(alarm?.repeat === 'once' ? 'once' : 'daily');
    setPickerQuery('');

    if (alarm?.uuid) {
      setSelectedId(alarm.uuid);
      setSelectedLabel(alarm.label || alarmTargetLabel || '');
    } else if (nextKind === 'radio' && currentStation) {
      setSelectedId(currentStation.stationuuid);
      setSelectedLabel(currentStation.name);
    } else if (lastTvChannel) {
      setSelectedId(lastTvChannel.id);
      setSelectedLabel(lastTvChannel.name);
    } else if (stations.length > 0) {
      setSelectedId(stations[0].stationuuid);
      setSelectedLabel(stations[0].name);
    } else {
      setSelectedId('');
      setSelectedLabel('');
    }
  }, [open, alarm, alarmTargetLabel, currentStation, lastTvChannel, stations]);

  const switchKind = (nextKind: 'radio' | 'tv') => {
    setKind(nextKind);
    setPickerQuery('');
    if (nextKind === 'radio') {
      if (alarm?.kind !== 'tv' && alarm?.uuid) {
        const st = stations.find((s) => s.stationuuid === alarm.uuid);
        if (st) {
          setSelectedId(st.stationuuid);
          setSelectedLabel(st.name);
          return;
        }
      }
      if (currentStation) {
        setSelectedId(currentStation.stationuuid);
        setSelectedLabel(currentStation.name);
      } else if (stations[0]) {
        setSelectedId(stations[0].stationuuid);
        setSelectedLabel(stations[0].name);
      }
    } else {
      if (alarm?.kind === 'tv' && alarm?.uuid) {
        const ch = tvChannels.find((c) => c.id === alarm.uuid);
        if (ch) {
          setSelectedId(ch.id);
          setSelectedLabel(ch.name);
          return;
        }
      }
      if (lastTvChannel) {
        setSelectedId(lastTvChannel.id);
        setSelectedLabel(lastTvChannel.name);
      } else if (tvChannels[0]) {
        setSelectedId(tvChannels[0].id);
        setSelectedLabel(tvChannels[0].name);
      }
    }
  };

  const pickerItems = useMemo(() => {
    const q = pickerQuery.trim().toLocaleLowerCase('tr-TR');
    const favSet = new Set(favorites);
    if (kind === 'radio') {
      const sorted = [...stations].sort((a, b) => {
        const aCur = currentStation?.stationuuid === a.stationuuid ? 2 : favSet.has(a.stationuuid) ? 1 : 0;
        const bCur = currentStation?.stationuuid === b.stationuuid ? 2 : favSet.has(b.stationuuid) ? 1 : 0;
        if (aCur !== bCur) return bCur - aCur;
        return b.clickcount - a.clickcount;
      });
      const filtered = q
        ? sorted.filter(
            (s) =>
              s.name.toLocaleLowerCase('tr-TR').includes(q) ||
              s.state.toLocaleLowerCase('tr-TR').includes(q)
          )
        : sorted;
      return filtered.slice(0, 40).map((s) => ({
        id: s.stationuuid,
        name: s.name,
        sub: s.state || 'Radyo',
        isFav: favSet.has(s.stationuuid),
      }));
    } else {
      const sorted = [...tvChannels].sort((a, b) => {
        const aCur = lastTvChannel?.id === a.id ? 2 : favSet.has(`tv:${a.id}`) ? 1 : 0;
        const bCur = lastTvChannel?.id === b.id ? 2 : favSet.has(`tv:${b.id}`) ? 1 : 0;
        return bCur - aCur;
      });
      const filtered = q
        ? sorted.filter(
            (c) =>
              c.name.toLocaleLowerCase('tr-TR').includes(q) ||
              c.categoryLabel.toLocaleLowerCase('tr-TR').includes(q)
          )
        : sorted;
      return filtered.slice(0, 40).map((c) => ({
        id: c.id,
        name: c.name,
        sub: c.categoryLabel || 'Canlı TV',
        isFav: favSet.has(`tv:${c.id}`),
      }));
    }
  }, [kind, pickerQuery, stations, tvChannels, favorites, currentStation, lastTvChannel]);

  const subtitle = alarm
    ? `Kurulu: ${alarm.time} · ${alarmTargetLabel || alarm.label || 'Seçili yayın'} (${
        alarm.repeat === 'once' ? 'Bir kez' : 'Her gün'
      })`
    : 'Sabah seçtiğin radyo veya canlı TV kanalı ile otomatik uyan.';

  return (
    <SheetShell open={open} onClose={onClose} title="Gelişmiş Alarm" subtitle={subtitle}>
      <div className="space-y-3.5">
        <input
          type="time"
          value={time}
          onChange={(e) => setTime(e.target.value)}
          className="w-full min-h-[52px] rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 px-4 text-xl font-bold tabular-nums outline-none focus:border-rose-500"
        />

        {/* Media Type Tabs */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-white/5">
          <button
            type="button"
            onClick={() => switchKind('radio')}
            className={`min-h-[38px] rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
              kind === 'radio'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            <span>Radyo</span>
          </button>
          <button
            type="button"
            onClick={() => switchKind('tv')}
            className={`min-h-[38px] rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
              kind === 'tv'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Tv className="w-3.5 h-3.5" />
            <span>Canlı TV</span>
          </button>
        </div>

        {/* Station / Channel Picker */}
        <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-white/[0.03] p-2.5 space-y-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={pickerQuery}
              onChange={(e) => setPickerQuery(e.target.value)}
              placeholder={kind === 'radio' ? 'Alarm radyosu ara…' : 'Alarm TV kanalı ara…'}
              className="w-full min-h-[38px] pl-8 pr-3 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#10131b] text-xs outline-none focus:border-rose-500"
            />
          </div>
          <div className="max-h-36 overflow-y-auto divide-y divide-slate-200/70 dark:divide-white/5">
            {pickerItems.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-500">Sonuç bulunamadı</div>
            ) : (
              pickerItems.map((item) => {
                const active = selectedId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(item.id);
                      setSelectedLabel(item.name);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left text-xs cursor-pointer rounded-lg transition ${
                      active
                        ? 'bg-rose-600/15 text-rose-700 dark:text-rose-300 font-bold'
                        : 'hover:bg-slate-200/60 dark:hover:bg-white/5'
                    }`}
                  >
                    <span className="truncate">
                      {item.isFav ? '♥ ' : ''}
                      {item.name}
                    </span>
                    <span className="text-[11px] text-slate-400 shrink-0">{item.sub}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Options: Fade-in & Repeat */}
        <div className="grid grid-cols-1 gap-2">
          {kind === 'radio' && (
            <button
              type="button"
              onClick={() => setFadeIn((v) => !v)}
              className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-left cursor-pointer"
            >
              <div>
                <div className="text-xs font-bold">Yumuşak uyanma</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Ses 20 saniyede kademeli yükselir
                </div>
              </div>
              <span
                className={`w-10 h-5.5 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                  fadeIn ? 'bg-rose-600 justify-end' : 'bg-slate-300 dark:bg-white/20 justify-start'
                }`}
              >
                <span className="w-4.5 h-4.5 rounded-full bg-white shadow-xs" />
              </span>
            </button>
          )}

          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-white/5">
            <button
              type="button"
              onClick={() => setRepeat('daily')}
              className={`min-h-[36px] rounded-lg text-xs font-semibold cursor-pointer transition ${
                repeat === 'daily'
                  ? 'bg-white dark:bg-[#1e2430] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Her gün tekrarla
            </button>
            <button
              type="button"
              onClick={() => setRepeat('once')}
              className={`min-h-[36px] rounded-lg text-xs font-semibold cursor-pointer transition ${
                repeat === 'once'
                  ? 'bg-white dark:bg-[#1e2430] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Sadece bir kez
            </button>
          </div>
        </div>

        <button
          type="button"
          disabled={!selectedId}
          onClick={() =>
            onSaveAlarm({
              time,
              uuid: selectedId,
              kind,
              label: selectedLabel,
              fadeIn,
              repeat,
            })
          }
          className="w-full min-h-[48px] rounded-2xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-semibold text-sm transition cursor-pointer"
        >
          {selectedLabel ? `Kaydet (${selectedLabel})` : 'Kaydet'}
        </button>

        {alarm && (
          <button
            type="button"
            onClick={onClearAlarm}
            className="w-full min-h-[46px] rounded-2xl border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 font-semibold text-sm hover:bg-rose-50 dark:hover:bg-rose-500/10 transition cursor-pointer"
          >
            Alarmı kapat
          </button>
        )}
      </div>
    </SheetShell>
  );
};

/* ---------------- Favorite Folder Assignment Sheet ---------------- */
interface FolderAssignSheetProps {
  open: boolean;
  onClose: () => void;
  itemName: string;
  itemKey: string | null;
  folders: FavoriteFolder[];
  onToggleItemInFolder: (folderId: string, itemKey: string) => void;
  onCreateFolder: (name: string, initialItemKey?: string) => void;
}

export const FolderAssignSheet: React.FC<FolderAssignSheetProps> = ({
  open,
  onClose,
  itemName,
  itemKey,
  folders,
  onToggleItemInFolder,
  onCreateFolder,
}) => {
  const [newName, setNewName] = useState('');

  useEffect(() => {
    if (!open) setNewName('');
  }, [open]);

  if (!itemKey) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    onCreateFolder(trimmed, itemKey);
    setNewName('');
  };

  return (
    <SheetShell
      open={open}
      onClose={onClose}
      title="Klasörlere ekle"
      subtitle={itemName}
    >
      <div className="space-y-4">
        <form onSubmit={handleCreate} className="flex gap-2">
          <input
            type="text"
            value={newName}
            maxLength={60}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Yeni klasör veya liste adı…"
            className="flex-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 px-3.5 text-sm outline-none focus:border-rose-500"
          />
          <button
            type="submit"
            disabled={!newName.trim()}
            className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <FolderPlus className="w-4 h-4" />
            <span>Oluştur</span>
          </button>
        </form>

        {folders.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-4">
            Henüz özel klasörün yok. Yukarıdan yeni bir klasör oluşturabilirsin.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-white/5 max-h-64 overflow-y-auto">
            {folders.map((folder) => {
              const inFolder = folder.itemKeys.includes(itemKey);
              return (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() => onToggleItemInFolder(folder.id, itemKey)}
                  className="w-full flex items-center justify-between gap-3 py-3 px-2 rounded-xl hover:bg-slate-50 dark:hover:bg-white/5 text-left cursor-pointer transition"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{folder.name}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {folder.itemKeys.length} kanal
                    </div>
                  </div>
                  <span
                    className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 transition ${
                      inFolder
                        ? 'bg-rose-600 text-white'
                        : 'border border-slate-300 dark:border-white/20 text-transparent'
                    }`}
                  >
                    <Check className="w-4 h-4" />
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </SheetShell>
  );
};

/* ---------------- Add Custom Radio Sheet ---------------- */
interface AddRadioSheetProps {
  open: boolean;
  onClose: () => void;
  customStations: CustomStationRecord[];
  onAddStation: (rec: Omit<CustomStationRecord, 'id'>) => string | null;
  onDeleteStation: (id: string) => void;
}

export const AddRadioSheet: React.FC<AddRadioSheetProps> = ({
  open,
  onClose,
  customStations,
  onAddStation,
  onDeleteStation,
}) => {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [city, setCity] = useState('');
  const [logo, setLogo] = useState('');
  const [tags, setTags] = useState('');
  const [error, setError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const sortedProvinces = [...PROVINCES].sort((a, b) => a.localeCompare(b, 'tr'));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const err = onAddStation({ name, url, city, logo, tags });
    if (err) {
      setError(err);
      return;
    }
    setError('');
    setName('');
    setUrl('');
    setCity('');
    setLogo('');
    setTags('');
    onClose();
  };

  return (
    <SheetShell
      open={open}
      onClose={onClose}
      title="Radyo ekle"
      subtitle="Kendi yayın adresini ekleyebilirsin. http bağlantıları da güvenli proxy üzerinden çalınır."
    >
      <form onSubmit={handleSubmit} className="space-y-2.5">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Radyo adı *"
          className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 px-3.5 text-sm outline-none focus:border-rose-500"
        />
        <input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Yayın adresi * (https://… veya http://…)"
          className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 px-3.5 text-sm outline-none focus:border-rose-500"
        />
        <select
          value={city}
          onChange={(e) => setCity(e.target.value)}
          className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#1e242f] px-3.5 text-sm outline-none focus:border-rose-500"
        >
          <option value="">Şehir (isteğe bağlı)</option>
          {sortedProvinces.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <input
          type="url"
          value={logo}
          onChange={(e) => setLogo(e.target.value)}
          placeholder="Logo adresi (isteğe bağlı)"
          className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 px-3.5 text-sm outline-none focus:border-rose-500"
        />
        <input
          type="text"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
          placeholder="Tür, ör. pop, haber (isteğe bağlı)"
          className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 px-3.5 text-sm outline-none focus:border-rose-500"
        />
        {error && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        <button
          type="submit"
          className="w-full min-h-[48px] rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm transition cursor-pointer"
        >
          Kaydet ve çal
        </button>
      </form>

      {customStations.length > 0 && (
        <div className="mt-5 pt-4 border-t border-slate-200 dark:border-white/10">
          <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
            Eklediklerin ({customStations.length})
          </h3>
          <div className="divide-y divide-slate-100 dark:divide-white/5">
            {customStations.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-2 py-2.5">
                <span className="text-sm font-semibold truncate">{c.name}</span>
                {confirmDeleteId === c.id ? (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteStation(c.id);
                        setConfirmDeleteId(null);
                      }}
                      className="min-h-[36px] px-3 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer"
                    >
                      Sil
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="min-h-[36px] px-2.5 rounded-lg bg-slate-200 dark:bg-white/10 text-xs font-semibold cursor-pointer"
                    >
                      Vazgeç
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(c.id)}
                    aria-label={`${c.name} sil`}
                    className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </SheetShell>
  );
};

/* ---------------- Stats Sheet ---------------- */
interface StatsSheetProps {
  open: boolean;
  onClose: () => void;
  stats: ListeningStats;
  onResetStats: () => void;
}

function getDayKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`;
}

export const StatsSheet: React.FC<StatsSheetProps> = ({
  open,
  onClose,
  stats,
  onResetStats,
}) => {
  const [confirmReset, setConfirmReset] = useState(false);

  const todaySec = stats.days[getDayKey()] || 0;
  let weekSec = 0;
  for (let i = 0; i < 7; i++) {
    weekSec += stats.days[getDayKey(new Date(Date.now() - i * 86400000))] || 0;
  }
  const topStations = Object.values(stats.st)
    .sort((a, b) => b.s - a.s)
    .slice(0, 5);
  const maxSec = topStations.length ? Math.max(1, topStations[0].s) : 1;

  return (
    <SheetShell open={open} onClose={onClose} title="Dinleme istatistikleri">
      <div className="divide-y divide-slate-200 dark:divide-white/10">
        <div className="flex justify-between py-3 text-sm">
          <span className="font-semibold">Bugün</span>
          <span className="text-slate-500 dark:text-slate-400 tabular-nums">
            {formatDuration(todaySec)}
          </span>
        </div>
        <div className="flex justify-between py-3 text-sm">
          <span className="font-semibold">Son 7 gün</span>
          <span className="text-slate-500 dark:text-slate-400 tabular-nums">
            {formatDuration(weekSec)}
          </span>
        </div>
        <div className="flex justify-between py-3 text-sm">
          <span className="font-semibold">Toplam</span>
          <span className="text-slate-500 dark:text-slate-400 tabular-nums">
            {formatDuration(stats.total)}
          </span>
        </div>
      </div>

      <div className="mt-5">
        <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-3">
          En çok dinlediklerin
        </h3>
        {topStations.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Henüz veri yok. Bir radyo dinledikçe burada görünür.
          </p>
        ) : (
          <div className="space-y-3">
            {topStations.map((item, idx) => (
              <div key={`${item.n}-${idx}`}>
                <div className="flex justify-between text-sm mb-1.5">
                  <span className="font-semibold truncate pr-2">
                    {idx + 1}. {item.n}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                    {formatDuration(item.s)}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-rose-600 to-orange-400"
                    style={{ width: `${Math.max(5, Math.round((item.s / maxSec) * 100))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {stats.total > 0 && (
        <div className="mt-5">
          {!confirmReset ? (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="w-full min-h-[44px] rounded-xl text-rose-600 dark:text-rose-400 text-sm font-semibold hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
            >
              İstatistikleri sıfırla
            </button>
          ) : (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  onResetStats();
                  setConfirmReset(false);
                }}
                className="flex-1 min-h-[44px] rounded-xl bg-rose-600 text-white text-sm font-semibold cursor-pointer"
              >
                Evet, sıfırla
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-100 dark:bg-white/10 text-sm font-semibold cursor-pointer"
              >
                Vazgeç
              </button>
            </div>
          )}
        </div>
      )}
    </SheetShell>
  );
};

/* ---------------- Backup / Restore Sheet ---------------- */
interface BackupSheetProps {
  open: boolean;
  onClose: () => void;
  onGenerateCode: () => string;
  onRestoreCode: (code: string) => boolean;
}

export const BackupSheet: React.FC<BackupSheetProps> = ({
  open,
  onClose,
  onGenerateCode,
  onRestoreCode,
}) => {
  const [code, setCode] = useState('');
  const [copied, setCopied] = useState(false);

  const handleMake = async () => {
    const generated = onGenerateCode();
    setCode(generated);
    try {
      await navigator.clipboard.writeText(generated);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // user can copy manually from textarea
    }
  };

  return (
    <SheetShell
      open={open}
      onClose={onClose}
      title="Yedekle / Geri yükle"
      subtitle="Favoriler, son dinlenenler, alarm, özel radyolar ve istatistikler tek bir kodda toplanır."
    >
      <div className="space-y-3">
        <textarea
          rows={4}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Yedek kodu burada görünür veya başka cihazdan aldığın kodu buraya yapıştır"
          className="w-full rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 p-3.5 text-xs font-mono outline-none focus:border-rose-500 resize-none"
        />
        <button
          type="button"
          onClick={handleMake}
          className="w-full min-h-[48px] rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
        >
          {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
          <span>{copied ? 'Kopyalandı' : 'Yedek kodu oluştur ve kopyala'}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            if (onRestoreCode(code)) onClose();
          }}
          className="w-full min-h-[48px] rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 hover:bg-slate-100 dark:hover:bg-white/10 font-semibold text-sm cursor-pointer"
        >
          Yapıştırdığım kodu geri yükle
        </button>
      </div>
    </SheetShell>
  );
};

/* ---------------- Station Info Sheet ---------------- */
interface StationInfoSheetProps {
  open: boolean;
  onClose: () => void;
  station: RadioStation | null;
  dataSaverMode?: boolean;
  onSwitchSource?: (url: string) => void;
  onCopyUrl: (url: string) => void;
}

export const StationInfoSheet: React.FC<StationInfoSheetProps> = ({
  open,
  onClose,
  station,
  dataSaverMode = false,
  onSwitchSource,
  onCopyUrl,
}) => {
  if (!station) return null;

  const allSources = [station.url_resolved, ...(station._alts || [])].filter(
    (u, idx, arr) => Boolean(u) && arr.indexOf(u) === idx
  );

  const rows = [
    ['Şehir', station.state],
    ['Tür', station.tags ? station.tags.split(',').slice(0, 4).join(', ') : ''],
    [
      'Kalite',
      [
        station.codec,
        station.bitrate ? `${station.bitrate} kbps` : '',
        dataSaverMode ? 'Veri tasarrufu açık' : '',
      ]
        .filter(Boolean)
        .join(' · '),
    ],
    ['Oy', station.votes ? String(station.votes) : ''],
    ['Dinlenme', station.clickcount ? String(station.clickcount) : ''],
  ].filter(([, val]) => Boolean(val));

  return (
    <SheetShell open={open} onClose={onClose} title={station.name}>
      <div className="divide-y divide-slate-200 dark:divide-white/10">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4 py-3 text-sm">
            <span className="font-semibold">{label}</span>
            <span className="text-slate-500 dark:text-slate-400 text-right truncate tabular-nums">
              {value}
            </span>
          </div>
        ))}
      </div>

      {allSources.length > 1 && onSwitchSource && (
        <div className="mt-4 pt-3 border-t border-slate-200 dark:border-white/10 space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Yayın Kaynakları ({allSources.length})
          </div>
          <div className="space-y-1.5">
            {allSources.map((url, idx) => {
              const active = url === station.url_resolved;
              let hostLabel = `Kaynak ${idx + 1}`;
              try {
                hostLabel = `${idx === 0 ? 'Ana' : `Yedek ${idx}`} · ${new URL(url).hostname}`;
              } catch {
                // ignore
              }
              return (
                <button
                  key={url}
                  type="button"
                  onClick={() => onSwitchSource(url)}
                  className={`w-full min-h-[42px] px-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 transition cursor-pointer ${
                    active
                      ? 'border-rose-500 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                      : 'border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 hover:bg-slate-100 dark:hover:bg-white/10'
                  }`}
                >
                  <span className="truncate">{hostLabel}</span>
                  <span className="shrink-0">{active ? 'Aktif' : 'Seç'}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="mt-4 space-y-2.5">
        {station.homepage && /^https?:/i.test(station.homepage) && (
          <a
            href={station.homepage}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full min-h-[46px] rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 hover:bg-slate-100 dark:hover:bg-white/10 font-semibold text-sm flex items-center justify-center gap-2"
          >
            <span>Web sitesini aç</span>
            <ExternalLink className="w-4 h-4" />
          </a>
        )}
        <button
          type="button"
          onClick={() => onCopyUrl(station.url_resolved)}
          className="w-full min-h-[46px] rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
        >
          <Copy className="w-4 h-4" />
          <span>Yayın adresini kopyala</span>
        </button>
      </div>
    </SheetShell>
  );
};

/* ---------------- Song History Sheet ---------------- */
interface SongHistorySheetProps {
  open: boolean;
  onClose: () => void;
  history: SongHistoryEntry[];
  likedSongsSet?: Set<string>;
  onToggleLikeSong?: (entry: SongHistoryEntry) => void;
  onCopySong: (song: string) => void;
  onClearHistory: () => void;
}

export const SongHistorySheet: React.FC<SongHistorySheetProps> = ({
  open,
  onClose,
  history,
  likedSongsSet,
  onToggleLikeSong,
  onCopySong,
  onClearHistory,
}) => {
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (!open) setConfirmClear(false);
  }, [open]);

  return (
    <SheetShell
      open={open}
      onClose={onClose}
      title="Çalan Şarkı Geçmişi"
      subtitle="Radyo yayınlarından algılanan son şarkılar."
    >
      {history.length === 0 ? (
        <div className="py-8 text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-white/5 text-slate-400 mx-auto flex items-center justify-center">
            <Music2 className="w-6 h-6" />
          </div>
          <p className="text-sm font-semibold">Henüz şarkı kaydı yok</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Şarkı bilgisi paylaşan bir istasyonu dinledikçe burada otomatik birikir.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="divide-y divide-slate-100 dark:divide-white/5">
            {history.map((entry) => {
              const d = new Date(entry.timestamp);
              const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(
                d.getMinutes()
              ).padStart(2, '0')}`;
              const q = encodeURIComponent(entry.song);
              const liked = Boolean(likedSongsSet?.has(entry.song.toLocaleLowerCase('tr-TR')));

              return (
                <div key={entry.id} className="py-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-bold truncate">{entry.song}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        {entry.stationName} · {timeStr}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {onToggleLikeSong && (
                        <button
                          type="button"
                          onClick={() => onToggleLikeSong(entry)}
                          aria-label={liked ? 'Beğenilenlerden çıkar' : 'Şarkıyı beğen'}
                          className={`min-w-[38px] min-h-[38px] rounded-xl flex items-center justify-center cursor-pointer ${
                            liked
                              ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                              : 'bg-slate-100 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/15'
                          }`}
                        >
                          <Heart className={`w-4 h-4 ${liked ? 'fill-current' : ''}`} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onCopySong(entry.song)}
                        aria-label="Şarkı adını kopyala"
                        className="min-w-[38px] min-h-[38px] rounded-xl bg-slate-100 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/15 flex items-center justify-center cursor-pointer"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href={`https://www.youtube.com/results?search_query=${q}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 hover:bg-slate-100 dark:hover:bg-white/10 text-xs font-semibold flex items-center gap-1.5"
                    >
                      <span>YouTube</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    <a
                      href={`https://open.spotify.com/search/${q}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 hover:bg-slate-100 dark:hover:bg-white/10 text-xs font-semibold flex items-center gap-1.5"
                    >
                      <span>Spotify</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-white/10">
            {!confirmClear ? (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="w-full min-h-[44px] rounded-xl text-rose-600 dark:text-rose-400 text-sm font-semibold hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
              >
                Geçmişi temizle
              </button>
            ) : (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClearHistory();
                    setConfirmClear(false);
                  }}
                  className="flex-1 min-h-[44px] rounded-xl bg-rose-600 text-white text-sm font-semibold cursor-pointer"
                >
                  Evet, temizle
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="flex-1 min-h-[44px] rounded-xl bg-slate-100 dark:bg-white/10 text-sm font-semibold cursor-pointer"
                >
                  Vazgeç
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </SheetShell>
  );
};

/* ---------------- Liked Songs Sheet ---------------- */
interface LikedSongsSheetProps {
  open: boolean;
  onClose: () => void;
  songs: LikedSong[];
  onPlaySong?: (song: LikedSong) => void;
  onCopySong: (song: string) => void;
  onRemoveSong: (id: string) => void;
  onClearAll: () => void;
}

export const LikedSongsSheet: React.FC<LikedSongsSheetProps> = ({
  open,
  onClose,
  songs,
  onPlaySong,
  onCopySong,
  onRemoveSong,
  onClearAll,
}) => {
  return (
    <SheetShell
      open={open}
      onClose={onClose}
      title="Beğenilen Şarkılar"
      subtitle="Radyo veya müzikten beğendiğin parçalar."
    >
      {songs.length === 0 ? (
        <div className="py-8 text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-500 mx-auto flex items-center justify-center">
            <Heart className="w-6 h-6" />
          </div>
          <p className="text-sm font-semibold">Henüz beğenilen şarkı yok</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Radyo veya müzik oynatıcısındaki Beğen butonuna dokunarak şarkıları kaydedebilirsin.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="divide-y divide-slate-100 dark:divide-white/5">
            {songs.map((item) => {
              const q = encodeURIComponent(item.song);
              return (
                <div key={item.id} className="py-3 space-y-2">
                  <div className="flex items-center gap-3">
                    {item.artwork ? (
                      <img
                        src={item.artwork}
                        alt={item.song}
                        referrerPolicy="no-referrer"
                        className="w-11 h-11 rounded-xl object-cover shrink-0"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-xl bg-rose-500/15 text-rose-500 flex items-center justify-center shrink-0">
                        <Music2 className="w-5 h-5" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold truncate">{item.song}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {item.stationName}
                      </div>
                    </div>
                    {onPlaySong && (
                      <button
                        type="button"
                        onClick={() => onPlaySong(item)}
                        aria-label="Şarkıyı çal"
                        className="min-w-[36px] min-h-[36px] rounded-xl bg-rose-600 text-white flex items-center justify-center cursor-pointer"
                      >
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onCopySong(item.song)}
                      aria-label="Şarkıyı kopyala"
                      className="min-w-[36px] min-h-[36px] rounded-xl bg-slate-100 dark:bg-white/10 flex items-center justify-center cursor-pointer"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveSong(item.id)}
                      aria-label="Kaldır"
                      className="min-w-[36px] min-h-[36px] rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex items-center gap-2 pl-14">
                    <a
                      href={`https://www.youtube.com/results?search_query=${q}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-xs font-semibold flex items-center gap-1"
                    >
                      <span>YouTube</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    <a
                      href={`https://open.spotify.com/search/${q}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-xs font-semibold flex items-center gap-1"
                    >
                      <span>Spotify</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
          <button
            type="button"
            onClick={onClearAll}
            className="w-full min-h-[42px] rounded-xl text-rose-600 dark:text-rose-400 text-sm font-semibold hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
          >
            Listeyi temizle
          </button>
        </div>
      )}
    </SheetShell>
  );
};

/* ---------------- Recordings Sheet ---------------- */
interface RecordingsSheetProps {
  open: boolean;
  onClose: () => void;
  recordings: RadioRecording[];
  onDeleteRecording: (id: string) => void;
}

export const RecordingsSheet: React.FC<RecordingsSheetProps> = ({
  open,
  onClose,
  recordings,
  onDeleteRecording,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeUrlRef = useRef<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      audioRef.current?.pause();
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
      setPlayingId(null);
    }
  }, [open]);

  const togglePlayRec = (rec: RadioRecording) => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playingId === rec.id) {
      audio.pause();
      setPlayingId(null);
      return;
    }
    if (activeUrlRef.current) {
      URL.revokeObjectURL(activeUrlRef.current);
    }
    const url = URL.createObjectURL(rec.blob);
    activeUrlRef.current = url;
    audio.src = url;
    setPlayingId(rec.id);
    audio.play().catch(() => setPlayingId(null));
  };

  const handleDownload = (rec: RadioRecording) => {
    const url = URL.createObjectURL(rec.blob);
    const ext = rec.mimeType.includes('mp4')
      ? 'm4a'
      : rec.mimeType.includes('wav')
      ? 'wav'
      : 'webm';
    const a = document.createElement('a');
    a.href = url;
    a.download = `${rec.stationName.replace(/[^\p{L}\p{N}_-]+/gu, '_')}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  return (
    <SheetShell
      open={open}
      onClose={onClose}
      title="Radyo Kayıtlarım"
      subtitle="Canlı yayınlardan cihazına kaydettiğin ses dosyaları."
    >
      <audio ref={audioRef} onEnded={() => setPlayingId(null)} className="hidden" />
      {recordings.length === 0 ? (
        <div className="py-8 text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-500 mx-auto flex items-center justify-center">
            <Disc className="w-6 h-6" />
          </div>
          <p className="text-sm font-semibold">Henüz kayıtlı yayın yok</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Radyo dinlerken tam ekran oynatıcıdaki Kaydet simgesine dokunarak canlı yayını kaydedebilirsin.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-white/5">
          {recordings.map((rec) => {
            const isPlayingThis = playingId === rec.id;
            const d = new Date(rec.createdAt);
            const dateStr = `${d.toLocaleDateString('tr-TR')} ${String(d.getHours()).padStart(
              2,
              '0'
            )}:${String(d.getMinutes()).padStart(2, '0')}`;
            return (
              <div key={rec.id} className="py-3 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => togglePlayRec(rec)}
                  aria-label={isPlayingThis ? 'Durdur' : 'Kaydı dinle'}
                  className="w-10 h-10 rounded-full bg-rose-600 text-white flex items-center justify-center shrink-0 cursor-pointer"
                >
                  {isPlayingThis ? (
                    <Pause className="w-4 h-4 fill-current" />
                  ) : (
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  )}
                </button>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold truncate">
                    {rec.songTitle || rec.stationName}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                    {rec.stationName} · {formatRecordingDuration(rec.durationSec)} ·{' '}
                    {formatFileSize(rec.sizeBytes)} · {dateStr}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDownload(rec)}
                  aria-label="İndir"
                  className="min-w-[38px] min-h-[38px] rounded-xl bg-slate-100 dark:bg-white/10 flex items-center justify-center cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (playingId === rec.id) {
                      audioRef.current?.pause();
                      setPlayingId(null);
                    }
                    onDeleteRecording(rec.id);
                  }}
                  aria-label="Kaydı sil"
                  className="min-w-[38px] min-h-[38px] rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center justify-center cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </SheetShell>
  );
};

/* ---------------- TV Reminders Sheet ---------------- */
interface TvRemindersSheetProps {
  open: boolean;
  onClose: () => void;
  reminders: TvReminder[];
  onRemoveReminder: (id: string) => void;
  onClearReminders: () => void;
}

export const TvRemindersSheet: React.FC<TvRemindersSheetProps> = ({
  open,
  onClose,
  reminders,
  onRemoveReminder,
  onClearReminders,
}) => {
  return (
    <SheetShell
      open={open}
      onClose={onClose}
      title="TV Program Hatırlatıcıları"
      subtitle="Yayın saati geldiğinde kanal otomatik bildirimle hatırlatılır."
    >
      {reminders.length === 0 ? (
        <div className="py-8 text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/10 text-amber-500 mx-auto flex items-center justify-center">
            <BellRing className="w-6 h-6" />
          </div>
          <p className="text-sm font-semibold">Aktif TV hatırlatıcısı yok</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Canlı TV izlerken Yayın Akışı düğmesinden programlara zil ile hatırlatıcı ekleyebilirsin.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="divide-y divide-slate-100 dark:divide-white/5">
            {reminders.map((r) => (
              <div key={r.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-bold truncate">{r.programTitle}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                    {r.channelName} · {r.startTime}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveReminder(r.id)}
                  aria-label="Hatırlatıcıyı kaldır"
                  className="min-w-[38px] min-h-[38px] rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={onClearReminders}
            className="w-full min-h-[42px] rounded-xl text-rose-600 dark:text-rose-400 text-sm font-semibold hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
          >
            Tümünü temizle
          </button>
        </div>
      )}
    </SheetShell>
  );
};

