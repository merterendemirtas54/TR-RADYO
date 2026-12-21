import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Heart,
  ListEnd,
  ListMusic,
  ListPlus,
  Loader2,
  Music2,
  Pause,
  Play,
  Plus,
  Search,
  Shuffle,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ChartSong,
  LikedSong,
  MusicPlaylist,
  MusicTrack,
} from '../types/radio';
import {
  getCachedChartTrack,
  getMusicSearchKey,
  prefetchChartTracks,
  resolveFullTrackForChartSong,
  searchMusicTracks,
  warmChartSong,
} from '../utils/music';


type DiscoverSubTab = 'music' | 'archive';
type MusicMoodId =
  | 'top25'
  | 'tr-pop'
  | 'tr-rap'
  | 'arabesk'
  | 'slow'
  | 'rock'
  | '90lar'
  | 'global'
  | 'playlists';

const MOOD_TABS: { id: MusicMoodId; label: string; query?: string }[] = [
  { id: 'top25', label: 'Top 25 TR' },
  { id: 'tr-pop', label: 'Türkçe Pop', query: 'netd müzik türkçe pop yeni' },
  { id: 'tr-rap', label: 'Türkçe Rap', query: 'türkçe rap resmi video klip' },
  { id: 'arabesk', label: 'Arabesk', query: 'arabesk resmi video klip' },
  { id: 'slow', label: 'Slow', query: 'türkçe slow şarkı resmi klip' },
  { id: 'rock', label: 'Rock', query: 'türkçe rock resmi klip' },
  { id: '90lar', label: "90'lar", query: '90lar türkçe pop resmi klip' },
  { id: 'global', label: 'Yabancı Hit', query: 'vevo pop official music video' },
  { id: 'playlists', label: 'Listelerim' },
];

const CHARTS_CACHE_TTL_MS = 5 * 60 * 1000;
let cachedCharts: ChartSong[] | null = null;
let cachedChartsAt = 0;
const cachedGenreTracks: Record<string, MusicTrack[]> = {};
let lastDiscoverSubTab: DiscoverSubTab = 'music';
let lastDiscoverMood: MusicMoodId = 'top25';

interface DiscoverViewProps {
  activeMusicTrack: MusicTrack | null;
  isMusicPlaying: boolean;
  onPlayQueue: (tracks: MusicTrack[], startIndex: number, shuffle?: boolean) => void;
  onToggleMusicPlay: () => void;
  onEnqueueTrack: (track: MusicTrack) => void;
  onOpenPlaylistPicker: (track: MusicTrack) => void;
  playlists: MusicPlaylist[];
  onCreatePlaylist: (name: string) => void;
  onDeletePlaylist: (playlistId: string) => void;
  onRemoveTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  likedSongs: LikedSong[];
  likedSongsSet: Set<string>;
  onToggleLikeChartSong: (song: ChartSong) => void;
  onToggleLikeMusicTrack: (track: MusicTrack) => void;
  onPlayLikedSongs: (startIndex?: number, shuffle?: boolean) => void;
  likedSongsCount: number;
  onOpenLikedSongs: () => void;
}

