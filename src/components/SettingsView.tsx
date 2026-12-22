import React from 'react';
import {
  AlarmClock,
  BarChart3,
  BellRing,
  Car,
  ChevronRight,
  Cloud,
  CloudOff,
  DatabaseBackup,
  Disc,
  Gauge,
  Heart,
  Keyboard,
  ListMusic,
  LogIn,
  LogOut,
  Moon,
  PlusCircle,
  Sliders,
  Trash2,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AccentColor,
  AlarmConfig,
  EqPresetId,
  SortMode,
  ThemeMode,
  ThemeSchedule,
} from '../types/radio';
import type { CloudSyncState } from '../hooks/useCloudSync';
import { EQ_PRESETS } from './EqualizerModal';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsViewProps {
  themeMode: ThemeMode;
  onThemeChange: (mode: ThemeMode) => void;
  themeSchedule: ThemeSchedule;
  onThemeScheduleChange: (schedule: ThemeSchedule) => void;
  accentColor: AccentColor;
  onAccentChange: (color: AccentColor) => void;
  oledMode?: boolean;
  onToggleOled?: () => void;
  eqPreset: EqPresetId;
  sortMode: SortMode;
  onSortChange: (mode: SortMode) => void;
  selectedCity: string;
  onCityChange: (city: string) => void;
  cityCounts: { name: string; count: number }[];
  alarm: AlarmConfig | null;
  customCount: number;
  songHistoryCount: number;
  likedSongsCount: number;
  recordingsCount: number;
  tvRemindersCount: number;
  dataSaverMode: boolean;
  onToggleDataSaver: () => void;
  user: User | null;
  authReady: boolean;
  syncState: CloudSyncState;
  onSignIn: () => void;
  onSignOut: () => void;
  onOpenAlarm: () => void;
  onOpenSleep: () => void;
  onOpenCarMode: () => void;
  onOpenSongHistory: () => void;
  onOpenLikedSongs: () => void;
  onOpenRecordings: () => void;
  onOpenTvReminders: () => void;
  onOpenAddRadio: () => void;
  onOpenStats: () => void;
  onOpenBackup: () => void;
  onClearCache: () => void;
  onOpenEqualizer: () => void;
}

