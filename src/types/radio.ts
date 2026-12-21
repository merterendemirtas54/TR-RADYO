export interface RadioStation {
  stationuuid: string;
  name: string;
  url_resolved: string;
  favicon: string;
  homepage: string;
  tags: string;
  bitrate: number;
  codec: string;
  state: string;
  clickcount: number;
  votes: number;
  healthy?: boolean;
  _alts?: string[];
  _key?: string;
  _letter?: string;
  _custom?: boolean;
  _song?: string;
}

export type TabId = 'all' | 'tv' | 'youtube' | 'discover' | 'more' | 'favorites' | 'recent' | 'settings';
export type SortMode = 'az' | 'pop' | 'q';
export type ThemeMode = 'auto' | 'schedule' | 'light' | 'dark';
export type AccentColor = 'rose' | 'blue' | 'emerald' | 'amber' | 'violet';
export type EqPresetId = 'normal' | 'pop' | 'rock' | 'classic' | 'jazz' | 'bass' | 'vocal' | 'custom';

export interface ThemeSchedule {
  darkStart: string;
  darkEnd: string;
}

export interface FavoriteFolder {
  id: string;
  name: string;
  itemKeys: string[];
}

export interface YouTubeVideo {
  id: string;
  title: string;
  channel: string;
  channelId?: string;
  channelAvatar?: string;
  thumbnail: string;
  duration?: string;
  views?: string;
  published?: string;
  isLive?: boolean;
  isShort?: boolean;
  officialArtist?: boolean;
  verified?: boolean;
}

export interface YouTubeVideoDetails extends YouTubeVideo {
  subscribers?: string;
  description?: string;
  embeddable: boolean;
}

export interface YouTubeChannelItem {
  id: string;
  title: string;
  handle?: string;
  avatar: string;
  subscribers?: string;
  description?: string;
  verified?: boolean;
  url?: string;
}

export type YouTubeChannelTab = 'videos' | 'streams' | 'shorts';
export type YouTubeDurationFilter = 'all' | 'short' | 'medium' | 'long';
export type YouTubeDateFilter = 'all' | 'today' | 'week' | 'month';

export interface YouTubeChannelDetails extends YouTubeChannelItem {
  banner?: string;
  videoCount?: string;
}

export interface RawTvChannel {
  id: string;
  name: string;
  url: string;
  logo: string;
  group: string;
  quality: string;
  geoBlocked?: boolean;
  not247?: boolean;
  alts?: string[];
}

export interface TvChannel {
  id: string;
  name: string;
  url: string;
  logo: string;
  category: string;
  categoryLabel: string;
  quality: string;
  geoBlocked?: boolean;
  not247?: boolean;
  alts?: string[];
}

export interface TvEpgNow {
  slug: string;
  channelKey: string;
  currentTitle: string;
  currentTime: string;
  progress: number;
  nextTitle: string;
  nextInfo: string;
}

export interface TvScheduleItem {
  time: string;
  title: string;
  category?: string;
  isLive?: boolean;
}

export interface TvReminder {
  id: string;
  channelId: string;
  channelName: string;
  programTitle: string;
  startTime: string;
  triggeredDate?: string;
}

export interface AlarmConfig {
  time: string;
  uuid: string;
  kind?: 'radio' | 'tv';
  label?: string;
  fadeIn?: boolean;
  repeat?: 'once' | 'daily';
  fired: string;
}

export interface StationStat {
  n: string;
  s: number;
}

export interface ListeningStats {
  total: number;
  st: Record<string, StationStat>;
  days: Record<string, number>;
}

export interface CustomStationRecord {
  id: string;
  name: string;
  url: string;
  logo: string;
  city: string;
  tags: string;
}

export interface SongHistoryEntry {
  id: string;
  song: string;
  stationName: string;
  stationUuid: string;
  timestamp: number;
}

export interface LikedSong {
  id: string;
  song: string;
  stationName: string;
  stationUuid: string;
  artwork?: string;
  ytId?: string;
  previewUrl?: string;
  timestamp: number;
}

export interface RadioRecording {
  id: string;
  stationName: string;
  stationUuid: string;
  songTitle?: string;
  createdAt: number;
  durationSec: number;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
}

export interface ChartSong {
  id: string;
  rank: number;
  title: string;
  artist: string;
  album?: string;
  genre?: string;
  artwork: string;
  previewUrl?: string;
}

export interface MusicTrack {
  id: string;
  title: string;
  artist: string;
  artwork: string;
  duration?: string;
  views?: string;
  source: 'youtube' | 'preview';
  ytId?: string;
  previewUrl?: string;
}

export interface MusicPlaylist {
  id: string;
  name: string;
  tracks: MusicTrack[];
  createdAt: number;
}

