import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Music2,
  SlidersHorizontal,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AlarmConfig,
  CustomStationRecord,
  EqPreset,
  ListeningStats,
  RadioStation,
  SongHistoryEntry,
} from '../types/radio';
import { formatDuration, PROVINCES } from '../utils/turkish';

interface SheetShellProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

const SheetShell: React.FC<SheetShellProps> = ({ open, onClose, title, subtitle, children }) => {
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
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full sm:max-w-md max-h-[86vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#171c24] text-slate-900 dark:text-white border border-slate-200 dark:border-white/10 shadow-2xl px-5 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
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
  onSetSleep: (minutes: number) => void;
}

export const SleepTimerSheet: React.FC<SleepTimerSheetProps> = ({
  open,
  onClose,
  activeSleepEnd,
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
      subtitle="Süre dolunca yayın otomatik olarak durur."
    >
      <div className="grid grid-cols-2 gap-2.5">
        {[15, 30, 60, 90].map((min) => (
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
    </SheetShell>
  );
};

/* ---------------- Alarm Sheet ---------------- */
interface AlarmSheetProps {
  open: boolean;
  onClose: () => void;
  alarm: AlarmConfig | null;
  alarmStationName: string | null;
  currentStation: RadioStation | null;
  onSaveAlarm: (time: string) => void;
  onClearAlarm: () => void;
}

export const AlarmSheet: React.FC<AlarmSheetProps> = ({
  open,
  onClose,
  alarm,
  alarmStationName,
  currentStation,
  onSaveAlarm,
  onClearAlarm,
}) => {
  const [time, setTime] = useState(alarm?.time || '07:00');

  useEffect(() => {
    if (open && alarm?.time) setTime(alarm.time);
  }, [open, alarm]);

  const subtitle = alarm
    ? `Kurulu: ${alarm.time} · ${alarmStationName || 'Seçili radyo'}. Uygulama açıkken çalışır.`
    : 'Seçtiğin saatte şu an çalan radyo otomatik açılır (uygulama açık olmalıdır).';

  return (
    <SheetShell open={open} onClose={onClose} title="Alarm" subtitle={subtitle}>
      <div className="space-y-3">
        <input
          type="time"
          value={time}
          onChange={(e) => setTime(e.target.value)}
          className="w-full min-h-[52px] rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 px-4 text-lg font-semibold tabular-nums outline-none focus:border-rose-500"
        />

        <button
          type="button"
          onClick={() => onSaveAlarm(time)}
          className="w-full min-h-[48px] rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm transition cursor-pointer"
        >
          {currentStation ? `Kaydet (${currentStation.name})` : 'Kaydet (önce bir radyo seç)'}
        </button>

        {alarm && (
          <button
            type="button"
            onClick={onClearAlarm}
            className="w-full min-h-[48px] rounded-2xl border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 font-semibold text-sm hover:bg-rose-50 dark:hover:bg-rose-500/10 transition cursor-pointer"
          >
            Alarmı kapat
          </button>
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
  onCopyUrl: (url: string) => void;
}

export const StationInfoSheet: React.FC<StationInfoSheetProps> = ({
  open,
  onClose,
  station,
  onCopyUrl,
}) => {
  if (!station) return null;

  const rows = [
    ['Şehir', station.state],
    ['Tür', station.tags ? station.tags.split(',').slice(0, 4).join(', ') : ''],
    [
      'Kalite',
      [station.codec, station.bitrate ? `${station.bitrate} kbps` : ''].filter(Boolean).join(' · '),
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

/* ---------------- Equalizer & Volume Sheet ---------------- */
interface EqualizerSheetProps {
  open: boolean;
  onClose: () => void;
  volume: number;
  isMuted: boolean;
  eqPreset: EqPreset;
  onVolumeChange: (v: number) => void;
  onToggleMute: () => void;
  onEqPresetChange: (preset: EqPreset) => void;
}

const EQ_OPTIONS: { id: EqPreset; label: string; desc: string }[] = [
  { id: 'normal', label: 'Normal', desc: 'Yalın ve doğal yayın sesi' },
  { id: 'bass', label: 'Bas Güçlü', desc: 'Derin alt frekans ve sıcak ritim' },
  { id: 'vocal', label: 'Haber / Vokal', desc: 'Konuşma ve insan sesini öne çıkarır' },
  { id: 'night', label: 'Gece Modu', desc: 'Yumuşak tizler, rahat gece dinlemesi' },
];

export const EqualizerSheet: React.FC<EqualizerSheetProps> = ({
  open,
  onClose,
  volume,
  isMuted,
  eqPreset,
  onVolumeChange,
  onToggleMute,
  onEqPresetChange,
}) => {
  const pct = isMuted ? 0 : Math.round(volume * 100);

  return (
    <SheetShell
      open={open}
      onClose={onClose}
      title="Ses ve Ekolayzer"
      subtitle="Ses düzeyini ve dinleme profilini ayarla."
    >
      <div className="space-y-5">
        <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">Ses seviyesi</span>
            <span className="text-sm font-bold text-rose-600 dark:text-rose-400 tabular-nums">
              %{pct}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={isMuted ? 'Sesi aç' : 'Sessize al'}
              className={`min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center transition cursor-pointer shrink-0 ${
                isMuted
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-white dark:bg-white/10 text-slate-700 dark:text-white border border-slate-200 dark:border-white/10'
              }`}
            >
              {isMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={pct}
              aria-label="Ses seviyesi"
              onChange={(e) => onVolumeChange(Number(e.target.value) / 100)}
              className="w-full accent-rose-600 cursor-pointer h-2"
            />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold tracking-wider uppercase text-slate-500 dark:text-slate-400 px-1">
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Ses profili</span>
          </div>
          <div className="grid grid-cols-1 gap-2">
            {EQ_OPTIONS.map((opt) => {
              const active = eqPreset === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onEqPresetChange(opt.id)}
                  className={`w-full min-h-[56px] px-4 py-2.5 rounded-2xl border text-left flex items-center justify-between transition cursor-pointer ${
                    active
                      ? 'bg-rose-600 border-rose-500 text-white shadow-sm'
                      : 'bg-slate-50 dark:bg-white/5 border-slate-200 dark:border-white/10 hover:bg-slate-100 dark:hover:bg-white/10'
                  }`}
                >
                  <div>
                    <div className="text-sm font-bold">{opt.label}</div>
                    <div
                      className={`text-xs mt-0.5 ${
                        active ? 'text-rose-100' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {opt.desc}
                    </div>
                  </div>
                  {active && <Check className="w-5 h-5 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </SheetShell>
  );
};

/* ---------------- Song History Sheet ---------------- */
interface SongHistorySheetProps {
  open: boolean;
  onClose: () => void;
  history: SongHistoryEntry[];
  onCopySong: (song: string) => void;
  onClearHistory: () => void;
}

export const SongHistorySheet: React.FC<SongHistorySheetProps> = ({
  open,
  onClose,
  history,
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

              return (
                <div key={entry.id} className="py-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-bold truncate">{entry.song}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        {entry.stationName} · {timeStr}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onCopySong(entry.song)}
                      aria-label="Şarkı adını kopyala"
                      className="min-w-[38px] min-h-[38px] rounded-xl bg-slate-100 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/15 flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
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

