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

export type TabId = 'all' | 'favorites' | 'recent' | 'settings';
export type SortMode = 'az' | 'pop' | 'q';
export type ThemeMode = 'auto' | 'light' | 'dark';

export interface AlarmConfig {
  time: string;
  uuid: string;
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

export type EqPreset = 'normal' | 'bass' | 'vocal' | 'night';

export interface SongHistoryEntry {
  id: string;
  song: string;
  stationName: string;
  stationUuid: string;
  timestamp: number;
}
