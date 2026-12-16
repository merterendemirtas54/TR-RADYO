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
  _alts?: string[];
  _key?: string;
  _letter?: string;
  _custom?: boolean;
  _song?: string;
}

export type TabId = 'all' | 'tv' | 'youtube' | 'favorites' | 'recent' | 'settings';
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
