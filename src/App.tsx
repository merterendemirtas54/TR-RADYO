import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlarmClock,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bookmark,
  Car,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  ExternalLink,
  Folder,
  FolderPlus,
  Heart,
  History,
  LayoutGrid,
  ListMusic,
  ListPlus,
  ListVideo,
  Loader2,
  Moon,
  Music2,
  Pause,
  Pencil,
  Pin,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Search,
  Settings,
  Shuffle,
  Trash2,
  Tv,
  Users,
  Volume2,
  VolumeX,
  X,
  Youtube,
} from 'lucide-react';
import { EQ_PRESETS, EqualizerModal } from './components/EqualizerModal';
import { CarMode } from './components/CarMode';
import { DiscoverView } from './components/DiscoverView';
import { FullScreenPlayer } from './components/FullScreenPlayer';
import {
  MusicPlayer,
  PlaylistPickerSheet,
  type MusicRepeatMode,
} from './components/MusicPlayer';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import {
  AddRadioSheet,
  AlarmSheet,
  BackupSheet,
  FolderAssignSheet,
  LikedSongsSheet,
  RecordingsSheet,
  SleepTimerSheet,
  SongHistorySheet,
  StationInfoSheet,
  StatsSheet,
  TvRemindersSheet,
} from './components/Sheets';
import { LiquidTabBar } from './components/LiquidTabBar';
import { QuickSearchModal } from './components/QuickSearchModal';
import { SettingsView } from './components/SettingsView';
import { SplashScreen } from './components/SplashScreen';
import { StationLogo } from './components/StationLogo';
import { TvLogo } from './components/TvLogo';
import { TvPlayer } from './components/TvPlayer';
import { YouTubePlayer } from './components/YouTubePlayer';
import { useCloudSync, type SyncablePreferences } from './hooks/useCloudSync';
import { resolveFullTrackByQuery, warmYtWatch, youtubeVideoToMusicTrack } from './utils/music';
import {
  getSharedMusicAudioEl,
  setPlaybackAudioSession,
  setSharedMusicFadeGain,
  startSharedKeepaliveAudio,
  stopSharedKeepaliveAudio,
  stopSharedMusicAudio,
  unlockSharedMusicAudio,
} from './utils/backgroundAudio';
import { iosMusicEqPlayer } from './utils/iosMusicEqPlayer';
import type {
  AccentColor,
  AlarmConfig,
  ChartSong,
  CustomStationRecord,
  EqPresetId,
  FavoriteFolder,
  LikedSong,
  ListeningStats,
  MusicPlaylist,
  MusicTrack,
  RadioRecording,
  RadioStation,
  RawTvChannel,
  SongHistoryEntry,
  SortMode,
  TabId,
  ThemeMode,
  ThemeSchedule,
  TvChannel,
  TvEpgNow,
  TvReminder,
  YouTubeChannelDetails,
  YouTubeChannelItem,
  YouTubeChannelTab,
  YouTubeDateFilter,
  YouTubeDurationFilter,
  YouTubeVideo,
} from './types/radio';
import {
  extractYouTubeChannelTarget,
  extractYouTubeVideoId,
  GENRES,
  getLogoSources,
  getPlayableUrl,
  getPrimaryTurkishStationTag,
  isIosDevice,
  isSameOriginUrl,
  getStationColor,
  getStationHue,
  getStationMonogram,
  normalizeStations,
  normalizeTvChannels,
  parseTvM3uFallback,
  PROVINCES,
  stationMatchesGenre,
  TV_CATEGORIES,
  YOUTUBE_CATEGORIES,
} from './utils/turkish';
import { getSilentKeepaliveWavUrl, IosWebAudioStreamPlayer } from './utils/iosWebAudioStream';
import {
  deleteRecordingFromDb,
  loadRecordingsFromDb,
  saveRecordingToDb,
  startNodeRecording,
  type ActiveRecordingSession,
} from './utils/radioRecorder';


const FALLBACK_HOSTS = ['de1', 'de2', 'nl1', 'at1', 'fi1'];

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

function getDayKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`;
}

function parseMinutes(hhmm: string, fallback: number): number {
  const m = /^([0-9]{2}):([0-9]{2})$/.exec(hhmm);
  if (!m) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
}

function isDarkBySchedule(schedule: ThemeSchedule, now = new Date()): boolean {
  const startMin = parseMinutes(schedule.darkStart, 19 * 60);
  const endMin = parseMinutes(schedule.darkEnd, 7 * 60);
  const curMin = now.getHours() * 60 + now.getMinutes();
  if (startMin === endMin) return true;
  if (startMin < endMin) return curMin >= startMin && curMin < endMin;
  return curMin >= startMin || curMin < endMin;
}

function normalizeTvEpgLookup(name: string): string {
  const key = String(name || '')
    .toLowerCase()
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/\b(hd|fhd|uhd|4k|sd|tv|tr|turkiye|turkey)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
  if (key === 'now') return 'fox';
  if (key === 'tv360') return '360';
  if (key === 'sozcu') return 'szc';
  return key;
}

let initialRadioCacheRead = false;
let initialRadioCacheValue: Partial<RadioStation>[] = [];
function getInitialRadioCache(): Partial<RadioStation>[] {
  if (!initialRadioCacheRead) {
    initialRadioCacheRead = true;
    const cached = readJsonStorage<{ t: number; d: Partial<RadioStation>[] } | null>('radyo_cache', null);
    initialRadioCacheValue = cached && Array.isArray(cached.d) && cached.d.length > 0 ? cached.d : [];
  }
  return initialRadioCacheValue;
}

let initialTvCacheRead = false;
let initialTvCacheValue: Partial<RawTvChannel>[] = [];
function getInitialTvCache(): Partial<RawTvChannel>[] {
  if (!initialTvCacheRead) {
    initialTvCacheRead = true;
    const cached = readJsonStorage<{ t: number; d: Partial<RawTvChannel>[] } | null>('radyo_tv_cache', null);
    initialTvCacheValue = cached && Array.isArray(cached.d) && cached.d.length > 0 ? cached.d : [];
  }
  return initialTvCacheValue;
}

export default function App() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [audioElKey, setAudioElKey] = useState(0);

  // Station data & loading state (single JSON parse from cache for instant cold start)
  const [rawStations, setRawStations] = useState<Partial<RadioStation>[]>(() => getInitialRadioCache());
  const [loading, setLoading] = useState<boolean>(() => getInitialRadioCache().length === 0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState<boolean>(() => getInitialRadioCache().length > 0);

  // User persisted state
  const [favorites, setFavorites] = useState<string[]>(() =>
    readJsonStorage<string[]>('radyoFavoriler', [])
  );
  const [favoriteFolders, setFavoriteFolders] = useState<FavoriteFolder[]>(() =>
    readJsonStorage<FavoriteFolder[]>('radyo_fav_folders', [])
  );
  const [activeFavFolderId, setActiveFavFolderId] = useState<string>('all');
  const [folderTarget, setFolderTarget] = useState<{ key: string; name: string } | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameFolderName, setRenameFolderName] = useState('');

  const [recents, setRecents] = useState<string[]>(() =>
    readJsonStorage<string[]>('radyo_recents', [])
  );
  const [customStations, setCustomStations] = useState<CustomStationRecord[]>(() =>
    readJsonStorage<CustomStationRecord[]>('radyo_custom', [])
  );
  const [alarm, setAlarm] = useState<AlarmConfig | null>(() =>
    readJsonStorage<AlarmConfig | null>('radyo_alarm', null)
  );
  const [stats, setStats] = useState<ListeningStats>(() => {
    const stored = readJsonStorage<Partial<ListeningStats>>('radyo_stats', {});
    return {
      total: Number(stored.total) || 0,
      st: stored.st || {},
      days: stored.days || {},
    };
  });
  const [oledMode, setOledMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('radyo_oled_mode') === 'true';
    } catch {
      return false;
    }
  });
  const toggleOledMode = useCallback(() => {
    setOledMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('radyo_oled_mode', String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    try {
      const m = localStorage.getItem('radyo_theme_mode');
      if (m === 'auto' || m === 'schedule' || m === 'light' || m === 'dark') return m;
      const legacy = localStorage.getItem('radyo_theme');
      if (legacy === 'light' || legacy === 'dark') return legacy;
    } catch {
      // ignore
    }
    return 'auto';
  });
  const [themeSchedule, setThemeSchedule] = useState<ThemeSchedule>(() =>
    readJsonStorage<ThemeSchedule>('radyo_theme_schedule', { darkStart: '19:00', darkEnd: '07:00' })
  );
  const [accentColor, setAccentColor] = useState<AccentColor>(() => {
    try {
      const a = localStorage.getItem('radyo_accent_color');
      if (a === 'rose' || a === 'blue' || a === 'emerald' || a === 'amber' || a === 'violet') {
        return a;
      }
    } catch {
      // ignore
    }
    return 'rose';
  });
  const [volume, setVolume] = useState<number>(() => {
    const v = readJsonStorage<number>('radyo_volume', 1);
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
  });
  const [isMuted, setIsMuted] = useState<boolean>(() =>
    readJsonStorage<boolean>('radyo_muted', false)
  );
  const [songHistory, setSongHistory] = useState<SongHistoryEntry[]>(() =>
    readJsonStorage<SongHistoryEntry[]>('radyo_song_history', [])
  );

  // TV channels state (single JSON parse from cache if available)
  const [rawTvChannels, setRawTvChannels] = useState<Partial<RawTvChannel>[]>(() => getInitialTvCache());
  const [tvLoading, setTvLoading] = useState<boolean>(() => getInitialTvCache().length === 0);
  const [tvLoadError, setTvLoadError] = useState<string | null>(null);
  const [activeTvCategory, setActiveTvCategory] = useState<string>('all');
  const [currentTvChannel, setCurrentTvChannel] = useState<TvChannel | null>(null);

  // YouTube state
  const [ytSubView, setYtSubView] = useState<'discover' | 'subscriptions' | 'watchlater' | 'history'>('discover');
  const [ytVideos, setYtVideos] = useState<YouTubeVideo[]>([]);
  const [ytShorts, setYtShorts] = useState<YouTubeVideo[]>([]);
  const [ytChannels, setYtChannels] = useState<YouTubeChannelItem[]>([]);
  const [ytSearchContinuation, setYtSearchContinuation] = useState<string | null>(null);
  const [ytLoading, setYtLoading] = useState(false);
  const [ytLoadingMore, setYtLoadingMore] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);
  const [activeYtCategory, setActiveYtCategory] = useState<string>('all');
  const [ytSearchType, setYtSearchType] = useState<'all' | 'videos' | 'channels' | 'live' | 'shorts'>('all');
  const [ytSearchSort, setYtSearchSort] = useState<'relevance' | 'date' | 'views'>('relevance');
  const [ytSearchDuration, setYtSearchDuration] = useState<YouTubeDurationFilter>('all');
  const [ytSearchDate, setYtSearchDate] = useState<YouTubeDateFilter>('all');
  const [ytSearchInput, setYtSearchInput] = useState('');
  const [ytSubmittedQuery, setYtSubmittedQuery] = useState('');
  const [ytSuggestions, setYtSuggestions] = useState<string[]>([]);
  const [ytSuggestOpen, setYtSuggestOpen] = useState(false);
  const [ytRecentSearches, setYtRecentSearches] = useState<string[]>(() =>
    readJsonStorage<string[]>('radyo_yt_searches', [])
  );
  const [ytSavedVideos, setYtSavedVideos] = useState<Record<string, YouTubeVideo>>(() =>
    readJsonStorage<Record<string, YouTubeVideo>>('radyo_yt_saved', {})
  );
  const [ytWatchLater, setYtWatchLater] = useState<YouTubeVideo[]>(() =>
    readJsonStorage<YouTubeVideo[]>('radyo_yt_watchlater', [])
  );
  const [ytWatchHistory, setYtWatchHistory] = useState<YouTubeVideo[]>(() =>
    readJsonStorage<YouTubeVideo[]>('radyo_yt_history', [])
  );
  const [ytQueue, setYtQueue] = useState<YouTubeVideo[]>([]);
  const [ytSubscribedChannels, setYtSubscribedChannels] = useState<YouTubeChannelItem[]>(() =>
    readJsonStorage<YouTubeChannelItem[]>('radyo_yt_channels', [])
  );
  const [ytSubFeedVideos, setYtSubFeedVideos] = useState<YouTubeVideo[]>([]);
  const [ytSubFeedLoading, setYtSubFeedLoading] = useState(false);
  const [ytActiveChannelTarget, setYtActiveChannelTarget] = useState<string | null>(null);
  const [ytChannelTab, setYtChannelTab] = useState<YouTubeChannelTab>('videos');
  const [ytChannelDetails, setYtChannelDetails] = useState<YouTubeChannelDetails | null>(null);
  const [ytChannelVideos, setYtChannelVideos] = useState<YouTubeVideo[]>([]);
  const [ytChannelContinuation, setYtChannelContinuation] = useState<string | null>(null);
  const [ytChannelLoading, setYtChannelLoading] = useState(false);
  const [ytChannelLoadingMore, setYtChannelLoadingMore] = useState(false);
  const [ytChannelError, setYtChannelError] = useState<string | null>(null);
  const [ytChannelReloadKey, setYtChannelReloadKey] = useState(0);
  const [ytChannelAvailableTabs, setYtChannelAvailableTabs] = useState<YouTubeChannelTab[]>([]);
  const [ytChannelFilter, setYtChannelFilter] = useState('');
  const [currentYtVideo, setCurrentYtVideo] = useState<YouTubeVideo | null>(null);
  const [ytLoadedOnce, setYtLoadedOnce] = useState(false);

  // Last-played per media source (so mini-player adapts to the active section)
  const [lastTvId, setLastTvId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('radyo_last_tv');
      if (saved) return saved;
    } catch {
      // ignore
    }
    const rec = readJsonStorage<string[]>('radyo_recents', []).find((id) => id.startsWith('tv:'));
    return rec ? rec.slice(3) : '';
  });
  const [lastYtId, setLastYtId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('radyo_last_yt');
      if (saved) return saved;
    } catch {
      // ignore
    }
    const rec = readJsonStorage<string[]>('radyo_recents', []).find((id) => id.startsWith('yt:'));
    return rec ? rec.slice(3) : '';
  });
  const [lastMediaType, setLastMediaType] = useState<'radio' | 'tv' | 'youtube'>(() => {
    try {
      const m = localStorage.getItem('radyo_last_media_type');
      if (m === 'radio' || m === 'tv' || m === 'youtube') return m;
    } catch {
      // ignore
    }
    return 'radio';
  });

  // Navigation & filters
  const [activeTab, setActiveTabState] = useState<TabId>('all');
  const [navTab, setNavTab] = useState<TabId>('all');
  const tabScrollRef = useRef<Partial<Record<TabId, number>>>({});
  const setActiveTab = useCallback((next: TabId) => {
    setNavTab(next);
    if (next === activeTab) return;
    tabScrollRef.current[activeTab] = window.scrollY;
    React.startTransition(() => {
      setActiveTabState(next);
    });
  }, [activeTab]);
  useEffect(() => {
    setNavTab(activeTab);
    const savedY = tabScrollRef.current[activeTab] || 0;
    const raf = requestAnimationFrame(() => {
      if (savedY > 0) {
        window.scrollTo(0, savedY);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [activeTab]);
  const [activeGenre, setActiveGenre] = useState<string>('all');
  const [showAllGenres, setShowAllGenres] = useState(false);
  const [quickDialPage, setQuickDialPage] = useState(0);
  const quickDialRef = useRef<HTMLDivElement | null>(null);
  const [resumePage, setResumePage] = useState(0);
  const resumeRef = useRef<HTMLDivElement | null>(null);
  const [tvQuickPage, setTvQuickPage] = useState(0);
  const tvQuickRef = useRef<HTMLDivElement | null>(null);
  const [hideWeakStreams, setHideWeakStreams] = useState<boolean>(() => {
    try {
      return localStorage.getItem('radyo_hide_weak') === '1';
    } catch {
      return false;
    }
  });
  const [pinnedQuickIds, setPinnedQuickIds] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('radyo_pinned_quick') || '[]');
      return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').slice(0, 10) : [];
    } catch {
      return [];
    }
  });
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('az');
  const [selectedCity, setSelectedCity] = useState('');
  const [activeScrubLetter, setActiveScrubLetter] = useState<string | null>(null);
  const [activeVisibleLetter, setActiveVisibleLetter] = useState<string>('');
  const [scrubAtTop, setScrubAtTop] = useState(false);
  const [scrubBubbleY, setScrubBubbleY] = useState<number | null>(null);
  const scrubDraggingRef = useRef(false);
  const scrubClearTimerRef = useRef<number | null>(null);
  const miniSwipeRef = useRef<{ x: number; y: number; active: boolean } | null>(null);
  const [miniDragX, setMiniDragX] = useState(0);

  // Player state
  const [currentUuid, setCurrentUuid] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [playerStatusLabel, setPlayerStatusLabel] = useState('Şimdi çalıyor');
  const [nowPlayingSongs, setNowPlayingSongs] = useState<Record<string, string>>({});
  const nowPlayingSongsRef = useRef<Record<string, string>>({});
  nowPlayingSongsRef.current = nowPlayingSongs;
  const [fullPlayerOpen, setFullPlayerOpen] = useState(false);
  const [carModeOpen, setCarModeOpen] = useState(false);

  // Floating PiP minimize states
  const [tvMinimized, setTvMinimized] = useState(false);
  const [ytMinimized, setYtMinimized] = useState(false);

  // Data Saver Mode
  const [dataSaverMode, setDataSaverMode] = useState<boolean>(() =>
    readJsonStorage<boolean>('radyo_data_saver', false)
  );

  // TV EPG & Reminders
  const [tvEpgMap, setTvEpgMap] = useState<Record<string, TvEpgNow>>({});
  const [tvReminders, setTvReminders] = useState<TvReminder[]>(() =>
    readJsonStorage<TvReminder[]>('radyo_tv_reminders', [])
  );
  const [tvRemindersOpen, setTvRemindersOpen] = useState(false);

  // Liked Songs
  const [likedSongs, setLikedSongs] = useState<LikedSong[]>(() =>
    readJsonStorage<LikedSong[]>('radyo_liked_songs', [])
  );
  const [likedSongsOpen, setLikedSongsOpen] = useState(false);

  // Live Radio Recorder (IndexedDB)
  const [recordings, setRecordings] = useState<RadioRecording[]>([]);
  const [recordingsOpen, setRecordingsOpen] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingDurationSec, setRecordingDurationSec] = useState(0);
  const activeRecordingRef = useRef<ActiveRecordingSession | null>(null);
  const recordingMetaRef = useRef<{
    stationName: string;
    stationUuid: string;
    songTitle?: string;
  } | null>(null);
  const recordingTimerRef = useRef<number | null>(null);

  // Spotify-like Music Player & Custom Playlists State
  const [musicQueue, setMusicQueue] = useState<MusicTrack[]>([]);
  const [musicIndex, setMusicIndex] = useState<number>(-1);
  const [musicPlaying, setMusicPlaying] = useState(false);
  const [musicExpanded, setMusicExpanded] = useState(false);
  const [musicShuffle, setMusicShuffle] = useState(false);
  const [musicRepeat, setMusicRepeat] = useState<MusicRepeatMode>('all');
  const [musicPlaylists, setMusicPlaylists] = useState<MusicPlaylist[]>(() =>
    readJsonStorage<MusicPlaylist[]>('radyo_music_playlists', [])
  );
  const [playlistPickerTrack, setPlaylistPickerTrack] = useState<MusicTrack | null>(null);
  const activeMusicTrack =
    musicIndex >= 0 && musicIndex < musicQueue.length ? musicQueue[musicIndex] : null;
  const activeMusicTrackRef = useRef<MusicTrack | null>(null);
  activeMusicTrackRef.current = activeMusicTrack;
  const musicPlayingRef = useRef(false);
  musicPlayingRef.current = musicPlaying;
  const [recentMusicTracks, setRecentMusicTracks] = useState<MusicTrack[]>(() =>
    readJsonStorage<MusicTrack[]>('radyo_recent_music', [])
  );

  // Equalizer state & Web Audio API
  const [eqOpen, setEqOpen] = useState(false);
  const [eqPreset, setEqPreset] = useState<EqPresetId>(() => {
    try {
      const saved = localStorage.getItem('radyo_eq_preset');
      if (
        saved === 'normal' ||
        saved === 'pop' ||
        saved === 'rock' ||
        saved === 'classic' ||
        saved === 'jazz' ||
        saved === 'bass' ||
        saved === 'vocal' ||
        saved === 'custom'
      ) {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'normal';
  });
  const [eqGains, setEqGains] = useState<number[]>(() => {
    return readJsonStorage<number[]>('radyo_eq_gains', [0, 0, 0, 0, 0]);
  });

  const isIos = useMemo(() => isIosDevice(), []);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const preGainRef = useRef<GainNode | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const filtersRef = useRef<BiquadFilterNode[]>([]);
  const iosPlayerRef = useRef<IosWebAudioStreamPlayer | null>(null);
  const iosKeepaliveAudioRef = useRef<HTMLAudioElement | null>(null);
  const iosStreamActiveRef = useRef(false);
  const currentStationRef = useRef<RadioStation | null>(null);
  const eqPresetRef = useRef<EqPresetId>(eqPreset);
  eqPresetRef.current = eqPreset;
  const eqGainsRef = useRef<number[]>(eqGains);
  eqGainsRef.current = eqGains;
  const volumeRef = useRef<number>(volume);
  volumeRef.current = volume;
  const isMutedRef = useRef<boolean>(isMuted);
  isMutedRef.current = isMuted;
  const bypassProxyStationRef = useRef<string | null>(null);
  const pendingResumeUrlRef = useRef<string | null>(null);
  const radioHlsRef = useRef<Hls | null>(null);
  const wantPlayingRef = useRef(false);
  const eqPersistTimerRef = useRef<number | null>(null);
  const bypassNoticeShownRef = useRef<string | null>(null);

  const bypassProbeTimerRef = useRef<number | null>(null);
  const isOtherMediaActive = Boolean(activeMusicTrack || currentYtVideo || currentTvChannel);
  const otherMediaActiveRef = useRef(isOtherMediaActive);
  otherMediaActiveRef.current = isOtherMediaActive;

  const destroyRadioHls = useCallback(() => {
    if (radioHlsRef.current) {
      try {
        radioHlsRef.current.destroy();
      } catch {
        // ignore
      }
      radioHlsRef.current = null;
    }
  }, []);

  const startKeepaliveAudio = useCallback(() => {
    if (!isIos) return;
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession && nav.audioSession.type !== 'playback') {
        nav.audioSession.type = 'playback';
      }
    } catch {
      // ignore
    }
    const ka = iosKeepaliveAudioRef.current;
    if (!ka) return;
    try {
      const silentUrl = getSilentKeepaliveWavUrl();
      if (ka.src !== silentUrl) {
        ka.src = silentUrl;
      }
      ka.loop = true;
      ka.muted = false;
      ka.volume = 0.01;
      if (ka.paused) {
        ka.play().catch(() => {});
      }
    } catch {
      // ignore
    }
  }, [isIos]);

  const stopKeepaliveAudio = useCallback(() => {
    const ka = iosKeepaliveAudioRef.current;
    if (ka && !ka.paused) {
      try {
        ka.pause();
      } catch {
        // ignore
      }
    }
  }, []);

  const stopWebAudioEqStream = useCallback(() => {
    if (bypassProbeTimerRef.current) {
      window.clearTimeout(bypassProbeTimerRef.current);
      bypassProbeTimerRef.current = null;
    }
    iosStreamActiveRef.current = false;
    iosPlayerRef.current?.stop();
    stopKeepaliveAudio();
  }, [stopKeepaliveAudio]);

  const knownBypassProxyRef = useRef<Set<string>>(new Set());

  const shouldUseEqProxy = useCallback((stationUuid?: string) => {
    if (stationUuid && (bypassProxyStationRef.current === stationUuid || knownBypassProxyRef.current.has(stationUuid))) {
      return false;
    }
    return true;
  }, []);

  const proxyErrorCountRef = useRef(0);
  const initialConnectPendingRef = useRef(false);
  const iosAudioUnlockedRef = useRef(false);

  const applyFilterGains = useCallback((gains: number[]) => {
    const ctx = audioCtxRef.current;
    const filters = filtersRef.current;
    if (!ctx || filters.length !== 5) return;
    if (ctx.state !== 'running') {
      ctx.resume().catch(() => {});
    }
    filters.forEach((filter, idx) => {
      const raw = Number(gains[idx] ?? 0);
      const scale = idx === 0 || idx === 4 ? 1.5 : 1.4;
      const val = Math.max(-24, Math.min(24, raw * scale));
      try {
        filter.gain.cancelScheduledValues(ctx.currentTime);
        filter.gain.setTargetAtTime(val, ctx.currentTime, 0.015);
      } catch {
        filter.gain.value = val;
      }
    });
  }, []);

  const resumeWebAudioIfNeeded = useCallback(() => {
    const ctx = audioCtxRef.current;
    if (ctx && ctx.state !== 'running') {
      ctx.resume().catch(() => {});
    }
  }, []);

  const initWebAudio = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession && nav.audioSession.type !== 'playback') {
        nav.audioSession.type = 'playback';
      }
    } catch {
      // ignore
    }
    if (audioCtxRef.current) {
      resumeWebAudioIfNeeded();
      return;
    }
    try {
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) return;
      let ctx: AudioContext;
      try {
        ctx = new AudioContextClass({ latencyHint: 'playback' });
      } catch {
        ctx = new AudioContextClass();
      }
      audioCtxRef.current = ctx;

      ctx.addEventListener('statechange', () => {
        if (wantPlayingRef.current && ctx.state !== 'running') {
          ctx.resume().catch(() => {});
        }
      });

      // Unlock iOS Web Audio hardware pipeline on user gesture with a 1-sample silent buffer
      try {
        const silentBuf = ctx.createBuffer(1, 1, 22050);
        const silentSrc = ctx.createBufferSource();
        silentSrc.buffer = silentBuf;
        silentSrc.connect(ctx.destination);
        silentSrc.start(0);
      } catch {
        // ignore
      }

      const preGain = ctx.createGain();
      preGain.gain.value = 0.78;
      preGainRef.current = preGain;

      const bandSpecs: { type: BiquadFilterType; freq: number; q?: number }[] = [
        { type: 'lowshelf', freq: 100 },
        { type: 'peaking', freq: 300, q: 0.8 },
        { type: 'peaking', freq: 1000, q: 0.8 },
        { type: 'peaking', freq: 3000, q: 0.8 },
        { type: 'highshelf', freq: 7000 },
      ];
      const currentGains = eqGainsRef.current;
      const nodes: BiquadFilterNode[] = bandSpecs.map((spec, i) => {
        const filter = ctx.createBiquadFilter();
        filter.type = spec.type;
        filter.frequency.value = spec.freq;
        if (spec.q) filter.Q.value = spec.q;
        const scale = i === 0 || i === 4 ? 1.5 : 1.4;
        filter.gain.value = Math.max(-24, Math.min(24, Number(currentGains[i] ?? 0) * scale));
        return filter;
      });

      filtersRef.current = nodes;

      let lastNode: AudioNode = preGain;
      for (const node of nodes) {
        lastNode.connect(node);
        lastNode = node;
      }

      let outputHead: AudioNode = lastNode;
      try {
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -2;
        limiter.knee.value = 6;
        limiter.ratio.value = 12;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.08;
        lastNode.connect(limiter);
        outputHead = limiter;
      } catch {
        // ignore if compressor unavailable
      }

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyserRef.current = analyser;
      outputHead.connect(analyser);

      const masterGain = ctx.createGain();
      masterGain.gain.value = isIos ? (isMutedRef.current ? 0 : volumeRef.current) : 1;
      masterGainRef.current = masterGain;
      outputHead.connect(masterGain);
      masterGain.connect(ctx.destination);

      // On Android / Desktop, attach the HTML5 <audio> element directly to the EQ chain.
      // On iOS, WebKit bypasses createMediaElementSource for live streams, so iOS uses IosWebAudioStreamPlayer -> preGain instead.
      if (!isIos) {
        if (!audio.getAttribute('crossorigin')) {
          audio.crossOrigin = 'anonymous';
        }
        const source = ctx.createMediaElementSource(audio);
        sourceNodeRef.current = source;
        source.connect(preGain);
      }

      if (ctx.state !== 'running') {
        ctx.resume().catch(() => {});
      }
    } catch (e) {
      console.error('Web Audio init:', e);
    }
  }, [isIos, resumeWebAudioIfNeeded]);

  useEffect(() => {
    applyFilterGains(eqGains);
  }, [eqGains, applyFilterGains]);

  const ensureProxyAudioForEq = useCallback(() => {
    if (isIos && iosStreamActiveRef.current) return;
    const audio = audioRef.current;
    const st = currentStationRef.current;
    if (!audio || !st) return;
    if (bypassProxyStationRef.current === st.stationuuid) return;
    if (radioHlsRef.current) return;
    // If audio.src is already same-origin (/api/stream, /api/hls, or blob:), NEVER reassign or interrupt playback
    if (!audio.src || isSameOriginUrl(audio.src)) return;

    const proxied = getPlayableUrl(st.url_resolved, true);
    let resolvedProxied = proxied;
    try {
      resolvedProxied = new URL(proxied, window.location.href).href;
    } catch {
      // ignore
    }
    if (audio.src === resolvedProxied) return;

    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    retriesRef.current = 0;
    reconnectingRef.current = false;

    const wasPlaying = !audio.paused;
    activeUrlRef.current = proxied;
    audio.src = proxied;
    if (wasPlaying) {
      bufferingRef.current = true;
      setIsBuffering(true);
      setPlayerStatusLabel('Yükleniyor…');
      audio.play().catch(() => {
        bufferingRef.current = false;
        setIsBuffering(false);
      });
    }
  }, [isIos]);

  const hasActiveEqCurve = useCallback((presetId: EqPresetId, gains: number[]) => {
    return presetId !== 'normal' || gains.some((g) => g !== 0);
  }, []);

  const handleOpenEqualizer = useCallback(() => {
    if (activeMusicTrackRef.current) {
      setEqOpen(true);
      return;
    }
    const st = currentStationRef.current;
    const isBypassed = Boolean(st && bypassProxyStationRef.current === st.stationuuid);
    if (!isBypassed) {
      initWebAudio();
      resumeWebAudioIfNeeded();
    }
    setEqOpen(true);
  }, [initWebAudio, resumeWebAudioIfNeeded]);

  const handleSelectEqPreset = (presetId: EqPresetId) => {
    const isMusicActive = Boolean(activeMusicTrackRef.current);
    const st = currentStationRef.current;
    const isBypassed = Boolean(st && bypassProxyStationRef.current === st.stationuuid);
    if (isMusicActive) {
      if (isIos && presetId !== 'normal') {
        iosMusicEqPlayer.unlockFromGesture();
        startSharedKeepaliveAudio();
      }
    } else {
      if (isBypassed && presetId !== 'normal') {
        if (st && bypassNoticeShownRef.current !== st.stationuuid) {
          bypassNoticeShownRef.current = st.stationuuid;
          showToast('Bu istasyon doğrudan akış modunda çalıyor');
        }
      } else {
        ensureProxyAudioForEq();
        initWebAudio();
        resumeWebAudioIfNeeded();
      }
    }
    setEqPreset(presetId);
    eqPresetRef.current = presetId;
    try {
      localStorage.setItem('radyo_eq_preset', presetId);
    } catch {
      // ignore
    }
    if (presetId === 'custom') {
      const savedCustom = readJsonStorage<number[]>('radyo_eq_custom_gains', eqGainsRef.current);
      applyFilterGains(savedCustom);
      eqGainsRef.current = savedCustom;
      setEqGains(savedCustom);
      writeJsonStorage('radyo_eq_gains', savedCustom);
      return;
    }
    const found = EQ_PRESETS.find((p) => p.id === presetId);
    if (found) {
      applyFilterGains(found.gains);
      eqGainsRef.current = found.gains;
      setEqGains(found.gains);
      writeJsonStorage('radyo_eq_gains', found.gains);
    }
  };

  const handleEqGainChange = (index: number, val: number) => {
    const isMusicActive = Boolean(activeMusicTrackRef.current);
    const st = currentStationRef.current;
    const isBypassed = Boolean(st && bypassProxyStationRef.current === st.stationuuid);
    if (isMusicActive) {
      if (isIos && val !== 0) {
        iosMusicEqPlayer.unlockFromGesture();
        startSharedKeepaliveAudio();
      }
    } else if (!isBypassed) {
      ensureProxyAudioForEq();
      initWebAudio();
      resumeWebAudioIfNeeded();
    }
    const next = [...eqGainsRef.current];
    next[index] = val;
    applyFilterGains(next);
    eqGainsRef.current = next;
    setEqGains(next);
    if (eqPresetRef.current !== 'custom') {
      eqPresetRef.current = 'custom';
      setEqPreset('custom');
    }
    if (eqPersistTimerRef.current) window.clearTimeout(eqPersistTimerRef.current);
    eqPersistTimerRef.current = window.setTimeout(() => {
      eqPersistTimerRef.current = null;
      writeJsonStorage('radyo_eq_gains', eqGainsRef.current);
      writeJsonStorage('radyo_eq_custom_gains', eqGainsRef.current);
      try {
        localStorage.setItem('radyo_eq_preset', 'custom');
      } catch {
        // ignore
      }
    }, 180);
  };

  const handleEqReset = () => {
    if (!activeMusicTrackRef.current) {
      initWebAudio();
      resumeWebAudioIfNeeded();
    }
    const flat = [0, 0, 0, 0, 0];
    applyFilterGains(flat);
    eqGainsRef.current = flat;
    setEqGains(flat);
    const currentPreset = eqPresetRef.current;
    if (currentPreset !== 'custom') {
      eqPresetRef.current = 'custom';
      setEqPreset('custom');
    }
    if (eqPersistTimerRef.current) {
      window.clearTimeout(eqPersistTimerRef.current);
      eqPersistTimerRef.current = null;
    }
    try {
      localStorage.setItem('radyo_eq_preset', 'custom');
    } catch {
      // ignore
    }
    writeJsonStorage('radyo_eq_gains', flat);
    writeJsonStorage('radyo_eq_custom_gains', flat);
  };

  // Sleep timer
  const [sleepEnd, setSleepEnd] = useState<number>(0);
  const [sleepText, setSleepText] = useState<string>('');
  const [sleepFadeOut, setSleepFadeOut] = useState<boolean>(() =>
    readJsonStorage<boolean>('radyo_sleep_fadeout', true)
  );
  const sleepOriginalVolRef = useRef<number | null>(null);

  // Sheets & toast
  const [sleepSheetOpen, setSleepSheetOpen] = useState(false);
  const [alarmSheetOpen, setAlarmSheetOpen] = useState(false);
  const [addRadioOpen, setAddRadioOpen] = useState(false);
  const [statsSheetOpen, setStatsSheetOpen] = useState(false);
  const [backupSheetOpen, setBackupSheetOpen] = useState(false);
  const [infoSheetOpen, setInfoSheetOpen] = useState(false);
  const [songHistoryOpen, setSongHistoryOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [splashPhase, setSplashPhase] = useState<'visible' | 'fading' | 'gone'>(() =>
    getInitialRadioCache().length > 0 ? 'gone' : 'visible'
  );
  const [splashMinReady, setSplashMinReady] = useState<boolean>(() =>
    getInitialRadioCache().length > 0
  );

  useEffect(() => {
    const bootEl = document.getElementById('boot-splash');
    if (bootEl) bootEl.remove();

    if (getInitialRadioCache().length > 0) return;

    const minTimer = window.setTimeout(() => setSplashMinReady(true), 250);
    const maxTimer = window.setTimeout(() => {
      setSplashPhase((prev) => (prev === 'visible' ? 'fading' : prev));
    }, 1500);
    return () => {
      window.clearTimeout(minTimer);
      window.clearTimeout(maxTimer);
    };
  }, []);

  useEffect(() => {
    if (splashPhase === 'visible' && splashMinReady && !loading) {
      setSplashPhase('fading');
    }
  }, [splashPhase, splashMinReady, loading]);

  useEffect(() => {
    if (splashPhase !== 'fading') return;
    const fadeTimer = window.setTimeout(() => setSplashPhase('gone'), 220);
    return () => window.clearTimeout(fadeTimer);
  }, [splashPhase]);

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(null), 2400);
  }, []);

  // Apply volume & mute to audio element (and iOS Web Audio masterGain)
  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.volume = volume;
      audio.muted = isMuted;
    }
    if (isIos && masterGainRef.current && audioCtxRef.current) {
      const target = isMuted ? 0 : volume;
      try {
        masterGainRef.current.gain.setTargetAtTime(target, audioCtxRef.current.currentTime, 0.015);
      } catch {
        masterGainRef.current.gain.value = target;
      }
    }
    writeJsonStorage('radyo_volume', volume);
    writeJsonStorage('radyo_muted', isMuted);
  }, [volume, isMuted, audioElKey, isIos]);

  // Cloud Sync (Google Auth + Firestore)
  const syncablePrefs = useMemo<SyncablePreferences>(
    () => ({
      favorites,
      favoriteFolders,
      recents,
      themeMode,
      themeSchedule,
      accentColor,
      eqPreset,
      volume,
      muted: isMuted,
      alarm,
      dataSaverMode,
      tvReminders,
    }),
    [
      favorites,
      favoriteFolders,
      recents,
      themeMode,
      themeSchedule,
      accentColor,
      eqPreset,
      volume,
      isMuted,
      alarm,
      dataSaverMode,
      tvReminders,
    ]
  );

  const handleApplyRemotePrefs = useCallback((remote: SyncablePreferences) => {
    setFavorites(remote.favorites);
    writeJsonStorage('radyoFavoriler', remote.favorites);
    setFavoriteFolders(remote.favoriteFolders);
    writeJsonStorage('radyo_fav_folders', remote.favoriteFolders);
    setRecents(remote.recents);
    writeJsonStorage('radyo_recents', remote.recents);
    setThemeMode(remote.themeMode);
    setThemeSchedule(remote.themeSchedule);
    writeJsonStorage('radyo_theme_schedule', remote.themeSchedule);
    setAccentColor(remote.accentColor);
    setEqPreset(remote.eqPreset);
    try {
      localStorage.setItem('radyo_eq_preset', remote.eqPreset);
    } catch {
      // ignore
    }
    if (remote.eqPreset !== 'custom') {
      const foundPreset = EQ_PRESETS.find((p) => p.id === remote.eqPreset);
      if (foundPreset) {
        setEqGains(foundPreset.gains);
        writeJsonStorage('radyo_eq_gains', foundPreset.gains);
      }
    }
    setVolume(remote.volume);
    setIsMuted(remote.muted);
    setAlarm(remote.alarm);
    writeJsonStorage('radyo_alarm', remote.alarm);
    setDataSaverMode(remote.dataSaverMode);
    writeJsonStorage('radyo_data_saver', remote.dataSaverMode);
    setTvReminders(remote.tvReminders);
    writeJsonStorage('radyo_tv_reminders', remote.tvReminders);
  }, []);

  const handleApplyRemoteCustomStations = useCallback((remoteStations: CustomStationRecord[]) => {
    setCustomStations(remoteStations);
    writeJsonStorage('radyo_custom', remoteStations);
  }, []);

  const handleApplyRemotePlaylists = useCallback((remotePlaylists: MusicPlaylist[]) => {
    setMusicPlaylists(remotePlaylists);
    writeJsonStorage('radyo_music_playlists', remotePlaylists);
  }, []);

  const handleApplyRemoteLikedSongs = useCallback((remoteSongs: LikedSong[]) => {
    setLikedSongs(remoteSongs);
    writeJsonStorage('radyo_liked_songs', remoteSongs);
  }, []);

  const {
    authReady,
    user,
    syncState,
    handleSignIn,
    handleSignOut,
    syncAddCustomStation,
    syncDeleteCustomStation,
    syncUpsertPlaylist,
    syncDeletePlaylist,
    syncUpsertLikedSong,
    syncDeleteLikedSong,
    syncClearLikedSongs,
  } = useCloudSync({
    localPrefs: syncablePrefs,
    localCustomStations: customStations,
    localPlaylists: musicPlaylists,
    localLikedSongs: likedSongs,
    onApplyRemotePrefs: handleApplyRemotePrefs,
    onApplyRemoteCustomStations: handleApplyRemoteCustomStations,
    onApplyRemotePlaylists: handleApplyRemotePlaylists,
    onApplyRemoteLikedSongs: handleApplyRemoteLikedSongs,
    onToast: showToast,
  });

  const musicPlaylistsRef = useRef(musicPlaylists);
  musicPlaylistsRef.current = musicPlaylists;

  const likedSongsRef = useRef(likedSongs);
  likedSongsRef.current = likedSongs;

  // Theme application (instant switch + scheduled hours)
  useEffect(() => {
    const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
    const apply = () => {
      let isLight = false;
      if (themeMode === 'light') {
        isLight = true;
      } else if (themeMode === 'dark') {
        isLight = false;
      } else if (themeMode === 'schedule') {
        isLight = !isDarkBySchedule(themeSchedule);
      } else {
        isLight = Boolean(mq?.matches);
      }
      document.documentElement.classList.toggle('dark', !isLight);
      if (oledMode && !isLight) {
        document.documentElement.setAttribute('data-oled', 'true');
      } else {
        document.documentElement.removeAttribute('data-oled');
      }
      document.documentElement.style.colorScheme = isLight ? 'light' : 'dark';
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', isLight ? '#eef0f5' : (oledMode ? '#000000' : '#06070b'));
    };
    apply();
    try {
      localStorage.setItem('radyo_theme_mode', themeMode);
      writeJsonStorage('radyo_theme_schedule', themeSchedule);
    } catch {
      // ignore
    }
    const scheduleInterval =
      themeMode === 'schedule' ? window.setInterval(apply, 30000) : null;
    if (mq?.addEventListener) {
      mq.addEventListener('change', apply);
      return () => {
        mq.removeEventListener('change', apply);
        if (scheduleInterval) window.clearInterval(scheduleInterval);
      };
    }
    return () => {
      if (scheduleInterval) window.clearInterval(scheduleInterval);
    };
  }, [themeMode, themeSchedule, oledMode]);

  // Accent color palette application
  useEffect(() => {
    if (accentColor === 'rose') {
      delete document.documentElement.dataset.accent;
    } else {
      document.documentElement.dataset.accent = accentColor;
    }
    try {
      localStorage.setItem('radyo_accent_color', accentColor);
    } catch {
      // ignore
    }
  }, [accentColor]);

  // Normalized station & TV lists
  const stations = useMemo(
    () => normalizeStations(rawStations, customStations),
    [rawStations, customStations]
  );

  const tvChannels = useMemo(
    () => normalizeTvChannels(rawTvChannels),
    [rawTvChannels]
  );

  const currentStation = useMemo(
    () => stations.find((s) => s.stationuuid === currentUuid) || null,
    [stations, currentUuid]
  );

  const lastTvChannel = useMemo(
    () => (lastTvId ? tvChannels.find((c) => c.id === lastTvId) || null : null),
    [lastTvId, tvChannels]
  );

  const lastYtVideo = useMemo(
    () =>
      lastYtId
        ? ytVideos.find((v) => v.id === lastYtId) || ytSavedVideos[lastYtId] || null
        : null,
    [lastYtId, ytVideos, ytSavedVideos]
  );

  const favoritesSet = useMemo(() => new Set(favorites), [favorites]);

  // Fetch stations on mount
  useEffect(() => {
    let cancelled = false;

    async function loadStations() {
      if (getInitialRadioCache().length === 0) setLoading(true);
      setLoadError(null);

      // 1. Try server proxy first
      try {
        const res = await fetch('/api/stations');
        if (res.ok) {
          const json = (await res.json()) as { stations?: Partial<RadioStation>[] };
          if (Array.isArray(json.stations) && json.stations.length > 0) {
            if (!cancelled) {
              setRawStations(json.stations);
              setFromCache(false);
              setLoading(false);
              writeJsonStorage('radyo_cache', { t: Date.now(), d: json.stations });
            }
            return;
          }
        }
      } catch {
        // fallback to direct mirrors
      }

      // 2. Fallback to Radio Browser mirrors directly
      for (const host of FALLBACK_HOSTS) {
        const ctrl = new AbortController();
        const timeout = window.setTimeout(() => ctrl.abort(), 12000);
        try {
          const url = `https://${host}.api.radio-browser.info/json/stations/bycountrycodeexact/TR?hidebroken=true&order=clickcount&reverse=true&limit=1500`;
          const res = await fetch(url, { signal: ctrl.signal });
          window.clearTimeout(timeout);
          if (!res.ok) continue;
          const data = (await res.json()) as Partial<RadioStation>[];
          if (Array.isArray(data) && data.length > 0) {
            const slim = data.map((s) => ({
              stationuuid: s.stationuuid,
              name: s.name,
              url_resolved: s.url_resolved,
              favicon: s.favicon,
              homepage: s.homepage,
              tags: s.tags,
              bitrate: s.bitrate,
              codec: s.codec,
              state: s.state,
              clickcount: s.clickcount,
              votes: s.votes,
            }));
            if (!cancelled) {
              setRawStations(slim);
              setFromCache(false);
              setLoading(false);
              writeJsonStorage('radyo_cache', { t: Date.now(), d: slim });
            }
            return;
          }
        } catch {
          window.clearTimeout(timeout);
        }
      }

      // 3. Fallback to offline cache
      const cached = readJsonStorage<{ t: number; d: Partial<RadioStation>[] } | null>(
        'radyo_cache',
        null
      );
      if (cached && Array.isArray(cached.d) && cached.d.length > 0) {
        if (!cancelled) {
          setRawStations(cached.d);
          setFromCache(true);
          setLoading(false);
        }
        return;
      }

      if (!cancelled) {
        setLoadError('İstasyonlar yüklenemedi. İnternet bağlantını kontrol et.');
        setLoading(false);
      }
    }

    loadStations();
    return () => {
      cancelled = true;
    };
  }, []);

  // Fetch Turkish live TV channels on mount
  useEffect(() => {
    let cancelled = false;

    async function loadTvChannels() {
      if (getInitialTvCache().length === 0) setTvLoading(true);
      setTvLoadError(null);

      try {
        const res = await fetch('/api/tv');
        if (res.ok) {
          const json = (await res.json()) as { channels?: Partial<RawTvChannel>[] };
          if (Array.isArray(json.channels) && json.channels.length > 0) {
            if (!cancelled) {
              setRawTvChannels(json.channels);
              setTvLoading(false);
              writeJsonStorage('radyo_tv_cache', { t: Date.now(), d: json.channels });
            }
            return;
          }
        }
      } catch {
        // fallback to direct M3U
      }

      try {
        const res = await fetch('https://iptv-org.github.io/iptv/countries/tr.m3u');
        if (res.ok) {
          const text = await res.text();
          const parsed = parseTvM3uFallback(text);
          if (parsed.length > 0) {
            if (!cancelled) {
              setRawTvChannels(parsed);
              setTvLoading(false);
              writeJsonStorage('radyo_tv_cache', { t: Date.now(), d: parsed });
            }
            return;
          }
        }
      } catch {
        // fallback to offline cache
      }

      const cached = readJsonStorage<{ t: number; d: Partial<RawTvChannel>[] } | null>(
        'radyo_tv_cache',
        null
      );
      if (cached && Array.isArray(cached.d) && cached.d.length > 0) {
        if (!cancelled) {
          setRawTvChannels(cached.d);
          setTvLoading(false);
        }
        return;
      }

      if (!cancelled) {
        setTvLoadError('TV kanalları yüklenemedi. İnternet bağlantını kontrol et.');
        setTvLoading(false);
      }
    }

    loadTvChannels();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load YouTube videos/channels when YouTube tab is opened or search/category/filter changes
  useEffect(() => {
    if (activeTab !== 'youtube' && !ytLoadedOnce) return;
    if (ytActiveChannelTarget) return;
    let cancelled = false;
    setYtLoadedOnce(true);
    setYtLoading(true);
    setYtError(null);
    setYtSearchContinuation(null);

    const params = new URLSearchParams();
    if (ytSubmittedQuery.trim()) {
      params.set('q', ytSubmittedQuery.trim());
    } else {
      params.set('category', activeYtCategory);
    }
    if (ytSearchType !== 'all') params.set('type', ytSearchType);
    if (ytSearchSort !== 'relevance') params.set('sort', ytSearchSort);
    if (ytSearchDuration !== 'all') params.set('duration', ytSearchDuration);
    if (ytSearchDate !== 'all') params.set('date', ytSearchDate);

    fetch(`/api/youtube/search?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('yt-fetch-failed'))))
      .then(
        (json: {
          videos?: YouTubeVideo[];
          channels?: YouTubeChannelItem[];
          shorts?: YouTubeVideo[];
          continuation?: string;
        }) => {
          if (cancelled) return;
          setYtVideos(Array.isArray(json.videos) ? json.videos : []);
          setYtChannels(Array.isArray(json.channels) ? json.channels : []);
          setYtShorts(Array.isArray(json.shorts) ? json.shorts : []);
          setYtSearchContinuation(json.continuation || null);
          setYtLoading(false);
        }
      )
      .catch(() => {
        if (cancelled) return;
        setYtError('YouTube içerikleri yüklenemedi. İnternet bağlantını kontrol et.');
        setYtLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeTab,
    activeYtCategory,
    ytSubmittedQuery,
    ytSearchType,
    ytSearchSort,
    ytSearchDuration,
    ytSearchDate,
    ytLoadedOnce,
    ytActiveChannelTarget,
  ]);

  // Aggregate latest videos from followed YouTube channels when viewing Takiplerim
  useEffect(() => {
    if (activeTab !== 'youtube' || ytSubView !== 'subscriptions') return;
    if (ytSubscribedChannels.length === 0) {
      setYtSubFeedVideos([]);
      setYtSubFeedLoading(false);
      return;
    }
    let cancelled = false;
    setYtSubFeedLoading(true);
    const targets = ytSubscribedChannels.slice(0, 6);
    Promise.allSettled(
      targets.map((ch) =>
        fetch(`/api/youtube/channel?target=${encodeURIComponent(ch.id)}&tab=videos`).then((r) =>
          r.ok ? (r.json() as Promise<{ videos?: YouTubeVideo[] }>) : { videos: [] }
        )
      )
    )
      .then((results) => {
        if (cancelled) return;
        const perChannel: YouTubeVideo[][] = results.map((res, idx) => {
          if (res.status !== 'fulfilled' || !Array.isArray(res.value.videos)) return [];
          const ch = targets[idx];
          return res.value.videos.slice(0, 8).map((v) => ({
            ...v,
            channel: v.channel || ch.title,
            channelId: v.channelId || ch.id,
            channelAvatar: v.channelAvatar || ch.avatar,
          }));
        });
        // Interleave latest videos across followed channels cleanly without duplicates
        const merged: YouTubeVideo[] = [];
        const seen = new Set<string>();
        for (let round = 0; round < 8; round++) {
          for (const list of perChannel) {
            const item = list[round];
            if (item && !seen.has(item.id)) {
              seen.add(item.id);
              merged.push(item);
            }
          }
        }
        setYtSubFeedVideos(merged);
      })
      .finally(() => {
        if (!cancelled) setYtSubFeedLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, ytSubView, ytSubscribedChannels]);

  // Load YouTube channel page when a channel is opened
  useEffect(() => {
    if (!ytActiveChannelTarget) return;
    let cancelled = false;
    setYtChannelLoading(true);
    setYtChannelError(null);
    setYtChannelContinuation(null);

    const params = new URLSearchParams({
      target: ytActiveChannelTarget,
      tab: ytChannelTab,
    });
    fetch(`/api/youtube/channel?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('yt-channel-failed'))))
      .then(
        (json: {
          channel?: YouTubeChannelDetails;
          videos?: YouTubeVideo[];
          continuation?: string;
          availableTabs?: YouTubeChannelTab[];
        }) => {
          if (cancelled) return;
          if (json.channel) setYtChannelDetails(json.channel);
          setYtChannelVideos(Array.isArray(json.videos) ? json.videos : []);
          setYtChannelContinuation(json.continuation || null);
          if (Array.isArray(json.availableTabs)) {
            setYtChannelAvailableTabs(json.availableTabs);
          }
          setYtChannelLoading(false);
        }
      )
      .catch(() => {
        if (cancelled) return;
        setYtChannelError('Kanal videoları yüklenemedi.');
        setYtChannelLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [ytActiveChannelTarget, ytChannelTab, ytChannelReloadKey]);

  // Debounced YouTube search autocomplete suggestions
  useEffect(() => {
    const q = ytSearchInput.trim();
    if (activeTab !== 'youtube' || q.length < 2 || extractYouTubeVideoId(q)) {
      setYtSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      fetch(`/api/youtube/suggest?q=${encodeURIComponent(q)}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { suggestions?: string[] } | null) => {
          if (!cancelled && Array.isArray(data?.suggestions)) {
            setYtSuggestions(data.suggestions);
          }
        })
        .catch(() => {});
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeTab, ytSearchInput]);

  // Restore last played station once stations are loaded
  const restoredLastRef = useRef(false);
  useEffect(() => {
    if (restoredLastRef.current || stations.length === 0) return;
    restoredLastRef.current = true;
    try {
      const lastUuid = localStorage.getItem('radyo_last');
      if (lastUuid) {
        const found = stations.find((s) => s.stationuuid === lastUuid);
        if (found) {
          setCurrentUuid(found.stationuuid);
        }
      }
    } catch {
      // ignore
    }
  }, [stations]);

  // City counts
  const cityCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const s of stations) {
      const c = s.state.trim();
      if (c) counts[c] = (counts[c] || 0) + 1;
    }
    return [...PROVINCES]
      .sort((a, b) => a.localeCompare(b, 'tr'))
      .map((name) => ({ name, count: counts[name] || 0 }))
      .filter((c) => c.count > 0 || c.name === selectedCity);
  }, [stations, selectedCity]);

  // Filtered station list
  const filteredStations = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase('tr-TR');
    let items: RadioStation[];

    if (activeTab === 'recent') {
      const map = new Map(stations.map((s) => [s.stationuuid, s]));
      items = recents.map((id) => map.get(id)).filter((s): s is RadioStation => Boolean(s));
    } else if (activeTab === 'favorites') {
      const map = new Map(stations.map((s) => [s.stationuuid, s]));
      items = favorites.map((id) => map.get(id)).filter((s): s is RadioStation => Boolean(s));
    } else {
      items = stations.slice();
    }

    if (activeTab === 'all' && hideWeakStreams) {
      items = items.filter((s) => s.healthy !== false);
    }

    if (activeTab === 'all' && activeGenre !== 'all') {
      items = items.filter((s) => stationMatchesGenre(s.tags, activeGenre));
    }

    if (selectedCity && activeTab !== 'settings') {
      items = items.filter((s) => s.state.trim() === selectedCity);
    }

    if (q) {
      items = items.filter(
        (s) =>
          s.name.toLocaleLowerCase('tr-TR').includes(q) ||
          s.state.toLocaleLowerCase('tr-TR').includes(q) ||
          s.tags.toLocaleLowerCase('tr-TR').includes(q)
      );
    }

    if (activeTab === 'all' && sortMode !== 'az') {
      items = items.slice();
      if (sortMode === 'pop') {
        items.sort((a, b) => {
          const ha = a.healthy === false ? 1 : 0;
          const hb = b.healthy === false ? 1 : 0;
          return ha - hb || b.clickcount - a.clickcount;
        });
      } else {
        items.sort((a, b) => {
          const ha = a.healthy === false ? 1 : 0;
          const hb = b.healthy === false ? 1 : 0;
          return ha - hb || b.bitrate - a.bitrate || b.clickcount - a.clickcount;
        });
      }
    }

    return items;
  }, [stations, activeTab, activeGenre, hideWeakStreams, selectedCity, searchQuery, sortMode, favorites, recents]);

  // Persist hide-weak preference & pinned quick-access list
  useEffect(() => {
    try {
      localStorage.setItem('radyo_hide_weak', hideWeakStreams ? '1' : '0');
    } catch {
      // ignore
    }
  }, [hideWeakStreams]);

  useEffect(() => {
    try {
      localStorage.setItem('radyo_pinned_quick', JSON.stringify(pinnedQuickIds));
    } catch {
      // ignore
    }
  }, [pinnedQuickIds]);

  // Track scroll depth for floating Scroll-to-Top & Quick Search capsule (passive rAF, single boolean flip)
  useEffect(() => {
    let rafId: number | null = null;
    const onScroll = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const farDown = window.scrollY > 420;
        setShowScrollTop((prev) => (prev === farDown ? prev : farDown));
      });
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, []);

  // Grouped stations for A-Z view (healthy stations prioritized inside each letter group)
  const groupedStations = useMemo(() => {
    const showLetters =
      activeTab === 'all' && sortMode === 'az' && !searchQuery.trim() && !selectedCity;
    if (!showLetters) {
      return [{ letter: '', items: filteredStations }];
    }
    const groups: { letter: string; items: RadioStation[] }[] = [];
    let lastLetter = '';
    for (const s of filteredStations) {
      const letter = s._letter || '#';
      if (letter !== lastLetter) {
        groups.push({ letter, items: [s] });
        lastLetter = letter;
      } else {
        groups[groups.length - 1].items.push(s);
      }
    }
    for (const g of groups) {
      if (g.items.length > 1) {
        g.items.sort((a, b) => (a.healthy === false ? 1 : 0) - (b.healthy === false ? 1 : 0));
      }
    }
    return groups;
  }, [filteredStations, activeTab, sortMode, searchQuery, selectedCity]);

  const showAlphaScrubber =
    activeTab === 'all' &&
    sortMode === 'az' &&
    !searchQuery.trim() &&
    !selectedCity &&
    groupedStations.length >= 4;

  // Keep A-Z rail active letter synced with scroll position (cached refs, zero DOM query per frame)
  useEffect(() => {
    if (!showAlphaScrubber) return;
    let rafId: number | null = null;
    const headings: { letter: string; el: HTMLElement }[] = [];
    for (const g of groupedStations) {
      if (!g.letter) continue;
      const el = document.getElementById(`radio-letter-${g.letter}`);
      if (el) headings.push({ letter: g.letter, el });
    }
    const fallbackLetter = groupedStations[0]?.letter || '';
    const updateActiveLetter = () => {
      rafId = null;
      let current = fallbackLetter;
      const anchor = 140;
      for (let i = 0; i < headings.length; i++) {
        const item = headings[i];
        if (!item.el.isConnected) {
          const fresh = document.getElementById(`radio-letter-${item.letter}`);
          if (!fresh) continue;
          item.el = fresh;
        }
        if (item.el.getBoundingClientRect().top <= anchor) {
          current = item.letter;
        } else {
          break;
        }
      }
      setActiveVisibleLetter((prev) => (prev === current ? prev : current));
      const pastHeader = window.scrollY > 56;
      setScrubAtTop((prev) => (prev === pastHeader ? prev : pastHeader));
    };
    const onScroll = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(updateActiveLetter);
    };
    updateActiveLetter();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [showAlphaScrubber, groupedStations]);

  const jumpToRadioLetter = useCallback(
    (letter: string, clientY?: number) => {
      setActiveScrubLetter(letter);
      setActiveVisibleLetter(letter);
      if (typeof clientY === 'number') {
        setScrubBubbleY(Math.max(88, Math.min(window.innerHeight - 130, clientY)));
      }
      if (scrubClearTimerRef.current) window.clearTimeout(scrubClearTimerRef.current);
      scrubClearTimerRef.current = window.setTimeout(() => {
        if (!scrubDraggingRef.current) {
          setActiveScrubLetter(null);
          setScrubBubbleY(null);
        }
      }, 650);
      requestAnimationFrame(() => {
        const el = document.getElementById(`radio-letter-${letter}`);
        if (el) el.scrollIntoView({ behavior: 'auto', block: 'start' });
      });
    },
    []
  );

  // Available TV categories with channel counts
  const availableTvCategories = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const ch of tvChannels) {
      counts[ch.category] = (counts[ch.category] || 0) + 1;
    }
    return TV_CATEGORIES.filter((c) => c.id === 'all' || (counts[c.id] || 0) > 0).map((c) => ({
      ...c,
      count: c.id === 'all' ? tvChannels.length : counts[c.id] || 0,
    }));
  }, [tvChannels]);

  // Filtered TV channels
  const filteredTvChannels = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase('tr-TR');
    let items = tvChannels;
    if (activeTvCategory !== 'all') {
      items = items.filter((c) => c.category === activeTvCategory);
    }
    if (q) {
      items = items.filter(
        (c) =>
          c.name.toLocaleLowerCase('tr-TR').includes(q) ||
          c.categoryLabel.toLocaleLowerCase('tr-TR').includes(q)
      );
    }
    return items;
  }, [tvChannels, activeTvCategory, searchQuery]);

  // Mixed Radio + TV + YouTube list for Favorites and Recent tabs (with custom folder filtering)
  const activeFavFolder = useMemo(
    () =>
      activeFavFolderId === 'all'
        ? null
        : favoriteFolders.find((f) => f.id === activeFavFolderId) || null,
    [activeFavFolderId, favoriteFolders]
  );

  const mixedCollectionItems = useMemo(() => {
    if (activeTab !== 'favorites' && activeTab !== 'recent') return [];
    const q = searchQuery.trim().toLocaleLowerCase('tr-TR');
    const stationMap = new Map(stations.map((s) => [s.stationuuid, s]));
    const tvMap = new Map(tvChannels.map((c) => [`tv:${c.id}`, c]));
    const ytMap = new Map(ytVideos.map((v) => [`yt:${v.id}`, v]));
    const ids =
      activeTab === 'favorites'
        ? activeFavFolder
          ? activeFavFolder.itemKeys
          : favorites
        : recents;

    const result: Array<
      | { kind: 'radio'; key: string; station: RadioStation }
      | { kind: 'tv'; key: string; channel: TvChannel }
      | { kind: 'youtube'; key: string; video: YouTubeVideo }
    > = [];

    for (const id of ids) {
      if (id.startsWith('yt:')) {
        if (selectedCity) continue;
        const vidId = id.slice(3);
        const video = ytMap.get(id) || ytSavedVideos[vidId];
        if (!video) continue;
        if (
          q &&
          !video.title.toLocaleLowerCase('tr-TR').includes(q) &&
          !video.channel.toLocaleLowerCase('tr-TR').includes(q)
        ) {
          continue;
        }
        result.push({ kind: 'youtube', key: id, video });
      } else if (id.startsWith('tv:')) {
        if (selectedCity) continue;
        const ch = tvMap.get(id);
        if (!ch) continue;
        if (
          q &&
          !ch.name.toLocaleLowerCase('tr-TR').includes(q) &&
          !ch.categoryLabel.toLocaleLowerCase('tr-TR').includes(q)
        ) {
          continue;
        }
        result.push({ kind: 'tv', key: id, channel: ch });
      } else {
        const st = stationMap.get(id);
        if (!st) continue;
        if (selectedCity && st.state.trim() !== selectedCity) continue;
        if (
          q &&
          !st.name.toLocaleLowerCase('tr-TR').includes(q) &&
          !st.state.toLocaleLowerCase('tr-TR').includes(q) &&
          !st.tags.toLocaleLowerCase('tr-TR').includes(q)
        ) {
          continue;
        }
        result.push({ kind: 'radio', key: id, station: st });
      }
    }
    return result;
  }, [
    activeTab,
    activeFavFolder,
    stations,
    tvChannels,
    ytVideos,
    ytSavedVideos,
    favorites,
    recents,
    selectedCity,
    searchQuery,
  ]);

  const removeKeyFromFolders = useCallback((key: string) => {
    setFavoriteFolders((prev) => {
      if (!prev.some((f) => f.itemKeys.includes(key))) return prev;
      const next = prev.map((f) => ({
        ...f,
        itemKeys: f.itemKeys.filter((k) => k !== key),
      }));
      writeJsonStorage('radyo_fav_folders', next);
      return next;
    });
  }, []);

  // Persist favorites (radio, TV & YouTube)
  const toggleFavorite = useCallback(
    (station: RadioStation | null) => {
      if (!station) return;
      const key = station.stationuuid;
      setFavorites((prev) => {
        const exists = prev.includes(key);
        const next = exists ? prev.filter((id) => id !== key) : [...prev, key];
        writeJsonStorage('radyoFavoriler', next);
        showToast(exists ? 'Favorilerden çıkarıldı' : 'Favorilere eklendi');
        if (exists) removeKeyFromFolders(key);
        return next;
      });
    },
    [showToast, removeKeyFromFolders]
  );

  const toggleTvFavorite = useCallback(
    (channel: TvChannel | null) => {
      if (!channel) return;
      const favKey = `tv:${channel.id}`;
      setFavorites((prev) => {
        const exists = prev.includes(favKey);
        const next = exists ? prev.filter((id) => id !== favKey) : [...prev, favKey];
        writeJsonStorage('radyoFavoriler', next);
        showToast(exists ? 'Favorilerden çıkarıldı' : 'Favorilere eklendi');
        if (exists) removeKeyFromFolders(favKey);
        return next;
      });
    },
    [showToast, removeKeyFromFolders]
  );

  const saveYtVideoMeta = useCallback((video: YouTubeVideo) => {
    setYtSavedVideos((prev) => {
      const next = { ...prev, [video.id]: video };
      const keys = Object.keys(next);
      if (keys.length > 80) {
        delete next[keys[0]];
      }
      writeJsonStorage('radyo_yt_saved', next);
      return next;
    });
  }, []);

  const toggleYtFavorite = useCallback(
    (video: YouTubeVideo | null) => {
      if (!video) return;
      saveYtVideoMeta(video);
      const favKey = `yt:${video.id}`;
      setFavorites((prev) => {
        const exists = prev.includes(favKey);
        const next = exists ? prev.filter((id) => id !== favKey) : [...prev, favKey];
        writeJsonStorage('radyoFavoriler', next);
        showToast(exists ? 'Favorilerden çıkarıldı' : 'Favorilere eklendi');
        if (exists) removeKeyFromFolders(favKey);
        return next;
      });
    },
    [saveYtVideoMeta, showToast, removeKeyFromFolders]
  );

  // Favorite folders & item reordering
  const handleCreateFolder = useCallback(
    (rawName: string, initialItemKey?: string) => {
      const name = rawName.trim().slice(0, 60);
      if (!name) return;
      const id = `f-${Date.now().toString(36)}`;
      const itemKeys = initialItemKey ? [initialItemKey] : [];
      if (initialItemKey) {
        setFavorites((prev) => {
          if (prev.includes(initialItemKey)) return prev;
          const next = [...prev, initialItemKey];
          writeJsonStorage('radyoFavoriler', next);
          return next;
        });
      }
      setFavoriteFolders((prev) => {
        const next = [...prev, { id, name, itemKeys }].slice(0, 30);
        writeJsonStorage('radyo_fav_folders', next);
        return next;
      });
      showToast(`"${name}" klasörü oluşturuldu`);
    },
    [showToast]
  );

  const handleRenameFolder = useCallback(
    (folderId: string, rawName: string) => {
      const name = rawName.trim().slice(0, 60);
      if (!name) return;
      setFavoriteFolders((prev) => {
        const next = prev.map((f) => (f.id === folderId ? { ...f, name } : f));
        writeJsonStorage('radyo_fav_folders', next);
        return next;
      });
      showToast('Klasör adı güncellendi');
    },
    [showToast]
  );

  const handleDeleteFolder = useCallback(
    (folderId: string) => {
      setFavoriteFolders((prev) => {
        const next = prev.filter((f) => f.id !== folderId);
        writeJsonStorage('radyo_fav_folders', next);
        return next;
      });
      setActiveFavFolderId((cur) => (cur === folderId ? 'all' : cur));
      showToast('Klasör silindi');
    },
    [showToast]
  );

  const handleToggleItemInFolder = useCallback(
    (folderId: string, itemKey: string) => {
      setFavorites((prev) => {
        if (prev.includes(itemKey)) return prev;
        const next = [...prev, itemKey];
        writeJsonStorage('radyoFavoriler', next);
        return next;
      });
      setFavoriteFolders((prev) => {
        const next = prev.map((f) => {
          if (f.id !== folderId) return f;
          const exists = f.itemKeys.includes(itemKey);
          return {
            ...f,
            itemKeys: exists
              ? f.itemKeys.filter((k) => k !== itemKey)
              : [...f.itemKeys, itemKey],
          };
        });
        writeJsonStorage('radyo_fav_folders', next);
        return next;
      });
    },
    []
  );

  const moveFavorite = useCallback(
    (uuid: string, dir: -1 | 1) => {
      if (activeTab === 'favorites' && activeFavFolderId !== 'all') {
        setFavoriteFolders((prev) => {
          const next = prev.map((f) => {
            if (f.id !== activeFavFolderId) return f;
            const idx = f.itemKeys.indexOf(uuid);
            const to = idx + dir;
            if (idx < 0 || to < 0 || to >= f.itemKeys.length) return f;
            const arr = f.itemKeys.slice();
            [arr[idx], arr[to]] = [arr[to], arr[idx]];
            return { ...f, itemKeys: arr };
          });
          writeJsonStorage('radyo_fav_folders', next);
          return next;
        });
        return;
      }
      setFavorites((prev) => {
        const idx = prev.indexOf(uuid);
        const to = idx + dir;
        if (idx < 0 || to < 0 || to >= prev.length) return prev;
        const next = prev.slice();
        [next[idx], next[to]] = [next[to], next[idx]];
        writeJsonStorage('radyoFavoriler', next);
        return next;
      });
    },
    [activeTab, activeFavFolderId]
  );

  // Refs for reconnect & MediaSession
  currentStationRef.current = currentStation;
  const retriesRef = useRef(0);
  const reconnectingRef = useRef(false);
  const uiReconnectingRef = useRef(false);
  const bufferingRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const activeUrlRef = useRef<string>('');

  const syncLiveMediaSessionPosition = useCallback(() => {
    if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') {
      return;
    }
    try {
      navigator.mediaSession.setPositionState({
        duration: Infinity,
        playbackRate: 1,
        position: 0,
      });
      return;
    } catch {
      // Chromium throws on Infinity; fallback to clearing state
    }
    try {
      navigator.mediaSession.setPositionState();
    } catch {
      try {
        navigator.mediaSession.setPositionState({
          duration: 0,
          playbackRate: 1,
          position: 0,
        });
      } catch {
        // ignore
      }
    }
  }, []);

  const updateMediaSession = useCallback(
    (station: RadioStation, song?: string) => {
      if (!('mediaSession' in navigator)) return;
      const sources = getLogoSources(station);
      const artUrl = sources.find((s: string) => !s.startsWith('data:')) || sources[0] || '';
      const rawArtUrl = artUrl.startsWith('http://') ? `/api/logo?url=${encodeURIComponent(artUrl)}` : artUrl;
      let secureArtUrl = rawArtUrl;
      if (rawArtUrl && !rawArtUrl.startsWith('data:') && !/^https?:\/\//i.test(rawArtUrl) && typeof window !== 'undefined') {
        try {
          secureArtUrl = new URL(rawArtUrl, window.location.origin).href;
        } catch {
          secureArtUrl = rawArtUrl;
        }
      }
      const lowerArt = secureArtUrl.toLowerCase();
      const artType = /\.jpe?g(\?|$)/.test(lowerArt)
        ? 'image/jpeg'
        : /\.webp(\?|$)/.test(lowerArt)
        ? 'image/webp'
        : /\.svg(\?|$)/.test(lowerArt)
        ? 'image/svg+xml'
        : 'image/png';
      const artwork = secureArtUrl
        ? [
            { src: secureArtUrl, sizes: '96x96', type: artType },
            { src: secureArtUrl, sizes: '128x128', type: artType },
            { src: secureArtUrl, sizes: '192x192', type: artType },
            { src: secureArtUrl, sizes: '256x256', type: artType },
            { src: secureArtUrl, sizes: '512x512', type: artType },
          ]
        : [];
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: station.name || 'Radyo',
          artist: song || 'Canlı yayın · TR+',
          album: 'Türkiye',
          artwork,
        });
      } catch {
        // ignore unsupported MediaMetadata
      }
      syncLiveMediaSessionPosition();
    },
    [syncLiveMediaSessionPosition]
  );

  const loadRadioSource = useCallback(
    (audio: HTMLAudioElement, station: RadioStation, playableUrl: string, autoPlay: boolean) => {
      activeUrlRef.current = playableUrl;
      if (isSameOriginUrl(playableUrl)) {
        audio.crossOrigin = 'anonymous';
      } else {
        audio.removeAttribute('crossorigin');
      }
      const isHls =
        /\.m3u8(\?|#|$)/i.test(station.url_resolved) || playableUrl.startsWith('/api/hls?');
      // Prefer hls.js (including iOS 17.1+ ManagedMediaSource) so HLS audio routes through Web Audio EQ
      if (isHls && Hls.isSupported()) {
        destroyRadioHls();
        audio.preload = 'auto';
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          startFragPrefetch: true,
          maxBufferLength: dataSaverMode ? 16 : 32,
          maxMaxBufferLength: dataSaverMode ? 32 : 64,
          backBufferLength: dataSaverMode ? 10 : 20,
          liveSyncDurationCount: 2,
          liveMaxLatencyDurationCount: 8,
          maxBufferHole: 0.5,
          highBufferWatchdogPeriod: 2,
          manifestLoadingTimeOut: 4500,
          manifestLoadingMaxRetry: 4,
          manifestLoadingRetryDelay: 250,
          levelLoadingTimeOut: 4500,
          levelLoadingMaxRetry: 4,
          levelLoadingRetryDelay: 250,
          fragLoadingTimeOut: 7500,
          fragLoadingMaxRetry: 5,
          fragLoadingRetryDelay: 250,
          nudgeOffset: 0.2,
          nudgeMaxRetry: 10,
        });
        let hlsNetworkRecoverCount = 0;
        let lastHlsRecoverAt = 0;
        radioHlsRef.current = hls;
        hls.attachMedia(audio);
        hls.on(Hls.Events.MEDIA_ATTACHED, () => {
          if (radioHlsRef.current === hls) {
            hls.loadSource(playableUrl);
          }
        });
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (autoPlay && wantPlayingRef.current && radioHlsRef.current === hls) {
            audio.play().catch((err: unknown) => {
              const errName =
                err && typeof err === 'object' && 'name' in err
                  ? String((err as { name?: unknown }).name)
                  : '';
              if (errName === 'AbortError') return;
              bufferingRef.current = false;
              setIsBuffering(false);
              if (errName === 'NotAllowedError') {
                wantPlayingRef.current = false;
                reconnectingRef.current = false;
                uiReconnectingRef.current = false;
                setIsReconnecting(false);
                setPlayerStatusLabel('Oynatmak için dokunun');
              } else if (wantPlayingRef.current && radioHlsRef.current === hls) {
                audio.dispatchEvent(new Event('error'));
              }
            });
          }
        });
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (radioHlsRef.current !== hls) return;
          if (!data.fatal) {
            if (
              data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR ||
              data.details === Hls.ErrorDetails.BUFFER_NUDGE_ON_STALL ||
              data.details === Hls.ErrorDetails.BUFFER_SEEK_OVER_HOLE
            ) {
              const now = Date.now();
              if (now - lastHlsRecoverAt > 1200) {
                lastHlsRecoverAt = now;
                try {
                  const buf = audio.buffered;
                  const t = audio.currentTime;
                  for (let i = 0; i < buf.length; i++) {
                    const start = buf.start(i);
                    const end = buf.end(i);
                    if (t < start && start - t <= 2.5) {
                      audio.currentTime = start + 0.05;
                      break;
                    }
                    if (t >= start && t <= end && end - t < 0.2 && i + 1 < buf.length) {
                      audio.currentTime = buf.start(i + 1) + 0.05;
                      break;
                    }
                  }
                } catch {
                  // ignore
                }
                try {
                  hls.startLoad();
                } catch {
                  // ignore
                }
                if (wantPlayingRef.current && audio.paused) {
                  audio.play().catch(() => {});
                }
              }
            }
            return;
          }
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && hlsNetworkRecoverCount < 1) {
            hlsNetworkRecoverCount += 1;
            try {
              hls.startLoad();
              return;
            } catch {
              // fall through
            }
          }
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            try {
              hls.recoverMediaError();
              return;
            } catch {
              // fall through
            }
          }
          destroyRadioHls();
          if (wantPlayingRef.current && currentStationRef.current?.stationuuid === station.stationuuid) {
            audio.dispatchEvent(new Event('error'));
          }
        });
        return;
      }

      destroyRadioHls();
      audio.preload = 'auto';
      audio.muted = isMutedRef.current;
      audio.src = playableUrl;
      audio.load();
      if (autoPlay) {
        audio.play().catch((err: unknown) => {
          const errName =
            err && typeof err === 'object' && 'name' in err
              ? String((err as { name?: unknown }).name)
              : '';
          if (errName === 'AbortError') return;
          bufferingRef.current = false;
          setIsBuffering(false);
          if (errName === 'NotAllowedError') {
            wantPlayingRef.current = false;
            reconnectingRef.current = false;
            uiReconnectingRef.current = false;
            setIsReconnecting(false);
            setPlayerStatusLabel('Oynatmak için dokunun');
            showToast('Bu yayın açılamadı, başka istasyon dene');
          } else if (
            wantPlayingRef.current &&
            currentStationRef.current?.stationuuid === station.stationuuid
          ) {
            audio.dispatchEvent(new Event('error'));
          } else {
            showToast('Bu yayın açılamadı, başka istasyon dene');
          }
        });
      }
    },
    [destroyRadioHls, showToast, dataSaverMode]
  );

  const startIosStreamForStation = useCallback(
    (audio: HTMLAudioElement, station: RadioStation, playableUrl: string, altTriedCount = 0) => {
      destroyRadioHls();
      const silentKeepalive = getSilentKeepaliveWavUrl();
      if (!audio.paused && audio.src && audio.src !== silentKeepalive) {
        try {
          audio.pause();
        } catch {
          // ignore
        }
      }
      initWebAudio();
      startKeepaliveAudio();
      const ctx = audioCtxRef.current;
      const preGain = preGainRef.current;
      if (!ctx || !preGain) {
        iosStreamActiveRef.current = false;
        stopKeepaliveAudio();
        return false;
      }

      if (!iosPlayerRef.current) {
        iosPlayerRef.current = new IosWebAudioStreamPlayer();
      }

      iosStreamActiveRef.current = true;
      activeUrlRef.current = playableUrl;
      const isHls =
        /\.m3u8(\?|#|$)/i.test(station.url_resolved) || playableUrl.startsWith('/api/hls?');

      if (masterGainRef.current) {
        const target = isMutedRef.current ? 0 : volumeRef.current;
        try {
          masterGainRef.current.gain.setTargetAtTime(target, ctx.currentTime, 0.015);
        } catch {
          masterGainRef.current.gain.value = target;
        }
      }

      iosPlayerRef.current.start(playableUrl, isHls, ctx, preGain, {
        onPlaying: () => {
          if (currentStationRef.current?.stationuuid !== station.stationuuid) return;
          reconnectingRef.current = false;
          bufferingRef.current = false;
          setIsReconnecting(false);
          setIsBuffering(false);
          setIsPlaying(true);
          setPlayerStatusLabel('Şimdi çalıyor');
          if ('mediaSession' in navigator && !otherMediaActiveRef.current) {
            updateMediaSession(station, nowPlayingSongsRef.current[station.stationuuid]);
            navigator.mediaSession.playbackState = 'playing';
          }
        },
        onBuffering: () => {
          if (currentStationRef.current?.stationuuid !== station.stationuuid) return;
          bufferingRef.current = true;
          setIsBuffering(true);
          if (!reconnectingRef.current) {
            setPlayerStatusLabel('Yükleniyor…');
          }
        },
        onReconnecting: () => {
          if (currentStationRef.current?.stationuuid !== station.stationuuid) return;
          reconnectingRef.current = true;
          bufferingRef.current = true;
          setIsReconnecting(true);
          setIsBuffering(true);
          setPlayerStatusLabel('Yeniden bağlanıyor…');
        },
        onUnsupported: () => {
          if (currentStationRef.current?.stationuuid !== station.stationuuid) return;
          if (/^https:\/\//i.test(station.url_resolved)) {
            iosStreamActiveRef.current = false;
            iosPlayerRef.current?.stop();
            stopKeepaliveAudio();
            bypassProxyStationRef.current = station.stationuuid;
            knownBypassProxyRef.current.add(station.stationuuid);
            loadRadioSource(audio, station, station.url_resolved, wantPlayingRef.current);
            return;
          }
          if (station._alts && station._alts.length > 0 && altTriedCount < station._alts.length) {
            const alt = station._alts.shift()!;
            station._alts.push(station.url_resolved);
            station.url_resolved = alt;
            reconnectingRef.current = true;
            bufferingRef.current = true;
            setIsReconnecting(true);
            setIsBuffering(true);
            setPlayerStatusLabel('Yedek yayına geçiliyor…');
            startIosStreamForStation(
              audio,
              station,
              getPlayableUrl(alt, shouldUseEqProxy(station.stationuuid)),
              altTriedCount + 1
            );
            return;
          }
          iosStreamActiveRef.current = false;
          iosPlayerRef.current?.stop();
          stopKeepaliveAudio();
          bypassProxyStationRef.current = station.stationuuid;
          const fallbackUrl = getPlayableUrl(station.url_resolved, false);
          loadRadioSource(audio, station, fallbackUrl, wantPlayingRef.current);
        },
        onError: () => {
          if (currentStationRef.current?.stationuuid !== station.stationuuid) return;
          if (station._alts && station._alts.length > 0 && altTriedCount < station._alts.length) {
            const alt = station._alts.shift()!;
            station._alts.push(station.url_resolved);
            station.url_resolved = alt;
            reconnectingRef.current = true;
            bufferingRef.current = true;
            setIsReconnecting(true);
            setIsBuffering(true);
            setPlayerStatusLabel('Yedek yayına geçiliyor…');
            startIosStreamForStation(
              audio,
              station,
              getPlayableUrl(alt, shouldUseEqProxy(station.stationuuid)),
              altTriedCount + 1
            );
            return;
          }
          if (
            /^https:\/\//i.test(station.url_resolved) &&
            bypassProxyStationRef.current !== station.stationuuid
          ) {
            iosStreamActiveRef.current = false;
            iosPlayerRef.current?.stop();
            stopKeepaliveAudio();
            bypassProxyStationRef.current = station.stationuuid;
            knownBypassProxyRef.current.add(station.stationuuid);
            loadRadioSource(audio, station, station.url_resolved, wantPlayingRef.current);
            return;
          }
          wantPlayingRef.current = false;
          iosStreamActiveRef.current = false;
          iosPlayerRef.current?.stop();
          stopKeepaliveAudio();
          reconnectingRef.current = false;
          bufferingRef.current = false;
          setIsPlaying(false);
          setIsReconnecting(false);
          setIsBuffering(false);
          setPlayerStatusLabel('Yayın durdu');
          if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
          showToast('Yayın koptu, tekrar oynat veya başka radyo seç');
        },
      });
      return true;
    },
    [destroyRadioHls, initWebAudio, loadRadioSource, shouldUseEqProxy, showToast, startKeepaliveAudio, stopKeepaliveAudio, updateMediaSession]
  );

  const playStation = useCallback(
    (station: RadioStation) => {
      const audio = audioRef.current;
      if (!audio) return;

      // Ensure TV, YouTube & Chart preview close/pause cleanly when starting radio
      stopSharedKeepaliveAudio();
      stopSharedMusicAudio();
      setCurrentTvChannel(null);
      setTvMinimized(false);
      setCurrentYtVideo(null);
      setYtMinimized(false);
      setMusicPlaying(false);
      setMusicExpanded(false);
      setMusicQueue([]);
      setMusicIndex(-1);

      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }

      const useEqProxy = shouldUseEqProxy(station.stationuuid);
      if (useEqProxy) {
        initWebAudio();
      }
      resumeWebAudioIfNeeded();
      if (isIos) {
        startKeepaliveAudio();
        if (!iosAudioUnlockedRef.current && audio.paused) {
          try {
            audio.muted = true;
            audio.src = getSilentKeepaliveWavUrl();
            const unlockP = audio.play();
            if (unlockP && typeof unlockP.then === 'function') {
              unlockP
                .then(() => {
                  iosAudioUnlockedRef.current = true;
                  if (iosStreamActiveRef.current) audio.pause();
                  audio.muted = isMutedRef.current;
                })
                .catch(() => {
                  audio.muted = isMutedRef.current;
                });
            }
          } catch {
            audio.muted = isMutedRef.current;
          }
        }
      }

      if (currentStationRef.current?.stationuuid === station.stationuuid) {
        const currentlyActive = iosStreamActiveRef.current
          ? wantPlayingRef.current
          : !audio.paused || (wantPlayingRef.current && (bufferingRef.current || reconnectingRef.current));
        if (!currentlyActive) {
          wantPlayingRef.current = true;
          const desired = getPlayableUrl(station.url_resolved, useEqProxy);
          bufferingRef.current = true;
          setIsBuffering(true);
          setPlayerStatusLabel('Yükleniyor…');
          setLastMediaType('radio');
          try {
            localStorage.setItem('radyo_last_media_type', 'radio');
          } catch {
            // ignore
          }
          updateMediaSession(station, nowPlayingSongs[station.stationuuid]);
          if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
          if (isIos && useEqProxy) {
            if (!startIosStreamForStation(audio, station, desired)) {
              loadRadioSource(audio, station, desired, true);
            }
          } else if (
            !isIos &&
            !useEqProxy &&
            sourceNodeRef.current &&
            /^https:\/\//i.test(station.url_resolved)
          ) {
            try {
              audioCtxRef.current?.close().catch(() => {});
            } catch {
              // ignore
            }
            audioCtxRef.current = null;
            sourceNodeRef.current = null;
            analyserRef.current = null;
            preGainRef.current = null;
            masterGainRef.current = null;
            filtersRef.current = [];
            pendingResumeUrlRef.current = desired;
            setAudioElKey((k) => k + 1);
          } else if (
            !audio.src ||
            (useEqProxy && !isSameOriginUrl(audio.src) && isSameOriginUrl(desired)) ||
            (!useEqProxy && isSameOriginUrl(audio.src) && !isSameOriginUrl(desired))
          ) {
            loadRadioSource(audio, station, desired, true);
          } else {
            audio.muted = isMutedRef.current;
            audio.play().catch(() => {
              bufferingRef.current = false;
              setIsBuffering(false);
              showToast('Yayın başlatılamadı');
            });
          }
        } else {
          wantPlayingRef.current = false;
          stopWebAudioEqStream();
          reconnectingRef.current = false;
          uiReconnectingRef.current = false;
          bufferingRef.current = false;
          setIsReconnecting(false);
          setIsPlaying(false);
          setIsBuffering(false);
          setPlayerStatusLabel('Duraklatıldı');
          audio.pause();
          if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
        }
        return;
      }

      stopWebAudioEqStream();
      bypassProxyStationRef.current = null;
      bypassNoticeShownRef.current = null;
      proxyErrorCountRef.current = 0;
      const nextUseEqProxy = shouldUseEqProxy(station.stationuuid);
      wantPlayingRef.current = true;
      initialConnectPendingRef.current = true;
      retriesRef.current = 0;
      reconnectingRef.current = false;
      uiReconnectingRef.current = false;
      bufferingRef.current = true;
      setIsReconnecting(false);
      setIsBuffering(true);
      setPlayerStatusLabel('Yükleniyor…');
      setCurrentUuid(station.stationuuid);

      const playable = getPlayableUrl(station.url_resolved, nextUseEqProxy);
      if (isIos && nextUseEqProxy) {
        if (!startIosStreamForStation(audio, station, playable)) {
          loadRadioSource(audio, station, playable, true);
        }
      } else if (
        !isIos &&
        !nextUseEqProxy &&
        sourceNodeRef.current &&
        /^https:\/\//i.test(station.url_resolved)
      ) {
        try {
          audioCtxRef.current?.close().catch(() => {});
        } catch {
          // ignore
        }
        audioCtxRef.current = null;
        sourceNodeRef.current = null;
        analyserRef.current = null;
        preGainRef.current = null;
        masterGainRef.current = null;
        filtersRef.current = [];
        pendingResumeUrlRef.current = playable;
        setAudioElKey((k) => k + 1);
      } else {
        loadRadioSource(audio, station, playable, true);
      }

      setRecents((prev) => {
        const next = [station.stationuuid, ...prev.filter((id) => id !== station.stationuuid)].slice(
          0,
          20
        );
        writeJsonStorage('radyo_recents', next);
        return next;
      });
      try {
        localStorage.setItem('radyo_last', station.stationuuid);
        localStorage.setItem('radyo_last_media_type', 'radio');
      } catch {
        // ignore
      }
      setLastMediaType('radio');
      updateMediaSession(station, nowPlayingSongs[station.stationuuid]);
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
    },
    [
      initWebAudio,
      isIos,
      loadRadioSource,
      nowPlayingSongs,
      resumeWebAudioIfNeeded,
      shouldUseEqProxy,
      showToast,
      startIosStreamForStation,
      startKeepaliveAudio,
      stopWebAudioEqStream,
      updateMediaSession,
    ]
  );

  const openTvChannel = useCallback((channel: TvChannel) => {
    const audio = audioRef.current;
    wantPlayingRef.current = false;
    stopWebAudioEqStream();
    destroyRadioHls();
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (audio && (!audio.paused || isPlaying)) {
      reconnectingRef.current = false;
      uiReconnectingRef.current = false;
      bufferingRef.current = false;
      setIsReconnecting(false);
      setIsBuffering(false);
      setIsPlaying(false);
      setPlayerStatusLabel('Duraklatıldı');
      audio.pause();
    }
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
    stopSharedKeepaliveAudio();
    stopSharedMusicAudio();
    setCurrentYtVideo(null);
    setYtMinimized(false);
    setMusicPlaying(false);
    setMusicExpanded(false);
    setMusicQueue([]);
    setMusicIndex(-1);
    setFullPlayerOpen(false);
    setCarModeOpen(false);
    setTvMinimized(false);
    setCurrentTvChannel(channel);
    setLastTvId(channel.id);
    setLastMediaType('tv');

    try {
      localStorage.setItem('radyo_last_tv', channel.id);
      localStorage.setItem('radyo_last_media_type', 'tv');
    } catch {
      // ignore
    }

    const recKey = `tv:${channel.id}`;
    setRecents((prev) => {
      const next = [recKey, ...prev.filter((id) => id !== recKey)].slice(0, 20);
      writeJsonStorage('radyo_recents', next);
      return next;
    });
  }, [destroyRadioHls, isPlaying, stopWebAudioEqStream]);

  const stepTvChannel = useCallback(
    (dir: -1 | 1) => {
      const pool = filteredTvChannels.length > 0 ? filteredTvChannels : tvChannels;
      if (pool.length === 0) return;
      let idx = currentTvChannel ? pool.findIndex((c) => c.id === currentTvChannel.id) : -1;
      if (idx === -1) idx = dir > 0 ? -1 : 0;
      const next = pool[(idx + dir + pool.length) % pool.length];
      if (next) openTvChannel(next);
    },
    [filteredTvChannels, tvChannels, currentTvChannel, openTvChannel]
  );

  const openYtVideo = useCallback(
    (video: YouTubeVideo) => {
      const audio = audioRef.current;
      wantPlayingRef.current = false;
      stopWebAudioEqStream();
      destroyRadioHls();
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (audio && (!audio.paused || isPlaying)) {
        reconnectingRef.current = false;
        uiReconnectingRef.current = false;
        bufferingRef.current = false;
        setIsReconnecting(false);
        setIsBuffering(false);
        setIsPlaying(false);
        setPlayerStatusLabel('Duraklatıldı');
        audio.pause();
      }
      setCurrentTvChannel(null);
      setTvMinimized(false);
      setMusicPlaying(false);
      setMusicExpanded(false);
      setMusicQueue([]);
      setMusicIndex(-1);
      setFullPlayerOpen(false);
      setCarModeOpen(false);
      setYtMinimized(false);
      setPlaybackAudioSession();
      stopSharedMusicAudio();
      startSharedKeepaliveAudio();
      setCurrentYtVideo(video);
      saveYtVideoMeta(video);
      setLastYtId(video.id);
      setLastMediaType('youtube');

      setYtWatchHistory((prev) => {
        const next = [video, ...prev.filter((v) => v.id !== video.id)].slice(0, 30);
        writeJsonStorage('radyo_yt_history', next);
        return next;
      });
      setYtQueue((prev) => prev.filter((v) => v.id !== video.id));

      try {
        localStorage.setItem('radyo_last_yt', video.id);
        localStorage.setItem('radyo_last_media_type', 'youtube');
      } catch {
        // ignore
      }

      const recKey = `yt:${video.id}`;
      setRecents((prev) => {
        const next = [recKey, ...prev.filter((id) => id !== recKey)].slice(0, 20);
        writeJsonStorage('radyo_recents', next);
        return next;
      });
    },
    [destroyRadioHls, isPlaying, saveYtVideoMeta, stopWebAudioEqStream]
  );

  const toggleYtWatchLater = useCallback(
    (video: YouTubeVideo) => {
      setYtWatchLater((prev) => {
        const exists = prev.some((v) => v.id === video.id);
        const next = exists ? prev.filter((v) => v.id !== video.id) : [video, ...prev].slice(0, 80);
        writeJsonStorage('radyo_yt_watchlater', next);
        showToast(exists ? 'Daha sonra izle listesinden çıkarıldı' : 'Daha sonra izle listesine eklendi');
        return next;
      });
    },
    [showToast]
  );

  const enqueueYtVideo = useCallback(
    (video: YouTubeVideo) => {
      setYtQueue((prev) => {
        if (prev.some((v) => v.id === video.id)) {
          showToast('Video zaten kuyrukta');
          return prev;
        }
        showToast(`${video.title} kuyruğa eklendi`);
        return [...prev, video];
      });
    },
    [showToast]
  );

  const openYtChannel = useCallback(
    (target: string, titleHint?: string, avatarHint?: string) => {
      const clean = target.trim();
      if (!clean) return;
      setActiveTab('youtube');
      setYtChannelTab('videos');
      setYtChannelVideos([]);
      setYtChannelContinuation(null);
      setYtChannelError(null);
      setYtChannelFilter('');
      setYtChannelAvailableTabs([]);
      setYtChannelDetails((prev) =>
        prev && (prev.id === clean || prev.handle === clean)
          ? prev
          : {
              id: clean,
              title: titleHint || clean,
              handle: clean.startsWith('@') ? clean : undefined,
              avatar: avatarHint || '',
            }
      );
      setYtActiveChannelTarget(clean);
    },
    []
  );

  const toggleSubscribeYtChannel = useCallback(
    (channel: YouTubeChannelItem) => {
      setYtSubscribedChannels((prev) => {
        const exists = prev.some((c) => c.id === channel.id);
        const next = exists
          ? prev.filter((c) => c.id !== channel.id)
          : [channel, ...prev.filter((c) => c.id !== channel.id)].slice(0, 60);
        writeJsonStorage('radyo_yt_channels', next);
        showToast(exists ? `${channel.title} takiplerden çıkarıldı` : `${channel.title} takip edildi`);
        return next;
      });
    },
    [showToast]
  );

  const loadMoreYtSearch = useCallback(async () => {
    if (!ytSearchContinuation || ytLoadingMore) return;
    setYtLoadingMore(true);
    try {
      const params = new URLSearchParams({
        continuation: ytSearchContinuation,
        type: ytSearchType,
      });
      const res = await fetch(`/api/youtube/search?${params.toString()}`);
      if (!res.ok) throw new Error('yt-more-failed');
      const json = (await res.json()) as {
        videos?: YouTubeVideo[];
        channels?: YouTubeChannelItem[];
        continuation?: string;
      };
      if (Array.isArray(json.videos) && json.videos.length > 0) {
        setYtVideos((prev) => {
          const seen = new Set(prev.map((v) => v.id));
          return [...prev, ...json.videos!.filter((v) => !seen.has(v.id))];
        });
      }
      if (Array.isArray(json.channels) && json.channels.length > 0) {
        setYtChannels((prev) => {
          const seen = new Set(prev.map((c) => c.id));
          return [...prev, ...json.channels!.filter((c) => !seen.has(c.id))];
        });
      }
      setYtSearchContinuation(json.continuation || null);
    } catch {
      showToast('Daha fazla sonuç yüklenemedi');
    } finally {
      setYtLoadingMore(false);
    }
  }, [ytSearchContinuation, ytLoadingMore, ytSearchType, showToast]);

  const loadMoreYtChannel = useCallback(async () => {
    if (!ytChannelContinuation || ytChannelLoadingMore) return;
    setYtChannelLoadingMore(true);
    try {
      const params = new URLSearchParams({ continuation: ytChannelContinuation });
      if (ytChannelDetails?.title) params.set('name', ytChannelDetails.title);
      if (ytChannelDetails?.id && /^UC[a-zA-Z0-9_-]{22}$/.test(ytChannelDetails.id)) {
        params.set('channelId', ytChannelDetails.id);
      }
      if (ytChannelDetails?.avatar) params.set('avatar', ytChannelDetails.avatar);

      const res = await fetch(`/api/youtube/channel?${params.toString()}`);
      if (!res.ok) throw new Error('yt-channel-more-failed');
      const json = (await res.json()) as {
        videos?: YouTubeVideo[];
        continuation?: string;
      };
      if (Array.isArray(json.videos) && json.videos.length > 0) {
        setYtChannelVideos((prev) => {
          const seen = new Set(prev.map((v) => v.id));
          return [...prev, ...json.videos!.filter((v) => !seen.has(v.id))];
        });
      }
      setYtChannelContinuation(json.continuation || null);
    } catch {
      showToast('Daha fazla video yüklenemedi');
    } finally {
      setYtChannelLoadingMore(false);
    }
  }, [ytChannelContinuation, ytChannelLoadingMore, ytChannelDetails, showToast]);

  const stepYtVideo = useCallback(
    (dir: -1 | 1, relatedFallback?: YouTubeVideo) => {
      if (dir > 0 && ytQueue.length > 0) {
        const [first, ...rest] = ytQueue;
        setYtQueue(rest);
        openYtVideo(first);
        return;
      }
      if (dir > 0 && relatedFallback) {
        openYtVideo(relatedFallback);
        return;
      }
      const pool =
        ytActiveChannelTarget && ytChannelVideos.length > 0
          ? ytChannelVideos
          : ytSubView === 'watchlater' && ytWatchLater.length > 0
            ? ytWatchLater
            : ytSubView === 'subscriptions' && ytSubFeedVideos.length > 0
              ? ytSubFeedVideos
              : ytVideos;
      if (pool.length === 0) return;
      let idx = currentYtVideo ? pool.findIndex((v) => v.id === currentYtVideo.id) : -1;
      if (idx === -1) idx = dir > 0 ? -1 : 0;
      const next = pool[(idx + dir + pool.length) % pool.length];
      if (next) openYtVideo(next);
    },
    [
      ytQueue,
      ytActiveChannelTarget,
      ytChannelVideos,
      ytSubView,
      ytWatchLater,
      ytSubFeedVideos,
      ytVideos,
      currentYtVideo,
      openYtVideo,
    ]
  );

  const submitYtSearch = useCallback(
    (rawTerm: string) => {
      const term = rawTerm.trim();
      setYtSuggestOpen(false);
      setYtSubView('discover');
      const directId = extractYouTubeVideoId(term);
      if (directId) {
        openYtVideo({
          id: directId,
          title: 'YouTube Videosu',
          channel: 'YouTube',
          thumbnail: `https://i.ytimg.com/vi/${directId}/hqdefault.jpg`,
        });
        return;
      }
      const channelTarget = extractYouTubeChannelTarget(term);
      if (channelTarget) {
        openYtChannel(channelTarget);
        return;
      }
      setYtActiveChannelTarget(null);
      setYtSearchInput(term);
      setYtSubmittedQuery(term);
      if (term) {
        setYtRecentSearches((prev) => {
          const next = [term, ...prev.filter((s) => s.toLowerCase() !== term.toLowerCase())].slice(
            0,
            8
          );
          writeJsonStorage('radyo_yt_searches', next);
          return next;
        });
      }
    },
    [openYtVideo, openYtChannel]
  );

  const handleShareYt = useCallback(
    async (video: YouTubeVideo) => {
      const shareUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(video.id)}`;
      try {
        if (navigator.share) {
          await navigator.share({
            title: video.title,
            text: `${video.title} · ${video.channel}`,
            url: shareUrl,
          });
        } else {
          await navigator.clipboard.writeText(shareUrl);
          showToast('Video bağlantısı kopyalandı');
        }
      } catch {
        // ignore user-cancelled share
      }
    },
    [showToast]
  );

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    const st = currentStationRef.current;
    if (!audio || !st) return;
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    const isCurrentlyPlaying = iosStreamActiveRef.current
      ? wantPlayingRef.current
      : !audio.paused || (wantPlayingRef.current && (bufferingRef.current || reconnectingRef.current));
    if (!isCurrentlyPlaying) {
      stopSharedKeepaliveAudio();
      stopSharedMusicAudio();
      setCurrentTvChannel(null);
      setTvMinimized(false);
      setCurrentYtVideo(null);
      setYtMinimized(false);
      setMusicPlaying(false);
      setMusicExpanded(false);
      setMusicQueue([]);
      setMusicIndex(-1);
      wantPlayingRef.current = true;
      if (bypassProxyStationRef.current !== st.stationuuid) {
        initWebAudio();
      }
      resumeWebAudioIfNeeded();
      if (isIos) {
        startKeepaliveAudio();
      }
      const useEqProxy = shouldUseEqProxy(st.stationuuid);
      const desired = getPlayableUrl(st.url_resolved, useEqProxy);
      bufferingRef.current = true;
      setIsBuffering(true);
      setPlayerStatusLabel('Yükleniyor…');
      setLastMediaType('radio');
      try {
        localStorage.setItem('radyo_last_media_type', 'radio');
      } catch {
        // ignore
      }
      updateMediaSession(st, nowPlayingSongsRef.current[st.stationuuid]);
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
      if (isIos && useEqProxy) {
        if (!startIosStreamForStation(audio, st, desired)) {
          loadRadioSource(audio, st, desired, true);
        }
      } else if (!audio.src || (useEqProxy && !isSameOriginUrl(audio.src) && isSameOriginUrl(desired))) {
        loadRadioSource(audio, st, desired, true);
      } else {
        audio.play().catch(() => {
          bufferingRef.current = false;
          setIsBuffering(false);
          showToast('Yayın başlatılamadı');
        });
      }
    } else {
      wantPlayingRef.current = false;
      stopWebAudioEqStream();
      reconnectingRef.current = false;
      uiReconnectingRef.current = false;
      bufferingRef.current = false;
      setIsReconnecting(false);
      setIsBuffering(false);
      setIsPlaying(false);
      setPlayerStatusLabel('Duraklatıldı');
      audio.pause();
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
    }
  }, [
    initWebAudio,
    isIos,
    loadRadioSource,
    resumeWebAudioIfNeeded,
    shouldUseEqProxy,
    showToast,
    startIosStreamForStation,
    startKeepaliveAudio,
    stopWebAudioEqStream,
    updateMediaSession,
  ]);

  const stepStation = useCallback(
    (dir: -1 | 1) => {
      const pool = filteredStations.length > 0 ? filteredStations : stations;
      if (pool.length === 0) return;
      let idx = currentStationRef.current
        ? pool.findIndex((s) => s.stationuuid === currentStationRef.current?.stationuuid)
        : -1;
      if (idx === -1) idx = dir > 0 ? -1 : 0;
      const next = pool[(idx + dir + pool.length) % pool.length];
      if (next) playStation(next);
    },
    [filteredStations, stations, playStation]
  );

  const playRandom = useCallback(() => {
    const base = filteredStations.length > 0 ? filteredStations : stations;
    const pool = base.filter((s) => s.stationuuid !== currentUuid);
    const list = pool.length > 0 ? pool : base;
    if (list.length === 0) return;
    const pick = list[Math.floor(Math.random() * list.length)];
    playStation(pick);
    showToast(`Rastgele: ${pick.name}`);
  }, [filteredStations, stations, currentUuid, playStation, showToast]);

  // MediaSession action handlers & metadata restoration (owned by Radio whenever Music/YouTube/TV are inactive)
  useEffect(() => {
    if (!('mediaSession' in navigator) || isOtherMediaActive) return;
    if (currentStation) {
      updateMediaSession(currentStation, nowPlayingSongsRef.current[currentStation.stationuuid]);
      navigator.mediaSession.playbackState = isPlaying || wantPlayingRef.current ? 'playing' : 'paused';
    }
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // ignore unsupported action
      }
    };
    set('play', () => {
      const st = currentStationRef.current;
      const audio = audioRef.current;
      if (isIos && st && shouldUseEqProxy(st.stationuuid)) {
        if (!iosStreamActiveRef.current) {
          togglePlay();
        } else {
          wantPlayingRef.current = true;
          startKeepaliveAudio();
          resumeWebAudioIfNeeded();
        }
        return;
      }
      if (audio?.paused) {
        togglePlay();
      } else {
        wantPlayingRef.current = true;
        if (audioCtxRef.current && audioCtxRef.current.state !== 'running') {
          audioCtxRef.current.resume().catch(() => {});
        }
        audio?.play().catch(() => {});
      }
    });
    set('pause', () => {
      wantPlayingRef.current = false;
      stopWebAudioEqStream();
      reconnectingRef.current = false;
      uiReconnectingRef.current = false;
      bufferingRef.current = false;
      setIsReconnecting(false);
      setIsPlaying(false);
      setIsBuffering(false);
      setPlayerStatusLabel('Duraklatıldı');
      audioRef.current?.pause();
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
    });
    set('stop', () => {
      wantPlayingRef.current = false;
      stopWebAudioEqStream();
      reconnectingRef.current = false;
      uiReconnectingRef.current = false;
      bufferingRef.current = false;
      setIsReconnecting(false);
      setIsPlaying(false);
      setIsBuffering(false);
      setPlayerStatusLabel('Duraklatıldı');
      audioRef.current?.pause();
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
    });
    // Explicitly clear seek handlers so iOS lock screen shows Previous/Next station instead of 10s skip buttons
    set('seekbackward', null);
    set('seekforward', null);
    set('seekto', null);
    set('previoustrack', () => stepStation(-1));
    set('nexttrack', () => stepStation(1));
  }, [currentStation, isIos, isOtherMediaActive, isPlaying, resumeWebAudioIfNeeded, shouldUseEqProxy, startKeepaliveAudio, stepStation, stopWebAudioEqStream, togglePlay, updateMediaSession]);

  // Audio event listeners & fast auto-reconnect
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (pendingResumeUrlRef.current) {
      const resumeUrl = pendingResumeUrlRef.current;
      pendingResumeUrlRef.current = null;
      const st = currentStationRef.current;
      if (st) {
        loadRadioSource(audio, st, resumeUrl, true);
      } else {
        activeUrlRef.current = resumeUrl;
        audio.src = resumeUrl;
        audio.play().catch(() => {});
      }
    }

    let lastTime = -1;
    let lastTimeUpdateVal = -1;
    let stillSeconds = 0;
    let pausedStuckSeconds = 0;

    const reconnect = () => {
      const st = currentStationRef.current;
      if (!st || reconnectingRef.current || (!wantPlayingRef.current && audio.paused)) return;

      const isUsingProxy =
        activeUrlRef.current.startsWith('/api/stream?') ||
        activeUrlRef.current.startsWith('/api/hls?');
      if (
        isUsingProxy &&
        proxyErrorCountRef.current >= (initialConnectPendingRef.current ? 1 : 2) &&
        /^https:\/\//i.test(st.url_resolved) &&
        bypassProxyStationRef.current !== st.stationuuid
      ) {
        retriesRef.current = 0;
        proxyErrorCountRef.current = 0;
        stillSeconds = 0;
        pausedStuckSeconds = 0;
        reconnectingRef.current = false;
        uiReconnectingRef.current = false;
        bypassProxyStationRef.current = st.stationuuid;
        knownBypassProxyRef.current.add(st.stationuuid);
        destroyRadioHls();
        stopWebAudioEqStream();
        try {
          audioCtxRef.current?.close().catch(() => {});
        } catch {
          // ignore
        }
        audioCtxRef.current = null;
        sourceNodeRef.current = null;
        analyserRef.current = null;
        preGainRef.current = null;
        masterGainRef.current = null;
        filtersRef.current = [];
        pendingResumeUrlRef.current = st.url_resolved;
        setAudioElKey((k) => k + 1);
        return;
      }

      if (retriesRef.current >= 6) {
        retriesRef.current = 0;
        stillSeconds = 0;
        pausedStuckSeconds = 0;
        wantPlayingRef.current = false;
        reconnectingRef.current = false;
        uiReconnectingRef.current = false;
        bufferingRef.current = false;
        destroyRadioHls();
        audio.pause();
        setIsReconnecting(false);
        setIsBuffering(false);
        setPlayerStatusLabel('Yayın durdu');
        showToast('Yayın koptu, tekrar oynat veya başka radyo seç');
        return;
      }

      reconnectingRef.current = true;
      uiReconnectingRef.current = true;
      bufferingRef.current = true;
      retriesRef.current += 1;
      setIsReconnecting(true);
      setIsBuffering(true);
      setPlayerStatusLabel('Yeniden bağlanıyor…');

      let targetUrl = st.url_resolved;
      if (retriesRef.current >= 2 && st._alts && st._alts.length > 0) {
        const alt = st._alts.shift()!;
        st._alts.push(st.url_resolved);
        st.url_resolved = alt;
        targetUrl = alt;
        retriesRef.current = 1;
      }

      let playable = getPlayableUrl(targetUrl, shouldUseEqProxy(st.stationuuid));
      if (playable.startsWith('/api/stream?')) {
        playable += `&_r=${Date.now()}`;
      }
      activeUrlRef.current = playable;

      const delayMs = retriesRef.current === 1 ? 150 : Math.min(2000, retriesRef.current * 450);
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        if (currentStationRef.current?.stationuuid !== st.stationuuid || (!wantPlayingRef.current && audio.paused)) {
          reconnectingRef.current = false;
          uiReconnectingRef.current = false;
          return;
        }
        loadRadioSource(audio, st, playable, true);
        reconnectingRef.current = false;
        stillSeconds = 0;
        pausedStuckSeconds = 0;
        lastTime = -1;
        lastTimeUpdateVal = -1;
      }, delayMs);
    };

    let waitingUiTimer: number | null = null;

    const getBufferedAheadSeconds = () => {
      try {
        const buf = audio.buffered;
        const t = audio.currentTime;
        for (let i = 0; i < buf.length; i++) {
          const start = buf.start(i);
          const end = buf.end(i);
          if (t >= start - 0.35 && t <= end) {
            return Math.max(0, end - Math.max(t, start));
          }
        }
      } catch {
        // ignore
      }
      return 0;
    };

    const nudgeAudioIntoBuffer = () => {
      try {
        const buf = audio.buffered;
        const t = audio.currentTime;
        for (let i = 0; i < buf.length; i++) {
          const start = buf.start(i);
          const end = buf.end(i);
          if (t < start && start - t <= 2.5 && end - start > 0.15) {
            audio.currentTime = start + 0.05;
            return true;
          }
        }
      } catch {
        // ignore
      }
      return false;
    };

    const markPlayingFlow = () => {
      if (waitingUiTimer !== null) {
        window.clearTimeout(waitingUiTimer);
        waitingUiTimer = null;
      }
      initialConnectPendingRef.current = false;
      reconnectingRef.current = false;
      uiReconnectingRef.current = false;
      stillSeconds = 0;
      pausedStuckSeconds = 0;
      if (bufferingRef.current) {
        bufferingRef.current = false;
        setIsBuffering(false);
      }
      setIsReconnecting(false);
      setPlayerStatusLabel('Şimdi çalıyor');
    };

    const onPlay = () => {
      setIsPlaying(true);
      resumeWebAudioIfNeeded();
      if (!otherMediaActiveRef.current && 'mediaSession' in navigator) {
        const st = currentStationRef.current;
        if (st) updateMediaSession(st, nowPlayingSongsRef.current[st.stationuuid]);
        navigator.mediaSession.playbackState = 'playing';
      }
    };
    const onPlaying = () => {
      iosAudioUnlockedRef.current = true;
      setIsPlaying(true);
      resumeWebAudioIfNeeded();
      if (!otherMediaActiveRef.current) {
        const st = currentStationRef.current;
        if (st) updateMediaSession(st, nowPlayingSongsRef.current[st.stationuuid]);
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
      }
      proxyErrorCountRef.current = 0;
      markPlayingFlow();
      window.setTimeout(() => {
        if (!audio.paused && audio.currentTime > 0) retriesRef.current = 0;
      }, 15000);
    };
    const onCanPlay = () => {
      if (!audio.paused && audio.readyState >= 3 && (bufferingRef.current || reconnectingRef.current || uiReconnectingRef.current)) {
        markPlayingFlow();
      }
    };
    const onTimeUpdate = () => {
      if (!audio.paused && audio.currentTime > lastTimeUpdateVal + 0.01) {
        lastTimeUpdateVal = audio.currentTime;
        stillSeconds = 0;
        pausedStuckSeconds = 0;
        if (bufferingRef.current || reconnectingRef.current || uiReconnectingRef.current) {
          markPlayingFlow();
        }
      }
    };
    const onPause = () => {
      if (waitingUiTimer !== null) {
        window.clearTimeout(waitingUiTimer);
        waitingUiTimer = null;
      }
      setIsPlaying(false);
      bufferingRef.current = false;
      setIsBuffering(false);
      if (!otherMediaActiveRef.current && 'mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'paused';
      }
    };
    const onWaiting = () => {
      if (waitingUiTimer !== null) return;
      waitingUiTimer = window.setTimeout(() => {
        waitingUiTimer = null;
        if (!audio.paused && audio.readyState < 3 && !bufferingRef.current) {
          bufferingRef.current = true;
          setIsBuffering(true);
          if (!reconnectingRef.current && !uiReconnectingRef.current) {
            setPlayerStatusLabel('Yükleniyor…');
          }
        }
      }, 350);
    };
    const onStalled = () => {
      if (!audio.paused) {
        onWaiting();
      }
    };
    const onError = () => {
      if (
        activeUrlRef.current.startsWith('/api/stream?') ||
        activeUrlRef.current.startsWith('/api/hls?')
      ) {
        proxyErrorCountRef.current += 1;
      }
      if ((wantPlayingRef.current || !audio.paused) && !reconnectingRef.current) reconnect();
    };
    const onEnded = () => {
      if (wantPlayingRef.current || !audio.paused) reconnect();
    };

    audio.addEventListener('play', onPlay);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('stalled', onStalled);
    audio.addEventListener('error', onError);
    audio.addEventListener('ended', onEnded);

    const stallInterval = window.setInterval(() => {
      if (iosStreamActiveRef.current || !currentStationRef.current || reconnectingRef.current) {
        stillSeconds = 0;
        pausedStuckSeconds = 0;
        lastTime = -1;
        lastTimeUpdateVal = -1;
        return;
      }
      if (audio.paused) {
        stillSeconds = 0;
        lastTime = -1;
        lastTimeUpdateVal = -1;
        if (wantPlayingRef.current && !reconnectTimerRef.current) {
          pausedStuckSeconds += 1;
          const bufferedAhead = getBufferedAheadSeconds();
          if (pausedStuckSeconds === 2 && bufferedAhead >= 0.6) {
            audio.play().catch(() => {});
          }
          const threshold = initialConnectPendingRef.current
            ? (audio.readyState >= 1 || bufferedAhead > 0 ? 7 : 4)
            : 6;
          if (pausedStuckSeconds >= threshold) {
            pausedStuckSeconds = 0;
            reconnect();
          }
        } else {
          pausedStuckSeconds = 0;
        }
        return;
      }
      pausedStuckSeconds = 0;
      const t = audio.currentTime;
      const isAdvancing = lastTime >= 0 ? t > lastTime + 0.05 : t > 0 && audio.readyState >= 2;
      if (!isAdvancing) {
        stillSeconds += 1;
        const bufferedAhead = getBufferedAheadSeconds();
        if (stillSeconds === 2) {
          nudgeAudioIntoBuffer();
        }
        if (stillSeconds === 3 && wantPlayingRef.current) {
          try {
            radioHlsRef.current?.startLoad();
          } catch {
            // ignore
          }
          if (bufferedAhead >= 0.6) {
            audio.play().catch(() => {});
          }
        }
        if (stillSeconds >= 2 && !bufferingRef.current) {
          bufferingRef.current = true;
          setIsBuffering(true);
          if (!uiReconnectingRef.current) {
            setPlayerStatusLabel('Tamponlanıyor…');
          }
        }
        const stallLimit = initialConnectPendingRef.current
          ? (audio.readyState >= 1 || bufferedAhead > 0 ? 7 : 4)
          : bufferedAhead >= 2.0
            ? 12
            : 8;
        if (stillSeconds >= stallLimit) {
          reconnect();
        }
      } else {
        stillSeconds = 0;
        if (bufferingRef.current || reconnectingRef.current || uiReconnectingRef.current) {
          markPlayingFlow();
        }
      }
      lastTime = t;
    }, 1000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (iosStreamActiveRef.current && wantPlayingRef.current) {
          resumeWebAudioIfNeeded();
          if (iosKeepaliveAudioRef.current?.paused) {
            iosKeepaliveAudioRef.current.play().catch(() => {});
          }
          return;
        }
        if (currentStationRef.current && !audio.paused) {
          const t = audio.currentTime;
          window.setTimeout(() => {
            if (!iosStreamActiveRef.current && !audio.paused && audio.currentTime === t) reconnect();
          }, 1800);
        }
      }
    };
    const onOnline = () => {
      if (iosStreamActiveRef.current && wantPlayingRef.current && currentStationRef.current) {
        startIosStreamForStation(
          audio,
          currentStationRef.current,
          getPlayableUrl(currentStationRef.current.url_resolved, shouldUseEqProxy(currentStationRef.current.stationuuid))
        );
        return;
      }
      if (currentStationRef.current && !audio.paused) reconnect();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);

    return () => {
      if (waitingUiTimer !== null) {
        window.clearTimeout(waitingUiTimer);
        waitingUiTimer = null;
      }
      stopWebAudioEqStream();
      iosPlayerRef.current?.detachOutput();
      destroyRadioHls();
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('stalled', onStalled);
      audio.removeEventListener('error', onError);
      audio.removeEventListener('ended', onEnded);
      window.clearInterval(stallInterval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    };
  }, [showToast, shouldUseEqProxy, destroyRadioHls, loadRadioSource, resumeWebAudioIfNeeded, audioElKey, stopWebAudioEqStream, startIosStreamForStation, updateMediaSession]);

  // Live ICY metadata polling via backend /api/icy & song history tracking
  useEffect(() => {
    if (!currentStation || !isPlaying) return;
    let cancelled = false;

    let lastReportedSong = '';
    const fetchIcy = async () => {
      try {
        const res = await fetch(`/api/icy?url=${encodeURIComponent(currentStation.url_resolved)}`);
        if (!res.ok) return;
        const data = (await res.json()) as { song?: string | null };
        const cleanSong = data.song?.trim();
        if (!cancelled && cleanSong && cleanSong !== lastReportedSong) {
          lastReportedSong = cleanSong;
          setNowPlayingSongs((prev) =>
            prev[currentStation.stationuuid] === cleanSong
              ? prev
              : {
                  ...prev,
                  [currentStation.stationuuid]: cleanSong,
                }
          );
          setSongHistory((prev) => {
            const latest = prev[0];
            if (
              latest &&
              latest.song === cleanSong &&
              latest.stationUuid === currentStation.stationuuid
            ) {
              return prev;
            }
            const entry: SongHistoryEntry = {
              id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
              song: cleanSong,
              stationName: currentStation.name,
              stationUuid: currentStation.stationuuid,
              timestamp: Date.now(),
            };
            const next = [entry, ...prev].slice(0, 100);
            writeJsonStorage('radyo_song_history', next);
            return next;
          });
          if (!otherMediaActiveRef.current) {
            updateMediaSession(currentStation, cleanSong);
          }
        }
      } catch {
        // ignore ICY errors
      }
    };

    const initialTimer = window.setTimeout(fetchIcy, 2000);
    const pollTimer = window.setInterval(fetchIcy, 30000);
    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(pollTimer);
    };
  }, [currentStation, isPlaying, updateMediaSession]);

  // Desktop keyboard shortcuts
  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      showToast(next ? 'Ses kapatıldı' : 'Ses açıldı');
      return next;
    });
  }, [showToast]);

  const handleVolumeChange = useCallback((nextVol: number) => {
    const clamped = Math.min(1, Math.max(0, Math.round(nextVol * 100) / 100));
    setVolume(clamped);
    if (clamped > 0) setIsMuted(false);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'Escape') {
        if (currentYtVideo) {
          setCurrentYtVideo(null);
          return;
        }
        if (currentTvChannel) {
          setCurrentTvChannel(null);
          return;
        }
        if (carModeOpen) setCarModeOpen(false);
        else if (fullPlayerOpen) setFullPlayerOpen(false);
        return;
      }

      if (currentTvChannel || currentYtVideo) return;

      if (e.code === 'Space') {
        if (!currentStationRef.current) return;
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        stepStation(-1);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        stepStation(1);
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        setIsMuted(false);
        setVolume((prev) => {
          const next = Math.min(1, Math.round((prev + 0.05) * 100) / 100);
          showToast(`Ses: %${Math.round(next * 100)}`);
          return next;
        });
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        setIsMuted(false);
        setVolume((prev) => {
          const next = Math.max(0, Math.round((prev - 0.05) * 100) / 100);
          showToast(`Ses: %${Math.round(next * 100)}`);
          return next;
        });
      } else if (e.code === 'KeyM') {
        e.preventDefault();
        toggleMute();
      } else if (e.code === 'KeyF') {
        if (!currentStationRef.current) return;
        e.preventDefault();
        toggleFavorite(currentStationRef.current);
      } else if (e.code === 'KeyD') {
        e.preventDefault();
        setCarModeOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    togglePlay,
    stepStation,
    toggleMute,
    toggleFavorite,
    showToast,
    carModeOpen,
    fullPlayerOpen,
    currentTvChannel,
    currentYtVideo,
  ]);

  // Sleep timer logic (supports radio, music, TV, YouTube + gentle 30s fade-out)
  useEffect(() => {
    if (!sleepEnd) {
      setSleepText('');
      return;
    }
    const FADE_WINDOW_MS = 30000;
    const restoreVolumes = () => {
      if (audioRef.current && sleepOriginalVolRef.current !== null) {
        audioRef.current.volume = sleepOriginalVolRef.current;
      }
      if (masterGainRef.current && sleepOriginalVolRef.current !== null) {
        masterGainRef.current.gain.value = isIos
          ? isMutedRef.current
            ? 0
            : sleepOriginalVolRef.current
          : 1;
      }
      setSharedMusicFadeGain(1);
      iosMusicEqPlayer.setFadeGain(1);
      sleepOriginalVolRef.current = null;
    };
    const tick = () => {
      const remaining = sleepEnd - Date.now();
      if (remaining <= 0) {
        wantPlayingRef.current = false;
        stopWebAudioEqStream();
        setIsPlaying(false);
        audioRef.current?.pause();
        if (activeMusicTrackRef.current || musicPlayingRef.current) {
          setMusicPlaying(false);
          const musicEl = getSharedMusicAudioEl();
          if (musicEl && !musicEl.paused) {
            try {
              musicEl.pause();
            } catch {
              // ignore
            }
          }
          iosMusicEqPlayer.pause();
        }
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
        setCurrentTvChannel(null);
        setCurrentYtVideo(null);
        restoreVolumes();
        setSleepEnd(0);
        setSleepText('');
        showToast('Uyku zamanlayıcısı yayını durdurdu');
        return;
      }
      const isRadioActive = iosStreamActiveRef.current
        ? wantPlayingRef.current
        : Boolean(audioRef.current && !audioRef.current.paused);
      const musicEl = getSharedMusicAudioEl();
      const isMusicActive = Boolean(
        musicPlayingRef.current ||
          (activeMusicTrackRef.current && musicEl && !musicEl.paused)
      );
      if (sleepFadeOut && remaining <= FADE_WINDOW_MS && (isRadioActive || isMusicActive)) {
        if (sleepOriginalVolRef.current === null) {
          sleepOriginalVolRef.current = volume;
        }
        const ratio = Math.max(0.02, remaining / FADE_WINDOW_MS);
        const faded = Math.max(0, Math.min(1, sleepOriginalVolRef.current * ratio));
        if (isRadioActive) {
          if (iosStreamActiveRef.current) {
            if (masterGainRef.current) {
              masterGainRef.current.gain.value = isMutedRef.current ? 0 : faded;
            }
          } else if (audioRef.current) {
            audioRef.current.volume = faded;
          }
        }
        if (isMusicActive) {
          setSharedMusicFadeGain(ratio);
          iosMusicEqPlayer.setFadeGain(ratio);
        }
      }
      const mins = Math.floor(remaining / 60000);
      const secs = Math.floor((remaining % 60000) / 1000);
      setSleepText(`${mins}:${String(secs).padStart(2, '0')}`);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [sleepEnd, sleepFadeOut, volume, showToast, stopWebAudioEqStream, isIos]);

  const handleSetSleep = useCallback(
    (minutes: number) => {
      if (minutes <= 0) {
        if (audioRef.current && sleepOriginalVolRef.current !== null) {
          audioRef.current.volume = sleepOriginalVolRef.current;
        }
        if (masterGainRef.current && sleepOriginalVolRef.current !== null) {
          masterGainRef.current.gain.value = isIos
            ? isMutedRef.current
              ? 0
              : sleepOriginalVolRef.current
            : 1;
        }
        setSharedMusicFadeGain(1);
        iosMusicEqPlayer.setFadeGain(1);
        sleepOriginalVolRef.current = null;
        setSleepEnd(0);
        showToast('Uyku zamanlayıcısı iptal edildi');
        return;
      }
      setSharedMusicFadeGain(1);
      iosMusicEqPlayer.setFadeGain(1);
      sleepOriginalVolRef.current = null;
      setSleepEnd(Date.now() + minutes * 60000);
      showToast(`${minutes} dakika sonra duracak`);
    },
    [showToast, isIos]
  );

  const handleToggleSleepFadeOut = useCallback((val: boolean) => {
    setSleepFadeOut(val);
    writeJsonStorage('radyo_sleep_fadeout', val);
  }, []);

  // Listening stats tracker — accumulate in ref to avoid re-rendering the entire App tree every second
  const statsRef = useRef(stats);
  const statsSheetOpenRef = useRef(false);
  statsSheetOpenRef.current = statsSheetOpen;
  useEffect(() => {
    if (statsSheetOpen) {
      setStats({ ...statsRef.current });
    }
  }, [statsSheetOpen]);
  useEffect(() => {
    let dirty = 0;
    const id = window.setInterval(() => {
      const audio = audioRef.current;
      const st = currentStationRef.current;
      const playingNow = iosStreamActiveRef.current
        ? Boolean(iosPlayerRef.current?.isPlaying)
        : Boolean(audio && !audio.paused && audio.readyState >= 2);
      if (!st || !playingNow) return;
      const day = getDayKey();
      const prev = statsRef.current;
      const next: ListeningStats = {
        total: prev.total + 1,
        st: {
          ...prev.st,
          [st.stationuuid]: {
            n: st.name,
            s: (prev.st[st.stationuuid]?.s || 0) + 1,
          },
        },
        days: {
          ...prev.days,
          [day]: (prev.days[day] || 0) + 1,
        },
      };
      statsRef.current = next;
      dirty += 1;
      if (dirty >= 10) {
        dirty = 0;
        writeJsonStorage('radyo_stats', next);
      }
      if (statsSheetOpenRef.current) {
        setStats(next);
      }
    }, 1000);

    const flush = () => writeJsonStorage('radyo_stats', statsRef.current);
    window.addEventListener('pagehide', flush);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  // Alarm clock watcher (supports Radio + Live TV + gradual fade-in + repeat mode)
  const alarmFadeTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!alarm) return;
    const check = () => {
      const d = new Date();
      const now = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(
        2,
        '0'
      )}`;
      const today = d.toDateString();
      if (now === alarm.time && alarm.fired !== today) {
        if (alarm.repeat === 'once') {
          setAlarm(null);
          try {
            localStorage.removeItem('radyo_alarm');
          } catch {
            // ignore
          }
        } else {
          const updated = { ...alarm, fired: today };
          setAlarm(updated);
          writeJsonStorage('radyo_alarm', updated);
        }

        if (alarm.kind === 'tv') {
          const ch = tvChannels.find((c) => c.id === alarm.uuid);
          if (ch) {
            openTvChannel(ch);
            showToast(`Alarm çalıyor: ${ch.name}`);
          }
          return;
        }

        const st = stations.find((s) => s.stationuuid === alarm.uuid);
        if (st) {
          const targetVol = volume;
          const useFade = alarm.fadeIn !== false && !isMuted && targetVol > 0.08;
          if (currentStationRef.current?.stationuuid === st.stationuuid) {
            if (isIos && shouldUseEqProxy(st.stationuuid) && audioRef.current) {
              wantPlayingRef.current = true;
              startIosStreamForStation(
                audioRef.current,
                st,
                getPlayableUrl(st.url_resolved, true)
              );
            } else {
              audioRef.current?.play().catch(() => showToast("Alarm! Oynat'a dokun"));
            }
          } else {
            playStation(st);
          }
          if (useFade && audioRef.current) {
            if (iosStreamActiveRef.current && masterGainRef.current && audioCtxRef.current) {
              try {
                masterGainRef.current.gain.cancelScheduledValues(audioCtxRef.current.currentTime);
                masterGainRef.current.gain.value = 0.04;
              } catch {
                masterGainRef.current.gain.value = 0.04;
              }
            } else {
              audioRef.current.volume = 0.04;
            }
            if (alarmFadeTimerRef.current) window.clearInterval(alarmFadeTimerRef.current);
            const start = Date.now();
            const duration = 20000;
            alarmFadeTimerRef.current = window.setInterval(() => {
              const audio = audioRef.current;
              const active = iosStreamActiveRef.current
                ? wantPlayingRef.current
                : Boolean(audio && !audio.paused);
              if (!active) {
                if (audio) audio.volume = isMutedRef.current ? 0 : targetVol;
                if (masterGainRef.current && isIos) {
                  masterGainRef.current.gain.value = isMutedRef.current ? 0 : targetVol;
                }
                if (alarmFadeTimerRef.current) window.clearInterval(alarmFadeTimerRef.current);
                alarmFadeTimerRef.current = null;
                return;
              }
              const p = Math.min(1, (Date.now() - start) / duration);
              const nextV = 0.04 + (targetVol - 0.04) * p;
              if (iosStreamActiveRef.current && masterGainRef.current) {
                masterGainRef.current.gain.value = isMutedRef.current ? 0 : nextV;
              } else if (audio) {
                audio.volume = nextV;
              }
              if (p >= 1 && alarmFadeTimerRef.current) {
                window.clearInterval(alarmFadeTimerRef.current);
                alarmFadeTimerRef.current = null;
              }
            }, 400);
          }
          showToast(`Alarm çalıyor: ${st.name}`);
        }
      }
    };
    const id = window.setInterval(check, 15000);
    return () => {
      window.clearInterval(id);
      if (alarmFadeTimerRef.current) {
        window.clearInterval(alarmFadeTimerRef.current);
        alarmFadeTimerRef.current = null;
      }
    };
  }, [
    alarm,
    stations,
    tvChannels,
    volume,
    isMuted,
    playStation,
    openTvChannel,
    showToast,
    isIos,
    shouldUseEqProxy,
    startIosStreamForStation,
  ]);

  const handleSaveAlarm = (config: {
    time: string;
    uuid: string;
    kind: 'radio' | 'tv';
    label: string;
    fadeIn: boolean;
    repeat: 'once' | 'daily';
  }) => {
    if (!config.uuid) {
      showToast('Bir radyo veya TV kanalı seç');
      return;
    }
    const next: AlarmConfig = {
      time: config.time || '07:00',
      uuid: config.uuid,
      kind: config.kind,
      label: config.label,
      fadeIn: config.fadeIn,
      repeat: config.repeat,
      fired: '',
    };
    setAlarm(next);
    writeJsonStorage('radyo_alarm', next);
    setAlarmSheetOpen(false);
    showToast(`Alarm kuruldu: ${next.time} · ${next.label}`);
  };

  const handleClearAlarm = () => {
    setAlarm(null);
    if (alarmFadeTimerRef.current) {
      window.clearInterval(alarmFadeTimerRef.current);
      alarmFadeTimerRef.current = null;
    }
    try {
      localStorage.removeItem('radyo_alarm');
    } catch {
      // ignore
    }
    showToast('Alarm iptal edildi');
  };

  // Load saved radio recordings lazily when recordings sheet opens
  useEffect(() => {
    if (!recordingsOpen) return;
    loadRecordingsFromDb().then((items) => {
      if (items.length > 0) setRecordings(items);
    });
  }, [recordingsOpen]);

  // Load live TV EPG guide lazily only when TV tab is opened or a TV channel plays
  useEffect(() => {
    if (activeTab !== 'tv' && !currentTvChannel) return;
    let cancelled = false;
    const fetchEpg = async () => {
      try {
        const res = await fetch('/api/tv/epg');
        if (!res.ok) return;
        const json = (await res.json()) as { items?: TvEpgNow[] };
        if (!cancelled && Array.isArray(json.items)) {
          const map: Record<string, TvEpgNow> = {};
          for (const item of json.items) {
            if (item.channelKey) map[item.channelKey] = item;
          }
          setTvEpgMap(map);
        }
      } catch {
        // ignore EPG network errors
      }
    };
    fetchEpg();
    const timer = window.setInterval(fetchEpg, 5 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeTab, currentTvChannel]);

  const findTvEpgForChannel = useCallback(
    (ch: TvChannel | null): TvEpgNow | null => {
      if (!ch) return null;
      const key = normalizeTvEpgLookup(ch.name);
      return tvEpgMap[key] || null;
    },
    [tvEpgMap]
  );

  // TV Program Reminders watcher
  useEffect(() => {
    if (tvReminders.length === 0) return;
    const checkReminders = () => {
      const d = new Date();
      const now = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(
        2,
        '0'
      )}`;
      const today = d.toDateString();
      const due = tvReminders.filter((r) => r.startTime === now && r.triggeredDate !== today);
      if (due.length === 0) return;

      setTvReminders((prev) => {
        const next = prev.map((r) =>
          due.some((dItem) => dItem.id === r.id) ? { ...r, triggeredDate: today } : r
        );
        writeJsonStorage('radyo_tv_reminders', next);
        return next;
      });

      const first = due[0];
      showToast(`Başlıyor: ${first.programTitle} · ${first.channelName}`);
      if (
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        try {
          new Notification(`${first.channelName} · ${first.startTime}`, {
            body: first.programTitle,
          });
        } catch {
          // ignore notification error
        }
      }
    };
    checkReminders();
    const timer = window.setInterval(checkReminders, 15000);
    return () => window.clearInterval(timer);
  }, [tvReminders, showToast]);

  const handleToggleTvReminder = useCallback(
    (item: { channelId: string; channelName: string; programTitle: string; startTime: string }) => {
      const id = `${item.channelId}:${item.startTime}:${item.programTitle}`;
      setTvReminders((prev) => {
        const exists = prev.some((r) => r.id === id);
        const next = exists
          ? prev.filter((r) => r.id !== id)
          : [{ ...item, id }, ...prev].slice(0, 30);
        writeJsonStorage('radyo_tv_reminders', next);
        showToast(
          exists
            ? 'Program hatırlatıcısı kaldırıldı'
            : `Hatırlatıcı kuruldu: ${item.startTime} · ${item.programTitle}`
        );
        return next;
      });
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
    },
    [showToast]
  );

  // Data Saver toggle
  const toggleDataSaverMode = useCallback(() => {
    setDataSaverMode((prev) => {
      const next = !prev;
      writeJsonStorage('radyo_data_saver', next);
      showToast(
        next ? 'Veri tasarrufu açıldı (düşük veri modu)' : 'Veri tasarrufu kapatıldı'
      );
      return next;
    });
  }, [showToast]);

  // Liked Songs helpers
  const likedSongsSet = useMemo(
    () => new Set(likedSongs.map((s) => s.song.toLocaleLowerCase('tr-TR'))),
    [likedSongs]
  );

  const toggleLikeSong = useCallback(
    (
      song: string,
      stationName: string,
      stationUuid: string,
      artwork?: string,
      extra?: { ytId?: string; previewUrl?: string }
    ) => {
      const clean = song.trim();
      if (!clean) return;
      const lower = clean.toLocaleLowerCase('tr-TR');
      const existing = likedSongsRef.current.find(
        (item) => item.song.toLocaleLowerCase('tr-TR') === lower
      );
      if (existing) {
        const next = likedSongsRef.current.filter(
          (item) => item.song.toLocaleLowerCase('tr-TR') !== lower
        );
        setLikedSongs(next);
        writeJsonStorage('radyo_liked_songs', next);
        showToast('Beğenilen şarkılardan çıkarıldı');
        void syncDeleteLikedSong(existing.id);
      } else {
        const newItem: LikedSong = {
          id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          song: clean,
          stationName,
          stationUuid,
          artwork,
          ytId: extra?.ytId,
          previewUrl: extra?.previewUrl,
          timestamp: Date.now(),
        };
        const next = [newItem, ...likedSongsRef.current].slice(0, 150);
        setLikedSongs(next);
        writeJsonStorage('radyo_liked_songs', next);
        showToast('Şarkı beğenilenlere eklendi');
        void syncUpsertLikedSong(newItem);
      }
    },
    [showToast, syncDeleteLikedSong, syncUpsertLikedSong]
  );

  // Live Radio Recording helpers
  const stopRadioRecording = useCallback(async () => {
    if (recordingTimerRef.current) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    const session = activeRecordingRef.current;
    const meta = recordingMetaRef.current;
    activeRecordingRef.current = null;
    recordingMetaRef.current = null;
    setIsRecording(false);
    setRecordingDurationSec(0);
    if (!session || !meta) return;

    try {
      const { blob, mimeType, durationSec } = await session.stop();
      if (blob.size < 256) {
        showToast('Kayıt boş olduğu için kaydedilmedi');
        return;
      }
      const rec: RadioRecording = {
        id: `rec-${Date.now().toString(36)}`,
        stationName: meta.stationName,
        stationUuid: meta.stationUuid,
        songTitle: meta.songTitle,
        createdAt: Date.now(),
        durationSec,
        mimeType,
        sizeBytes: blob.size,
        blob,
      };
      await saveRecordingToDb(rec);
      setRecordings((prev) => [rec, ...prev]);
      showToast('Kayıt kaydedildi · Ayarlar > Radyo kayıtlarım');
    } catch {
      showToast('Kayıt tamamlanamadı');
    }
  }, [showToast]);

  const toggleRadioRecording = useCallback(() => {
    if (isRecording) {
      void stopRadioRecording();
      return;
    }
    const st = currentStationRef.current;
    if (!st || !isPlaying) {
      showToast('Kayıt için önce canlı bir radyo yayını başlat');
      return;
    }
    if (bypassProxyStationRef.current === st.stationuuid) {
      showToast('Bu istasyonun yayını ses kaydına izin vermiyor');
      return;
    }
    initWebAudio();
    resumeWebAudioIfNeeded();
    const ctx = audioCtxRef.current;
    const tapNode = masterGainRef.current || preGainRef.current;
    if (!ctx || !tapNode) {
      showToast('Ses kaydedici hazırlanıyor, birkaç saniye sonra tekrar dene');
      return;
    }
    const session = startNodeRecording(ctx, tapNode);
    if (!session) {
      showToast('Tarayıcı ses kaydını desteklemiyor');
      return;
    }
    activeRecordingRef.current = session;
    recordingMetaRef.current = {
      stationName: st.name,
      stationUuid: st.stationuuid,
      songTitle: nowPlayingSongs[st.stationuuid],
    };
    setIsRecording(true);
    setRecordingDurationSec(0);
    recordingTimerRef.current = window.setInterval(() => {
      setRecordingDurationSec((sec) => sec + 1);
    }, 1000);
    showToast(`Canlı kayıt başladı: ${st.name}`);
  }, [isRecording, isPlaying, initWebAudio, resumeWebAudioIfNeeded, nowPlayingSongs, showToast, stopRadioRecording]);

  // Auto-stop recording if station stops or switches
  useEffect(() => {
    if (!isRecording) return;
    if (!isPlaying || currentUuid !== recordingMetaRef.current?.stationUuid) {
      void stopRadioRecording();
    }
  }, [isRecording, isPlaying, currentUuid, stopRadioRecording]);

  // Switch active station stream URL from StationInfoSheet
  const handleSwitchStationSource = useCallback(
    (nextUrl: string) => {
      const st = currentStationRef.current;
      if (!st || !nextUrl || nextUrl === st.url_resolved) return;
      const alts = [st.url_resolved, ...(st._alts || [])].filter((u) => u && u !== nextUrl);
      st.url_resolved = nextUrl;
      st._alts = alts;
      bypassProxyStationRef.current = null;
      const audio = audioRef.current;
      if (!audio) return;
      wantPlayingRef.current = true;
      bufferingRef.current = true;
      setIsBuffering(true);
      setPlayerStatusLabel('Yükleniyor…');
      const playable = getPlayableUrl(nextUrl, shouldUseEqProxy(st.stationuuid));
      if (isIos && shouldUseEqProxy(st.stationuuid)) {
        if (!startIosStreamForStation(audio, st, playable)) {
          loadRadioSource(audio, st, playable, true);
        }
      } else {
        loadRadioSource(audio, st, playable, true);
      }
      showToast('Alternatif yayın kaynağına geçildi');
    },
    [isIos, loadRadioSource, shouldUseEqProxy, showToast, startIosStreamForStation]
  );

  // Spotify-like Music Player Handlers
  const pauseMediaForMusic = useCallback(() => {
    const audio = audioRef.current;
    wantPlayingRef.current = false;
    stopWebAudioEqStream();
    destroyRadioHls();
    if (audio && (!audio.paused || isPlaying)) {
      reconnectingRef.current = false;
      uiReconnectingRef.current = false;
      bufferingRef.current = false;
      setIsReconnecting(false);
      setIsBuffering(false);
      setIsPlaying(false);
      setPlayerStatusLabel('Duraklatıldı');
      audio.pause();
    }
    setCurrentTvChannel(null);
    setTvMinimized(false);
    setCurrentYtVideo(null);
    setYtMinimized(false);
    setFullPlayerOpen(false);
    setCarModeOpen(false);
  }, [destroyRadioHls, isPlaying, stopWebAudioEqStream]);

  const handlePlayMusicQueue = useCallback(
    (tracks: MusicTrack[], startIndex: number, shuffle = false) => {
      if (tracks.length === 0) return;
      pauseMediaForMusic();
      setPlaybackAudioSession();
      stopSharedKeepaliveAudio();
      unlockSharedMusicAudio();
      const clampedIdx = Math.max(0, Math.min(startIndex, tracks.length - 1));
      const started = tracks[clampedIdx];
      if (started) {
        setRecentMusicTracks((prev) => {
          const next = [started, ...prev.filter((t) => t.id !== started.id)].slice(0, 6);
          writeJsonStorage('radyo_recent_music', next);
          return next;
        });
      }
      setSharedMusicFadeGain(1);
      iosMusicEqPlayer.setFadeGain(1);
      setMusicQueue(tracks);
      setMusicIndex(clampedIdx);
      setMusicShuffle(shuffle);
      setMusicPlaying(true);
      setMusicExpanded(true);
    },
    [pauseMediaForMusic]
  );

  const handleMusicNext = useCallback(
    (fromEnded = false) => {
      if (musicQueue.length === 0) return;
      if (musicShuffle && musicQueue.length > 1) {
        let nextIdx = musicIndex;
        for (let i = 0; i < 6 && nextIdx === musicIndex; i++) {
          nextIdx = Math.floor(Math.random() * musicQueue.length);
        }
        setMusicIndex(nextIdx);
        setMusicPlaying(true);
        return;
      }
      const nextIdx = musicIndex + 1;
      if (nextIdx < musicQueue.length) {
        setMusicIndex(nextIdx);
        setMusicPlaying(true);
      } else if (musicRepeat === 'all' || !fromEnded) {
        setMusicIndex(0);
        setMusicPlaying(true);
      } else {
        setMusicPlaying(false);
      }
    },
    [musicQueue.length, musicIndex, musicShuffle, musicRepeat]
  );

  const handleMusicPrev = useCallback(() => {
    if (musicQueue.length === 0) return;
    const prevIdx = musicIndex - 1;
    setMusicIndex(prevIdx >= 0 ? prevIdx : musicQueue.length - 1);
    setMusicPlaying(true);
  }, [musicQueue.length, musicIndex]);

  const handleEnqueueTrack = useCallback(
    (track: MusicTrack) => {
      if (musicQueue.length === 0) {
        pauseMediaForMusic();
        setMusicQueue([track]);
        setMusicIndex(0);
        setMusicPlaying(true);
        showToast(`${track.title} sıraya eklendi ve başlatıldı`);
        return;
      }
      setMusicQueue((prev) => [...prev, track]);
      showToast(`${track.title} sıraya eklendi`);
    },
    [musicQueue.length, pauseMediaForMusic, showToast]
  );

  // Automatically upgrade queued Top 25 tracks (current + next) from 30s preview to full track
  useEffect(() => {
    if (!activeMusicTrack || musicIndex < 0) return;
    let cancelled = false;
    const indicesToUpgrade = [musicIndex];
    if (musicIndex + 1 < musicQueue.length) indicesToUpgrade.push(musicIndex + 1);

    for (const idx of indicesToUpgrade) {
      const candidate = musicQueue[idx];
      if (!candidate || candidate.ytId || !candidate.id.startsWith('chart:')) {
        continue;
      }
      void resolveFullTrackByQuery(`${candidate.artist} ${candidate.title}`, {
        id: candidate.id,
        title: candidate.title,
        artist: candidate.artist,
        artwork: candidate.artwork,
        previewUrl: candidate.previewUrl,
      }).then((resolved) => {
        if (cancelled) return;
        if (resolved && resolved.ytId) {
          setMusicQueue((prev) =>
            prev.map((item) => (item.id === candidate.id ? resolved : item))
          );
        } else if (candidate.source === 'youtube') {
          setMusicQueue((prev) =>
            prev.map((item) =>
              item.id === candidate.id ? { ...item, source: 'preview' } : item
            )
          );
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [activeMusicTrack?.id, musicIndex, musicQueue.length]);

  const handleToggleMusicPlay = useCallback(() => {
    setMusicPlaying((p) => !p);
  }, []);

  const handleCloseMusic = useCallback(() => {
    stopSharedMusicAudio();
    setMusicPlaying(false);
    setMusicExpanded(false);
    setMusicQueue([]);
    setMusicIndex(-1);
  }, []);

  const handleToggleLikeChartSong = useCallback(
    (song: ChartSong) => {
      toggleLikeSong(
        `${song.artist} - ${song.title}`,
        'Türkiye Top 25',
        `chart:${song.id}`,
        song.artwork,
        { previewUrl: song.previewUrl }
      );
    },
    [toggleLikeSong]
  );

  const handleToggleLikeMusicTrack = useCallback(
    (track: MusicTrack) => {
      toggleLikeSong(
        `${track.artist} - ${track.title}`,
        'Müzik',
        track.id,
        track.artwork,
        { ytId: track.ytId, previewUrl: track.previewUrl }
      );
    },
    [toggleLikeSong]
  );

  const handlePlayLikedSong = useCallback(
    async (item: LikedSong) => {
      setLikedSongsOpen(false);
      const parts = item.song.split(/\s+[-–—]\s+/);
      const artist = parts.length > 1 ? parts[0].trim() : item.stationName || 'Sanatçı';
      const title = parts.length > 1 ? parts.slice(1).join(' - ').trim() : item.song;

      if (item.ytId) {
        handlePlayMusicQueue(
          [
            {
              id: item.stationUuid || `liked:${item.id}`,
              title,
              artist,
              artwork: item.artwork || `https://i.ytimg.com/vi/${item.ytId}/hqdefault.jpg`,
              source: 'youtube',
              ytId: item.ytId,
              previewUrl: item.previewUrl,
            },
          ],
          0,
          false
        );
        return;
      }

      showToast('Şarkı hazırlanıyor…');
      const resolved = await resolveFullTrackByQuery(item.song, {
        id: `liked:${item.id}`,
        title,
        artist,
        artwork: item.artwork,
        previewUrl: item.previewUrl,
      });
      if (resolved) {
        handlePlayMusicQueue([resolved], 0, false);
      } else if (item.previewUrl) {
        handlePlayMusicQueue(
          [
            {
              id: `liked:${item.id}`,
              title,
              artist,
              artwork: item.artwork || '',
              source: 'preview',
              previewUrl: item.previewUrl,
            },
          ],
          0,
          false
        );
      } else {
        showToast('Bu şarkı oynatılamadı');
      }
    },
    [handlePlayMusicQueue, showToast]
  );

  const handlePlayLikedSongsList = useCallback(
    async (startIndex = 0, shuffle = false) => {
      if (likedSongs.length === 0) return;
      const pickIdx = shuffle ? Math.floor(Math.random() * likedSongs.length) : startIndex;
      const target = likedSongs[pickIdx];
      await handlePlayLikedSong(target);
    },
    [likedSongs, handlePlayLikedSong]
  );

  // Custom Playlist Handlers
  const handleCreatePlaylist = useCallback(
    (name: string) => {
      const clean = name.trim();
      if (!clean) return;
      const next: MusicPlaylist = {
        id: `pl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        name: clean,
        tracks: [],
        createdAt: Date.now(),
      };
      const updated = [next, ...musicPlaylistsRef.current];
      setMusicPlaylists(updated);
      writeJsonStorage('radyo_music_playlists', updated);
      showToast(`"${clean}" listesi oluşturuldu`);
      void syncUpsertPlaylist(next);
    },
    [showToast, syncUpsertPlaylist]
  );

  const handleCreatePlaylistWithTrack = useCallback(
    (name: string, track: MusicTrack) => {
      const clean = name.trim();
      if (!clean) return;
      const next: MusicPlaylist = {
        id: `pl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        name: clean,
        tracks: [track],
        createdAt: Date.now(),
      };
      const updated = [next, ...musicPlaylistsRef.current];
      setMusicPlaylists(updated);
      writeJsonStorage('radyo_music_playlists', updated);
      setPlaylistPickerTrack(null);
      showToast(`"${clean}" listesine eklendi`);
      void syncUpsertPlaylist(next);
    },
    [showToast, syncUpsertPlaylist]
  );

  const handleDeletePlaylist = useCallback(
    (playlistId: string) => {
      const updated = musicPlaylistsRef.current.filter((p) => p.id !== playlistId);
      setMusicPlaylists(updated);
      writeJsonStorage('radyo_music_playlists', updated);
      showToast('Çalma listesi silindi');
      void syncDeletePlaylist(playlistId);
    },
    [showToast, syncDeletePlaylist]
  );

  const handleToggleTrackInPlaylist = useCallback(
    (playlistId: string, track: MusicTrack) => {
      let changedPlaylist: MusicPlaylist | null = null;
      const updated = musicPlaylistsRef.current.map((pl) => {
        if (pl.id !== playlistId) return pl;
        const exists = pl.tracks.some(
          (t) => t.id === track.id || (t.ytId && track.ytId && t.ytId === track.ytId)
        );
        showToast(
          exists
            ? `"${pl.name}" listesinden çıkarıldı`
            : `"${pl.name}" listesine eklendi`
        );
        changedPlaylist = {
          ...pl,
          tracks: exists
            ? pl.tracks.filter(
                (t) => !(t.id === track.id || (t.ytId && track.ytId && t.ytId === track.ytId))
              )
            : [...pl.tracks, track].slice(0, 200),
        };
        return changedPlaylist;
      });
      setMusicPlaylists(updated);
      writeJsonStorage('radyo_music_playlists', updated);
      if (changedPlaylist) void syncUpsertPlaylist(changedPlaylist);
    },
    [showToast, syncUpsertPlaylist]
  );

  const handleRemoveTrackFromPlaylist = useCallback(
    (playlistId: string, trackId: string) => {
      let changedPlaylist: MusicPlaylist | null = null;
      const updated = musicPlaylistsRef.current.map((pl) => {
        if (pl.id !== playlistId) return pl;
        changedPlaylist = { ...pl, tracks: pl.tracks.filter((t) => t.id !== trackId) };
        return changedPlaylist;
      });
      setMusicPlaylists(updated);
      writeJsonStorage('radyo_music_playlists', updated);
      showToast('Şarkı listeden çıkarıldı');
      if (changedPlaylist) void syncUpsertPlaylist(changedPlaylist);
    },
    [showToast, syncUpsertPlaylist]
  );

  // Custom radio handlers
  const handleAddCustomRadio = (rec: Omit<CustomStationRecord, 'id'>): string | null => {
    const name = rec.name.trim();
    const urlRaw = rec.url.trim();
    if (!name) return 'Radyo adını yazmalısın.';
    try {
      const parsed = new URL(urlRaw);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return 'Geçerli bir https:// veya http:// adresi yaz.';
      }
    } catch {
      return 'Geçerli bir yayın adresi yaz.';
    }

    const id = `custom-${Date.now().toString(36)}`;
    const record: CustomStationRecord = {
      id,
      name,
      url: urlRaw,
      logo: /^https?:/i.test(rec.logo.trim()) ? rec.logo.trim() : '',
      city: rec.city,
      tags: rec.tags.trim(),
    };
    const nextCustom = [...customStations, record];
    setCustomStations(nextCustom);
    writeJsonStorage('radyo_custom', nextCustom);
    void syncAddCustomStation(record);

    const createdStation: RadioStation = {
      stationuuid: id,
      name: record.name,
      url_resolved: record.url,
      favicon: record.logo,
      homepage: '',
      tags: record.tags,
      state: record.city,
      bitrate: 0,
      clickcount: 0,
      votes: 0,
      codec: '',
      _custom: true,
    };
    playStation(createdStation);
    showToast(`${record.name} eklendi ve çalıyor`);
    return null;
  };

  const handleDeleteCustomRadio = (id: string) => {
    const next = customStations.filter((c) => c.id !== id);
    setCustomStations(next);
    writeJsonStorage('radyo_custom', next);
    void syncDeleteCustomStation(id);
    showToast('Radyo silindi');
  };

  // Backup / restore handlers
  const handleGenerateBackup = (): string => {
    const payload = {
      v: 15,
      fav: favorites,
      favFolders: favoriteFolders,
      recents,
      alarm,
      stats: statsRef.current,
      theme: themeMode,
      themeSchedule,
      accent: accentColor,
      eqPreset,
      custom: customStations,
    };
    const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
    return `RTR14.${encoded}`;
  };

  const handleRestoreBackup = (raw: string): boolean => {
    try {
      const trimmed = raw.trim();
      if (!trimmed.startsWith('RTR14.')) throw new Error('invalid');
      const decoded = JSON.parse(decodeURIComponent(escape(atob(trimmed.slice(6))))) as {
        fav?: string[];
        favFolders?: FavoriteFolder[];
        recents?: string[];
        alarm?: AlarmConfig | null;
        stats?: ListeningStats;
        theme?: ThemeMode;
        themeSchedule?: ThemeSchedule;
        accent?: AccentColor;
        eqPreset?: EqPresetId;
        custom?: CustomStationRecord[];
      };
      if (Array.isArray(decoded.fav)) {
        setFavorites(decoded.fav);
        writeJsonStorage('radyoFavoriler', decoded.fav);
      }
      if (Array.isArray(decoded.favFolders)) {
        setFavoriteFolders(decoded.favFolders);
        writeJsonStorage('radyo_fav_folders', decoded.favFolders);
      }
      if (Array.isArray(decoded.recents)) {
        setRecents(decoded.recents);
        writeJsonStorage('radyo_recents', decoded.recents);
      }
      if (decoded.alarm !== undefined) {
        setAlarm(decoded.alarm);
        writeJsonStorage('radyo_alarm', decoded.alarm);
      }
      if (decoded.stats) {
        statsRef.current = decoded.stats;
        setStats(decoded.stats);
        writeJsonStorage('radyo_stats', decoded.stats);
      }
      if (
        decoded.theme === 'auto' ||
        decoded.theme === 'schedule' ||
        decoded.theme === 'light' ||
        decoded.theme === 'dark'
      ) {
        setThemeMode(decoded.theme);
      }
      if (decoded.themeSchedule) {
        setThemeSchedule(decoded.themeSchedule);
        writeJsonStorage('radyo_theme_schedule', decoded.themeSchedule);
      }
      if (
        decoded.accent === 'rose' ||
        decoded.accent === 'blue' ||
        decoded.accent === 'emerald' ||
        decoded.accent === 'amber' ||
        decoded.accent === 'violet'
      ) {
        setAccentColor(decoded.accent);
      }
      if (decoded.eqPreset) {
        handleSelectEqPreset(decoded.eqPreset);
      }
      if (Array.isArray(decoded.custom)) {
        setCustomStations(decoded.custom);
        writeJsonStorage('radyo_custom', decoded.custom);
      }
      showToast('Yedek başarıyla geri yüklendi');
      return true;
    } catch {
      showToast('Yedek kodu geçersiz');
      return false;
    }
  };

  const handleShare = async () => {
    if (!currentStation) return;
    const shareUrl = currentStation.homepage || currentStation.url_resolved;
    try {
      if (navigator.share) {
        await navigator.share({
          title: currentStation.name,
          text: `${currentStation.name} · canlı dinle`,
          url: shareUrl,
        });
      } else {
        await navigator.clipboard.writeText(shareUrl);
        showToast('Bağlantı kopyalandı');
      }
    } catch {
      // ignore user-cancelled share
    }
  };

  const alarmTargetLabel = useMemo(() => {
    if (!alarm) return null;
    if (alarm.kind === 'tv') {
      return tvChannels.find((c) => c.id === alarm.uuid)?.name || alarm.label || null;
    }
    return stations.find((s) => s.stationuuid === alarm.uuid)?.name || alarm.label || null;
  }, [alarm, stations, tvChannels]);

  const currentSongTitle = currentStation
    ? nowPlayingSongs[currentStation.stationuuid] || ''
    : '';

  const pinnedQuickSet = useMemo(() => new Set(pinnedQuickIds), [pinnedQuickIds]);

  const togglePinQuick = useCallback(
    (station: RadioStation) => {
      setPinnedQuickIds((prev) => {
        if (prev.includes(station.stationuuid)) {
          showToast(`${station.name} Hızlı erişimden çıkarıldı`);
          return prev.filter((id) => id !== station.stationuuid);
        }
        if (prev.length >= 10) {
          showToast('En fazla 10 istasyon sabitlenebilir');
          return prev;
        }
        showToast(`${station.name} Hızlı erişime sabitlendi`);
        return [station.stationuuid, ...prev];
      });
    },
    [showToast]
  );

  const carPresetStations = useMemo(() => {
    const map = new Map(stations.map((s) => [s.stationuuid, s]));
    const picked: RadioStation[] = [];
    const seen = new Set<string>();
    for (const id of [...pinnedQuickIds, ...favorites, ...recents]) {
      const st = map.get(id);
      if (st && !seen.has(st.stationuuid)) {
        seen.add(st.stationuuid);
        picked.push(st);
      }
      if (picked.length >= 10) break;
    }
    if (picked.length < 10) {
      const popular = [...stations].sort((a, b) => b.clickcount - a.clickcount);
      for (const st of popular) {
        if (!seen.has(st.stationuuid)) {
          seen.add(st.stationuuid);
          picked.push(st);
        }
        if (picked.length >= 10) break;
      }
    }
    return picked;
  }, [stations, pinnedQuickIds, favorites, recents]);

  const tvQuickChannels = useMemo(() => {
    const map = new Map(tvChannels.map((c) => [`tv:${c.id}`, c]));
    const picked: TvChannel[] = [];
    const seen = new Set<string>();
    for (const id of [...favorites, ...recents]) {
      if (!id.startsWith('tv:')) continue;
      const ch = map.get(id);
      if (ch && !seen.has(ch.id)) {
        seen.add(ch.id);
        picked.push(ch);
      }
      if (picked.length >= 10) break;
    }
    if (picked.length < 10) {
      for (const ch of tvChannels) {
        if (!seen.has(ch.id)) {
          seen.add(ch.id);
          picked.push(ch);
        }
        if (picked.length >= 10) break;
      }
    }
    return picked;
  }, [tvChannels, favorites, recents]);

  const showQuickDial =
    activeTab === 'all' &&
    !searchQuery.trim() &&
    !selectedCity &&
    activeGenre === 'all' &&
    !loading &&
    carPresetStations.length > 0;

  const recentRadioStations = useMemo(() => {
    const map = new Map<string, RadioStation>();
    for (const st of stations) {
      map.set(st.stationuuid, st);
    }
    const out: RadioStation[] = [];
    for (const id of recents) {
      if (id.startsWith('tv:') || id.startsWith('yt:')) continue;
      const found = map.get(id);
      if (found) out.push(found);
      if (out.length >= 2) break;
    }
    return out;
  }, [stations, recents]);

  const showResumeShelf =
    activeTab === 'all' &&
    !searchQuery.trim() &&
    !selectedCity &&
    (recentRadioStations.length > 0 ||
      recentMusicTracks.length > 0 ||
      ytWatchHistory.length > 0);

  const hasFloatingPip = Boolean(
    (currentTvChannel && tvMinimized) || (currentYtVideo && ytMinimized)
  );

  const activeMiniPlayerMode: 'radio' | 'tv' | 'youtube' | null = useMemo(() => {
    if (hasFloatingPip || activeMusicTrack) return null;
    if (activeTab === 'all') return currentStation ? 'radio' : null;
    if (activeTab === 'tv') return lastTvChannel ? 'tv' : null;
    if (activeTab === 'youtube') return lastYtVideo ? 'youtube' : null;
    if (activeTab === 'discover') return null;
    if (isPlaying && currentStation) return 'radio';
    if (lastMediaType === 'tv' && lastTvChannel) return 'tv';
    if (lastMediaType === 'youtube' && lastYtVideo) return 'youtube';
    if (currentStation) return 'radio';
    if (lastTvChannel) return 'tv';
    if (lastYtVideo) return 'youtube';
    return null;
  }, [
    hasFloatingPip,
    activeMusicTrack,
    activeTab,
    currentStation,
    lastTvChannel,
    lastYtVideo,
    isPlaying,
    lastMediaType,
  ]);

  const hasMiniPlayer =
    activeMiniPlayerMode !== null || Boolean(activeMusicTrack && !musicExpanded);

  const handleMobileSelectTab = useCallback(
    (tab: TabId) => {
      if (window.scrollY > 0) {
        window.scrollTo(0, 0);
      }
      setActiveTab(tab);
    },
    [setActiveTab]
  );

  const activeRadioLoadingLabel =
    isBuffering || isReconnecting ? playerStatusLabel : '';
  const activeRadioUuid = currentStation?.stationuuid || '';
  const activeTvId = currentTvChannel?.id || '';

  // Memoize the full 795-card radio list so scroll spy, scrubber drag, sleep ticks & mini-player swipes do ZERO card re-renders
  const memoizedRadioList = useMemo(() => {
    return (
      <div className="relative space-y-5">
        {groupedStations.map((group) => (
          <div
            key={group.letter || 'all'}
            id={group.letter ? `radio-letter-${group.letter}` : undefined}
            className="cv-group scroll-mt-4"
          >
            {group.letter && (
              <div className="flex items-center gap-3 px-0.5 pb-2.5 pt-1">
                <span className="text-[13px] font-bold font-mono-num text-slate-500 dark:text-slate-400 w-5 text-center shrink-0">
                  {group.letter}
                </span>
                <div className="h-px flex-1 bg-slate-900/[0.07] dark:bg-white/[0.08]" />
                <span className="text-[11px] font-mono-num text-slate-400 dark:text-slate-500">
                  {group.items.length}
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
              {group.items.map((station) => {
                const isActive = activeRadioUuid === station.stationuuid;
                const isLoadingHere = isActive && Boolean(activeRadioLoadingLabel);
                const isPlayingHere = isActive && isPlaying;
                const isFav = favoritesSet.has(station.stationuuid);
                const primaryTag = getPrimaryTurkishStationTag(station.tags);
                const metaParts = [
                  primaryTag,
                  station.bitrate ? `${station.bitrate} kbps` : '',
                  station.healthy === false ? 'Zayıf yayın' : 'Türkiye',
                ].filter(Boolean);
                const metaLine = metaParts.join(' · ') || 'Türkiye';

                return (
                  <div
                    key={station.stationuuid}
                    className={`cv-card press-card group flex items-center gap-2.5 rounded-2xl p-3 border ${
                      isPlayingHere || isLoadingHere
                        ? 'bg-rose-500/[0.07] dark:bg-rose-500/[0.12] border-rose-500/45 shadow-xs'
                        : isActive
                        ? 'surface-card border-rose-500/35 dark:border-rose-400/30'
                        : station.healthy === false
                        ? 'surface-card opacity-75 hover:opacity-100'
                        : 'surface-card hover:border-slate-300 dark:hover:border-white/[0.18]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => playStation(station)}
                      className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer min-h-[52px]"
                    >
                      <div className="w-13 h-13 rounded-xl overflow-hidden shrink-0 flex items-center justify-center">
                        <StationLogo station={station} className="p-1" />
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="text-[15px] font-bold tracking-tight truncate">
                          {station.name}
                        </div>
                        <div
                          className={`text-xs mt-0.5 truncate tabular-nums ${
                            isLoadingHere
                              ? 'font-semibold text-amber-600 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {isLoadingHere ? activeRadioLoadingLabel : metaLine}
                        </div>
                      </div>

                      <div
                        aria-hidden="true"
                        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                          isPlayingHere || isLoadingHere
                            ? 'text-rose-600 dark:text-rose-400 bg-rose-600/[0.1] dark:bg-rose-500/[0.16]'
                            : 'text-slate-500 dark:text-slate-300 bg-slate-100 dark:bg-white/[0.07] group-hover:bg-rose-600 group-hover:text-white'
                        }`}
                      >
                        {isLoadingHere ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500" />
                        ) : isPlayingHere ? (
                          <span className="flex items-end gap-0.5 h-3.5">
                            <span className="eq-bar w-0.5 h-2 rounded-full bg-current" />
                            <span
                              className="eq-bar w-0.5 h-3.5 rounded-full bg-current"
                              style={{ animationDelay: '-0.3s' }}
                            />
                            <span
                              className="eq-bar w-0.5 h-2.5 rounded-full bg-current"
                              style={{ animationDelay: '-0.6s' }}
                            />
                          </span>
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                        )}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => togglePinQuick(station)}
                      aria-label={
                        pinnedQuickSet.has(station.stationuuid)
                          ? `${station.name} sabitlemeyi kaldır`
                          : `${station.name} Hızlı erişime sabitle`
                      }
                      title={
                        pinnedQuickSet.has(station.stationuuid)
                          ? 'Hızlı erişimden çıkar'
                          : 'Hızlı erişime sabitle'
                      }
                      className={`min-w-[34px] min-h-[40px] flex items-center justify-center rounded-xl transition-colors cursor-pointer shrink-0 ${
                        pinnedQuickSet.has(station.stationuuid)
                          ? 'text-amber-500 dark:text-amber-400'
                          : 'text-stone-300 dark:text-stone-600 hover:text-stone-600 dark:hover:text-stone-300'
                      }`}
                    >
                      <Pin
                        className={`w-4 h-4 ${
                          pinnedQuickSet.has(station.stationuuid) ? 'fill-current' : ''
                        }`}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleFavorite(station)}
                      aria-label={
                        isFav
                          ? `${station.name} favorilerden çıkar`
                          : `${station.name} favorilere ekle`
                      }
                      className={`min-w-[40px] min-h-[44px] flex items-center justify-center rounded-xl transition-colors cursor-pointer shrink-0 ${
                        isFav
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-stone-400 hover:text-stone-700 dark:hover:text-stone-200'
                      }`}
                    >
                      <Heart className={`w-5 h-5 ${isFav ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    );
  }, [
    groupedStations,
    activeRadioUuid,
    activeRadioLoadingLabel,
    isPlaying,
    favoritesSet,
    pinnedQuickSet,
    playStation,
    toggleFavorite,
    togglePinQuick,
  ]);

  // Memoize the full TV channel grid to prevent unnecessary reconciliation on unrelated ticks
  const memoizedTvList = useMemo(() => {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
        {filteredTvChannels.map((channel) => {
          const isActive = activeTvId === channel.id;
          const isFav = favoritesSet.has(`tv:${channel.id}`);
          const epg = findTvEpgForChannel(channel);
          const metaLine = [
            channel.categoryLabel,
            channel.quality,
            channel.not247 ? 'Süreli yayın' : '',
          ]
            .filter(Boolean)
            .join(' · ');

          return (
            <div
              key={channel.id}
              className={`cv-card press-card group flex items-center gap-2.5 rounded-2xl p-3 border ${
                isActive
                  ? 'bg-rose-500/[0.08] dark:bg-rose-500/[0.12] border-rose-500/45 shadow-xs'
                  : 'surface-card hover:border-slate-300 dark:hover:border-white/[0.18]'
              }`}
            >
              <button
                type="button"
                onClick={() => openTvChannel(channel)}
                className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer min-h-[52px]"
              >
                <div className="w-13 h-13 rounded-xl overflow-hidden shrink-0 flex items-center justify-center">
                  <TvLogo channel={channel} className="p-1" />
                </div>

                <div className="flex-1 min-w-0">
                  <div className="text-[15px] font-bold tracking-tight truncate">
                    {channel.name}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate tabular-nums">
                    {epg ? `${epg.currentTime} · ${epg.currentTitle}` : metaLine || 'Canlı TV'}
                  </div>
                  {epg && epg.progress > 0 && (
                    <div className="mt-1.5 h-1 rounded-full bg-slate-200/80 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-rose-600 rounded-full"
                        style={{ width: `${epg.progress}%` }}
                      />
                    </div>
                  )}
                </div>

                <div
                  aria-hidden="true"
                  className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                    isActive
                      ? 'bg-rose-600 text-white'
                      : 'text-slate-500 dark:text-slate-300 bg-slate-100 dark:bg-white/[0.07] group-hover:bg-rose-600 group-hover:text-white'
                  }`}
                >
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                </div>
              </button>

              <button
                type="button"
                onClick={() => toggleTvFavorite(channel)}
                aria-label={
                  isFav
                    ? `${channel.name} favorilerden çıkar`
                    : `${channel.name} favorilere ekle`
                }
                className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition-colors cursor-pointer shrink-0 ${
                  isFav
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-stone-400 hover:text-stone-700 dark:hover:text-stone-200'
                }`}
              >
                <Heart className={`w-5 h-5 ${isFav ? 'fill-current' : ''}`} />
              </button>
            </div>
          );
        })}
      </div>
    );
  }, [filteredTvChannels, activeTvId, favoritesSet, findTvEpgForChannel, openTvChannel, toggleTvFavorite]);

  return (
    <div className="min-h-screen bg-[#eef0f5] dark:bg-[#06070b] text-slate-900 dark:text-slate-100 relative">
      <SplashScreen visible={splashPhase !== 'gone'} fading={splashPhase === 'fading'} />

      {/* Subtle studio atmospheric glow (centered, soft fade, hidden in OLED mode) */}
      <div
        aria-hidden="true"
        className="studio-ambient-glow pointer-events-none fixed inset-x-0 top-0 h-[420px] z-0"
        style={{
          backgroundImage:
            'radial-gradient(65% 75% at 50% -10%, rgba(var(--accent-rgb, 225, 29, 72), 0.065) 0%, transparent 72%)',
        }}
      />

      <OfflineIndicator />

      <div className="relative z-10 flex min-h-screen">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-screen border-r border-slate-900/[0.07] dark:border-white/[0.08] bg-white/96 dark:bg-[#090c14]/96 px-3.5 py-5 justify-between">
          <div className="space-y-5">
            <div className="px-2 pt-0.5">
              <div className="flex items-center gap-3">
                <div className="relative w-11 h-11 rounded-[14px] bg-gradient-to-br from-rose-500 via-rose-600 to-rose-700 text-white flex items-center justify-center shrink-0 shadow-[0_10px_24px_-6px_rgba(225,29,72,0.55)] ring-1 ring-inset ring-white/30">
                  <Radio className="w-5 h-5" />
                  {isPlaying && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 ring-2 ring-white dark:ring-[#090c14]"
                    />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h1 className="text-[19px] font-extrabold tracking-tight truncate leading-none">
                      TR+
                    </h1>
                    <span className="text-[9.5px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-rose-500/12 text-rose-600 dark:text-rose-400 ring-1 ring-rose-500/20">
                      Live
                    </span>
                  </div>
                  <p className="text-[11.5px] text-slate-500 dark:text-slate-400 font-mono-num truncate mt-1">
                    {stations.length > 0
                      ? `${stations.length} radyo${tvChannels.length > 0 ? ` · ${tvChannels.length} TV` : ''}`
                      : 'Yükleniyor…'}
                  </p>
                </div>
              </div>
            </div>

            <nav className="space-y-1" aria-label="Ana menü">
              {(
                [
                  { id: 'all', label: 'Radyolar', icon: Radio },
                  { id: 'discover', label: 'Müzik', icon: Music2 },
                  { id: 'tv', label: 'Canlı TV', icon: Tv, badge: tvChannels.length },
                  { id: 'youtube', label: 'YouTube', icon: Youtube },
                  { id: 'favorites', label: 'Favoriler', icon: Heart, badge: favorites.length },
                  { id: 'recent', label: 'Son dinlenenler', icon: Clock },
                  { id: 'settings', label: 'Ayarlar', icon: Settings },
                ] as { id: TabId; label: string; icon: React.FC<{ className?: string }>; badge?: number }[]
              ).map((item) => {
                const Icon = item.icon;
                const active = navTab === item.id;
                const isYtItem = item.id === 'youtube';
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-[13.5px] font-semibold transition-colors duration-150 cursor-pointer min-h-[44px] ${
                      active
                        ? isYtItem
                          ? 'bg-gradient-to-r from-red-600 to-red-500 text-white shadow-[0_8px_20px_-6px_rgba(220,38,38,0.6)] ring-1 ring-inset ring-white/20'
                          : 'chip-active'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-[17px] h-[17px] shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {item.badge !== undefined && item.badge > 0 && (
                      <span
                        className={`text-[10.5px] font-bold font-mono-num px-1.5 py-0.5 rounded-md ${
                          active
                            ? 'bg-white/20 text-white'
                            : 'bg-slate-900/[0.05] dark:bg-white/[0.07] text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="pt-3.5 border-t border-slate-900/[0.07] dark:border-white/[0.07] space-y-0.5">
              <div className="px-3 pb-1.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                Araçlar
              </div>
              <button
                type="button"
                onClick={playRandom}
                className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-[13px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer min-h-[42px]"
              >
                <Shuffle className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
                <span>Rastgele radyo</span>
              </button>
              <button
                type="button"
                onClick={() => setCarModeOpen(true)}
                className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-[13px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer min-h-[42px]"
              >
                <Car className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
                <span>Sürüş modu</span>
              </button>
              <button
                type="button"
                onClick={() => setSongHistoryOpen(true)}
                className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer min-h-[42px]"
              >
                <span className="flex items-center gap-3">
                  <ListMusic className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
                  <span>Şarkı geçmişi</span>
                </span>
                {songHistory.length > 0 && (
                  <span className="text-[11px] font-semibold text-slate-400 dark:text-slate-500 font-mono-num">
                    {songHistory.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setAlarmSheetOpen(true)}
                className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer min-h-[42px]"
              >
                <span className="flex items-center gap-3">
                  <AlarmClock className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
                  <span>Alarm</span>
                </span>
                {alarm && (
                  <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 font-mono-num">
                    {alarm.time}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setSleepSheetOpen(true)}
                className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer min-h-[42px]"
              >
                <span className="flex items-center gap-3">
                  <Moon className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
                  <span>Uyku zamanlayıcısı</span>
                </span>
                {sleepText && (
                  <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 font-mono-num">
                    {sleepText}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setAddRadioOpen(true)}
                className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-[13px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer min-h-[42px]"
              >
                <Plus className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
                <span>Radyo ekle</span>
              </button>
            </div>
          </div>

          <div className="pt-4">
            <PWAInstallButton variant="sidebar" />
          </div>
        </aside>

        {/* Main Workspace */}
        <main
          className={`flex-1 min-w-0 px-4 sm:px-6 lg:px-8 pt-[max(1rem,env(safe-area-inset-top))] ${
            hasMiniPlayer
              ? 'pb-[calc(8.75rem+max(0.5rem,env(safe-area-inset-bottom)))] lg:pb-28'
              : 'pb-[calc(4.75rem+max(0.5rem,env(safe-area-inset-bottom)))] lg:pb-10'
          }`}
        >
          {/* Mobile Header */}
          <header className="lg:hidden flex items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="relative w-10 h-10 rounded-[13px] bg-gradient-to-br from-rose-500 via-rose-600 to-rose-700 text-white flex items-center justify-center shrink-0 shadow-[0_8px_20px_-6px_rgba(225,29,72,0.55)] ring-1 ring-inset ring-white/30">
                <Radio className="w-5 h-5" />
                {isPlaying && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[#eef0f5] dark:ring-[#06070b]"
                  />
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h1 className="text-[19px] font-extrabold tracking-tight truncate leading-none">
                    TR+
                  </h1>
                  <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded bg-rose-500/12 text-rose-600 dark:text-rose-400 ring-1 ring-rose-500/20">
                    Live
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num truncate mt-0.5">
                  {stations.length > 0
                    ? `${stations.length} radyo${tvChannels.length > 0 ? ` · ${tvChannels.length} TV` : ''} · ${fromCache ? 'Çevrimdışı' : 'Canlı'}`
                    : 'Canlı yayınları dinle'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setCarModeOpen(true)}
                aria-label="Sürüş modu"
                className="surface-card min-w-[42px] min-h-[42px] rounded-2xl border flex items-center justify-center text-slate-700 dark:text-slate-200 active:scale-95 transition-transform cursor-pointer"
              >
                <Car className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={playRandom}
                aria-label="Rastgele radyo aç"
                className="surface-card min-w-[42px] min-h-[42px] rounded-2xl border flex items-center justify-center text-rose-600 dark:text-rose-400 active:scale-95 transition-transform cursor-pointer"
              >
                <Shuffle className="w-5 h-5" />
              </button>
            </div>
          </header>

          {(activeTab === 'favorites' || activeTab === 'recent' || activeTab === 'settings') && (
            <div className="lg:hidden flex items-center justify-between gap-3 mb-4">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('more');
                  window.scrollTo(0, 0);
                }}
                className="min-h-[44px] px-3 rounded-xl border border-stone-200/85 dark:border-white/[0.09] surface-card text-xs font-bold text-stone-700 dark:text-stone-200 flex items-center gap-1.5 shadow-xs active:scale-95 transition-transform cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Diğer</span>
              </button>
              <h2 className="text-base font-extrabold tracking-tight truncate">
                {activeTab === 'favorites'
                  ? 'Favoriler'
                  : activeTab === 'recent'
                    ? 'Son Dinlenenler'
                    : 'Ayarlar'}
              </h2>
              <div className="w-[72px] shrink-0" aria-hidden="true" />
            </div>
          )}

          <div key={activeTab} className="animate-tab-enter">
          {activeTab === 'more' ? (
            <div className="max-w-2xl mx-auto space-y-5">
              <div>
                <h2 className="text-2xl font-extrabold tracking-tight">Diğer</h2>
                <p className="text-xs sm:text-sm text-stone-500 dark:text-stone-400 mt-0.5">
                  Favoriler, dinleme geçmişi ve uygulama ayarları
                </p>
              </div>

              <div className="surface-card rounded-3xl border divide-y divide-slate-100 dark:divide-white/[0.06] overflow-hidden">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('favorites');
                    window.scrollTo(0, 0);
                  }}
                  className="w-full p-4 hover:bg-stone-50/80 dark:hover:bg-white/[0.04] flex items-center gap-3.5 text-left active:scale-[0.995] transition-colors cursor-pointer"
                >
                  <div className="w-11 h-11 rounded-xl bg-rose-500/12 text-rose-600 dark:text-rose-400 ring-1 ring-rose-500/15 flex items-center justify-center shrink-0">
                    <Heart className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[15px] font-bold tracking-tight">Favoriler</span>
                      {favorites.length > 0 && (
                        <span className="text-xs font-bold text-rose-600 dark:text-rose-400 font-mono-num">
                          · {favorites.length}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-stone-500 dark:text-stone-400 truncate mt-0.5">
                      Kaydettiğin radyo, TV ve YouTube kanalları
                    </p>
                  </div>
                  <ChevronRight className="w-5 h-5 text-stone-400 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('recent');
                    window.scrollTo(0, 0);
                  }}
                  className="w-full p-4 hover:bg-stone-50/80 dark:hover:bg-white/[0.04] flex items-center gap-3.5 text-left active:scale-[0.995] transition-colors cursor-pointer"
                >
                  <div className="w-11 h-11 rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-1 ring-amber-500/15 flex items-center justify-center shrink-0">
                    <Clock className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[15px] font-bold tracking-tight">Son Dinlenenler</span>
                      {recents.length > 0 && (
                        <span className="text-xs font-bold text-stone-500 dark:text-stone-400 font-mono-num">
                          · {recents.length}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-stone-500 dark:text-stone-400 truncate mt-0.5">
                      Son açtığın radyo, TV ve videolar
                    </p>
                  </div>
                  <ChevronRight className="w-5 h-5 text-stone-400 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('settings');
                    window.scrollTo(0, 0);
                  }}
                  className="w-full p-4 hover:bg-stone-50/80 dark:hover:bg-white/[0.04] flex items-center gap-3.5 text-left active:scale-[0.995] transition-colors cursor-pointer"
                >
                  <div className="w-11 h-11 rounded-xl bg-stone-500/12 text-stone-700 dark:text-stone-300 ring-1 ring-stone-500/15 flex items-center justify-center shrink-0">
                    <Settings className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-bold tracking-tight">Ayarlar</div>
                    <p className="text-xs text-stone-500 dark:text-stone-400 truncate mt-0.5">
                      Tema, ekolayzır, alarm, bulut eşitleme ve daha fazlası
                    </p>
                  </div>
                  <ChevronRight className="w-5 h-5 text-stone-400 shrink-0" />
                </button>
              </div>
            </div>
          ) : activeTab === 'settings' ? (
            <SettingsView
              themeMode={themeMode}
              onThemeChange={setThemeMode}
              themeSchedule={themeSchedule}
              onThemeScheduleChange={setThemeSchedule}
              accentColor={accentColor}
              onAccentChange={setAccentColor}
              oledMode={oledMode}
              onToggleOled={toggleOledMode}
              eqPreset={eqPreset}
              sortMode={sortMode}
              onSortChange={setSortMode}
              selectedCity={selectedCity}
              onCityChange={setSelectedCity}
              cityCounts={cityCounts}
              alarm={alarm}
              customCount={customStations.length}
              songHistoryCount={songHistory.length}
              likedSongsCount={likedSongs.length}
              recordingsCount={recordings.length}
              tvRemindersCount={tvReminders.length}
              dataSaverMode={dataSaverMode}
              onToggleDataSaver={toggleDataSaverMode}
              user={user}
              authReady={authReady}
              syncState={syncState}
              onSignIn={handleSignIn}
              onSignOut={handleSignOut}
              onOpenAlarm={() => setAlarmSheetOpen(true)}
              onOpenSleep={() => setSleepSheetOpen(true)}
              onOpenCarMode={() => setCarModeOpen(true)}
              onOpenSongHistory={() => setSongHistoryOpen(true)}
              onOpenLikedSongs={() => setLikedSongsOpen(true)}
              onOpenRecordings={() => setRecordingsOpen(true)}
              onOpenTvReminders={() => setTvRemindersOpen(true)}
              onOpenAddRadio={() => setAddRadioOpen(true)}
              onOpenStats={() => setStatsSheetOpen(true)}
              onOpenBackup={() => setBackupSheetOpen(true)}
              onOpenEqualizer={handleOpenEqualizer}
              onClearCache={() => {
                try {
                  localStorage.removeItem('radyo_cache');
                  localStorage.removeItem('radyo_tv_cache');
                } catch {
                  // ignore
                }
                showToast('Liste önbelleği temizlendi');
              }}
            />
          ) : activeTab === 'discover' ? (
            <DiscoverView
              activeMusicTrack={activeMusicTrack}
              isMusicPlaying={musicPlaying}
              onPlayQueue={handlePlayMusicQueue}
              onToggleMusicPlay={() => setMusicPlaying((p) => !p)}
              onEnqueueTrack={handleEnqueueTrack}
              onOpenPlaylistPicker={(track) => setPlaylistPickerTrack(track)}
              playlists={musicPlaylists}
              onCreatePlaylist={handleCreatePlaylist}
              onDeletePlaylist={handleDeletePlaylist}
              onRemoveTrackFromPlaylist={handleRemoveTrackFromPlaylist}
              likedSongs={likedSongs}
              likedSongsSet={likedSongsSet}
              onToggleLikeChartSong={handleToggleLikeChartSong}
              onToggleLikeMusicTrack={handleToggleLikeMusicTrack}
              onPlayLikedSongs={handlePlayLikedSongsList}
              likedSongsCount={likedSongs.length}
              onOpenLikedSongs={() => setLikedSongsOpen(true)}
            />
          ) : activeTab === 'tv' ? (
            <div className="max-w-6xl mx-auto space-y-4">
              {(() => {
                const spotlightTv =
                  currentTvChannel || lastTvChannel || filteredTvChannels[0] || tvChannels[0] || null;
                const spotlightEpg = spotlightTv ? findTvEpgForChannel(spotlightTv) : null;
                if (!searchQuery.trim() && spotlightTv) {
                  const tvHue = getStationHue(spotlightTv.name);
                  return (
                    <section
                      className="hero-spotlight rounded-[28px] p-5 sm:p-6 text-white"
                      style={{
                        backgroundImage: `radial-gradient(92% 145% at 88% 8%, hsla(${tvHue}, 76%, 46%, 0.44) 0%, transparent 58%), radial-gradient(72% 120% at 6% 96%, hsla(${(tvHue + 185) % 360}, 70%, 48%, 0.18) 0%, transparent 56%), linear-gradient(135deg, #111522 0%, #090c14 58%, #101320 100%)`,
                      }}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
                        <div className="flex items-center gap-4 min-w-0">
                          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl overflow-hidden shrink-0 ring-1 ring-white/20 shadow-[0_14px_30px_rgba(0,0,0,0.45)] bg-white/95">
                            <TvLogo channel={spotlightTv} eager className="p-1.5" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-rose-300">
                              <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
                              <span>{currentTvChannel ? 'Şu An Açık' : lastTvChannel ? 'Son İzlenen TV' : 'Öne Çıkan Kanal'}</span>
                              <span className="text-white/40">·</span>
                              <span className="text-white/70 font-mono-num normal-case tracking-normal">
                                {filteredTvChannels.length} kanal
                              </span>
                            </div>
                            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight truncate mt-1">
                              {spotlightTv.name}
                            </h2>
                            <p className="text-xs sm:text-sm text-white/70 truncate mt-0.5 tabular-nums">
                              {spotlightEpg
                                ? `${spotlightEpg.currentTime} · ${spotlightEpg.currentTitle}`
                                : [spotlightTv.categoryLabel, spotlightTv.quality || 'HD Canlı Yayın'].filter(Boolean).join(' · ')}
                            </p>
                            {spotlightEpg && spotlightEpg.progress > 0 && (
                              <div className="mt-2 max-w-[300px] space-y-1">
                                <div className="h-1.5 w-full rounded-full bg-white/15 overflow-hidden">
                                  <div
                                    className="h-full rounded-full bg-gradient-to-r from-rose-500 to-rose-400 transition-[width] duration-500"
                                    style={{ width: `${Math.min(100, Math.max(4, spotlightEpg.progress))}%` }}
                                  />
                                </div>
                                {spotlightEpg.nextTitle && (
                                  <div className="text-[11px] text-white/55 truncate">
                                    Sonra: {spotlightEpg.nextTitle}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => openTvChannel(spotlightTv)}
                            className="h-11 px-5 rounded-2xl bg-white text-slate-950 hover:bg-slate-100 text-sm font-bold flex items-center gap-2 shadow-lg active:scale-[0.97] transition cursor-pointer"
                          >
                            <Play className="w-4 h-4 fill-current" />
                            <span>Canlı İzle</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleTvFavorite(spotlightTv)}
                            aria-label="Favorilere ekle"
                            className={`w-11 h-11 rounded-2xl border border-white/15 bg-white/10 hover:bg-white/18 flex items-center justify-center transition cursor-pointer ${
                              favoritesSet.has(`tv:${spotlightTv.id}`) ? 'text-rose-400' : 'text-white'
                            }`}
                          >
                            <Heart className={`w-4 h-4 ${favoritesSet.has(`tv:${spotlightTv.id}`) ? 'fill-current' : ''}`} />
                          </button>
                        </div>
                      </div>
                    </section>
                  );
                }
                return (
                  <div className="flex items-end justify-between gap-3">
                    <div>
                      <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">Canlı TV</h2>
                      <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                        Ulusal, haber, spor ve belgesel kanalları
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 font-mono-num shrink-0 pb-0.5">
                      {filteredTvChannels.length} kanal
                    </span>
                  </div>
                );
              })()}

              {/* TV Search Bar */}
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  name="tv-search"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="TV kanalı veya kategori ara…"
                  aria-label="TV kanalı ara"
                  className="surface-input w-full min-h-[48px] pl-10 pr-10 rounded-2xl border text-base md:text-sm outline-none focus:border-rose-500 transition-colors"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Aramayı temizle"
                    className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-white absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* TV Category Filter Bar */}
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                {availableTvCategories.map((cat) => {
                  const active = activeTvCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setActiveTvCategory(cat.id)}
                      className={`shrink-0 min-h-[38px] px-4 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                        active
                          ? 'chip-active'
                          : 'chip-idle text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>

              {/* Live TV Paged Quick Access (2-2-2-2-2 on mobile, clean grid on desktop) */}
              {!searchQuery.trim() && activeTvCategory === 'all' && !tvLoading && tvQuickChannels.length > 0 && (() => {
                const pages: TvChannel[][] = [];
                for (let i = 0; i < tvQuickChannels.length; i += 2) {
                  pages.push(tvQuickChannels.slice(i, i + 2));
                }
                const safePage = Math.min(tvQuickPage, Math.max(0, pages.length - 1));
                const renderTvQuickCard = (ch: TvChannel) => {
                  const epg = findTvEpgForChannel(ch);
                  const active = currentTvChannel?.id === ch.id;
                  return (
                    <button
                      key={`tvq-${ch.id}`}
                      type="button"
                      onClick={() => openTvChannel(ch)}
                      className={`press-card w-full rounded-[20px] p-3 border text-left cursor-pointer flex flex-col justify-between gap-2.5 ${
                        active ? 'chip-active text-white' : 'surface-card'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="w-11 h-11 rounded-xl overflow-hidden ring-1 ring-black/5 dark:ring-white/10 shrink-0 bg-white/95 flex items-center justify-center">
                          <TvLogo channel={ch} eager className="p-0.5" />
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-bold uppercase tracking-wider shrink-0 ${
                            active
                              ? 'bg-white/20 text-white'
                              : 'bg-rose-500/12 text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-white' : 'bg-rose-500'} animate-pulse`} />
                          Canlı
                        </span>
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-bold leading-snug truncate">{ch.name}</div>
                        <div
                          className={`text-[11px] truncate mt-0.5 ${
                            active ? 'text-rose-100' : 'text-stone-500 dark:text-stone-400'
                          }`}
                        >
                          {epg ? epg.currentTitle : ch.categoryLabel || 'Canlı TV'}
                        </div>
                      </div>
                    </button>
                  );
                };

                return (
                  <section aria-label="TV Hızlı erişim" className="pt-0.5">
                    <div className="flex items-center justify-between px-0.5 mb-2">
                      <h2 className="text-[13px] font-semibold text-slate-500 dark:text-slate-400">
                        Hızlı erişim
                      </h2>
                      <span className="text-xs text-slate-400 dark:text-slate-500 font-mono-num">
                        {tvQuickChannels.length} kanal
                      </span>
                    </div>

                    <div className="sm:hidden space-y-2">
                      <div
                        ref={tvQuickRef}
                        onScroll={(e) => {
                          const el = e.currentTarget;
                          if (!el.clientWidth) return;
                          const next = Math.round(el.scrollLeft / el.clientWidth);
                          if (next !== tvQuickPage && next >= 0 && next < pages.length) {
                            setTvQuickPage(next);
                          }
                        }}
                        className="flex overflow-x-auto no-scrollbar snap-x snap-mandatory pb-0.5"
                      >
                        {pages.map((pair, pageIdx) => (
                          <div
                            key={`tvq-page-${pageIdx}`}
                            className="w-full shrink-0 snap-start snap-always grid grid-cols-2 gap-2.5"
                          >
                            {pair.map((ch) => renderTvQuickCard(ch))}
                          </div>
                        ))}
                      </div>

                      {pages.length > 1 && (
                        <div className="flex items-center justify-center gap-1.5 pt-0.5">
                          {pages.map((_, idx) => (
                            <button
                              key={`tvq-dot-${idx}`}
                              type="button"
                              aria-label={`TV hızlı erişim sayfa ${idx + 1}`}
                              onClick={() => {
                                const el = tvQuickRef.current;
                                if (!el) return;
                                el.scrollTo({ left: idx * el.clientWidth, behavior: 'smooth' });
                                setTvQuickPage(idx);
                              }}
                              className={`h-1.5 rounded-full transition-all duration-150 cursor-pointer ${
                                idx === safePage
                                  ? 'w-4 bg-rose-500'
                                  : 'w-1.5 bg-slate-300 dark:bg-white/20'
                              }`}
                            />
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="hidden sm:grid sm:grid-cols-3 md:grid-cols-5 gap-2.5">
                      {tvQuickChannels.map((ch) => renderTvQuickCard(ch))}
                    </div>
                  </section>
                );
              })()}

              {/* TV Channel List / Loading / Error / Empty */}
              {tvLoading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 pt-1">
                  {Array.from({ length: 9 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="h-[80px] rounded-2xl bg-stone-200/75 dark:bg-white/[0.05] animate-pulse"
                    />
                  ))}
                </div>
              ) : tvLoadError ? (
                <div className="rounded-2xl border border-stone-200/85 dark:border-white/[0.08] surface-card p-8 text-center">
                  <p className="font-semibold text-stone-800 dark:text-stone-200">{tvLoadError}</p>
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="mt-4 min-h-[44px] px-5 rounded-xl bg-rose-600 text-white text-sm font-semibold cursor-pointer"
                  >
                    Tekrar dene
                  </button>
                </div>
              ) : filteredTvChannels.length === 0 ? (
                <div className="rounded-2xl border border-stone-200/85 dark:border-white/[0.08] surface-card p-10 text-center space-y-2">
                  <h2 className="text-base font-bold">TV kanalı bulunamadı</h2>
                  <p className="text-sm text-stone-500 dark:text-stone-400 max-w-md mx-auto">
                    Arama kelimeni veya kategori seçimini değiştirmeyi dene.
                  </p>
                </div>
              ) : (
                memoizedTvList
              )}
            </div>
          ) : activeTab === 'youtube' ? (
            <div className="max-w-6xl mx-auto space-y-4">
              {/* YouTube Hub Header Switcher */}
              {!ytActiveChannelTarget && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar p-1 rounded-2xl bg-stone-200/75 dark:bg-white/[0.06]">
                    {(
                      [
                        { id: 'discover', label: 'Keşfet' },
                        {
                          id: 'subscriptions',
                          label:
                            ytSubscribedChannels.length > 0
                              ? `Takipler (${ytSubscribedChannels.length})`
                              : 'Takipler',
                        },
                        {
                          id: 'watchlater',
                          label:
                            ytWatchLater.length > 0
                              ? `Daha Sonra (${ytWatchLater.length})`
                              : 'Daha Sonra',
                        },
                        {
                          id: 'history',
                          label:
                            ytWatchHistory.length > 0
                              ? `Geçmiş (${ytWatchHistory.length})`
                              : 'Geçmiş',
                        },
                      ] as const
                    ).map((t) => {
                      const active = ytSubView === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setYtSubView(t.id)}
                          className={`shrink-0 min-h-[36px] px-3.5 rounded-xl text-xs font-bold transition cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-red-600 text-white shadow-xs'
                              : 'text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-white'
                          }`}
                        >
                          {t.label}
                        </button>
                      );
                    })}
                  </div>

                  {ytQueue.length > 0 && (
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-red-500/10 border border-red-500/25 text-xs font-bold text-red-600 dark:text-red-400">
                      <ListVideo className="w-3.5 h-3.5" />
                      <span>Kuyrukta {ytQueue.length} video</span>
                      <button
                        type="button"
                        onClick={() => openYtVideo(ytQueue[0])}
                        className="underline cursor-pointer"
                      >
                        Oynat
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* YouTube Search Bar with Live Autocomplete */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submitYtSearch(ytSearchInput);
                }}
                className="relative flex items-center gap-2"
              >
                <div className="relative flex-1">
                  <Youtube className="w-4 h-4 text-red-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    name="yt-search"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="search"
                    value={ytSearchInput}
                    onFocus={() => setYtSuggestOpen(true)}
                    onBlur={() => {
                      window.setTimeout(() => setYtSuggestOpen(false), 160);
                    }}
                    onChange={(e) => {
                      setYtSearchInput(e.target.value);
                      setYtSuggestOpen(true);
                    }}
                    placeholder="Video, kanal adı veya @kanal ara, link yapıştır…"
                    aria-label="YouTube video veya kanal ara"
                    className="w-full min-h-[46px] pl-10 pr-10 rounded-2xl border border-stone-200/90 dark:border-white/[0.09] surface-card text-base md:text-sm shadow-xs outline-none focus:border-red-500 transition"
                  />
                  {(ytSearchInput || ytSubmittedQuery) && (
                    <button
                      type="button"
                      onClick={() => {
                        setYtSearchInput('');
                        setYtSubmittedQuery('');
                        setYtSuggestions([]);
                      }}
                      aria-label="Aramayı temizle"
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full text-stone-400 hover:text-stone-700 dark:hover:text-white absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}

                  {/* Autocomplete / Recent Search Dropdown */}
                  {ytSuggestOpen &&
                    ((ytSearchInput.trim().length >= 2 && ytSuggestions.length > 0) ||
                      (!ytSearchInput.trim() && ytRecentSearches.length > 0)) && (
                      <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 rounded-2xl border border-stone-200/90 dark:border-white/[0.10] surface-card shadow-xl py-1.5 overflow-hidden">
                        {(ytSearchInput.trim().length >= 2 ? ytSuggestions : ytRecentSearches).map(
                          (item) => (
                            <button
                              key={item}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                submitYtSearch(item);
                              }}
                              className="w-full flex items-center gap-3 px-3.5 py-2.5 text-left text-sm hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer transition"
                            >
                              {ytSearchInput.trim().length >= 2 ? (
                                <Search className="w-4 h-4 text-stone-400 shrink-0" />
                              ) : (
                                <Clock className="w-4 h-4 text-stone-400 shrink-0" />
                              )}
                              <span className="truncate flex-1">{item}</span>
                            </button>
                          )
                        )}
                      </div>
                    )}
                </div>

                <button
                  type="submit"
                  aria-label="YouTube'da ara"
                  className="min-w-[46px] min-h-[46px] px-4 rounded-2xl bg-red-600 hover:bg-red-500 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-sm shadow-red-600/25 cursor-pointer shrink-0 transition"
                >
                  <Search className="w-4 h-4" />
                  <span className="hidden sm:inline">Ara</span>
                </button>
              </form>

              {/* Channel Browser View vs Sub-views */}
              {ytActiveChannelTarget ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setYtActiveChannelTarget(null)}
                      className="min-h-[40px] px-3.5 rounded-xl surface-card border border-stone-200/90 dark:border-white/[0.08] text-xs font-semibold inline-flex items-center gap-2 hover:border-stone-300 dark:hover:border-white/20 cursor-pointer transition"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>Aramaya / Akışa dön</span>
                    </button>
                  </div>

                  {/* Channel Header Card */}
                  {ytChannelDetails && (
                    <div className="rounded-2xl overflow-hidden border border-stone-200/90 dark:border-white/[0.08] surface-card shadow-xs">
                      {ytChannelDetails.banner && (
                        <div className="w-full h-28 sm:h-40 bg-stone-900 overflow-hidden">
                          <img
                            src={ytChannelDetails.banner}
                            alt={`${ytChannelDetails.title} kapak`}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}
                      <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div
                            className="w-16 h-16 sm:w-20 sm:h-20 rounded-full overflow-hidden shrink-0 ring-2 ring-white/20 flex items-center justify-center text-lg font-bold text-white"
                            style={{ backgroundColor: getStationColor(ytChannelDetails.title) }}
                          >
                            {ytChannelDetails.avatar ? (
                              <img
                                src={ytChannelDetails.avatar}
                                alt={ytChannelDetails.title}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <span>{getStationMonogram(ytChannelDetails.title)}</span>
                            )}
                          </div>
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-1.5">
                              <h2 className="text-lg sm:text-xl font-extrabold tracking-tight truncate">
                                {ytChannelDetails.title}
                              </h2>
                              {ytChannelDetails.verified && (
                                <CheckCircle2 className="w-4 h-4 text-red-500 shrink-0" />
                              )}
                            </div>
                            <div className="text-xs text-stone-500 dark:text-stone-400 truncate tabular-nums">
                              {[
                                ytChannelDetails.handle,
                                ytChannelDetails.subscribers,
                                ytChannelDetails.videoCount,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                            {ytChannelDetails.description && (
                              <p className="text-xs text-stone-500 dark:text-stone-400 line-clamp-2 max-w-2xl">
                                {ytChannelDetails.description}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {ytChannelVideos.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setYtQueue(ytChannelVideos.slice(1, 25));
                                openYtVideo(ytChannelVideos[0]);
                              }}
                              className="min-h-[42px] px-4 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 bg-stone-100 dark:bg-white/[0.08] hover:bg-stone-200 dark:hover:bg-white/[0.14] text-stone-800 dark:text-white cursor-pointer transition"
                            >
                              <Play className="w-3.5 h-3.5 fill-current" />
                              <span>Tümünü oynat</span>
                            </button>
                          )}
                          {(() => {
                            const isSub = ytSubscribedChannels.some(
                              (c) => c.id === ytChannelDetails.id
                            );
                            return (
                              <button
                                type="button"
                                onClick={() => toggleSubscribeYtChannel(ytChannelDetails)}
                                className={`min-h-[42px] px-4 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer transition ${
                                  isSub
                                    ? 'bg-stone-200 dark:bg-white/15 text-stone-800 dark:text-white'
                                    : 'bg-red-600 hover:bg-red-500 text-white shadow-sm shadow-red-600/25'
                                }`}
                              >
                                <Users className="w-4 h-4" />
                                <span>{isSub ? 'Takip ediliyor' : 'Kanalı takip et'}</span>
                              </button>
                            );
                          })()}
                        </div>
                      </div>

                      {/* Channel Tabs */}
                      <div className="flex items-center gap-1.5 px-4 pb-3 border-t border-stone-100 dark:border-white/[0.06] pt-3 overflow-x-auto no-scrollbar">
                        {(
                          [
                            { id: 'videos', label: 'Videolar' },
                            { id: 'streams', label: 'Canlı Yayınlar' },
                            { id: 'shorts', label: 'Shorts' },
                          ] as { id: YouTubeChannelTab; label: string }[]
                        ).map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              setYtChannelFilter('');
                              setYtChannelTab(t.id);
                            }}
                            className={`shrink-0 min-h-[36px] px-4 rounded-xl text-xs font-semibold cursor-pointer transition ${
                              ytChannelTab === t.id
                                ? 'bg-red-600 text-white shadow-xs'
                                : 'bg-stone-100 dark:bg-white/[0.06] text-stone-600 dark:text-stone-300 hover:bg-stone-200 dark:hover:bg-white/[0.12]'
                            }`}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Channel Video Grid */}
                  {ytChannelLoading ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 pt-1">
                      {Array.from({ length: 6 }).map((_, idx) => (
                        <div key={idx} className="space-y-2.5">
                          <div className="aspect-video rounded-2xl bg-stone-200/75 dark:bg-white/[0.05] animate-pulse" />
                          <div className="h-4 rounded bg-stone-200/75 dark:bg-white/[0.05] animate-pulse w-5/6" />
                          <div className="h-3 rounded bg-stone-200/75 dark:bg-white/[0.05] animate-pulse w-1/2" />
                        </div>
                      ))}
                    </div>
                  ) : ytChannelError ? (
                    <div className="rounded-2xl border border-stone-200/90 dark:border-white/[0.08] surface-card p-8 text-center space-y-4">
                      <p className="font-semibold">{ytChannelError}</p>
                      <div className="flex flex-wrap items-center justify-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => setYtChannelReloadKey((k) => k + 1)}
                          className="min-h-[42px] px-5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Tekrar dene</span>
                        </button>
                        {(() => {
                          const handleOrId =
                            ytChannelDetails?.handle?.startsWith('@')
                              ? ytChannelDetails.handle
                              : ytActiveChannelTarget.startsWith('@')
                              ? ytActiveChannelTarget
                              : '';
                          const cid = ytChannelDetails?.id || ytActiveChannelTarget;
                          const extUrl = handleOrId
                            ? `https://www.youtube.com/${handleOrId}`
                            : /^UC[\w-]{10,}$/.test(cid)
                            ? `https://www.youtube.com/channel/${cid}`
                            : '';
                          if (!extUrl) return null;
                          return (
                            <a
                              href={extUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="min-h-[42px] px-4 rounded-xl bg-stone-100 dark:bg-white/[0.08] hover:bg-stone-200 dark:hover:bg-white/[0.14] text-stone-700 dark:text-stone-200 text-xs font-semibold inline-flex items-center gap-1.5 transition"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              <span>YouTube&apos;da aç</span>
                            </a>
                          );
                        })()}
                      </div>
                    </div>
                  ) : ytChannelVideos.length === 0 ? (
                    <div className="rounded-2xl border border-stone-200/90 dark:border-white/[0.08] surface-card p-10 text-center space-y-3">
                      <h3 className="text-base font-bold">Bu sekmede içerik yok</h3>
                      <p className="text-sm text-stone-500 dark:text-stone-400">
                        Kanalın Videolar, Canlı Yayınlar veya Shorts sekmelerine göz atabilirsin.
                      </p>
                      {(() => {
                        const tabLabels: Record<YouTubeChannelTab, string> = {
                          videos: 'Videolara geç',
                          streams: 'Canlı Yayınlara geç',
                          shorts: "Shorts'a geç",
                        };
                        const otherTabs = ytChannelAvailableTabs.filter((t) => t !== ytChannelTab);
                        if (otherTabs.length === 0) return null;
                        return (
                          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                            {otherTabs.map((tab) => (
                              <button
                                key={tab}
                                type="button"
                                onClick={() => {
                                  setYtChannelFilter('');
                                  setYtChannelTab(tab);
                                }}
                                className="min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold cursor-pointer transition"
                              >
                                {tabLabels[tab]}
                              </button>
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  ) : (() => {
                    const normQuery = ytChannelFilter.trim().toLocaleLowerCase('tr');
                    const visibleChannelVideos = normQuery
                      ? ytChannelVideos.filter((v) =>
                          v.title.toLocaleLowerCase('tr').includes(normQuery)
                        )
                      : ytChannelVideos;
                    return (
                    <>
                      {ytChannelVideos.length > 3 && (
                        <div className="relative max-w-sm">
                          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="search"
                            value={ytChannelFilter}
                            onChange={(e) => setYtChannelFilter(e.target.value)}
                            placeholder="Kanalda ara…"
                            aria-label="Kanalda ara"
                            className="w-full min-h-[40px] pl-9 pr-9 rounded-xl surface-card border border-stone-200/90 dark:border-white/[0.08] text-base sm:text-xs focus:outline-none focus:border-red-500/60"
                          />
                          {ytChannelFilter && (
                            <button
                              type="button"
                              onClick={() => setYtChannelFilter('')}
                              aria-label="Aramayı temizle"
                              className="w-7 h-7 rounded-lg flex items-center justify-center text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                      {visibleChannelVideos.length === 0 ? (
                        <div className="rounded-2xl border border-stone-200/90 dark:border-white/[0.08] surface-card p-8 text-center space-y-2">
                          <p className="text-sm font-semibold">
                            &ldquo;{ytChannelFilter.trim()}&rdquo; ile eşleşen video bulunamadı
                          </p>
                          <button
                            type="button"
                            onClick={() => setYtChannelFilter('')}
                            className="text-xs font-semibold text-red-600 dark:text-red-400 cursor-pointer"
                          >
                            Filtreyi temizle
                          </button>
                        </div>
                      ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                        {visibleChannelVideos.map((video) => {
                          const isActive = currentYtVideo?.id === video.id;
                          const isFav = favoritesSet.has(`yt:${video.id}`);
                          const isLater = ytWatchLater.some((w) => w.id === video.id);
                          const metaLine = [video.views, video.published].filter(Boolean).join(' · ');
                          return (
                            <div
                              key={video.id}
                              onPointerEnter={() => warmYtWatch(video.id)}
                              onTouchStart={() => warmYtWatch(video.id)}
                              className={`press-card group rounded-2xl overflow-hidden border transition-colors flex flex-col ${
                                isActive
                                  ? 'bg-rose-50/90 dark:bg-rose-500/[0.11] border-red-500/50 shadow-xs'
                                  : 'surface-card border-stone-200/90 dark:border-white/[0.08] hover:border-stone-300 dark:hover:border-white/20 shadow-xs'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => openYtVideo(video)}
                                className="relative w-full aspect-video bg-stone-900 overflow-hidden cursor-pointer block"
                              >
                                <img
                                  src={video.thumbnail}
                                  alt={video.title}
                                  referrerPolicy="no-referrer"
                                  loading="lazy"
                                  className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                                />
                                {video.isLive ? (
                                  <span className="absolute bottom-2 right-2 bg-red-600 text-white text-[11px] font-bold px-2 py-0.5 rounded-md shadow-xs">
                                    CANLI
                                  </span>
                                ) : (
                                  video.duration && (
                                    <span className="absolute bottom-2 right-2 bg-black/80 text-white text-[11px] font-semibold px-1.5 py-0.5 rounded-md tabular-nums">
                                      {video.duration}
                                    </span>
                                  )
                                )}
                              </button>
                              <div className="p-3 flex items-start gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openYtVideo(video)}
                                  className="flex-1 min-w-0 text-left cursor-pointer"
                                >
                                  <h3 className="text-[14px] font-bold tracking-tight leading-snug line-clamp-2">
                                    {video.title}
                                  </h3>
                                  {metaLine && (
                                    <div className="text-xs text-stone-500 dark:text-stone-400 mt-1 truncate tabular-nums">
                                      {metaLine}
                                    </div>
                                  )}
                                </button>
                                <div className="flex items-center shrink-0 -mr-1 -mt-1">
                                  <button
                                    type="button"
                                    onClick={() => enqueueYtVideo(video)}
                                    aria-label="Kuyruğa ekle"
                                    title="Kuyruğa ekle"
                                    className="min-w-[34px] min-h-[38px] flex items-center justify-center rounded-xl text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
                                  >
                                    <ListPlus className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => toggleYtWatchLater(video)}
                                    aria-label="Daha sonra izle"
                                    title="Daha sonra izle"
                                    className={`min-w-[34px] min-h-[38px] flex items-center justify-center rounded-xl cursor-pointer ${
                                      isLater
                                        ? 'text-amber-500'
                                        : 'text-stone-400 hover:text-stone-700 dark:hover:text-stone-200'
                                    }`}
                                  >
                                    <Bookmark className={`w-4 h-4 ${isLater ? 'fill-current' : ''}`} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => toggleYtFavorite(video)}
                                    aria-label={
                                      isFav
                                        ? `${video.title} favorilerden çıkar`
                                        : `${video.title} favorilere ekle`
                                    }
                                    className={`min-w-[36px] min-h-[38px] flex items-center justify-center rounded-xl transition cursor-pointer ${
                                      isFav
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-stone-400 hover:text-stone-700 dark:hover:text-stone-200'
                                    }`}
                                  >
                                    <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      )}

                      {ytChannelContinuation && (
                        <div className="flex justify-center pt-2">
                          <button
                            type="button"
                            onClick={loadMoreYtChannel}
                            disabled={ytChannelLoadingMore}
                            className="min-h-[44px] px-6 rounded-2xl surface-card border border-stone-200/90 dark:border-white/[0.10] hover:border-red-500/60 text-sm font-semibold cursor-pointer transition disabled:opacity-60"
                          >
                            {ytChannelLoadingMore ? 'Yükleniyor…' : 'Daha fazla video yükle'}
                          </button>
                        </div>
                      )}
                    </>
                    );
                  })()}
                </div>
              ) : ytSubView === 'subscriptions' ? (
                <div className="space-y-4">
                  {ytSubscribedChannels.length === 0 ? (
                    <div className="rounded-2xl border border-stone-200/90 dark:border-white/[0.08] surface-card p-10 text-center space-y-3">
                      <h3 className="text-base font-bold">Henüz takip ettiğin kanal yok</h3>
                      <p className="text-sm text-stone-500 dark:text-stone-400 max-w-md mx-auto">
                        Sevdiğin kanalları takip ettiğinde yeni videoları burada tek akışta toplanır.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setYtSubView('discover');
                          setYtSearchType('channels');
                        }}
                        className="min-h-[42px] px-5 rounded-xl bg-red-600 text-white text-xs font-bold cursor-pointer"
                      >
                        Kanalları Keşfet
                      </button>
                    </div>
                  ) : (
                    <>
                      <section className="space-y-2">
                        <div className="flex items-center justify-between px-0.5">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-stone-400 dark:text-stone-500">
                            Takip Edilen Kanallar ({ytSubscribedChannels.length})
                          </span>
                          {ytSubFeedVideos.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setYtQueue(ytSubFeedVideos.slice(1, 15));
                                openYtVideo(ytSubFeedVideos[0]);
                              }}
                              className="text-xs font-bold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                            >
                              Akışı Sırayla Oynat
                            </button>
                          )}
                        </div>
                        <div className="flex items-stretch gap-2.5 overflow-x-auto no-scrollbar pb-1">
                          {ytSubscribedChannels.map((ch) => (
                            <button
                              key={ch.id}
                              type="button"
                              onClick={() => openYtChannel(ch.id, ch.title, ch.avatar)}
                              className="shrink-0 w-[100px] rounded-2xl p-2.5 surface-card border border-stone-200/90 dark:border-white/[0.08] hover:border-red-500/50 text-center cursor-pointer transition flex flex-col items-center gap-1.5"
                            >
                              <div
                                className="w-11 h-11 rounded-full overflow-hidden flex items-center justify-center text-xs font-bold text-white shrink-0"
                                style={{ backgroundColor: getStationColor(ch.title) }}
                              >
                                {ch.avatar ? (
                                  <img
                                    src={ch.avatar}
                                    alt={ch.title}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <span>{getStationMonogram(ch.title)}</span>
                                )}
                              </div>
                              <span className="text-[11px] font-bold line-clamp-1 w-full">
                                {ch.title}
                              </span>
                            </button>
                          ))}
                        </div>
                      </section>

                      {ytSubFeedLoading ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                          {Array.from({ length: 6 }).map((_, idx) => (
                            <div key={idx} className="space-y-2.5">
                              <div className="aspect-video rounded-2xl bg-stone-200/75 dark:bg-white/[0.05] animate-pulse" />
                              <div className="h-4 rounded bg-stone-200/75 dark:bg-white/[0.05] animate-pulse w-5/6" />
                            </div>
                          ))}
                        </div>
                      ) : ytSubFeedVideos.length === 0 ? (
                        <div className="rounded-2xl border border-stone-200/90 dark:border-white/[0.08] surface-card p-8 text-center text-sm text-stone-500">
                          Takip edilen kanallardan son video alınamadı.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                          {ytSubFeedVideos.map((video) => {
                            const isLater = ytWatchLater.some((w) => w.id === video.id);
                            const metaLine = [video.channel, video.views, video.published]
                              .filter(Boolean)
                              .join(' · ');
                            return (
                              <div
                                key={video.id}
                                onPointerEnter={() => warmYtWatch(video.id)}
                                className="press-card group rounded-2xl overflow-hidden border surface-card border-stone-200/90 dark:border-white/[0.08] hover:border-stone-300 dark:hover:border-white/20 shadow-xs flex flex-col"
                              >
                                <button
                                  type="button"
                                  onClick={() => openYtVideo(video)}
                                  className="relative w-full aspect-video bg-stone-900 overflow-hidden cursor-pointer block"
                                >
                                  <img
                                    src={video.thumbnail}
                                    alt={video.title}
                                    referrerPolicy="no-referrer"
                                    loading="lazy"
                                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                                  />
                                  {video.duration && (
                                    <span className="absolute bottom-2 right-2 bg-black/80 text-white text-[11px] font-semibold px-1.5 py-0.5 rounded-md tabular-nums">
                                      {video.duration}
                                    </span>
                                  )}
                                </button>
                                <div className="p-3 flex items-start gap-2">
                                  <button
                                    type="button"
                                    onClick={() => openYtVideo(video)}
                                    className="flex-1 min-w-0 text-left cursor-pointer"
                                  >
                                    <h3 className="text-[14px] font-bold leading-snug line-clamp-2">
                                      {video.title}
                                    </h3>
                                    {metaLine && (
                                      <div className="text-xs text-stone-500 dark:text-stone-400 mt-1 truncate">
                                        {metaLine}
                                      </div>
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => enqueueYtVideo(video)}
                                    aria-label="Kuyruğa ekle"
                                    className="min-w-[34px] min-h-[38px] flex items-center justify-center rounded-xl text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
                                  >
                                    <ListPlus className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => toggleYtWatchLater(video)}
                                    aria-label="Daha sonra izle"
                                    className={`min-w-[34px] min-h-[38px] flex items-center justify-center rounded-xl cursor-pointer ${
                                      isLater ? 'text-amber-500' : 'text-stone-400 hover:text-stone-700 dark:hover:text-stone-200'
                                    }`}
                                  >
                                    <Bookmark className={`w-4 h-4 ${isLater ? 'fill-current' : ''}`} />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>
              ) : ytSubView === 'watchlater' ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold">
                      Daha Sonra İzle ({ytWatchLater.length})
                    </h3>
                    {ytWatchLater.length > 0 && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setYtQueue(ytWatchLater.slice(1));
                            openYtVideo(ytWatchLater[0]);
                          }}
                          className="min-h-[36px] px-3.5 rounded-xl bg-red-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>Hepsini Oynat</span>
                        </button>
                      </div>
                    )}
                  </div>
                  {ytWatchLater.length === 0 ? (
                    <div className="rounded-2xl border border-stone-200/90 dark:border-white/[0.08] surface-card p-10 text-center space-y-2">
                      <Bookmark className="w-8 h-8 mx-auto text-stone-400" />
                      <h3 className="text-base font-bold">Daha Sonra İzle listen boş</h3>
                      <p className="text-sm text-stone-500 dark:text-stone-400">
                        Videoların üzerindeki yer imi simgesine dokunarak buraya kaydedebilirsin.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                      {ytWatchLater.map((video) => (
                        <div
                          key={video.id}
                          className="press-card group rounded-2xl overflow-hidden border surface-card border-stone-200/90 dark:border-white/[0.08] shadow-xs flex flex-col"
                        >
                          <button
                            type="button"
                            onClick={() => openYtVideo(video)}
                            className="relative w-full aspect-video bg-stone-900 overflow-hidden cursor-pointer block"
                          >
                            <img
                              src={video.thumbnail}
                              alt={video.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                            {video.duration && (
                              <span className="absolute bottom-2 right-2 bg-black/80 text-white text-[11px] font-semibold px-1.5 py-0.5 rounded-md tabular-nums">
                                {video.duration}
                              </span>
                            )}
                          </button>
                          <div className="p-3 flex items-start gap-2">
                            <button
                              type="button"
                              onClick={() => openYtVideo(video)}
                              className="flex-1 min-w-0 text-left cursor-pointer"
                            >
                              <h3 className="text-[14px] font-bold leading-snug line-clamp-2">
                                {video.title}
                              </h3>
                              <div className="text-xs text-stone-500 dark:text-stone-400 mt-1 truncate">
                                {video.channel}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleYtWatchLater(video)}
                              aria-label="Listeden çıkar"
                              className="min-w-[36px] min-h-[38px] flex items-center justify-center rounded-xl text-stone-400 hover:text-red-500 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : ytSubView === 'history' ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold">
                      İzleme Geçmişi ({ytWatchHistory.length})
                    </h3>
                    {ytWatchHistory.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setYtWatchHistory([]);
                          try {
                            localStorage.removeItem('radyo_yt_history');
                          } catch {
                            // ignore
                          }
                          showToast('İzleme geçmişi temizlendi');
                        }}
                        className="text-xs font-bold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                      >
                        Geçmişi Temizle
                      </button>
                    )}
                  </div>
                  {ytWatchHistory.length === 0 ? (
                    <div className="rounded-2xl border border-stone-200/90 dark:border-white/[0.08] surface-card p-10 text-center space-y-2">
                      <History className="w-8 h-8 mx-auto text-stone-400" />
                      <h3 className="text-base font-bold">Henüz izlediğin video yok</h3>
                      <p className="text-sm text-stone-500 dark:text-stone-400">
                        İzlediğin YouTube videoları kaldığın yerden devam etmen için burada tutulur.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                      {ytWatchHistory.map((video) => (
                        <div
                          key={video.id}
                          className="press-card group rounded-2xl overflow-hidden border surface-card border-stone-200/90 dark:border-white/[0.08] shadow-xs flex flex-col"
                        >
                          <button
                            type="button"
                            onClick={() => openYtVideo(video)}
                            className="relative w-full aspect-video bg-stone-900 overflow-hidden cursor-pointer block"
                          >
                            <img
                              src={video.thumbnail}
                              alt={video.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                            {video.duration && (
                              <span className="absolute bottom-2 right-2 bg-black/80 text-white text-[11px] font-semibold px-1.5 py-0.5 rounded-md tabular-nums">
                                {video.duration}
                              </span>
                            )}
                          </button>
                          <div className="p-3 flex items-start gap-2">
                            <button
                              type="button"
                              onClick={() => openYtVideo(video)}
                              className="flex-1 min-w-0 text-left cursor-pointer"
                            >
                              <h3 className="text-[14px] font-bold leading-snug line-clamp-2">
                                {video.title}
                              </h3>
                              <div className="text-xs text-stone-500 dark:text-stone-400 mt-1 truncate">
                                {video.channel}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => enqueueYtVideo(video)}
                              aria-label="Kuyruğa ekle"
                              className="min-w-[34px] min-h-[38px] flex items-center justify-center rounded-xl text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
                            >
                              <ListPlus className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {/* Continue Watching Quick Strip */}
                  {ytWatchHistory.length > 0 && !ytSubmittedQuery && (
                    <section className="space-y-2">
                      <div className="flex items-center justify-between px-0.5">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-stone-400 dark:text-stone-500">
                          Son İzlenenler
                        </span>
                        <button
                          type="button"
                          onClick={() => setYtSubView('history')}
                          className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                        >
                          Tümünü gör ›
                        </button>
                      </div>
                      <div className="flex items-stretch gap-2.5 overflow-x-auto no-scrollbar pb-1">
                        {ytWatchHistory.slice(0, 8).map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => openYtVideo(item)}
                            className="shrink-0 w-[184px] rounded-2xl overflow-hidden surface-card border border-stone-200/90 dark:border-white/[0.08] hover:border-red-500/50 text-left cursor-pointer transition"
                          >
                            <div className="relative w-full aspect-video bg-stone-900">
                              <img
                                src={item.thumbnail}
                                alt={item.title}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                              {item.duration && (
                                <span className="absolute bottom-1 right-1 bg-black/80 text-white text-[10px] font-semibold px-1.5 py-0.5 rounded tabular-nums">
                                  {item.duration}
                                </span>
                              )}
                            </div>
                            <div className="p-2">
                              <div className="text-xs font-bold line-clamp-1">{item.title}</div>
                              <div className="text-[10.5px] text-stone-500 dark:text-stone-400 truncate mt-0.5">
                                {item.channel}
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Followed Channels Quick Strip */}
                  {ytSubscribedChannels.length > 0 && !ytSubmittedQuery && (
                    <section className="space-y-2">
                      <div className="flex items-center justify-between px-0.5">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-stone-400 dark:text-stone-500">
                          Takip Edilen Kanallar
                        </span>
                        <span className="text-xs text-stone-400 dark:text-stone-500 font-mono-num">
                          {ytSubscribedChannels.length} kanal
                        </span>
                      </div>
                      <div className="flex items-stretch gap-2.5 overflow-x-auto no-scrollbar pb-1">
                        {ytSubscribedChannels.map((ch) => (
                          <button
                            key={ch.id}
                            type="button"
                            onClick={() => openYtChannel(ch.id, ch.title, ch.avatar)}
                            className="shrink-0 w-[100px] rounded-2xl p-2.5 surface-card border border-stone-200/90 dark:border-white/[0.08] hover:border-red-500/50 text-center cursor-pointer transition flex flex-col items-center gap-1.5"
                          >
                            <div
                              className="w-11 h-11 rounded-full overflow-hidden flex items-center justify-center text-xs font-bold text-white shrink-0"
                              style={{ backgroundColor: getStationColor(ch.title) }}
                            >
                              {ch.avatar ? (
                                <img
                                  src={ch.avatar}
                                  alt={ch.title}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <span>{getStationMonogram(ch.title)}</span>
                              )}
                            </div>
                            <span className="text-[11px] font-bold line-clamp-1 w-full">
                              {ch.title}
                            </span>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Search Type, Sort, Duration & Upload Date Filter Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                      {(
                        [
                          { id: 'all', label: 'Tümü' },
                          { id: 'videos', label: 'Videolar' },
                          { id: 'channels', label: 'Kanallar' },
                          { id: 'live', label: 'Canlı' },
                          { id: 'shorts', label: 'Shorts' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setYtSearchType(opt.id)}
                          className={`shrink-0 min-h-[34px] px-3 rounded-xl text-xs font-semibold cursor-pointer transition ${
                            ytSearchType === opt.id
                              ? 'bg-stone-900 dark:bg-white text-white dark:text-stone-900'
                              : 'surface-card border border-stone-200/90 dark:border-white/[0.08] text-stone-600 dark:text-stone-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    {ytSearchType !== 'channels' && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          aria-label="YouTube sıralama"
                          value={ytSearchSort}
                          onChange={(e) =>
                            setYtSearchSort(e.target.value as 'relevance' | 'date' | 'views')
                          }
                          className="min-h-[34px] px-2.5 rounded-xl border border-stone-200/90 dark:border-white/[0.08] surface-card text-xs font-semibold outline-none cursor-pointer"
                        >
                          <option value="relevance">İlgi düzeyi</option>
                          <option value="date">En yeni</option>
                          <option value="views">En çok izlenen</option>
                        </select>

                        {ytSearchType !== 'shorts' && ytSearchType !== 'live' && (
                          <select
                            aria-label="Video süresi filtresi"
                            value={ytSearchDuration}
                            onChange={(e) =>
                              setYtSearchDuration(e.target.value as YouTubeDurationFilter)
                            }
                            className="min-h-[34px] px-2.5 rounded-xl border border-stone-200/90 dark:border-white/[0.08] surface-card text-xs font-semibold outline-none cursor-pointer"
                          >
                            <option value="all">Tüm süreler</option>
                            <option value="short">Kısa (&lt;4 dk)</option>
                            <option value="medium">Orta (4–20 dk)</option>
                            <option value="long">Uzun (&gt;20 dk)</option>
                          </select>
                        )}

                        <select
                          aria-label="Yükleme tarihi filtresi"
                          value={ytSearchDate}
                          onChange={(e) =>
                            setYtSearchDate(e.target.value as YouTubeDateFilter)
                          }
                          className="min-h-[34px] px-2.5 rounded-xl border border-stone-200/90 dark:border-white/[0.08] surface-card text-xs font-semibold outline-none cursor-pointer"
                        >
                          <option value="all">Tüm zamanlar</option>
                          <option value="today">Bugün</option>
                          <option value="week">Bu hafta</option>
                          <option value="month">Bu ay</option>
                        </select>
                      </div>
                    )}
                  </div>

                  {/* YouTube Category Chips */}
                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                    {YOUTUBE_CATEGORIES.map((cat) => {
                      const active = !ytSubmittedQuery && activeYtCategory === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => {
                            setYtSubmittedQuery('');
                            setYtSearchInput('');
                            setActiveYtCategory(cat.id);
                          }}
                          className={`shrink-0 min-h-[38px] px-4 rounded-xl text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-red-600 text-white shadow-sm shadow-red-600/25'
                              : 'surface-card border border-stone-200/90 dark:border-white/[0.08] text-stone-600 dark:text-stone-300 hover:border-stone-300 dark:hover:border-white/20'
                          }`}
                        >
                          {cat.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* YouTube Results / Loading / Error / Empty */}
                  {ytLoading ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 pt-1">
                      {Array.from({ length: 9 }).map((_, idx) => (
                        <div key={idx} className="space-y-2.5">
                          <div className="aspect-video rounded-2xl bg-stone-200/75 dark:bg-white/[0.05] animate-pulse" />
                          <div className="flex gap-2.5">
                            <div className="w-9 h-9 rounded-full bg-stone-200/75 dark:bg-white/[0.05] animate-pulse shrink-0" />
                            <div className="flex-1 space-y-1.5">
                              <div className="h-4 rounded bg-stone-200/75 dark:bg-white/[0.05] animate-pulse w-5/6" />
                              <div className="h-3 rounded bg-stone-200/75 dark:bg-white/[0.05] animate-pulse w-1/2" />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : ytError ? (
                    <div className="rounded-2xl border border-stone-200/90 dark:border-white/[0.08] surface-card p-8 text-center">
                      <p className="font-semibold text-stone-800 dark:text-stone-200">{ytError}</p>
                      <button
                        type="button"
                        onClick={() => {
                          setYtLoadedOnce(false);
                        }}
                        className="mt-4 min-h-[44px] px-5 rounded-xl bg-red-600 text-white text-sm font-semibold cursor-pointer"
                      >
                        Tekrar dene
                      </button>
                    </div>
                  ) : ytVideos.length === 0 && ytChannels.length === 0 && ytShorts.length === 0 ? (
                    <div className="rounded-2xl border border-stone-200/90 dark:border-white/[0.08] surface-card p-10 text-center space-y-2">
                      <h2 className="text-base font-bold">Sonuç bulunamadı</h2>
                      <p className="text-sm text-stone-500 dark:text-stone-400 max-w-md mx-auto">
                        Farklı bir arama kelimesi dene veya Kanallar / Videolar filtresini değiştir.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-5">
                      {/* Matching Channels */}
                      {ytChannels.length > 0 && (
                        <section className="space-y-2.5">
                          <div className="flex items-center justify-between px-0.5">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-stone-400 dark:text-stone-500">
                              Kanallar
                            </span>
                            <span className="text-xs text-stone-400 dark:text-stone-500 font-mono-num">
                              {ytChannels.length} kanal
                            </span>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                            {ytChannels.map((ch) => {
                              const isSub = ytSubscribedChannels.some((s) => s.id === ch.id);
                              const subMeta = [ch.handle, ch.subscribers].filter(Boolean).join(' · ');
                              return (
                                <div
                                  key={ch.id}
                                  className="rounded-2xl p-3 surface-card border border-stone-200/90 dark:border-white/[0.08] hover:border-red-500/40 shadow-xs flex items-center gap-3 transition"
                                >
                                  <button
                                    type="button"
                                    onClick={() => openYtChannel(ch.id, ch.title, ch.avatar)}
                                    className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                                  >
                                    <div
                                      className="w-13 h-13 rounded-full overflow-hidden shrink-0 flex items-center justify-center text-sm font-bold text-white"
                                      style={{ backgroundColor: getStationColor(ch.title) }}
                                    >
                                      {ch.avatar ? (
                                        <img
                                          src={ch.avatar}
                                          alt={ch.title}
                                          referrerPolicy="no-referrer"
                                          loading="lazy"
                                          className="w-full h-full object-cover"
                                        />
                                      ) : (
                                        <span>{getStationMonogram(ch.title)}</span>
                                      )}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-[14px] font-bold truncate">
                                          {ch.title}
                                        </span>
                                        {ch.verified && (
                                          <CheckCircle2 className="w-3.5 h-3.5 text-red-500 shrink-0" />
                                        )}
                                      </div>
                                      {subMeta && (
                                        <div className="text-xs text-stone-500 dark:text-stone-400 truncate mt-0.5 tabular-nums">
                                          {subMeta}
                                        </div>
                                      )}
                                      {ch.description && (
                                        <div className="text-[11px] text-stone-400 dark:text-stone-500 line-clamp-1 mt-0.5">
                                          {ch.description}
                                        </div>
                                      )}
                                    </div>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => toggleSubscribeYtChannel(ch)}
                                    className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold shrink-0 cursor-pointer transition ${
                                      isSub
                                        ? 'bg-stone-200 dark:bg-white/15 text-stone-700 dark:text-white'
                                        : 'bg-red-600 hover:bg-red-500 text-white'
                                    }`}
                                  >
                                    {isSub ? 'Takipte' : 'Takip et'}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </section>
                      )}

                      {/* Shorts Vertical Shelf */}
                      {ytShorts.length > 0 && ytSearchType !== 'channels' && ytSearchType !== 'shorts' && (
                        <section className="space-y-2">
                          <div className="flex items-center justify-between px-0.5">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-stone-400 dark:text-stone-500">
                              Shorts
                            </span>
                            <button
                              type="button"
                              onClick={() => setYtSearchType('shorts')}
                              className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                            >
                              Tümü ›
                            </button>
                          </div>
                          <div className="flex items-stretch gap-3 overflow-x-auto no-scrollbar pb-1">
                            {ytShorts.slice(0, 10).map((sh) => (
                              <button
                                key={sh.id}
                                type="button"
                                onClick={() => openYtVideo(sh)}
                                className="shrink-0 w-[138px] rounded-2xl overflow-hidden surface-card border border-stone-200/90 dark:border-white/[0.08] hover:border-red-500/50 text-left cursor-pointer transition group"
                              >
                                <div className="relative w-full aspect-[9/16] bg-stone-900 overflow-hidden">
                                  <img
                                    src={sh.thumbnail}
                                    alt={sh.title}
                                    referrerPolicy="no-referrer"
                                    loading="lazy"
                                    className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                                  />
                                  <span className="absolute top-2 left-2 bg-red-600 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-md">
                                    SHORTS
                                  </span>
                                </div>
                                <div className="p-2">
                                  <div className="text-xs font-bold line-clamp-2 leading-snug">
                                    {sh.title}
                                  </div>
                                  {sh.views && (
                                    <div className="text-[10.5px] text-stone-500 dark:text-stone-400 mt-0.5 truncate">
                                      {sh.views}
                                    </div>
                                  )}
                                </div>
                              </button>
                            ))}
                          </div>
                        </section>
                      )}

                      {/* Video Grid (9:16 cards when ytSearchType === 'shorts', 16:9 otherwise) */}
                      {ytVideos.length > 0 && (
                        <div
                          className={
                            ytSearchType === 'shorts'
                              ? 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3.5'
                              : 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4'
                          }
                        >
                          {ytVideos.map((video) => {
                            const isActive = currentYtVideo?.id === video.id;
                            const isFav = favoritesSet.has(`yt:${video.id}`);
                            const isLater = ytWatchLater.some((w) => w.id === video.id);
                            const metaLine = [video.channel, video.views, video.published]
                              .filter(Boolean)
                              .join(' · ');

                            return (
                              <div
                                key={video.id}
                                onPointerEnter={() => warmYtWatch(video.id)}
                                onTouchStart={() => warmYtWatch(video.id)}
                                className={`press-card group rounded-2xl overflow-hidden border transition-colors flex flex-col ${
                                  isActive
                                    ? 'bg-rose-50/90 dark:bg-rose-500/[0.11] border-red-500/50 shadow-xs'
                                    : 'surface-card border-stone-200/90 dark:border-white/[0.08] hover:border-stone-300 dark:hover:border-white/20 shadow-xs'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => openYtVideo(video)}
                                  className={`relative w-full bg-stone-900 overflow-hidden cursor-pointer block ${
                                    ytSearchType === 'shorts' ? 'aspect-[9/16]' : 'aspect-video'
                                  }`}
                                >
                                  <img
                                    src={video.thumbnail}
                                    alt={video.title}
                                    referrerPolicy="no-referrer"
                                    loading="lazy"
                                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                                  />
                                  {video.isLive ? (
                                    <span className="absolute bottom-2 right-2 bg-red-600 text-white text-[11px] font-bold px-2 py-0.5 rounded-md shadow-xs">
                                      CANLI
                                    </span>
                                  ) : (
                                    video.duration && (
                                      <span className="absolute bottom-2 right-2 bg-black/80 text-white text-[11px] font-semibold px-1.5 py-0.5 rounded-md tabular-nums">
                                        {video.duration}
                                      </span>
                                    )
                                  )}
                                </button>

                                <div className="p-3 flex items-start gap-2">
                                  {ytSearchType !== 'shorts' && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (video.channelId) {
                                          openYtChannel(
                                            video.channelId,
                                            video.channel,
                                            video.channelAvatar
                                          );
                                        } else {
                                          openYtVideo(video);
                                        }
                                      }}
                                      title={
                                        video.channelId
                                          ? `${video.channel} kanalına git`
                                          : video.channel
                                      }
                                      className="w-9 h-9 rounded-full overflow-hidden shrink-0 flex items-center justify-center text-[11px] font-bold text-white mt-0.5 cursor-pointer"
                                      style={{ backgroundColor: getStationColor(video.channel) }}
                                    >
                                      {video.channelAvatar ? (
                                        <img
                                          src={video.channelAvatar}
                                          alt={video.channel}
                                          referrerPolicy="no-referrer"
                                          loading="lazy"
                                          className="w-full h-full object-cover"
                                        />
                                      ) : (
                                        <span>{getStationMonogram(video.channel)}</span>
                                      )}
                                    </button>
                                  )}

                                  <div className="flex-1 min-w-0">
                                    <button
                                      type="button"
                                      onClick={() => openYtVideo(video)}
                                      className="text-left w-full cursor-pointer"
                                    >
                                      <h3 className="text-[14px] font-bold tracking-tight leading-snug line-clamp-2">
                                        {video.title}
                                      </h3>
                                    </button>
                                    {ytSearchType !== 'shorts' && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (video.channelId) {
                                            openYtChannel(
                                              video.channelId,
                                              video.channel,
                                              video.channelAvatar
                                            );
                                          } else {
                                            openYtVideo(video);
                                          }
                                        }}
                                        className={`text-left text-xs text-stone-500 dark:text-stone-400 mt-1 line-clamp-1 tabular-nums ${
                                          video.channelId
                                            ? 'hover:text-red-500 dark:hover:text-red-400 cursor-pointer'
                                            : 'cursor-default'
                                        }`}
                                      >
                                        {metaLine}
                                      </button>
                                    )}
                                  </div>

                                  {ytSearchType !== 'shorts' && (
                                    <div className="flex items-center shrink-0 -mr-1.5 -mt-1">
                                      <button
                                        type="button"
                                        onClick={() => enqueueYtVideo(video)}
                                        aria-label="Kuyruğa ekle"
                                        title="Kuyruğa ekle"
                                        className="min-w-[32px] min-h-[38px] flex items-center justify-center rounded-xl text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
                                      >
                                        <ListPlus className="w-4 h-4" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => toggleYtWatchLater(video)}
                                        aria-label="Daha sonra izle"
                                        title="Daha sonra izle"
                                        className={`min-w-[32px] min-h-[38px] flex items-center justify-center rounded-xl cursor-pointer ${
                                          isLater
                                            ? 'text-amber-500'
                                            : 'text-stone-400 hover:text-stone-700 dark:hover:text-stone-200'
                                        }`}
                                      >
                                        <Bookmark className={`w-4 h-4 ${isLater ? 'fill-current' : ''}`} />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => toggleYtFavorite(video)}
                                        aria-label={
                                          isFav
                                            ? `${video.title} favorilerden çıkar`
                                            : `${video.title} favorilere ekle`
                                        }
                                        className={`min-w-[36px] min-h-[38px] flex items-center justify-center rounded-xl transition cursor-pointer shrink-0 ${
                                          isFav
                                            ? 'text-rose-600 dark:text-rose-400'
                                            : 'text-stone-400 hover:text-stone-700 dark:hover:text-stone-200'
                                        }`}
                                      >
                                        <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {ytSearchContinuation && (
                        <div className="flex justify-center pt-1">
                          <button
                            type="button"
                            onClick={loadMoreYtSearch}
                            disabled={ytLoadingMore}
                            className="min-h-[44px] px-6 rounded-2xl surface-card border border-stone-200/90 dark:border-white/[0.10] hover:border-red-500/60 text-sm font-semibold cursor-pointer transition disabled:opacity-60"
                          >
                            {ytLoadingMore ? 'Yükleniyor…' : 'Daha fazla yükle'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className={`max-w-6xl mx-auto space-y-4 ${showAlphaScrubber ? 'pr-6 sm:pr-7 lg:pr-6' : ''}`}>
              {activeTab === 'all' && (() => {
                const heroStation = currentStation || carPresetStations[0] || null;
                const heroActive = Boolean(currentStation && heroStation?.stationuuid === currentStation.stationuuid);
                const heroPlaying = heroActive && isPlaying && !isBuffering && !isReconnecting;
                const heroTag = heroStation ? getPrimaryTurkishStationTag(heroStation.tags) : '';
                if (!searchQuery.trim() && !selectedCity && activeGenre === 'all' && heroStation) {
                  const heroHue = getStationHue(heroStation.name);
                  return (
                    <section
                      className="hero-spotlight rounded-[28px] p-5 sm:p-6 text-white"
                      style={{
                        backgroundImage: `radial-gradient(92% 145% at 88% 8%, hsla(${heroHue}, 76%, 46%, 0.44) 0%, transparent 58%), radial-gradient(72% 120% at 6% 96%, hsla(${(heroHue + 185) % 360}, 70%, 48%, 0.18) 0%, transparent 56%), linear-gradient(135deg, #111522 0%, #090c14 58%, #101320 100%)`,
                      }}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
                        <button
                          type="button"
                          onClick={() => (heroActive ? setFullPlayerOpen(true) : playStation(heroStation))}
                          className="flex items-center gap-4 min-w-0 text-left cursor-pointer group"
                        >
                          <div className="relative w-16 h-16 sm:w-20 sm:h-20 rounded-2xl overflow-hidden shrink-0 ring-1 ring-white/20 shadow-[0_16px_34px_rgba(0,0,0,0.5)] bg-white/95 group-hover:scale-[1.03] transition-transform">
                            <StationLogo station={heroStation} eager className="p-1" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-rose-300">
                              <span className={`w-1.5 h-1.5 rounded-full ${heroPlaying ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`} />
                              <span>{heroPlaying ? 'Şu An Yayında' : heroActive ? 'Son Dinlenen' : 'Öne Çıkan Radyo'}</span>
                              <span className="text-white/40">·</span>
                              <span className="text-white/70 font-mono-num normal-case tracking-normal">
                                {filteredStations.length} istasyon
                              </span>
                            </div>
                            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight truncate mt-1">
                              {heroStation.name}
                            </h2>
                            <p className="text-xs sm:text-sm text-white/75 truncate mt-0.5 tabular-nums">
                              {heroActive && currentSongTitle
                                ? `♪ ${currentSongTitle}`
                                : [heroTag, heroStation.bitrate ? `${heroStation.bitrate} kbps` : '', 'Canlı Yayın']
                                    .filter(Boolean)
                                    .join(' · ')}
                            </p>
                          </div>
                        </button>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => (heroActive ? togglePlay() : playStation(heroStation))}
                            className="h-11 px-5 rounded-2xl bg-white text-slate-950 hover:bg-slate-100 text-sm font-bold flex items-center gap-2 shadow-lg active:scale-[0.97] transition cursor-pointer"
                          >
                            {heroActive && (isBuffering || isReconnecting) ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : heroPlaying ? (
                              <Pause className="w-4 h-4 fill-current" />
                            ) : (
                              <Play className="w-4 h-4 fill-current" />
                            )}
                            <span>{heroPlaying ? 'Duraklat' : 'Dinle'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={playRandom}
                            aria-label="Rastgele radyo aç"
                            className="h-11 px-3.5 rounded-2xl border border-white/15 bg-white/10 hover:bg-white/18 text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                          >
                            <Shuffle className="w-4 h-4" />
                            <span className="hidden sm:inline">Rastgele</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleFavorite(heroStation)}
                            aria-label="Favorilere ekle"
                            className={`w-11 h-11 rounded-2xl border border-white/15 bg-white/10 hover:bg-white/18 flex items-center justify-center transition cursor-pointer ${
                              favoritesSet.has(heroStation.stationuuid) ? 'text-rose-400' : 'text-white'
                            }`}
                          >
                            <Heart className={`w-4 h-4 ${favoritesSet.has(heroStation.stationuuid) ? 'fill-current' : ''}`} />
                          </button>
                        </div>
                      </div>
                    </section>
                  );
                }
                return (
                  <div className="flex items-end justify-between gap-3">
                    <div>
                      <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">Radyolar</h2>
                      <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                        Türkiye&apos;nin ulusal ve yerel canlı radyo yayınları
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 font-mono-num shrink-0 pb-0.5">
                      {filteredStations.length} istasyon
                    </span>
                  </div>
                );
              })()}

              {/* Search & Filter Toolbar */}
              <div className="flex flex-col md:flex-row md:items-center gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    name="station-search"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      activeTab === 'favorites' || activeTab === 'recent'
                        ? 'Radyo, TV veya YouTube ara…'
                        : 'İstasyon, şehir veya tür ara…'
                    }
                    aria-label="İstasyon ara"
                    className="surface-input w-full min-h-[48px] pl-10 pr-10 rounded-2xl border text-base md:text-sm outline-none focus:border-rose-500 transition-colors"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Aramayı temizle"
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-white absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0 w-full md:w-auto">
                  {activeTab === 'all' && (
                    <select
                      aria-label="Sıralama"
                      value={sortMode}
                      onChange={(e) => setSortMode(e.target.value as SortMode)}
                      className="select-premium shrink-0 min-h-[48px] rounded-2xl border surface-card px-3.5 text-sm font-medium outline-none cursor-pointer focus:border-rose-500 transition-colors"
                    >
                      <option value="az">A → Z</option>
                      <option value="pop">En popüler</option>
                      <option value="q">En kaliteli</option>
                    </select>
                  )}

                  <select
                    aria-label="Şehir filtresi"
                    value={selectedCity}
                    onChange={(e) => setSelectedCity(e.target.value)}
                    className="select-premium flex-1 min-w-0 md:flex-none md:max-w-[185px] min-h-[48px] rounded-2xl border surface-card px-3.5 text-sm font-medium outline-none cursor-pointer focus:border-rose-500 transition-colors"
                  >
                    <option value="">Tüm şehirler</option>
                    {cityCounts.map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name} ({c.count})
                      </option>
                    ))}
                  </select>

                  {activeTab === 'all' && (
                    <button
                      type="button"
                      onClick={() => setShowAllGenres((prev) => !prev)}
                      aria-expanded={showAllGenres || GENRES.slice(4).some((g) => g.id === activeGenre)}
                      aria-label="Diğer müzik türleri"
                      title="Diğer müzik türleri"
                      className={`sm:hidden shrink-0 min-w-[48px] min-h-[48px] rounded-2xl border flex items-center justify-center transition-colors cursor-pointer ${
                        showAllGenres || hideWeakStreams || GENRES.slice(4).some((g) => g.id === activeGenre)
                          ? 'bg-rose-500/12 border-rose-500/45 text-rose-600 dark:text-rose-400'
                          : 'surface-card text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {showAllGenres ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                    </button>
                  )}
                </div>
              </div>

              {/* Genre Filter Bar */}
              {activeTab === 'all' && (
                <>
                  {/* Mobile: 4 crisp unclipped chips matching clean single row, expandable for extra genres */}
                  <div className="sm:hidden space-y-2">
                    <div className="flex items-center gap-2">
                      {GENRES.slice(0, 4).map((g, idx) => {
                        const active = activeGenre === g.id;
                        return (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => setActiveGenre(g.id)}
                            className={`min-h-[38px] rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                              idx === 0 ? 'shrink-0 px-3.5' : 'flex-1 px-2.5'
                            } ${
                              active
                                ? 'chip-active'
                                : 'chip-idle text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {g.label}
                          </button>
                        );
                      })}
                    </div>

                    {(showAllGenres || hideWeakStreams || GENRES.slice(4).some((g) => g.id === activeGenre)) && (
                      <div className="flex flex-wrap items-center gap-2">
                        {GENRES.slice(4).map((g) => {
                          const active = activeGenre === g.id;
                          return (
                            <button
                              key={g.id}
                              type="button"
                              onClick={() => setActiveGenre(g.id)}
                              className={`shrink-0 min-h-[36px] px-3.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                active
                                  ? 'chip-active'
                                  : 'chip-idle text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {g.label}
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          onClick={() => setHideWeakStreams((v) => !v)}
                          aria-pressed={hideWeakStreams}
                          className={`shrink-0 min-h-[36px] px-3.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
                            hideWeakStreams
                              ? 'bg-emerald-600 text-white border border-emerald-500 shadow-sm'
                              : 'chip-idle text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Sadece çalışanlar</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Tablet / Desktop: full genre row + healthy stream filter */}
                  <div className="hidden sm:flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                    {GENRES.map((g) => {
                      const active = activeGenre === g.id;
                      return (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => setActiveGenre(g.id)}
                          className={`shrink-0 min-h-[38px] px-4 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'chip-active'
                              : 'chip-idle text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {g.label}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => setHideWeakStreams((v) => !v)}
                      aria-pressed={hideWeakStreams}
                      className={`shrink-0 min-h-[38px] px-4 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
                        hideWeakStreams
                          ? 'bg-emerald-600 text-white border border-emerald-500 shadow-sm'
                          : 'chip-idle text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Sadece çalışanlar</span>
                    </button>
                  </div>
                </>
              )}

              {/* Kaldığın Yerden Devam Et Shelf (1 full-width snap-paged card on mobile, grid on desktop) */}
              {showResumeShelf && (() => {
                const resumeCards: React.ReactNode[] = [];
                recentRadioStations.forEach((st) => {
                  const active = currentStation?.stationuuid === st.stationuuid;
                  const playingHere = active && isPlaying && !isBuffering && !isReconnecting;
                  resumeCards.push(
                    <button
                      key={`resume-radio-${st.stationuuid}`}
                      type="button"
                      onClick={() => playStation(st)}
                      className={`press-card w-full shrink-0 snap-start snap-always flex items-center gap-3 p-3 rounded-2xl border text-left cursor-pointer ${
                        playingHere
                          ? 'bg-rose-600/12 border-rose-500/45 shadow-sm'
                          : 'surface-card'
                      }`}
                    >
                      <div className="w-11 h-11 rounded-xl overflow-hidden shrink-0 ring-1 ring-black/5 dark:ring-white/10 flex items-center justify-center">
                        <StationLogo station={st} eager className="p-0.5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                          Radyo
                        </div>
                        <div className="text-[13px] font-extrabold truncate text-stone-900 dark:text-stone-100">
                          {st.name}
                        </div>
                      </div>
                      <span className="w-8 h-8 rounded-full bg-rose-600 text-white flex items-center justify-center shrink-0">
                        {playingHere ? (
                          <Pause className="w-3.5 h-3.5 fill-current" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                        )}
                      </span>
                    </button>
                  );
                });

                recentMusicTracks.slice(0, 3).forEach((tr) => {
                  const active = activeMusicTrack?.id === tr.id;
                  const playingHere = active && musicPlaying;
                  resumeCards.push(
                    <button
                      key={`resume-music-${tr.id}`}
                      type="button"
                      onClick={() =>
                        playingHere
                          ? setMusicPlaying(false)
                          : handlePlayMusicQueue(recentMusicTracks, recentMusicTracks.indexOf(tr), false)
                      }
                      className={`press-card w-full shrink-0 snap-start snap-always flex items-center gap-3 p-3 rounded-2xl border text-left cursor-pointer ${
                        playingHere
                          ? 'bg-emerald-500/12 border-emerald-500/40'
                          : 'surface-card'
                      }`}
                    >
                      <div className="w-11 h-11 rounded-xl overflow-hidden shrink-0 bg-stone-200 dark:bg-white/10 flex items-center justify-center">
                        {tr.artwork ? (
                          <img
                            src={tr.artwork}
                            alt={tr.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Music2 className="w-5 h-5 text-stone-400" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                          Müzik
                        </div>
                        <div className="text-[13px] font-extrabold truncate text-stone-900 dark:text-stone-100">
                          {tr.title}
                        </div>
                        <div className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                          {tr.artist}
                        </div>
                      </div>
                      <span className="w-8 h-8 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                        {playingHere ? (
                          <Pause className="w-3.5 h-3.5 fill-current" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                        )}
                      </span>
                    </button>
                  );
                });

                ytWatchHistory.slice(0, 2).forEach((vid) => {
                  resumeCards.push(
                    <button
                      key={`resume-yt-${vid.id}`}
                      type="button"
                      onClick={() => openYtVideo(vid)}
                      className="press-card surface-card w-full shrink-0 snap-start snap-always flex items-center gap-3 p-3 rounded-2xl border text-left cursor-pointer"
                    >
                      <div className="w-14 h-10 rounded-lg overflow-hidden shrink-0 bg-stone-200 dark:bg-white/10">
                        {vid.thumbnail ? (
                          <img
                            src={vid.thumbnail}
                            alt={vid.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <Youtube className="w-4 h-4 text-red-500" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-red-600 dark:text-red-400">
                          YouTube
                        </div>
                        <div className="text-[13px] font-extrabold truncate text-stone-900 dark:text-stone-100">
                          {vid.title}
                        </div>
                      </div>
                    </button>
                  );
                });

                const safeResumePage = Math.min(resumePage, Math.max(0, resumeCards.length - 1));

                return (
                  <section aria-label="Kaldığın Yerden Devam Et" className="pt-0.5">
                    <div className="flex items-center justify-between px-0.5 mb-2">
                      <h2 className="text-[12px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Kaldığın Yerden Devam Et
                      </h2>
                      {resumeCards.length > 1 && (
                        <span className="sm:hidden text-xs text-slate-400 dark:text-slate-500 font-mono-num">
                          {safeResumePage + 1} / {resumeCards.length}
                        </span>
                      )}
                    </div>

                    {/* Mobile: 1 crisp full-width card per swipe page */}
                    <div className="sm:hidden space-y-2">
                      <div
                        ref={resumeRef}
                        onScroll={(e) => {
                          const el = e.currentTarget;
                          if (!el.clientWidth) return;
                          const next = Math.round(el.scrollLeft / el.clientWidth);
                          if (next !== resumePage && next >= 0 && next < resumeCards.length) {
                            setResumePage(next);
                          }
                        }}
                        className="flex overflow-x-auto no-scrollbar snap-x snap-mandatory pb-0.5"
                      >
                        {resumeCards.map((card, idx) => (
                          <div key={`resume-slide-${idx}`} className="w-full shrink-0 snap-start snap-always">
                            {card}
                          </div>
                        ))}
                      </div>

                      {resumeCards.length > 1 && (
                        <div className="flex items-center justify-center gap-1.5 pt-0.5">
                          {resumeCards.map((_, idx) => (
                            <button
                              key={`resume-dot-${idx}`}
                              type="button"
                              aria-label={`Kaldığın yerden devam et ${idx + 1}`}
                              onClick={() => {
                                const el = resumeRef.current;
                                if (!el) return;
                                el.scrollTo({ left: idx * el.clientWidth, behavior: 'smooth' });
                                setResumePage(idx);
                              }}
                              className={`h-1.5 rounded-full transition-all duration-150 cursor-pointer ${
                                idx === safeResumePage
                                  ? 'w-4 bg-rose-500'
                                  : 'w-1.5 bg-slate-300 dark:bg-white/20'
                              }`}
                            />
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Tablet / Desktop: clean responsive grid */}
                    <div className="hidden sm:grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {resumeCards}
                    </div>
                  </section>
                );
              })()}

              {/* Quick-Dial Paged Broadcast Strip (2-2-2-2-2 on mobile, clean grid on desktop) */}
              {showQuickDial && (() => {
                const pages: RadioStation[][] = [];
                for (let i = 0; i < carPresetStations.length; i += 2) {
                  pages.push(carPresetStations.slice(i, i + 2));
                }
                const renderPresetCard = (preset: RadioStation) => {
                  const active = currentStation?.stationuuid === preset.stationuuid;
                  const loadingHere = active && (isBuffering || isReconnecting);
                  const playingHere = active && isPlaying && !loadingHere;
                  return (
                    <button
                      key={`quick-${preset.stationuuid}`}
                      type="button"
                      onClick={() => playStation(preset)}
                      className={`press-card w-full rounded-[20px] p-3 border text-left cursor-pointer flex flex-col justify-between gap-2.5 ${
                        playingHere
                          ? 'chip-active text-white'
                          : loadingHere
                          ? 'bg-rose-50/90 dark:bg-rose-500/[0.14] border-rose-500/50 shadow-sm'
                          : active
                          ? 'surface-card border-rose-500/40 dark:border-rose-400/35'
                          : 'surface-card'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="w-11 h-11 rounded-xl overflow-hidden ring-1 ring-black/5 dark:ring-white/10 shrink-0 flex items-center justify-center">
                          <StationLogo
                            station={preset}
                            eager
                            className="p-0.5"
                          />
                        </div>
                        <span
                          aria-hidden="true"
                          className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                            playingHere
                              ? 'bg-white/20 text-white'
                              : loadingHere
                              ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                              : 'bg-stone-100 dark:bg-white/[0.06] text-stone-500 dark:text-stone-300'
                          }`}
                        >
                          {loadingHere ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : playingHere ? (
                            <Pause className="w-3.5 h-3.5 fill-current" />
                          ) : (
                            <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                          )}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-bold leading-snug line-clamp-1">
                          {preset.name}
                        </div>
                        <div
                          className={`text-[11px] truncate mt-0.5 ${
                            playingHere
                              ? 'text-rose-100'
                              : loadingHere
                              ? 'font-semibold text-amber-600 dark:text-amber-400'
                              : 'text-stone-500 dark:text-stone-400'
                          }`}
                        >
                          {loadingHere ? playerStatusLabel : 'Türkiye'}
                        </div>
                      </div>
                    </button>
                  );
                };

                return (
                  <section aria-label="Hızlı erişim" className="pt-0.5">
                    <div className="flex items-center justify-between px-0.5 mb-2">
                      <h2 className="text-[13px] font-semibold text-slate-500 dark:text-slate-400">
                        Hızlı erişim
                      </h2>
                      <span className="text-xs text-slate-400 dark:text-slate-500 font-mono-num">
                        {carPresetStations.length} istasyon
                      </span>
                    </div>

                    {/* Mobile: crisp 2-2-2-2-2 snap paging (zero clipped 3rd card) */}
                    <div className="sm:hidden space-y-2">
                      <div
                        ref={quickDialRef}
                        onScroll={(e) => {
                          const el = e.currentTarget;
                          if (!el.clientWidth) return;
                          const next = Math.round(el.scrollLeft / el.clientWidth);
                          if (next !== quickDialPage && next >= 0 && next < pages.length) {
                            setQuickDialPage(next);
                          }
                        }}
                        className="flex overflow-x-auto no-scrollbar snap-x snap-mandatory pb-0.5"
                      >
                        {pages.map((pair, pageIdx) => (
                          <div
                            key={`quick-page-${pageIdx}`}
                            className="w-full shrink-0 snap-start snap-always grid grid-cols-2 gap-2.5"
                          >
                            {pair.map((preset) => renderPresetCard(preset))}
                          </div>
                        ))}
                      </div>

                      {pages.length > 1 && (
                        <div className="flex items-center justify-center gap-1.5 pt-0.5">
                          {pages.map((_, idx) => (
                            <button
                              key={`quick-dot-${idx}`}
                              type="button"
                              aria-label={`Hızlı erişim sayfa ${idx + 1}`}
                              onClick={() => {
                                const el = quickDialRef.current;
                                if (!el) return;
                                el.scrollTo({ left: idx * el.clientWidth, behavior: 'smooth' });
                                setQuickDialPage(idx);
                              }}
                              className={`h-1.5 rounded-full transition-all duration-150 cursor-pointer ${
                                idx === quickDialPage
                                  ? 'w-4 bg-rose-500'
                                  : 'w-1.5 bg-slate-300 dark:bg-white/20'
                              }`}
                            />
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Tablet / Desktop: clean full grid of all 10 stations */}
                    <div className="hidden sm:grid sm:grid-cols-3 md:grid-cols-5 gap-2.5">
                      {carPresetStations.map((preset) => renderPresetCard(preset))}
                    </div>
                  </section>
                );
              })()}

              {/* Station List / Loading / Error / Empty */}
              {loading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 pt-1">
                  {Array.from({ length: 9 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="h-[80px] rounded-2xl bg-stone-200/75 dark:bg-white/[0.05] animate-pulse"
                    />
                  ))}
                </div>
              ) : loadError ? (
                <div className="rounded-2xl border border-stone-200/90 dark:border-white/[0.08] surface-card p-8 text-center">
                  <p className="font-semibold text-stone-800 dark:text-stone-200">{loadError}</p>
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="mt-4 min-h-[44px] px-5 rounded-xl bg-rose-600 text-white text-sm font-semibold cursor-pointer"
                  >
                    Tekrar dene
                  </button>
                </div>
              ) : (activeTab === 'favorites' || activeTab === 'recent') ? (
                <div className="space-y-4">
                  {/* Favorite Folders Strip */}
                  {activeTab === 'favorites' && (
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                        <button
                          type="button"
                          onClick={() => setActiveFavFolderId('all')}
                          className={`shrink-0 min-h-[38px] px-3.5 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                            activeFavFolderId === 'all'
                              ? 'bg-rose-600 text-white shadow-sm shadow-rose-600/25'
                              : 'surface-card border border-stone-200/90 dark:border-white/[0.08] text-stone-600 dark:text-stone-300'
                          }`}
                        >
                          <span>Tümü</span>
                          <span className="font-mono-num opacity-80">({favorites.length})</span>
                        </button>

                        {favoriteFolders.map((folder) => {
                          const active = activeFavFolderId === folder.id;
                          return (
                            <button
                              key={folder.id}
                              type="button"
                              onClick={() => {
                                setActiveFavFolderId(folder.id);
                                setRenamingFolderId(null);
                              }}
                              className={`shrink-0 min-h-[38px] px-3.5 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                                active
                                  ? 'bg-rose-600 text-white shadow-sm shadow-rose-600/25'
                                  : 'surface-card border border-stone-200/90 dark:border-white/[0.08] text-stone-600 dark:text-stone-300'
                              }`}
                            >
                              <Folder className="w-3.5 h-3.5 shrink-0" />
                              <span>{folder.name}</span>
                              <span className="font-mono-num opacity-80">({folder.itemKeys.length})</span>
                            </button>
                          );
                        })}

                        <button
                          type="button"
                          onClick={() => {
                            setNewFolderOpen((v) => !v);
                            setNewFolderName('');
                          }}
                          className="shrink-0 min-h-[38px] px-3.5 rounded-xl border border-dashed border-stone-300 dark:border-white/20 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 flex items-center gap-1.5 cursor-pointer transition"
                        >
                          <FolderPlus className="w-3.5 h-3.5" />
                          <span>Yeni klasör</span>
                        </button>
                      </div>

                      {newFolderOpen && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!newFolderName.trim()) return;
                            handleCreateFolder(newFolderName);
                            setNewFolderName('');
                            setNewFolderOpen(false);
                          }}
                          className="flex items-center gap-2 max-w-md"
                        >
                          <input
                            type="text"
                            value={newFolderName}
                            maxLength={60}
                            onChange={(e) => setNewFolderName(e.target.value)}
                            placeholder="Örn. Sabah Haberleri, Yol Müzikleri…"
                            autoFocus
                            className="flex-1 min-h-[42px] rounded-xl border border-stone-200/90 dark:border-white/[0.09] surface-card px-3.5 text-sm outline-none focus:border-rose-500"
                          />
                          <button
                            type="submit"
                            className="min-h-[42px] px-4 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer"
                          >
                            Oluştur
                          </button>
                          <button
                            type="button"
                            onClick={() => setNewFolderOpen(false)}
                            className="min-h-[42px] px-3 rounded-xl bg-stone-200/70 dark:bg-white/10 text-xs font-semibold cursor-pointer"
                          >
                            İptal
                          </button>
                        </form>
                      )}

                      {activeFavFolder && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl surface-card border border-stone-200/90 dark:border-white/[0.08] px-3.5 py-2.5">
                          {renamingFolderId === activeFavFolder.id ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                handleRenameFolder(activeFavFolder.id, renameFolderName);
                                setRenamingFolderId(null);
                              }}
                              className="flex items-center gap-2 flex-1"
                            >
                              <input
                                type="text"
                                value={renameFolderName}
                                maxLength={60}
                                onChange={(e) => setRenameFolderName(e.target.value)}
                                autoFocus
                                className="flex-1 min-h-[36px] rounded-lg border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-white/5 px-3 text-xs font-semibold outline-none focus:border-rose-500"
                              />
                              <button
                                type="submit"
                                className="min-h-[36px] px-3 rounded-lg bg-rose-600 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Kaydet</span>
                              </button>
                            </form>
                          ) : (
                            <>
                              <div className="text-xs font-bold text-stone-700 dark:text-stone-200 flex items-center gap-2">
                                <Folder className="w-4 h-4 text-rose-500" />
                                <span>{activeFavFolder.name}</span>
                                <span className="text-stone-400 font-normal">
                                  · {activeFavFolder.itemKeys.length} kanal
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRenamingFolderId(activeFavFolder.id);
                                    setRenameFolderName(activeFavFolder.name);
                                  }}
                                  className="min-h-[34px] px-2.5 rounded-lg bg-stone-100 dark:bg-white/10 hover:bg-stone-200 dark:hover:bg-white/15 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                  <span>Yeniden adlandır</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteFolder(activeFavFolder.id)}
                                  className="min-h-[34px] px-2.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Sil</span>
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Quick access to Radio Song History inside Son (recent) tab */}
                  {activeTab === 'recent' && (
                    <button
                      type="button"
                      onClick={() => setSongHistoryOpen(true)}
                      className="w-full sm:w-auto sm:min-w-[340px] flex items-center gap-3.5 rounded-2xl p-3.5 border surface-card border-stone-200/90 dark:border-white/[0.08] hover:border-rose-500/40 text-left cursor-pointer transition-colors"
                    >
                      <div className="w-10 h-10 rounded-xl bg-rose-600/12 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                        <ListMusic className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold">Çalan Şarkı Geçmişi</div>
                        <div className="text-xs text-stone-500 dark:text-stone-400 truncate">
                          Radyolarda çalan şarkılar
                        </div>
                      </div>
                      <span className="text-xs font-bold text-stone-500 dark:text-stone-400 tabular-nums shrink-0">
                        {songHistory.length} şarkı
                      </span>
                    </button>
                  )}

                  {mixedCollectionItems.length === 0 ? (
                    <div className="rounded-2xl border border-stone-200/90 dark:border-white/[0.08] surface-card p-10 text-center space-y-2">
                      <h2 className="text-base font-bold">
                        {activeTab === 'favorites'
                          ? activeFavFolder
                            ? `"${activeFavFolder.name}" klasörü boş`
                            : 'Henüz favorin yok'
                          : 'Henüz dinlediğin veya izlediğin yayın yok'}
                      </h2>
                      <p className="text-sm text-stone-500 dark:text-stone-400 max-w-md mx-auto">
                        {activeTab === 'favorites'
                          ? activeFavFolder
                            ? 'Favorilerindeki kartların klasör simgesine dokunarak bu klasöre kanal ekleyebilirsin.'
                            : 'Bir radyo veya TV kanalının kalp simgesine dokunarak favorilerine ekleyebilirsin.'
                          : 'Dinlediğin radyolar ve izlediğin TV kanalları hızlı erişim için burada listelenir.'}
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                    {mixedCollectionItems.map((entry) => {
                      if (entry.kind === 'youtube') {
                        const video = entry.video;
                        const isActive = currentYtVideo?.id === video.id;
                        const isFav = favoritesSet.has(entry.key);
                        const metaLine = ['YouTube', video.channel, video.duration || (video.isLive ? 'Canlı' : '')]
                          .filter(Boolean)
                          .join(' · ');

                        return (
                          <div
                            key={entry.key}
                            className={`group flex items-center gap-2.5 rounded-2xl p-3 border transition-colors ${
                              isActive
                                ? 'bg-rose-50/90 dark:bg-rose-500/[0.11] border-red-500/50 shadow-xs'
                                : 'surface-card border-stone-200/90 dark:border-white/[0.08] hover:border-stone-300 dark:hover:border-white/20 shadow-xs'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => openYtVideo(video)}
                              className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer min-h-[52px]"
                            >
                              <div className="w-20 h-12 rounded-xl overflow-hidden bg-stone-900 ring-1 ring-black/5 dark:ring-white/10 shrink-0">
                                <img
                                  src={video.thumbnail}
                                  alt={video.title}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              </div>

                              <div className="flex-1 min-w-0">
                                <div className="text-[14px] font-bold tracking-tight line-clamp-1">
                                  {video.title}
                                </div>
                                <div className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 truncate tabular-nums">
                                  {metaLine}
                                </div>
                              </div>

                              <div
                                aria-hidden="true"
                                className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-red-600 dark:text-red-400 bg-red-600/[0.09] dark:bg-red-500/[0.15]"
                              >
                                <Youtube className="w-3.5 h-3.5" />
                              </div>
                            </button>

                            <button
                              type="button"
                              onClick={() => toggleYtFavorite(video)}
                              aria-label={
                                isFav
                                  ? `${video.title} favorilerden çıkar`
                                  : `${video.title} favorilere ekle`
                              }
                              className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition cursor-pointer shrink-0 ${
                                isFav
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-stone-400 hover:text-stone-700 dark:hover:text-stone-200'
                              }`}
                            >
                              <Heart className={`w-5 h-5 ${isFav ? 'fill-current' : ''}`} />
                            </button>

                            {activeTab === 'favorites' && (
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setFolderTarget({ key: entry.key, name: video.title })}
                                  aria-label={`${video.title} klasöre ekle`}
                                  className="min-w-[36px] min-h-[36px] rounded-xl bg-stone-100 dark:bg-white/10 hover:bg-stone-200 dark:hover:bg-white/20 flex items-center justify-center text-stone-600 dark:text-stone-300 cursor-pointer"
                                >
                                  <FolderPlus className="w-4 h-4" />
                                </button>
                                <div className="flex flex-col gap-1">
                                  <button
                                    type="button"
                                    onClick={() => moveFavorite(entry.key, -1)}
                                    aria-label={`${video.title} yukarı taşı`}
                                    className="w-8 h-6 rounded-md bg-stone-100 dark:bg-white/10 hover:bg-stone-200 dark:hover:bg-white/20 flex items-center justify-center cursor-pointer"
                                  >
                                    <ArrowUp className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => moveFavorite(entry.key, 1)}
                                    aria-label={`${video.title} aşağı taşı`}
                                    className="w-8 h-6 rounded-md bg-stone-100 dark:bg-white/10 hover:bg-stone-200 dark:hover:bg-white/20 flex items-center justify-center cursor-pointer"
                                  >
                                    <ArrowDown className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      }

                      if (entry.kind === 'tv') {
                        const channel = entry.channel;
                        const isActive = currentTvChannel?.id === channel.id;
                        const isFav = favoritesSet.has(entry.key);
                        const metaLine = ['Canlı TV', channel.categoryLabel, channel.quality]
                          .filter(Boolean)
                          .join(' · ');

                        return (
                          <div
                            key={entry.key}
                            className={`group flex items-center gap-2.5 rounded-2xl p-3 border transition-colors ${
                              isActive
                                ? 'bg-rose-50/90 dark:bg-rose-500/[0.11] border-rose-500/50 shadow-xs'
                                : 'surface-card border-stone-200/90 dark:border-white/[0.08] hover:border-stone-300 dark:hover:border-white/20 shadow-xs'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => openTvChannel(channel)}
                              className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer min-h-[52px]"
                            >
                              <div className="w-13 h-13 rounded-xl overflow-hidden ring-1 ring-black/5 dark:ring-white/10 shrink-0 flex items-center justify-center">
                                <TvLogo channel={channel} className="p-0.5" />
                              </div>

                              <div className="flex-1 min-w-0">
                                <div className="text-[15px] font-bold tracking-tight truncate">
                                  {channel.name}
                                </div>
                                <div className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 truncate tabular-nums">
                                  {metaLine}
                                </div>
                              </div>

                              <div
                                aria-hidden="true"
                                className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-rose-600 dark:text-rose-400 bg-rose-600/[0.07] dark:bg-rose-500/[0.12]"
                              >
                                <Tv className="w-3.5 h-3.5" />
                              </div>
                            </button>

                            <button
                              type="button"
                              onClick={() => toggleTvFavorite(channel)}
                              aria-label={
                                isFav
                                  ? `${channel.name} favorilerden çıkar`
                                  : `${channel.name} favorilere ekle`
                              }
                              className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition cursor-pointer shrink-0 ${
                                isFav
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-stone-400 hover:text-stone-700 dark:hover:text-stone-200'
                              }`}
                            >
                              <Heart className={`w-5 h-5 ${isFav ? 'fill-current' : ''}`} />
                            </button>

                            {activeTab === 'favorites' && (
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setFolderTarget({ key: entry.key, name: channel.name })}
                                  aria-label={`${channel.name} klasöre ekle`}
                                  className="min-w-[36px] min-h-[36px] rounded-xl bg-stone-100 dark:bg-white/10 hover:bg-stone-200 dark:hover:bg-white/20 flex items-center justify-center text-stone-600 dark:text-stone-300 cursor-pointer"
                                >
                                  <FolderPlus className="w-4 h-4" />
                                </button>
                                <div className="flex flex-col gap-1">
                                  <button
                                    type="button"
                                    onClick={() => moveFavorite(entry.key, -1)}
                                    aria-label={`${channel.name} yukarı taşı`}
                                    className="w-8 h-6 rounded-md bg-stone-100 dark:bg-white/10 hover:bg-stone-200 dark:hover:bg-white/20 flex items-center justify-center cursor-pointer"
                                  >
                                    <ArrowUp className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => moveFavorite(entry.key, 1)}
                                    aria-label={`${channel.name} aşağı taşı`}
                                    className="w-8 h-6 rounded-md bg-stone-100 dark:bg-white/10 hover:bg-stone-200 dark:hover:bg-white/20 flex items-center justify-center cursor-pointer"
                                  >
                                    <ArrowDown className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      }

                      const station = entry.station;
                      const isActive = currentStation?.stationuuid === station.stationuuid;
                      const isLoadingHere = isActive && (isBuffering || isReconnecting);
                      const isPlayingHere = isActive && isPlaying;
                      const isFav = favoritesSet.has(station.stationuuid);
                      const primaryTag = getPrimaryTurkishStationTag(station.tags);
                      const metaParts = [
                        primaryTag,
                        station.bitrate ? `${station.bitrate} kbps` : '',
                        'Türkiye',
                      ].filter(Boolean);
                      const metaLine = metaParts.join(' · ') || 'Türkiye';

                      return (
                        <div
                          key={station.stationuuid}
                          className={`press-card group flex items-center gap-2.5 rounded-2xl p-3 border ${
                            isPlayingHere || isLoadingHere
                              ? 'bg-rose-50/90 dark:bg-rose-500/[0.11] border-rose-500/50 shadow-xs'
                              : isActive
                              ? 'surface-card border-rose-500/30 dark:border-rose-400/25 shadow-xs'
                              : 'surface-card border-stone-200/90 dark:border-white/[0.08] hover:border-stone-300 dark:hover:border-white/20 shadow-xs'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => playStation(station)}
                            className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer min-h-[52px]"
                          >
                            <div className="w-13 h-13 rounded-xl overflow-hidden ring-1 ring-black/5 dark:ring-white/10 shrink-0 flex items-center justify-center">
                              <StationLogo station={station} className="p-0.5" />
                            </div>

                            <div className="flex-1 min-w-0">
                              <div className="text-[15px] font-bold tracking-tight truncate">
                                {station.name}
                              </div>
                              <div
                                className={`text-xs mt-0.5 truncate tabular-nums ${
                                  isLoadingHere
                                    ? 'font-semibold text-amber-600 dark:text-amber-400'
                                    : 'text-stone-500 dark:text-stone-400'
                                }`}
                              >
                                {isLoadingHere ? playerStatusLabel : metaLine}
                              </div>
                            </div>

                            <div
                              aria-hidden="true"
                              className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                                isPlayingHere || isLoadingHere
                                  ? 'text-rose-600 dark:text-rose-400 bg-rose-600/[0.1] dark:bg-rose-500/[0.16]'
                                  : 'text-slate-500 dark:text-slate-300 bg-slate-100 dark:bg-white/[0.07] group-hover:bg-rose-600 group-hover:text-white'
                              }`}
                            >
                              {isLoadingHere ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500" />
                              ) : isPlayingHere ? (
                                <span className="flex items-end gap-0.5 h-3.5">
                                  <span className="eq-bar w-0.5 h-2 rounded-full bg-current" />
                                  <span
                                    className="eq-bar w-0.5 h-3.5 rounded-full bg-current"
                                    style={{ animationDelay: '-0.3s' }}
                                  />
                                  <span
                                    className="eq-bar w-0.5 h-2.5 rounded-full bg-current"
                                    style={{ animationDelay: '-0.6s' }}
                                  />
                                </span>
                              ) : (
                                <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                              )}
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() => toggleFavorite(station)}
                            aria-label={
                              isFav
                                ? `${station.name} favorilerden çıkar`
                                : `${station.name} favorilere ekle`
                            }
                            className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition cursor-pointer shrink-0 ${
                              isFav
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-stone-400 hover:text-stone-700 dark:hover:text-stone-200'
                            }`}
                          >
                            <Heart className={`w-5 h-5 ${isFav ? 'fill-current' : ''}`} />
                          </button>

                          {activeTab === 'favorites' && (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => setFolderTarget({ key: station.stationuuid, name: station.name })}
                                aria-label={`${station.name} klasöre ekle`}
                                className="min-w-[36px] min-h-[36px] rounded-xl bg-stone-100 dark:bg-white/10 hover:bg-stone-200 dark:hover:bg-white/20 flex items-center justify-center text-stone-600 dark:text-stone-300 cursor-pointer"
                              >
                                <FolderPlus className="w-4 h-4" />
                              </button>
                              <div className="flex flex-col gap-1">
                                <button
                                  type="button"
                                  onClick={() => moveFavorite(station.stationuuid, -1)}
                                  aria-label={`${station.name} yukarı taşı`}
                                  className="w-8 h-6 rounded-md bg-stone-100 dark:bg-white/10 hover:bg-stone-200 dark:hover:bg-white/20 flex items-center justify-center cursor-pointer"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => moveFavorite(station.stationuuid, 1)}
                                  aria-label={`${station.name} aşağı taşı`}
                                  className="w-8 h-6 rounded-md bg-stone-100 dark:bg-white/10 hover:bg-stone-200 dark:hover:bg-white/20 flex items-center justify-center cursor-pointer"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                    </div>
                  )}
                </div>
              ) : filteredStations.length === 0 ? (
                <div className="rounded-2xl border border-stone-200/90 dark:border-white/[0.08] surface-card p-10 text-center space-y-2">
                  <h2 className="text-base font-bold">İstasyon bulunamadı</h2>
                  <p className="text-sm text-stone-500 dark:text-stone-400 max-w-md mx-auto">
                    Arama kelimeni, şehir seçimini veya müzik türünü değiştirmeyi dene.
                  </p>
                </div>
              ) : (
                memoizedRadioList
              )}
            </div>
          )}
          </div>
        </main>
      </div>

      {/* Quick A-Z Scrubber Rail (tall, full-height, active scroll indicator + GPU thumb callout) */}
      {showAlphaScrubber && (
        <>
          {activeScrubLetter && (
            <div
              aria-hidden="true"
              className="fixed top-0 right-11 sm:right-14 z-40 w-13 h-13 rounded-2xl bg-rose-600 text-white text-2xl font-extrabold flex items-center justify-center shadow-[0_12px_30px_rgba(225,29,72,0.5)] ring-2 ring-white/30 pointer-events-none"
              style={{
                transform: `translate3d(0, ${
                  scrubBubbleY !== null ? scrubBubbleY : window.innerHeight * 0.5
                }px, 0) translateY(-50%)`,
              }}
            >
              {activeScrubLetter}
            </div>
          )}
          <div
            aria-label="Alfabe hızlı atlama"
            className={`fixed right-1 sm:right-2 z-20 transition-[top] duration-150 ease-out ${
              scrubAtTop
                ? 'top-[max(0.65rem,env(safe-area-inset-top))] lg:top-6'
                : 'top-[max(4.75rem,calc(env(safe-area-inset-top)+3.5rem))] lg:top-6'
            } ${
              hasMiniPlayer
                ? 'bottom-[calc(9.1rem+max(0.5rem,env(safe-area-inset-bottom)))] lg:bottom-24'
                : 'bottom-[calc(4.85rem+max(0.5rem,env(safe-area-inset-bottom)))] lg:bottom-6'
            } flex flex-col justify-between items-center py-1.5 px-0.5 w-6 sm:w-7 rounded-full bg-white/95 dark:bg-[#0d111a]/95 border border-slate-900/[0.08] dark:border-white/[0.1] shadow-md select-none touch-none`}
            onPointerDown={(e) => {
              scrubDraggingRef.current = true;
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // ignore
              }
              const rect = e.currentTarget.getBoundingClientRect();
              const target = document.elementFromPoint(rect.left + rect.width / 2, e.clientY) as HTMLElement | null;
              const letter = target?.dataset?.scrubLetter;
              if (letter) jumpToRadioLetter(letter, e.clientY);
            }}
            onPointerMove={(e) => {
              if (!scrubDraggingRef.current) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const target = document.elementFromPoint(rect.left + rect.width / 2, e.clientY) as HTMLElement | null;
              const letter = target?.dataset?.scrubLetter;
              if (letter) {
                jumpToRadioLetter(letter, e.clientY);
              } else {
                setScrubBubbleY(Math.max(88, Math.min(window.innerHeight - 130, e.clientY)));
              }
            }}
            onPointerUp={() => {
              scrubDraggingRef.current = false;
              if (scrubClearTimerRef.current) window.clearTimeout(scrubClearTimerRef.current);
              scrubClearTimerRef.current = window.setTimeout(() => {
                setActiveScrubLetter(null);
                setScrubBubbleY(null);
              }, 420);
            }}
            onPointerCancel={() => {
              scrubDraggingRef.current = false;
              setActiveScrubLetter(null);
              setScrubBubbleY(null);
            }}
          >
            {groupedStations.map((g) => {
              const highlighted = (activeScrubLetter || activeVisibleLetter) === g.letter;
              return (
                <button
                  key={`scrub-${g.letter}`}
                  type="button"
                  data-scrub-letter={g.letter}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    jumpToRadioLetter(g.letter, rect.top + rect.height / 2);
                  }}
                  className={`w-[19px] sm:w-[21px] flex-1 min-h-0 max-h-[22px] text-[10px] sm:text-[11px] font-bold font-mono-num leading-none flex items-center justify-center rounded-full aspect-square cursor-pointer transition-colors duration-75 ${
                    highlighted
                      ? 'bg-rose-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400'
                  }`}
                >
                  {g.letter}
                </button>
              );
            })}
          </div>
        </>
      )}

      {/* Floating / Docked Context-Aware Liquid Glass Mini-Player Deck (Swipe left/right to switch station) */}
      {activeMiniPlayerMode === 'radio' && currentStation && (
        <div
          className="glass-dock fixed z-30 left-3 right-3 lg:left-68 lg:right-6 bottom-[calc(4.35rem+max(0.5rem,env(safe-area-inset-bottom)))] lg:bottom-4 rounded-[24px] text-slate-900 dark:text-white px-3 py-2 border flex items-center gap-2.5 touch-pan-y"
          style={miniDragX !== 0 ? { transform: `translate3d(${miniDragX}px, 0, 0)` } : undefined}
          onTouchStart={(e) => {
            const t = e.touches[0];
            if (!t) return;
            miniSwipeRef.current = { x: t.clientX, y: t.clientY, active: true };
          }}
          onTouchMove={(e) => {
            const start = miniSwipeRef.current;
            const t = e.touches[0];
            if (!start?.active || !t) return;
            const dx = t.clientX - start.x;
            const dy = t.clientY - start.y;
            if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 14) {
              start.active = false;
              setMiniDragX(0);
              return;
            }
            if (Math.abs(dx) > 12) {
              setMiniDragX(Math.max(-64, Math.min(64, dx * 0.65)));
            }
          }}
          onTouchEnd={(e) => {
            const start = miniSwipeRef.current;
            const t = e.changedTouches[0];
            miniSwipeRef.current = null;
            setMiniDragX(0);
            if (!start?.active || !t) return;
            const dx = t.clientX - start.x;
            const dy = t.clientY - start.y;
            if (Math.abs(dx) >= 52 && Math.abs(dx) > Math.abs(dy) * 1.35) {
              stepStation(dx < 0 ? 1 : -1);
            }
          }}
          onTouchCancel={() => {
            miniSwipeRef.current = null;
            setMiniDragX(0);
          }}
        >
          <button
            type="button"
            onClick={() => setFullPlayerOpen(true)}
            className="flex items-center gap-2.5 flex-1 min-w-0 text-left cursor-pointer"
          >
            <div className="w-11 h-11 rounded-xl overflow-hidden ring-1 ring-black/[0.08] dark:ring-white/20 shrink-0 shadow-xs">
              <StationLogo
                station={currentStation}
                eager
                className="p-0.5"
              />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-500 dark:text-stone-400 truncate tabular-nums">
                {isBuffering || isReconnecting ? (
                  <span className="w-1.5 h-1.5 rounded-full animate-pulse shrink-0 bg-amber-500" />
                ) : isPlaying ? (
                  <span className="flex items-end gap-0.5 h-2.5 shrink-0" aria-hidden="true">
                    <span className="eq-bar w-0.5 h-1.5 rounded-full bg-rose-600 dark:bg-rose-400" />
                    <span
                      className="eq-bar w-0.5 h-2.5 rounded-full bg-rose-600 dark:bg-rose-400"
                      style={{ animationDelay: '-0.3s' }}
                    />
                    <span
                      className="eq-bar w-0.5 h-1.5 rounded-full bg-rose-600 dark:bg-rose-400"
                      style={{ animationDelay: '-0.6s' }}
                    />
                  </span>
                ) : null}
                <span
                  className={`truncate ${
                    isBuffering || isReconnecting
                      ? 'text-amber-600 dark:text-amber-400'
                      : ''
                  }`}
                >
                  {isBuffering || isReconnecting
                    ? playerStatusLabel
                    : isPlaying
                    ? playerStatusLabel
                    : 'Duraklatıldı'}
                  {sleepText ? ` · ${sleepText}` : ''}
                </span>
              </div>
              <div className="text-[14px] font-bold tracking-tight truncate">
                {currentStation.name}
              </div>
              {currentSongTitle && (
                <div className="text-[11px] font-medium text-rose-600 dark:text-rose-400 truncate">
                  ♪ {currentSongTitle}
                </div>
              )}
            </div>
          </button>

          {/* Desktop Volume & Quick Actions */}
          <div className="hidden md:flex items-center gap-2 shrink-0 pr-1">
            <button
              type="button"
              onClick={toggleMute}
              aria-label={isMuted ? 'Sesi aç' : 'Sessize al'}
              className="min-w-[40px] min-h-[40px] rounded-full bg-stone-200/60 dark:bg-white/10 hover:bg-stone-200/90 dark:hover:bg-white/20 flex items-center justify-center transition-colors cursor-pointer"
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={isMuted ? 0 : Math.round(volume * 100)}
              aria-label="Ses seviyesi"
              onChange={(e) => handleVolumeChange(Number(e.target.value) / 100)}
              className="w-20 accent-rose-600 cursor-pointer"
            />
            <button
              type="button"
              onClick={() => setCarModeOpen(true)}
              aria-label="Sürüş modu"
              className="min-w-[40px] min-h-[40px] rounded-full bg-stone-200/60 dark:bg-white/10 hover:bg-stone-200/90 dark:hover:bg-white/20 flex items-center justify-center transition-colors cursor-pointer"
            >
              <Car className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => toggleFavorite(currentStation)}
            aria-label="Favorilere ekle"
            className={`min-w-[44px] min-h-[44px] rounded-full bg-stone-200/60 dark:bg-white/10 hover:bg-stone-200/90 dark:hover:bg-white/20 flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
              favoritesSet.has(currentStation.stationuuid)
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-stone-600 dark:text-stone-300'
            }`}
          >
            <Heart
              className={`w-5 h-5 ${
                favoritesSet.has(currentStation.stationuuid) ? 'fill-current' : ''
              }`}
            />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying || isBuffering || isReconnecting ? 'Duraklat' : 'Oynat'}
            className="min-w-[46px] min-h-[46px] rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow-lg shadow-rose-600/30 active:scale-95 transition-transform cursor-pointer shrink-0"
          >
            {isBuffering || isReconnecting ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : isPlaying ? (
              <Pause className="w-5 h-5 fill-current" />
            ) : (
              <Play className="w-5 h-5 fill-current ml-0.5" />
            )}
          </button>
        </div>
      )}

      {activeMiniPlayerMode === 'tv' && lastTvChannel && (
        <div className="glass-dock fixed z-30 left-3 right-3 lg:left-68 lg:right-6 bottom-[calc(4.35rem+max(0.5rem,env(safe-area-inset-bottom)))] lg:bottom-4 rounded-[24px] text-slate-900 dark:text-white px-3 py-2 border flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => openTvChannel(lastTvChannel)}
            className="flex items-center gap-2.5 flex-1 min-w-0 text-left cursor-pointer"
          >
            <div className="w-11 h-11 rounded-xl overflow-hidden ring-1 ring-black/[0.08] dark:ring-white/20 shrink-0 shadow-xs">
              <TvLogo channel={lastTvChannel} eager className="p-0.5" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-500 dark:text-stone-400 truncate tabular-nums">
                <Tv className="w-3 h-3 text-rose-500 shrink-0" />
                <span className="truncate">
                  Son izlenen TV · {lastTvChannel.categoryLabel}
                </span>
              </div>
              <div className="text-[14px] font-bold tracking-tight truncate">
                {lastTvChannel.name}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => toggleTvFavorite(lastTvChannel)}
            aria-label="Favorilere ekle"
            className={`min-w-[44px] min-h-[44px] rounded-full bg-stone-200/60 dark:bg-white/10 hover:bg-stone-200/90 dark:hover:bg-white/20 flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
              favoritesSet.has(`tv:${lastTvChannel.id}`)
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-stone-600 dark:text-stone-300'
            }`}
          >
            <Heart
              className={`w-5 h-5 ${
                favoritesSet.has(`tv:${lastTvChannel.id}`) ? 'fill-current' : ''
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => openTvChannel(lastTvChannel)}
            aria-label={`${lastTvChannel.name} oynat`}
            className="min-w-[46px] min-h-[46px] rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow-lg shadow-rose-600/30 active:scale-95 transition-transform cursor-pointer shrink-0"
          >
            <Play className="w-5 h-5 fill-current ml-0.5" />
          </button>
        </div>
      )}

      {activeMiniPlayerMode === 'youtube' && lastYtVideo && (
        <div className="glass-dock fixed z-30 left-3 right-3 lg:left-68 lg:right-6 bottom-[calc(4.35rem+max(0.5rem,env(safe-area-inset-bottom)))] lg:bottom-4 rounded-[24px] text-slate-900 dark:text-white px-3 py-2 border flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => openYtVideo(lastYtVideo)}
            className="flex items-center gap-2.5 flex-1 min-w-0 text-left cursor-pointer"
          >
            <div className="w-16 h-11 rounded-xl overflow-hidden bg-stone-900 ring-1 ring-black/10 dark:ring-white/20 shrink-0 shadow-xs">
              <img
                src={lastYtVideo.thumbnail}
                alt={lastYtVideo.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-500 dark:text-stone-400 truncate tabular-nums">
                <Youtube className="w-3.5 h-3.5 text-red-600 shrink-0" />
                <span className="truncate">
                  Son izlenen YouTube · {lastYtVideo.channel}
                </span>
              </div>
              <div className="text-[14px] font-bold tracking-tight truncate">
                {lastYtVideo.title}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => toggleYtFavorite(lastYtVideo)}
            aria-label="Favorilere ekle"
            className={`min-w-[44px] min-h-[44px] rounded-full bg-stone-200/60 dark:bg-white/10 hover:bg-stone-200/90 dark:hover:bg-white/20 flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
              favoritesSet.has(`yt:${lastYtVideo.id}`)
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-stone-600 dark:text-stone-300'
            }`}
          >
            <Heart
              className={`w-5 h-5 ${
                favoritesSet.has(`yt:${lastYtVideo.id}`) ? 'fill-current' : ''
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => openYtVideo(lastYtVideo)}
            aria-label={`${lastYtVideo.title} oynat`}
            className="min-w-[46px] min-h-[46px] rounded-full bg-red-600 hover:bg-red-500 text-white flex items-center justify-center shadow-lg shadow-red-600/30 active:scale-95 transition-transform cursor-pointer shrink-0"
          >
            <Play className="w-5 h-5 fill-current ml-0.5" />
          </button>
        </div>
      )}

      {/* Floating Quick-Search & Scroll-to-Top Liquid Glass Capsule */}
      {showScrollTop && (activeTab === 'all' || activeTab === 'tv') && (
        <div
          className={`fixed z-20 ${
            showAlphaScrubber ? 'right-9 sm:right-11' : 'right-3 sm:right-5'
          } ${
            hasMiniPlayer
              ? 'bottom-[calc(9.15rem+max(0.5rem,env(safe-area-inset-bottom)))] lg:bottom-24'
              : 'bottom-[calc(4.9rem+max(0.5rem,env(safe-area-inset-bottom)))] lg:bottom-6'
          } glass-dock rounded-full border p-1 flex flex-col items-center gap-1 animate-scale-in`}
        >
          <button
            type="button"
            onClick={() => setQuickSearchOpen(true)}
            aria-label="Hızlı arama aç"
            title="Hızlı arama"
            className="w-10 h-10 rounded-full flex items-center justify-center text-slate-700 dark:text-slate-100 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.1] active:scale-95 transition cursor-pointer"
          >
            <Search className="w-4.5 h-4.5" />
          </button>
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            aria-label="Yukarı çık"
            title="Yukarı çık"
            className="w-10 h-10 rounded-full flex items-center justify-center text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 active:scale-95 transition cursor-pointer"
          >
            <ArrowUp className="w-4.5 h-4.5" />
          </button>
        </div>
      )}

      {/* Instant Spotlight Quick-Search Modal */}
      <QuickSearchModal
        open={quickSearchOpen}
        stations={stations}
        tvChannels={tvChannels}
        hideWeakStreams={hideWeakStreams}
        onClose={() => setQuickSearchOpen(false)}
        onPlayStation={playStation}
        onOpenTv={openTvChannel}
      />

      {/* iOS 26 Liquid Glass Mobile Bottom Navigation with Interactive Drag Lens */}
      <LiquidTabBar activeTab={navTab} onSelectTab={handleMobileSelectTab} />

      {/* Live TV Overlay Player (supports Floating PiP Minimize) */}
      <TvPlayer
        channel={currentTvChannel}
        channels={filteredTvChannels.length > 0 ? filteredTvChannels : tvChannels}
        isFavorite={currentTvChannel ? favoritesSet.has(`tv:${currentTvChannel.id}`) : false}
        isMinimized={tvMinimized}
        dataSaverMode={dataSaverMode}
        epgNow={findTvEpgForChannel(currentTvChannel)}
        reminders={tvReminders}
        onClose={() => {
          setCurrentTvChannel(null);
          setTvMinimized(false);
        }}
        onMinimize={() => setTvMinimized(true)}
        onExpand={() => setTvMinimized(false)}
        onSelectChannel={openTvChannel}
        onPrev={() => stepTvChannel(-1)}
        onNext={() => stepTvChannel(1)}
        onToggleFavorite={() => toggleTvFavorite(currentTvChannel)}
        onToggleReminder={handleToggleTvReminder}
      />

      {/* YouTube Overlay Player (supports Floating PiP Minimize, Queue, Chapters & Background Recovery) */}
      <YouTubePlayer
        video={currentYtVideo}
        queue={ytQueue}
        isFavorite={currentYtVideo ? favoritesSet.has(`yt:${currentYtVideo.id}`) : false}
        isWatchLater={currentYtVideo ? ytWatchLater.some((w) => w.id === currentYtVideo.id) : false}
        isSubscribed={
          currentYtVideo?.channelId
            ? ytSubscribedChannels.some((c) => c.id === currentYtVideo.channelId)
            : false
        }
        isMinimized={ytMinimized}
        onClose={() => {
          setCurrentYtVideo(null);
          setYtMinimized(false);
        }}
        onMinimize={() => setYtMinimized(true)}
        onExpand={() => setYtMinimized(false)}
        onSelectVideo={openYtVideo}
        onOpenChannel={openYtChannel}
        onPrev={() => stepYtVideo(-1)}
        onNext={(relatedFallback) => stepYtVideo(1, relatedFallback)}
        onToggleFavorite={() => toggleYtFavorite(currentYtVideo)}
        onToggleWatchLater={toggleYtWatchLater}
        onToggleSubscribe={toggleSubscribeYtChannel}
        onEnqueueVideo={enqueueYtVideo}
        onRemoveFromQueue={(id) =>
          setYtQueue((prev) => prev.filter((item) => item.id !== id))
        }
        onClearQueue={() => setYtQueue([])}
        onListenInMusic={(vid) => {
          const track = youtubeVideoToMusicTrack(vid);
          handlePlayMusicQueue([track], 0, false);
        }}
        onShare={handleShareYt}
      />

      {/* Full Screen Player */}
      <FullScreenPlayer
        open={fullPlayerOpen}
        station={currentStation}
        isPlaying={isPlaying}
        isReconnecting={isReconnecting || isBuffering}
        statusLabel={playerStatusLabel}
        isFavorite={currentStation ? favoritesSet.has(currentStation.stationuuid) : false}
        sleepText={sleepText}
        nowPlayingSong={currentSongTitle}
        isSongLiked={
          currentSongTitle ? likedSongsSet.has(currentSongTitle.toLocaleLowerCase('tr-TR')) : false
        }
        isRecording={isRecording}
        recordingDurationSec={recordingDurationSec}
        dataSaverMode={dataSaverMode}
        onClose={() => setFullPlayerOpen(false)}
        onTogglePlay={togglePlay}
        onPrev={() => stepStation(-1)}
        onNext={() => stepStation(1)}
        onToggleFavorite={() => toggleFavorite(currentStation)}
        onToggleLikeSong={(artwork) => {
          if (currentStation && currentSongTitle) {
            toggleLikeSong(currentSongTitle, currentStation.name, currentStation.stationuuid, artwork);
          }
        }}
        onToggleRecord={toggleRadioRecording}
        onToggleDataSaver={toggleDataSaverMode}
        onOpenInfo={() => setInfoSheetOpen(true)}
        onShare={handleShare}
        onOpenSleep={() => setSleepSheetOpen(true)}
        onOpenCarMode={() => setCarModeOpen(true)}
        onOpenSongHistory={() => setSongHistoryOpen(true)}
        onOpenEqualizer={handleOpenEqualizer}
      />

      {/* Car / Driving Mode (with Swipe & Turkish Voice Commands) */}
      <CarMode
        open={carModeOpen}
        station={currentStation}
        presetStations={carPresetStations}
        allStations={stations}
        isPlaying={isPlaying}
        isLoading={isReconnecting || isBuffering}
        statusLabel={playerStatusLabel}
        isMuted={isMuted}
        isFavorite={currentStation ? favoritesSet.has(currentStation.stationuuid) : false}
        nowPlayingSong={currentSongTitle}
        onClose={() => setCarModeOpen(false)}
        onSelectStation={playStation}
        onTogglePlay={togglePlay}
        onPrev={() => stepStation(-1)}
        onNext={() => stepStation(1)}
        onToggleMute={toggleMute}
        onToggleFavorite={() => toggleFavorite(currentStation)}
      />

      {/* Sheets */}
      <SleepTimerSheet
        open={sleepSheetOpen}
        onClose={() => setSleepSheetOpen(false)}
        activeSleepEnd={sleepEnd}
        fadeOut={sleepFadeOut}
        onToggleFadeOut={handleToggleSleepFadeOut}
        onSetSleep={handleSetSleep}
      />

      <AlarmSheet
        open={alarmSheetOpen}
        onClose={() => setAlarmSheetOpen(false)}
        alarm={alarm}
        alarmTargetLabel={alarmTargetLabel}
        currentStation={currentStation}
        lastTvChannel={lastTvChannel}
        stations={stations}
        tvChannels={tvChannels}
        favorites={favorites}
        onSaveAlarm={handleSaveAlarm}
        onClearAlarm={handleClearAlarm}
      />

      <FolderAssignSheet
        open={folderTarget !== null}
        onClose={() => setFolderTarget(null)}
        itemName={folderTarget?.name || ''}
        itemKey={folderTarget?.key || null}
        folders={favoriteFolders}
        onToggleItemInFolder={handleToggleItemInFolder}
        onCreateFolder={handleCreateFolder}
      />

      <AddRadioSheet
        open={addRadioOpen}
        onClose={() => setAddRadioOpen(false)}
        customStations={customStations}
        onAddStation={handleAddCustomRadio}
        onDeleteStation={handleDeleteCustomRadio}
      />

      <StatsSheet
        open={statsSheetOpen}
        onClose={() => setStatsSheetOpen(false)}
        stats={stats}
        onResetStats={() => {
          const empty: ListeningStats = { total: 0, st: {}, days: {} };
          statsRef.current = empty;
          setStats(empty);
          try {
            localStorage.removeItem('radyo_stats');
          } catch {
            // ignore
          }
          showToast('İstatistikler sıfırlandı');
        }}
      />

      <BackupSheet
        open={backupSheetOpen}
        onClose={() => setBackupSheetOpen(false)}
        onGenerateCode={handleGenerateBackup}
        onRestoreCode={handleRestoreBackup}
      />

      <StationInfoSheet
        open={infoSheetOpen}
        onClose={() => setInfoSheetOpen(false)}
        station={currentStation}
        dataSaverMode={dataSaverMode}
        onSwitchSource={handleSwitchStationSource}
        onCopyUrl={async (url) => {
          try {
            await navigator.clipboard.writeText(url);
            showToast('Yayın adresi kopyalandı');
          } catch {
            showToast('Kopyalama başarısız');
          }
        }}
      />

      <SongHistorySheet
        open={songHistoryOpen}
        onClose={() => setSongHistoryOpen(false)}
        history={songHistory}
        likedSongsSet={likedSongsSet}
        onToggleLikeSong={(entry) =>
          toggleLikeSong(entry.song, entry.stationName, entry.stationUuid)
        }
        onCopySong={async (song) => {
          try {
            await navigator.clipboard.writeText(song);
            showToast('Şarkı adı kopyalandı');
          } catch {
            showToast('Kopyalama başarısız');
          }
        }}
        onClearHistory={() => {
          setSongHistory([]);
          try {
            localStorage.removeItem('radyo_song_history');
          } catch {
            // ignore
          }
          showToast('Şarkı geçmişi temizlendi');
        }}
      />

      <LikedSongsSheet
        open={likedSongsOpen}
        onClose={() => setLikedSongsOpen(false)}
        songs={likedSongs}
        onPlaySong={(song) => void handlePlayLikedSong(song)}
        onCopySong={async (song) => {
          try {
            await navigator.clipboard.writeText(song);
            showToast('Şarkı adı kopyalandı');
          } catch {
            showToast('Kopyalama başarısız');
          }
        }}
        onRemoveSong={(id) => {
          const next = likedSongsRef.current.filter((s) => s.id !== id);
          setLikedSongs(next);
          writeJsonStorage('radyo_liked_songs', next);
          showToast('Şarkı kaldırıldı');
          void syncDeleteLikedSong(id);
        }}
        onClearAll={() => {
          const ids = likedSongsRef.current.map((s) => s.id);
          setLikedSongs([]);
          try {
            localStorage.removeItem('radyo_liked_songs');
          } catch {
            // ignore
          }
          showToast('Beğenilen şarkılar temizlendi');
          void syncClearLikedSongs(ids);
        }}
      />

      <RecordingsSheet
        open={recordingsOpen}
        onClose={() => setRecordingsOpen(false)}
        recordings={recordings}
        onDeleteRecording={async (id) => {
          await deleteRecordingFromDb(id);
          setRecordings((prev) => prev.filter((r) => r.id !== id));
          showToast('Kayıt silindi');
        }}
      />

      <TvRemindersSheet
        open={tvRemindersOpen}
        onClose={() => setTvRemindersOpen(false)}
        reminders={tvReminders}
        onRemoveReminder={(id) => {
          setTvReminders((prev) => {
            const next = prev.filter((r) => r.id !== id);
            writeJsonStorage('radyo_tv_reminders', next);
            return next;
          });
          showToast('Hatırlatıcı kaldırıldı');
        }}
        onClearReminders={() => {
          setTvReminders([]);
          try {
            localStorage.removeItem('radyo_tv_reminders');
          } catch {
            // ignore
          }
          showToast('TV hatırlatıcıları temizlendi');
        }}
      />

      {/* Equalizer Modal */}
      <EqualizerModal
        open={eqOpen}
        onClose={() => setEqOpen(false)}
        preset={eqPreset}
        onSelectPreset={handleSelectEqPreset}
        gains={eqGains}
        onChangeGain={handleEqGainChange}
        onReset={handleEqReset}
      />

      {/* Toast Notification */}
      {toastMessage && (
        <div
          className={`fixed inset-x-0 ${
            hasMiniPlayer
              ? 'bottom-[calc(8.2rem+max(0.5rem,env(safe-area-inset-bottom)))] lg:bottom-24'
              : 'bottom-[calc(4.6rem+max(0.5rem,env(safe-area-inset-bottom)))] lg:bottom-8'
          } z-[120] flex justify-center px-4 pointer-events-none`}
        >
          <div
            role="status"
            className="max-w-[90vw] truncate rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-5 py-2.5 text-sm font-semibold shadow-xl animate-slide-up"
          >
            {toastMessage}
          </div>
        </div>
      )}

      {/* Persistent Spotify-like Music Player */}
      <MusicPlayer
        queue={musicQueue}
        currentIndex={musicIndex}
        isPlaying={musicPlaying}
        isExpanded={musicExpanded}
        shuffle={musicShuffle}
        repeat={musicRepeat}
        likedSongsSet={likedSongsSet}
        preloadApi={activeTab === 'discover'}
        eqPreset={eqPreset}
        eqGains={eqGains}
        onOpenEqualizer={handleOpenEqualizer}
        onTogglePlay={handleToggleMusicPlay}
        onSetPlaying={setMusicPlaying}
        onNext={handleMusicNext}
        onPrev={handleMusicPrev}
        onJumpToIndex={(idx) => {
          setMusicIndex(idx);
          setMusicPlaying(true);
        }}
        onRemoveFromQueue={(idx) => {
          setMusicQueue((prev) => {
            if (prev.length <= 1) return prev;
            const next = prev.filter((_, i) => i !== idx);
            if (idx < musicIndex) {
              setMusicIndex((m) => Math.max(0, m - 1));
            } else if (idx === musicIndex && idx >= next.length) {
              setMusicIndex(0);
            }
            return next;
          });
        }}
        onClearQueue={() => {
          if (!activeMusicTrack) return;
          setMusicQueue([activeMusicTrack]);
          setMusicIndex(0);
          showToast('Sıra temizlendi');
        }}
        onToggleShuffle={() => setMusicShuffle((s) => !s)}
        onCycleRepeat={() =>
          setMusicRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))
        }
        onToggleExpand={setMusicExpanded}
        onToggleLike={handleToggleLikeMusicTrack}
        onOpenPlaylistPicker={(track) => setPlaylistPickerTrack(track)}
        onReplaceTrack={(trackId, replacement) => {
          setMusicQueue((prev) =>
            prev.map((item) => (item.id === trackId ? replacement : item))
          );
          if (replacement.ytId) {
            const changedPlaylists: MusicPlaylist[] = [];
            const nextPlaylists = musicPlaylistsRef.current.map((pl) => {
              let touched = false;
              const nextTracks = pl.tracks.map((t) => {
                if (t.id === trackId) {
                  touched = true;
                  return replacement;
                }
                return t;
              });
              if (!touched) return pl;
              const updatedPl = { ...pl, tracks: nextTracks };
              changedPlaylists.push(updatedPl);
              return updatedPl;
            });
            if (changedPlaylists.length > 0) {
              setMusicPlaylists(nextPlaylists);
              writeJsonStorage('radyo_music_playlists', nextPlaylists);
              for (const pl of changedPlaylists) void syncUpsertPlaylist(pl);
            }

            const changedLiked: LikedSong[] = [];
            const nextLiked = likedSongsRef.current.map((s) => {
              if (s.stationUuid === trackId || `liked:${s.id}` === trackId) {
                const updatedSong: LikedSong = {
                  ...s,
                  ytId: replacement.ytId,
                  artwork: s.artwork || replacement.artwork,
                };
                changedLiked.push(updatedSong);
                return updatedSong;
              }
              return s;
            });
            if (changedLiked.length > 0) {
              setLikedSongs(nextLiked);
              writeJsonStorage('radyo_liked_songs', nextLiked);
              for (const s of changedLiked) void syncUpsertLikedSong(s);
            }
          }
        }}
        onClose={handleCloseMusic}
        onNotify={showToast}
      />

      <PlaylistPickerSheet
        track={playlistPickerTrack}
        playlists={musicPlaylists}
        onClose={() => setPlaylistPickerTrack(null)}
        onToggleTrackInPlaylist={handleToggleTrackInPlaylist}
        onCreatePlaylistWithTrack={handleCreatePlaylistWithTrack}
      />

      {/* Hidden Audio Element */}
      <audio key={audioElKey} ref={audioRef} crossOrigin="anonymous" preload="auto" playsInline />
      {isIos && (
        <audio
          ref={iosKeepaliveAudioRef}
          loop
          playsInline
          preload="auto"
          onLoadedMetadata={() => queueMicrotask(syncLiveMediaSessionPosition)}
          onPlay={() => queueMicrotask(syncLiveMediaSessionPosition)}
          onSeeked={() => queueMicrotask(syncLiveMediaSessionPosition)}
          aria-hidden="true"
          className="hidden"
        />
      )}
    </div>
  );
}