export const DiscoverView: React.FC<DiscoverViewProps> = ({
  activeMusicTrack,
  isMusicPlaying,
  onPlayQueue,
  onToggleMusicPlay,
  onEnqueueTrack,
  onOpenPlaylistPicker,
  playlists,
  onCreatePlaylist,
  onDeletePlaylist,
  onRemoveTrackFromPlaylist,
  likedSongs,
  likedSongsSet,
  onToggleLikeChartSong,
  onToggleLikeMusicTrack,
  onPlayLikedSongs,
  likedSongsCount,
  onOpenLikedSongs,
}) => {
  const [subTab, setSubTab] = useState<DiscoverSubTab>(() => lastDiscoverSubTab);
  const [mood, setMood] = useState<MusicMoodId>(() => lastDiscoverMood);
  const [searchInput, setSearchInput] = useState('');
  const [activeSearchQuery, setActiveSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);

  const [charts, setCharts] = useState<ChartSong[]>(() => cachedCharts ?? []);
  const [chartsLoading, setChartsLoading] = useState<boolean>(() => !cachedCharts);
  const [chartsError, setChartsError] = useState<string | null>(null);

  const [trackResults, setTrackResults] = useState<MusicTrack[]>(() => {
    const q = MOOD_TABS.find((m) => m.id === lastDiscoverMood)?.query;
    if (!q) return [];
    return cachedGenreTracks[q.toLocaleLowerCase('tr-TR')] ?? [];
  });
  const [tracksLoading, setTracksLoading] = useState(false);
  const [tracksError, setTracksError] = useState<string | null>(null);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);

  const genreCacheRef = useRef<Record<string, MusicTrack[]>>(cachedGenreTracks);

  useEffect(() => {
    lastDiscoverSubTab = subTab;
  }, [subTab]);

  useEffect(() => {
    lastDiscoverMood = mood;
  }, [mood]);

  // Load Türkiye Top 25 (with module-level cache to avoid skeleton flashes on tab switch)
  useEffect(() => {
    const isFresh = cachedCharts !== null && Date.now() - cachedChartsAt < CHARTS_CACHE_TTL_MS;
    if (isFresh) return;

    let cancelled = false;
    let prefetchTimer: number | null = null;
    if (!cachedCharts) {
      setChartsLoading(true);
      setChartsError(null);
    }
    fetch('/api/charts/tr')
      .then((res) => {
        if (!res.ok) throw new Error('charts-failed');
        return res.json();
      })
      .then((data: { songs?: ChartSong[] }) => {
        if (!cancelled) {
          const list = Array.isArray(data.songs) ? data.songs : [];
          cachedCharts = list;
          cachedChartsAt = Date.now();
          setCharts(list);
          setChartsError(null);
          setChartsLoading(false);
          if (list.length > 0) {
            prefetchTimer = window.setTimeout(() => {
              if (!cancelled) prefetchChartTracks(list, 5, () => cancelled);
            }, 900);
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          if (!cachedCharts) {
            setCharts([]);
            setChartsError('Türkiye Top 25 listesi yüklenemedi.');
          }
          setChartsLoading(false);
        }
      });
    return () => {
      cancelled = true;
      if (prefetchTimer !== null) window.clearTimeout(prefetchTimer);
    };
  }, []);

  // Autocomplete suggestions for search bar
  useEffect(() => {
    const q = searchInput.trim();
    if (q.length < 2 || !suggestOpen) {
      setSuggestions([]);
      return;
    }
    const timer = window.setTimeout(() => {
      fetch(`/api/youtube/suggest?q=${encodeURIComponent(q)}`)
        .then((res) => (res.ok ? res.json() : { suggestions: [] }))
        .then((json: { suggestions?: string[] }) => {
          setSuggestions(Array.isArray(json.suggestions) ? json.suggestions.slice(0, 6) : []);
        })
        .catch(() => setSuggestions([]));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchInput, suggestOpen]);

  // Fetch genre or search tracks
  useEffect(() => {
    if (subTab !== 'music') return;
    if (!activeSearchQuery && (mood === 'top25' || mood === 'playlists')) return;

    const query = activeSearchQuery
      ? activeSearchQuery
      : MOOD_TABS.find((m) => m.id === mood)?.query || '';
    if (!query) return;

    const cacheKey = query.toLocaleLowerCase('tr-TR');
    if (genreCacheRef.current[cacheKey]) {
      setTrackResults(genreCacheRef.current[cacheKey]);
      setTracksError(null);
      setTracksLoading(false);
      return;
    }

    let cancelled = false;
    setTracksLoading(true);
    setTracksError(null);
    searchMusicTracks(query)
      .then((list) => {
        if (!cancelled) {
          genreCacheRef.current[cacheKey] = list;
          setTrackResults(list);
          if (list.length === 0) setTracksError('Aramaya uygun şarkı bulunamadı.');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTrackResults([]);
          setTracksError('Şarkılar yüklenemedi. Tekrar dene.');
        }
      })
      .finally(() => {
        if (!cancelled) setTracksLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [subTab, mood, activeSearchQuery]);

  const activePlaylist = useMemo(
    () => (selectedPlaylistId ? playlists.find((p) => p.id === selectedPlaylistId) || null : null),
    [playlists, selectedPlaylistId]
  );

  const submitSearch = (raw: string) => {
    const clean = raw.trim();
    setSuggestOpen(false);
    setSuggestions([]);
    setSelectedPlaylistId(null);
    setSearchInput(clean);
    setActiveSearchQuery(clean);
  };

  const clearSearch = () => {
    setSearchInput('');
    setActiveSearchQuery('');
    setSuggestions([]);
    setSuggestOpen(false);
  };

  const isChartSongActive = (song: ChartSong) =>
    Boolean(activeMusicTrack && activeMusicTrack.id === `chart:${song.id}`);

  const isTrackActive = (track: MusicTrack) =>
    Boolean(
      activeMusicTrack &&
        (activeMusicTrack.id === track.id ||
          (activeMusicTrack.ytId && track.ytId && activeMusicTrack.ytId === track.ytId))
    );

  const handlePlayChartSong = (song: ChartSong, idx: number, shuffle = false) => {
    if (isChartSongActive(song) && !shuffle) {
      onToggleMusicPlay();
      return;
    }
    const cached = getCachedChartTrack(song);
    const activeItem: MusicTrack = cached || {
      id: `chart:${song.id}`,
      title: song.title,
      artist: song.artist,
      artwork: song.artwork,
      source: 'youtube',
      previewUrl: song.previewUrl,
    };
    const baseQueue: MusicTrack[] = charts.map((c, i) => {
      if (i === idx) return activeItem;
      return (
        getCachedChartTrack(c) || {
          id: `chart:${c.id}`,
          title: c.title,
          artist: c.artist,
          artwork: c.artwork,
          source: 'youtube',
          previewUrl: c.previewUrl,
        }
      );
    });
    // Open player instantaneously (<16ms) to preserve mobile tap gesture and eliminate delay!
    onPlayQueue(baseQueue, idx, shuffle);
  };

  const handleResolveChartAction = async (
    song: ChartSong,
    action: 'queue' | 'playlist'
  ) => {
    setResolvingId(song.id);
    try {
      const resolved = await resolveFullTrackForChartSong(song);
      if (action === 'queue') onEnqueueTrack(resolved);
      else onOpenPlaylistPicker(resolved);
    } finally {
      setResolvingId(null);
    }
  };

  const handlePlayAllTop25 = (shuffle: boolean) => {
    if (charts.length === 0) return;
    const startIdx = shuffle ? Math.floor(Math.random() * charts.length) : 0;
    handlePlayChartSong(charts[startIdx], startIdx, shuffle);
  };

  const handleCreatePlaylistSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newPlaylistName.trim();
    if (!clean) return;
    onCreatePlaylist(clean);
    setNewPlaylistName('');
  };

  const currentMoodTitle = activeSearchQuery
    ? `"${activeSearchQuery}" sonuçları`
    : MOOD_TABS.find((m) => m.id === mood)?.label || 'Müzik';

  return (
    <div className="max-w-6xl mx-auto space-y-4">
      {/* Header + Sub-tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">Müzik</h2>
          <p className="text-xs sm:text-sm text-stone-500 dark:text-stone-400">
            Şarkı ara, çalma listeleri oluştur ve arşivine eriş
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-stone-200/75 dark:bg-white/[0.06] border border-stone-200/60 dark:border-white/[0.06] sm:w-auto">
          {(
            [
              { id: 'music', label: 'Müzik' },
              { id: 'archive', label: 'Arşivim' },
            ] as { id: DiscoverSubTab; label: string }[]
          ).map((t) => {
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`min-h-[38px] px-4 rounded-xl text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-rose-600 text-white shadow-xs'
                    : 'text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-white'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Sub-view 1: Müzik Hub */}
      {subTab === 'music' && (
        <div className="space-y-4">
          {/* Music Search Bar */}
          <div className="relative">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitSearch(searchInput);
              }}
              className="relative"
            >
              <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                name="music-search"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="search"
                value={searchInput}
                onFocus={() => setSuggestOpen(true)}
                onBlur={() => window.setTimeout(() => setSuggestOpen(false), 160)}
                onChange={(e) => {
                  setSearchInput(e.target.value);
                  setSuggestOpen(true);
                  if (!e.target.value.trim()) setActiveSearchQuery('');
                }}
                placeholder="Şarkı, sanatçı veya albüm ara…"
                aria-label="Müzik ara"
                className="w-full min-h-[46px] pl-10 pr-24 rounded-2xl border border-stone-200/85 dark:border-white/[0.09] bg-white dark:bg-[#10131b] text-base md:text-sm shadow-xs outline-none focus:border-rose-500 transition-colors"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={clearSearch}
                  aria-label="Aramayı temizle"
                  className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-full text-stone-400 hover:text-stone-700 dark:hover:text-white absolute right-14 top-1/2 -translate-y-1/2 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <button
                type="submit"
                className="min-h-[34px] px-3.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer transition-colors"
              >
                Ara
              </button>
            </form>

            {suggestOpen && suggestions.length > 0 && (
              <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 rounded-2xl border border-stone-200/90 dark:border-white/10 bg-white dark:bg-[#111520] shadow-xl overflow-hidden divide-y divide-stone-100 dark:divide-white/[0.06]">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      submitSearch(s);
                    }}
                    className="w-full px-4 py-2.5 flex items-center gap-2.5 text-left text-sm hover:bg-stone-50 dark:hover:bg-white/[0.05] cursor-pointer"
                  >
                    <Search className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                    <span className="truncate">{s}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Mood / Genre Chips */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
            {MOOD_TABS.map((m) => {
              const active = !activeSearchQuery && mood === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    if (m.id === 'playlists') {
                      setActiveSearchQuery('');
                      setSelectedPlaylistId(null);
                      setSubTab('archive');
                      return;
                    }
                    setActiveSearchQuery('');
                    setSelectedPlaylistId(null);
                    setMood(m.id);
                  }}
                  className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                    active
                      ? 'bg-rose-600 border-rose-600 text-white shadow-sm shadow-rose-600/20'
                      : 'bg-white dark:bg-[#10131b] border-stone-200/85 dark:border-white/[0.08] text-stone-700 dark:text-stone-300 hover:border-stone-300 dark:hover:border-white/20'
                  }`}
                >
                  {m.id === 'playlists' ? `${m.label} (${playlists.length})` : m.label}
                </button>
              );
            })}
          </div>

          {/* Quick Liked Songs Banner on Top 25 */}
          {!activeSearchQuery && mood === 'top25' && likedSongs.length > 0 && (
            <div className="flex items-center justify-between gap-3 rounded-2xl p-3.5 border border-rose-500/20 bg-gradient-to-r from-rose-500/[0.08] via-white to-white dark:from-rose-500/[0.12] dark:via-[#10131b] dark:to-[#10131b] shadow-xs">
              <button
                type="button"
                onClick={() => onPlayLikedSongs(0, false)}
                className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
              >
                <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-rose-500 to-rose-700 text-white flex items-center justify-center shrink-0 shadow-sm shadow-rose-600/25">
                  <Heart className="w-5 h-5 fill-current" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-extrabold truncate">Beğenilen Şarkılar</div>
                  <div className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                    {likedSongs.length} şarkı · Tek dokunuşla çal
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => onPlayLikedSongs(0, true)}
                className="min-h-[38px] px-3.5 rounded-xl bg-stone-100 dark:bg-white/[0.08] text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 hover:bg-stone-200 dark:hover:bg-white/14 transition-colors"
              >
                <Shuffle className="w-3.5 h-3.5" />
                <span>Karışık</span>
              </button>
            </div>
          )}

          {/* Mode A: Türkiye Top 25 (plays full official track!) */}
          {!activeSearchQuery && mood === 'top25' ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-extrabold text-stone-800 dark:text-stone-100">
                  Türkiye Top 25
                </h3>
                {charts.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handlePlayAllTop25(false)}
                      className="min-h-[36px] px-3.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Tümünü Çal</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlePlayAllTop25(true)}
                      className="min-h-[36px] px-3.5 rounded-xl bg-stone-200/80 dark:bg-white/[0.08] hover:bg-stone-300/75 dark:hover:bg-white/[0.14] text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Shuffle className="w-3.5 h-3.5" />
                      <span>Karışık</span>
                    </button>
                  </div>
                )}
              </div>

              {chartsLoading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                  {Array.from({ length: 9 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="h-[74px] rounded-2xl bg-stone-200/75 dark:bg-white/[0.05] animate-pulse"
                    />
                  ))}
                </div>
              ) : chartsError ? (
                <div className="rounded-2xl border border-stone-200/85 dark:border-white/[0.08] bg-white dark:bg-[#10131b] p-8 text-center">
                  <p className="font-semibold text-stone-800 dark:text-stone-200">{chartsError}</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                  {charts.map((song, idx) => {
                    const liked = likedSongsSet.has(getMusicSearchKey(song.artist, song.title));
                    const active = isChartSongActive(song);
                    const resolving = resolvingId === song.id;

                    return (
                      <div
                        key={song.id}
                        onPointerEnter={() => warmChartSong(song)}
                        className={`press-card rounded-2xl p-2.5 border flex items-center gap-2.5 shadow-xs ${
                          active
                            ? 'bg-rose-500/[0.08] dark:bg-rose-500/[0.12] border-rose-500/45'
                            : 'bg-white dark:bg-[#10131b] border-stone-200/85 dark:border-white/[0.08] hover:border-stone-300 dark:hover:border-white/20'
                        }`}
                      >
                        <span
                          className={`w-6 text-xs text-center font-mono-num shrink-0 ${
                            song.rank <= 3
                              ? 'font-extrabold text-rose-600 dark:text-rose-400'
                              : 'font-bold text-stone-400 dark:text-stone-500'
                          }`}
                        >
                          {song.rank}
                        </span>

                        <button
                          type="button"
                          onClick={() => void handlePlayChartSong(song, idx, false)}
                          aria-label={`${song.title} dinle`}
                          className="relative w-12 h-12 rounded-xl overflow-hidden shrink-0 ring-1 ring-black/[0.08] dark:ring-white/15 cursor-pointer group"
                        >
                          {song.artwork ? (
                            <img
                              src={song.artwork}
                              alt={song.title}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover transition-transform group-hover:scale-105 duration-200"
                            />
                          ) : (
                            <div className="w-full h-full bg-rose-600/15 text-rose-600 flex items-center justify-center">
                              <Music2 className="w-5 h-5" />
                            </div>
                          )}
                          <span
                            className={`absolute inset-0 bg-black/40 flex items-center justify-center text-white transition-opacity ${
                              active || resolving ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                            }`}
                          >
                            {resolving ? (
                              <Loader2 className="w-5 h-5 animate-spin" />
                            ) : active && isMusicPlaying ? (
                              <Pause className="w-5 h-5 fill-current" />
                            ) : (
                              <Play className="w-5 h-5 fill-current ml-0.5" />
                            )}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handlePlayChartSong(song, idx, false)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`text-[14px] font-bold tracking-tight truncate ${
                                active ? 'text-rose-600 dark:text-rose-400' : ''
                              }`}
                            >
                              {song.title}
                            </span>
                            {active && isMusicPlaying && (
                              <span className="flex items-end gap-0.5 h-3 shrink-0" aria-hidden="true">
                                <span className="eq-bar w-0.5 h-2 rounded-full bg-rose-600 dark:bg-rose-400" />
                                <span
                                  className="eq-bar w-0.5 h-3 rounded-full bg-rose-600 dark:bg-rose-400"
                                  style={{ animationDelay: '-0.3s' }}
                                />
                                <span
                                  className="eq-bar w-0.5 h-2 rounded-full bg-rose-600 dark:bg-rose-400"
                                  style={{ animationDelay: '-0.6s' }}
                                />
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-stone-500 dark:text-stone-400 truncate mt-0.5">
                            {song.artist}
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleResolveChartAction(song, 'queue')}
                          aria-label="Sıraya ekle"
                          title="Sıraya ekle"
                          className="min-w-[34px] min-h-[38px] rounded-lg flex items-center justify-center text-stone-400 hover:text-stone-800 dark:hover:text-white cursor-pointer shrink-0 transition-colors"
                        >
                          <ListEnd className="w-4 h-4" />
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleResolveChartAction(song, 'playlist')}
                          aria-label="Listeye ekle"
                          title="Listeye ekle"
                          className="min-w-[34px] min-h-[38px] rounded-lg flex items-center justify-center text-stone-400 hover:text-stone-800 dark:hover:text-white cursor-pointer shrink-0 transition-colors"
                        >
                          <ListPlus className="w-4 h-4" />
                        </button>

                        <button
                          type="button"
                          onClick={() => onToggleLikeChartSong(song)}
                          aria-label={liked ? 'Beğenilenlerden çıkar' : 'Şarkıyı beğen'}
                          className={`min-w-[34px] min-h-[38px] rounded-lg flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
                            liked
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-stone-400 hover:text-stone-700 dark:hover:text-stone-200'
                          }`}
                        >
                          <Heart className={`w-4 h-4 ${liked ? 'fill-current' : ''}`} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* Mode C: Search or Genre Full-Track Results */
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-extrabold text-stone-700 dark:text-stone-200 truncate">
                  {currentMoodTitle}
                </h3>
                {trackResults.length > 0 && !tracksLoading && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onPlayQueue(trackResults, 0, false)}
                      className="min-h-[34px] px-3 rounded-xl bg-rose-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Tümünü Çal</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onPlayQueue(trackResults, 0, true)}
                      className="min-h-[34px] px-3 rounded-xl bg-stone-200/80 dark:bg-white/[0.08] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Shuffle className="w-3.5 h-3.5" />
                      <span>Karışık</span>
                    </button>
                  </div>
                )}
              </div>

              {tracksLoading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                  {Array.from({ length: 9 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="h-[74px] rounded-2xl bg-stone-200/75 dark:bg-white/[0.05] animate-pulse"
                    />
                  ))}
                </div>
              ) : tracksError ? (
                <div className="rounded-2xl border border-stone-200/90 dark:border-white/[0.08] bg-white dark:bg-[#10131b] p-8 text-center">
                  <p className="font-semibold text-stone-800 dark:text-stone-200">{tracksError}</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                  {trackResults.map((track, idx) => (
                    <TrackCard
                      key={track.id}
                      track={track}
                      active={isTrackActive(track)}
                      playing={isMusicPlaying}
                      liked={likedSongsSet.has(getMusicSearchKey(track.artist, track.title))}
                      onPlay={() =>
                        isTrackActive(track)
                          ? onToggleMusicPlay()
                          : onPlayQueue(trackResults, idx, false)
                      }
                      onEnqueue={() => onEnqueueTrack(track)}
                      onToggleLike={() => onToggleLikeMusicTrack(track)}
                      onAddToPlaylist={() => onOpenPlaylistPicker(track)}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Sub-view 2: Arşivim (Listelerim, Beğenilen Şarkılar) */}
      {subTab === 'archive' && (
        activePlaylist ? (
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl p-4 border bg-white dark:bg-[#10131b] border-stone-200/90 dark:border-white/[0.08]">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setSelectedPlaylistId(null)}
                  aria-label="Listelere dön"
                  className="min-w-[38px] min-h-[38px] rounded-xl bg-stone-100 dark:bg-white/[0.08] flex items-center justify-center cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div className="min-w-0">
                  <h3 className="text-base font-extrabold truncate">{activePlaylist.name}</h3>
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    {activePlaylist.tracks.length} şarkı
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {activePlaylist.tracks.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => onPlayQueue(activePlaylist.tracks, 0, false)}
                      className="min-h-[38px] px-4 rounded-xl bg-rose-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Tümünü Çal</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onPlayQueue(activePlaylist.tracks, 0, true)}
                      className="min-h-[38px] px-3.5 rounded-xl bg-stone-100 dark:bg-white/[0.08] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Shuffle className="w-3.5 h-3.5" />
                      <span>Karışık</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onDeletePlaylist(activePlaylist.id);
                    setSelectedPlaylistId(null);
                  }}
                  aria-label="Listeyi sil"
                  className="min-w-[38px] min-h-[38px] rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 flex items-center justify-center cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {activePlaylist.tracks.length === 0 ? (
              <div className="rounded-2xl border border-stone-200/90 dark:border-white/[0.08] bg-white dark:bg-[#10131b] p-8 text-center">
                <p className="text-sm font-semibold">Bu liste henüz boş</p>
                <p className="text-xs text-stone-500 dark:text-stone-400 mt-1">
                  Herhangi bir şarkıdaki liste ekleme simgesine dokunarak buraya ekleyebilirsin.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {activePlaylist.tracks.map((track, idx) => (
                  <TrackCard
                    key={`${track.id}-${idx}`}
                    track={track}
                    active={isTrackActive(track)}
                    playing={isMusicPlaying}
                    liked={likedSongsSet.has(getMusicSearchKey(track.artist, track.title))}
                    onPlay={() =>
                      isTrackActive(track)
                        ? onToggleMusicPlay()
                        : onPlayQueue(activePlaylist.tracks, idx, false)
                    }
                    onEnqueue={() => onEnqueueTrack(track)}
                    onToggleLike={() => onToggleLikeMusicTrack(track)}
                    onAddToPlaylist={() => onOpenPlaylistPicker(track)}
                    onRemove={() => onRemoveTrackFromPlaylist(activePlaylist.id, track.id)}
                  />
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-5">
            {/* Beğenilen Şarkılar */}
            <div className="max-w-md">
              <button
                type="button"
                onClick={onOpenLikedSongs}
                className="w-full flex items-center gap-3.5 rounded-2xl p-4 border bg-white dark:bg-[#10131b] border-stone-200/90 dark:border-white/[0.08] hover:border-rose-500/40 text-left cursor-pointer transition-colors"
              >
                <div className="w-11 h-11 rounded-xl bg-rose-600/12 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                  <Heart className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold">Beğenilen Şarkılar</div>
                  <div className="text-xs text-stone-500 dark:text-stone-400 truncate mt-0.5">
                    Radyo veya müzikten beğendiğin şarkılar
                  </div>
                </div>
                <div className="flex items-center gap-1 text-xs font-bold text-stone-500 dark:text-stone-400 tabular-nums shrink-0">
                  <span>{likedSongsCount} şarkı</span>
                  <ChevronRight className="w-4 h-4" />
                </div>
              </button>
            </div>

            {/* Çalma Listelerim */}
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <h3 className="text-sm font-extrabold text-stone-700 dark:text-stone-200">
                  Listelerim ({playlists.length})
                </h3>
                <form
                  onSubmit={handleCreatePlaylistSubmit}
                  className="flex items-center gap-2 sm:w-80"
                >
                  <input
                    type="text"
                    value={newPlaylistName}
                    onChange={(e) => setNewPlaylistName(e.target.value)}
                    placeholder="Yeni liste adı…"
                    maxLength={40}
                    className="flex-1 min-h-[40px] px-3.5 rounded-xl border border-stone-200/90 dark:border-white/[0.09] bg-white dark:bg-[#10131b] text-sm outline-none focus:border-rose-500"
                  />
                  <button
                    type="submit"
                    disabled={!newPlaylistName.trim()}
                    className="min-h-[40px] px-3.5 rounded-xl bg-rose-600 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Oluştur</span>
                  </button>
                </form>
              </div>

              {playlists.length === 0 ? (
                <div className="rounded-2xl border border-stone-200/90 dark:border-white/[0.08] bg-white dark:bg-[#10131b] p-8 text-center">
                  <div className="w-11 h-11 rounded-2xl bg-rose-600/12 text-rose-600 dark:text-rose-400 mx-auto mb-2.5 flex items-center justify-center">
                    <ListMusic className="w-5 h-5" />
                  </div>
                  <p className="text-sm font-bold">Henüz çalma listen yok</p>
                  <p className="text-xs text-stone-500 dark:text-stone-400 mt-1">
                    Yukarıdan yeni bir liste oluşturabilir veya herhangi bir şarkıdaki ekle simgesini kullanabilirsin.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {playlists.map((pl) => {
                    const cover = pl.tracks.find((t) => t.artwork)?.artwork;
                    return (
                      <button
                        key={pl.id}
                        type="button"
                        onClick={() => setSelectedPlaylistId(pl.id)}
                        className="flex items-center gap-3 rounded-2xl p-3.5 border bg-white dark:bg-[#10131b] border-stone-200/90 dark:border-white/[0.08] hover:border-rose-500/40 text-left cursor-pointer transition-colors"
                      >
                        {cover ? (
                          <img
                            src={cover}
                            alt={pl.name}
                            referrerPolicy="no-referrer"
                            className="w-12 h-12 rounded-xl object-cover shrink-0"
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-xl bg-rose-600/12 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                            <ListMusic className="w-5 h-5" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-extrabold truncate">{pl.name}</div>
                          <div className="text-xs text-stone-500 dark:text-stone-400">
                            {pl.tracks.length} şarkı
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-stone-400 shrink-0" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )
      )}
    </div>
  );
};

interface TrackCardProps {
  track: MusicTrack;
  active: boolean;
  playing: boolean;
  liked: boolean;
  onPlay: () => void;
  onEnqueue: () => void;
  onToggleLike: () => void;
  onAddToPlaylist: () => void;
  onRemove?: () => void;
}

const TrackCard: React.FC<TrackCardProps> = ({
  track,
  active,
  playing,
  liked,
  onPlay,
  onEnqueue,
  onToggleLike,
  onAddToPlaylist,
  onRemove,
}) => (
  <div
    className={`press-card rounded-2xl p-2.5 border flex items-center gap-2.5 shadow-xs ${
      active
        ? 'bg-rose-500/[0.08] dark:bg-rose-500/[0.12] border-rose-500/45'
        : 'bg-white dark:bg-[#10131b] border-stone-200/85 dark:border-white/[0.08] hover:border-stone-300 dark:hover:border-white/20'
    }`}
  >
    <button
      type="button"
      onClick={onPlay}
      aria-label={`${track.title} dinle`}
      className="relative w-12 h-12 rounded-xl overflow-hidden shrink-0 ring-1 ring-black/[0.08] dark:ring-white/15 cursor-pointer group"
    >
      {track.artwork ? (
        <img
          src={track.artwork}
          alt={track.title}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover transition-transform group-hover:scale-105 duration-200"
        />
      ) : (
        <div className="w-full h-full bg-rose-600/15 text-rose-600 flex items-center justify-center">
          <Music2 className="w-5 h-5" />
        </div>
      )}
      <span
        className={`absolute inset-0 bg-black/40 flex items-center justify-center text-white transition-opacity ${
          active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
        }`}
      >
        {active && playing ? (
          <Pause className="w-5 h-5 fill-current" />
        ) : (
          <Play className="w-5 h-5 fill-current ml-0.5" />
        )}
      </span>
    </button>

    <button type="button" onClick={onPlay} className="min-w-0 flex-1 text-left cursor-pointer">
      <div className="flex items-center gap-1.5 min-w-0">
        <span
          className={`text-[14px] font-bold tracking-tight truncate ${
            active ? 'text-rose-600 dark:text-rose-400' : ''
          }`}
        >
          {track.title}
        </span>
        {active && playing && (
          <span className="flex items-end gap-0.5 h-3 shrink-0" aria-hidden="true">
            <span className="eq-bar w-0.5 h-2 rounded-full bg-rose-600 dark:bg-rose-400" />
            <span
              className="eq-bar w-0.5 h-3 rounded-full bg-rose-600 dark:bg-rose-400"
              style={{ animationDelay: '-0.3s' }}
            />
            <span
              className="eq-bar w-0.5 h-2 rounded-full bg-rose-600 dark:bg-rose-400"
              style={{ animationDelay: '-0.6s' }}
            />
          </span>
        )}
      </div>
      <div className="text-xs text-stone-500 dark:text-stone-400 truncate mt-0.5 tabular-nums">
        {[track.artist, track.duration].filter(Boolean).join(' · ')}
      </div>
    </button>

    <button
      type="button"
      onClick={onEnqueue}
      aria-label="Sıraya ekle"
      title="Sıraya ekle"
      className="min-w-[34px] min-h-[38px] rounded-lg flex items-center justify-center text-stone-400 hover:text-stone-800 dark:hover:text-white cursor-pointer shrink-0 transition-colors"
    >
      <ListEnd className="w-4 h-4" />
    </button>

    <button
      type="button"
      onClick={onAddToPlaylist}
      aria-label="Listeye ekle"
      title="Listeye ekle"
      className="min-w-[34px] min-h-[38px] rounded-lg flex items-center justify-center text-stone-400 hover:text-stone-800 dark:hover:text-white cursor-pointer shrink-0 transition-colors"
    >
      <ListPlus className="w-4 h-4" />
    </button>

    {onRemove ? (
      <button
        type="button"
        onClick={onRemove}
        aria-label="Listeden çıkar"
        className="min-w-[34px] min-h-[38px] rounded-lg flex items-center justify-center text-stone-400 hover:text-rose-600 cursor-pointer shrink-0 transition-colors"
      >
        <Trash2 className="w-4 h-4" />
      </button>
    ) : (
      <button
        type="button"
        onClick={onToggleLike}
        aria-label={liked ? 'Beğenilenlerden çıkar' : 'Şarkıyı beğen'}
        className={`min-w-[34px] min-h-[38px] rounded-lg flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
          liked
            ? 'text-rose-600 dark:text-rose-400'
            : 'text-stone-400 hover:text-stone-700 dark:hover:text-stone-200'
        }`}
      >
        <Heart className={`w-4 h-4 ${liked ? 'fill-current' : ''}`} />
      </button>
    )}
  </div>
);