const ACCENT_PALETTES: { id: AccentColor; label: string; swatch: string }[] = [
  { id: 'rose', label: 'Gül', swatch: '#e11d48' },
  { id: 'blue', label: 'Neon Mavi', swatch: '#0284c7' },
  { id: 'emerald', label: 'Zümrüt', swatch: '#059669' },
  { id: 'amber', label: 'Kehribar', swatch: '#d97706' },
  { id: 'violet', label: 'Mor', swatch: '#7c3aed' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  themeMode,
  onThemeChange,
  themeSchedule,
  onThemeScheduleChange,
  accentColor,
  onAccentChange,
  oledMode = false,
  onToggleOled,
  eqPreset,
  sortMode,
  onSortChange,
  selectedCity,
  onCityChange,
  cityCounts,
  alarm,
  customCount,
  songHistoryCount,
  likedSongsCount,
  recordingsCount,
  tvRemindersCount,
  dataSaverMode,
  onToggleDataSaver,
  user,
  authReady,
  syncState,
  onSignIn,
  onSignOut,
  onOpenAlarm,
  onOpenSleep,
  onOpenCarMode,
  onOpenSongHistory,
  onOpenLikedSongs,
  onOpenRecordings,
  onOpenTvReminders,
  onOpenAddRadio,
  onOpenStats,
  onOpenBackup,
  onClearCache,
  onOpenEqualizer,
}) => {
  const syncLabel =
    syncState === 'synced'
      ? 'Eşitlendi'
      : syncState === 'syncing'
      ? 'Eşitleniyor…'
      : syncState === 'connecting'
      ? 'Bağlanıyor…'
      : syncState === 'error'
      ? 'Eşitleme hatası'
      : 'Kapalı';

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div>
        <h2 className="text-2xl font-extrabold tracking-tight">Ayarlar</h2>
        <p className="text-sm text-stone-500 dark:text-stone-400 mt-1">
          TR+ · Bulut eşitleme, ses, görünüm ve veri yönetimi
        </p>
      </div>

      {/* Bulut Eşitleme */}
      <section>
        <h3 className="text-xs font-bold tracking-wider uppercase text-stone-500 dark:text-stone-400 px-1 mb-2">
          Cihazlar Arası Eşitleme
        </h3>
        <div className="surface-card rounded-3xl border p-4 space-y-3">
          {user ? (
            <>
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/15 flex items-center justify-center shrink-0">
                    <Cloud className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold truncate">
                      {user.displayName || 'Google Hesabı'}
                    </div>
                    <div className="text-xs text-stone-500 dark:text-stone-400 truncate">
                      {user.email} · {syncLabel}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="min-h-[40px] px-3.5 rounded-xl border border-stone-200 dark:border-white/10 hover:bg-stone-100 dark:hover:bg-white/10 text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Çıkış yap</span>
                </button>
              </div>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Favorilerin, özel radyoların, son dinlenenlerin, alarmın ve ses tercihlerin tüm cihazlarında otomatik güncellenir.
              </p>
            </>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-stone-100 dark:bg-white/10 text-stone-600 dark:text-stone-300 flex items-center justify-center shrink-0">
                  <CloudOff className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-bold">Google ile otomatik eşitle</div>
                  <div className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                    Favorilerini ve eklediğin radyoları telefon ve bilgisayar arasında senkronize tut.
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={!authReady}
                onClick={onSignIn}
                className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer shrink-0 shadow-xs transition-colors"
              >
                <LogIn className="w-4 h-4" />
                <span>Google ile giriş yap</span>
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Görünüm */}
      <section>
        <h3 className="text-xs font-bold tracking-wider uppercase text-stone-500 dark:text-stone-400 px-1 mb-2">
          Görünüm ve Kişiselleştirme
        </h3>
        <div className="surface-card rounded-3xl border p-4 space-y-4">
          <div>
            <div className="text-sm font-semibold mb-2.5">Tema Modu</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-xl bg-stone-100 dark:bg-white/[0.05] border border-stone-200/60 dark:border-white/[0.05]">
              {(
                [
                  ['auto', 'Otomatik'],
                  ['schedule', 'Saatlik'],
                  ['light', 'Açık'],
                  ['dark', 'Koyu'],
                ] as [ThemeMode, string][]
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onThemeChange(mode)}
                  className={`min-h-[40px] rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                    themeMode === mode
                      ? 'bg-rose-600 text-white shadow-xs'
                      : 'text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {themeMode === 'schedule' && (
              <div className="mt-3 pt-3 border-t border-stone-100 dark:border-white/[0.06] grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-semibold text-stone-500 dark:text-stone-400">
                    Koyu mod başlangıç
                  </span>
                  <input
                    type="time"
                    value={themeSchedule.darkStart}
                    onChange={(e) =>
                      onThemeScheduleChange({ ...themeSchedule, darkStart: e.target.value || '19:00' })
                    }
                    className="mt-1 w-full min-h-[40px] rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-white/5 px-3 text-sm font-semibold tabular-nums outline-none focus:border-rose-500"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-semibold text-stone-500 dark:text-stone-400">
                    Koyu mod bitiş
                  </span>
                  <input
                    type="time"
                    value={themeSchedule.darkEnd}
                    onChange={(e) =>
                      onThemeScheduleChange({ ...themeSchedule, darkEnd: e.target.value || '07:00' })
                    }
                    className="mt-1 w-full min-h-[40px] rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-white/5 px-3 text-sm font-semibold tabular-nums outline-none focus:border-rose-500"
                  />
                </label>
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-stone-100 dark:border-white/[0.06]">
            <div className="text-sm font-semibold mb-2.5">Tema Rengi</div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {ACCENT_PALETTES.map((palette) => {
                const active = accentColor === palette.id;
                return (
                  <button
                    key={palette.id}
                    type="button"
                    onClick={() => onAccentChange(palette.id)}
                    className={`min-h-[42px] px-3 rounded-xl border text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer ${
                      active
                        ? 'border-rose-500 bg-rose-500/12 text-rose-700 dark:text-rose-300 ring-1 ring-rose-500/25'
                        : 'border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-white/[0.03] text-stone-700 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-white/[0.07]'
                    }`}
                  >
                    <span
                      className="w-4 h-4 rounded-full shrink-0 ring-1 ring-black/15"
                      style={{ backgroundColor: palette.swatch }}
                    />
                    <span className="truncate">{palette.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {onToggleOled && (
            <div className="pt-3 border-t border-stone-100 dark:border-white/[0.06] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold">OLED Tam Siyah Mod</div>
                <div className="text-xs text-stone-500 dark:text-stone-400">
                  Koyu temada arka planı tam siyah (#000) yaparak gece kullanımında pil tasarrufu sağlar.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={oledMode}
                aria-label="OLED Tam Siyah Mod"
                onClick={onToggleOled}
                className={`relative w-12 h-7 rounded-full transition-colors cursor-pointer shrink-0 ${
                  oledMode ? 'bg-rose-600' : 'bg-stone-300 dark:bg-white/15'
                }`}
              >
                <span
                  className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                    oledMode ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Dinleme ve Ses */}
      <section>
        <h3 className="text-xs font-bold tracking-wider uppercase text-stone-500 dark:text-stone-400 px-1 mb-2">
          Dinleme ve Ses
        </h3>
        <div className="surface-card rounded-3xl border divide-y divide-stone-100 dark:divide-white/[0.06] overflow-hidden">

          <button
            type="button"
            onClick={onOpenEqualizer}
            className="w-full flex items-center justify-between px-4 py-3.5 min-h-[54px] hover:bg-stone-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer text-left"
          >
            <span className="flex items-center gap-3 text-[15px] font-medium">
              <Sliders className="w-4 h-4 text-rose-500" />
              <span>Ses ekolayzırı & modlar</span>
            </span>
            <span className="flex items-center gap-1 text-sm text-stone-500 dark:text-stone-400">
              <span className="text-xs">
                {EQ_PRESETS.find((p) => p.id === eqPreset)?.name || 'Normal'}
              </span>
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenCarMode}
            className="w-full flex items-center justify-between px-4 py-3.5 min-h-[54px] hover:bg-stone-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer text-left"
          >
            <span className="flex items-center gap-3 text-[15px] font-medium">
              <Car className="w-4 h-4 text-rose-500" />
              <span>Sürüş modu</span>
            </span>
            <ChevronRight className="w-4 h-4 text-stone-400" />
          </button>

          <button
            type="button"
            onClick={onOpenSongHistory}
            className="w-full flex items-center justify-between px-4 py-3.5 min-h-[54px] hover:bg-stone-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer text-left"
          >
            <span className="flex items-center gap-3 text-[15px] font-medium">
              <ListMusic className="w-4 h-4 text-rose-500" />
              <span>Çalan şarkı geçmişi</span>
            </span>
            <span className="flex items-center gap-1 text-sm text-stone-500 dark:text-stone-400 tabular-nums">
              {songHistoryCount > 0 ? `${songHistoryCount} şarkı` : ''}
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenLikedSongs}
            className="w-full flex items-center justify-between px-4 py-3.5 min-h-[54px] hover:bg-stone-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer text-left"
          >
            <span className="flex items-center gap-3 text-[15px] font-medium">
              <Heart className="w-4 h-4 text-rose-500" />
              <span>Beğenilen şarkılar</span>
            </span>
            <span className="flex items-center gap-1 text-sm text-stone-500 dark:text-stone-400 tabular-nums">
              {likedSongsCount > 0 ? `${likedSongsCount} şarkı` : ''}
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenRecordings}
            className="w-full flex items-center justify-between px-4 py-3.5 min-h-[54px] hover:bg-stone-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer text-left"
          >
            <span className="flex items-center gap-3 text-[15px] font-medium">
              <Disc className="w-4 h-4 text-rose-500" />
              <span>Radyo kayıtlarım</span>
            </span>
            <span className="flex items-center gap-1 text-sm text-stone-500 dark:text-stone-400 tabular-nums">
              {recordingsCount > 0 ? `${recordingsCount} kayıt` : ''}
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenTvReminders}
            className="w-full flex items-center justify-between px-4 py-3.5 min-h-[54px] hover:bg-stone-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer text-left"
          >
            <span className="flex items-center gap-3 text-[15px] font-medium">
              <BellRing className="w-4 h-4 text-rose-500" />
              <span>TV program hatırlatıcıları</span>
            </span>
            <span className="flex items-center gap-1 text-sm text-stone-500 dark:text-stone-400 tabular-nums">
              {tvRemindersCount > 0 ? `${tvRemindersCount} aktif` : ''}
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={dataSaverMode}
            onClick={onToggleDataSaver}
            className="w-full flex items-center justify-between gap-4 px-4 py-3.5 min-h-[54px] hover:bg-stone-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer text-left"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Gauge className="w-4 h-4 text-emerald-500 shrink-0" />
              <div className="min-w-0">
                <div className="text-[15px] font-medium">Veri tasarrufu / Düşük internet</div>
                <div className="text-xs text-stone-500 dark:text-stone-400 truncate">
                  TV kalitesini düşürür, daha az mobil veri kullanır
                </div>
              </div>
            </div>
            <span
              className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                dataSaverMode ? 'bg-emerald-500 justify-end' : 'bg-stone-300 dark:bg-white/20 justify-start'
              }`}
            >
              <span className="w-5 h-5 rounded-full bg-white shadow-xs" />
            </span>
          </button>

          <div className="flex items-center justify-between gap-4 px-4 py-3.5 min-h-[54px]">
            <span className="text-[15px] font-medium">Sıralama</span>
            <select
              aria-label="Sıralama"
              value={sortMode}
              onChange={(e) => onSortChange(e.target.value as SortMode)}
              className="min-h-[38px] rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#1e242f] px-3 text-sm font-medium outline-none"
            >
              <option value="az">A → Z</option>
              <option value="pop">En popüler</option>
              <option value="q">En kaliteli</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-4 px-4 py-3.5 min-h-[54px]">
            <span className="text-[15px] font-medium">Şehir filtresi</span>
            <select
              aria-label="Şehir filtresi"
              value={selectedCity}
              onChange={(e) => onCityChange(e.target.value)}
              className="max-w-[190px] min-h-[38px] rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#1e242f] px-3 text-sm font-medium outline-none"
            >
              <option value="">Tüm şehirler</option>
              {cityCounts.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name} ({c.count})
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={onOpenAlarm}
            className="w-full flex items-center justify-between px-4 py-3.5 min-h-[54px] hover:bg-stone-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer text-left"
          >
            <span className="flex items-center gap-3 text-[15px] font-medium">
              <AlarmClock className="w-4 h-4 text-rose-500" />
              <span>Alarm</span>
            </span>
            <span className="flex items-center gap-1 text-sm text-stone-500 dark:text-stone-400 tabular-nums">
              {alarm ? alarm.time : 'Kapalı'}
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenSleep}
            className="w-full flex items-center justify-between px-4 py-3.5 min-h-[54px] hover:bg-stone-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer text-left"
          >
            <span className="flex items-center gap-3 text-[15px] font-medium">
              <Moon className="w-4 h-4 text-rose-500" />
              <span>Uyku zamanlayıcısı</span>
            </span>
            <ChevronRight className="w-4 h-4 text-stone-400" />
          </button>
        </div>
      </section>

      {/* Radyolarım */}
      <section>
        <h3 className="text-xs font-bold tracking-wider uppercase text-stone-500 dark:text-stone-400 px-1 mb-2">
          Radyolarım
        </h3>
        <div className="surface-card rounded-3xl border divide-y divide-stone-100 dark:divide-white/[0.06] overflow-hidden">
          <button
            type="button"
            onClick={onOpenAddRadio}
            className="w-full flex items-center justify-between px-4 py-3.5 min-h-[54px] hover:bg-stone-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer text-left"
          >
            <span className="flex items-center gap-3 text-[15px] font-medium">
              <PlusCircle className="w-4 h-4 text-rose-500" />
              <span>Radyo ekle</span>
            </span>
            <span className="flex items-center gap-1 text-sm text-stone-500 dark:text-stone-400 tabular-nums">
              {customCount > 0 ? `${customCount} radyo` : ''}
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>
        </div>
      </section>

      {/* Masaüstü Klavye Kısayolları */}
      <section className="hidden lg:block">
        <h3 className="text-xs font-bold tracking-wider uppercase text-stone-500 dark:text-stone-400 px-1 mb-2">
          Klavye Kısayolları
        </h3>
        <div className="surface-card rounded-3xl border p-4 space-y-2.5 text-sm">
          <div className="flex items-center gap-2 font-semibold text-stone-700 dark:text-stone-200">
            <Keyboard className="w-4 h-4 text-rose-500" />
            <span>Hızlı Kontrol Tuşları</span>
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs text-stone-600 dark:text-stone-300 pt-1">
            <div className="flex items-center justify-between">
              <span>Oynat / Duraklat</span>
              <kbd className="px-2 py-0.5 rounded-md bg-stone-100 dark:bg-white/10 font-mono font-semibold">Boşluk</kbd>
            </div>
            <div className="flex items-center justify-between">
              <span>Önceki / Sonraki</span>
              <kbd className="px-2 py-0.5 rounded-md bg-stone-100 dark:bg-white/10 font-mono font-semibold">← / →</kbd>
            </div>
            <div className="flex items-center justify-between">
              <span>Ses aç / kıs</span>
              <kbd className="px-2 py-0.5 rounded-md bg-stone-100 dark:bg-white/10 font-mono font-semibold">↑ / ↓</kbd>
            </div>
            <div className="flex items-center justify-between">
              <span>Sessize al</span>
              <kbd className="px-2 py-0.5 rounded-md bg-stone-100 dark:bg-white/10 font-mono font-semibold">M</kbd>
            </div>
            <div className="flex items-center justify-between">
              <span>Favorilere ekle</span>
              <kbd className="px-2 py-0.5 rounded-md bg-stone-100 dark:bg-white/10 font-mono font-semibold">F</kbd>
            </div>
            <div className="flex items-center justify-between">
              <span>Sürüş modu</span>
              <kbd className="px-2 py-0.5 rounded-md bg-stone-100 dark:bg-white/10 font-mono font-semibold">D</kbd>
            </div>
          </div>
        </div>
      </section>

      {/* Uygulama & Veri */}
      <section>
        <h3 className="text-xs font-bold tracking-wider uppercase text-stone-500 dark:text-stone-400 px-1 mb-2">
          Veri ve Uygulama
        </h3>
        <div className="surface-card rounded-3xl border divide-y divide-stone-100 dark:divide-white/[0.06] overflow-hidden">
          <PWAInstallButton variant="settings" />

          <button
            type="button"
            onClick={onOpenStats}
            className="w-full flex items-center justify-between px-4 py-3.5 min-h-[54px] hover:bg-stone-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer text-left"
          >
            <span className="flex items-center gap-3 text-[15px] font-medium">
              <BarChart3 className="w-4 h-4 text-stone-400" />
              <span>Dinleme istatistikleri</span>
            </span>
            <ChevronRight className="w-4 h-4 text-stone-400" />
          </button>

          <button
            type="button"
            onClick={onOpenBackup}
            className="w-full flex items-center justify-between px-4 py-3.5 min-h-[54px] hover:bg-stone-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer text-left"
          >
            <span className="flex items-center gap-3 text-[15px] font-medium">
              <DatabaseBackup className="w-4 h-4 text-stone-400" />
              <span>Yedekle / Geri yükle</span>
            </span>
            <ChevronRight className="w-4 h-4 text-stone-400" />
          </button>

          <button
            type="button"
            onClick={onClearCache}
            className="w-full flex items-center justify-between px-4 py-3.5 min-h-[54px] hover:bg-stone-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer text-left"
          >
            <span className="flex items-center gap-3 text-[15px] font-medium">
              <Trash2 className="w-4 h-4 text-stone-400" />
              <span>Liste önbelleğini temizle</span>
            </span>
            <ChevronRight className="w-4 h-4 text-stone-400" />
          </button>
        </div>
      </section>

      <section className="pb-4">
        <div className="surface-card rounded-3xl border divide-y divide-stone-100 dark:divide-white/[0.06] overflow-hidden text-sm">
          <div className="flex items-center justify-between px-4 py-3">
            <span className="text-stone-600 dark:text-stone-300">Radyo kaynağı</span>
            <span className="text-stone-500 dark:text-stone-400">Radio Browser</span>
          </div>
          <div className="flex items-center justify-between px-4 py-3">
            <span className="text-stone-600 dark:text-stone-300">Kayıtlı depolama</span>
            <span className="text-stone-500 dark:text-stone-400">
              {user ? 'Bulut + Cihaz içi' : 'Cihaz içi'}
            </span>
          </div>
        </div>
      </section>
    </div>
  );
};
