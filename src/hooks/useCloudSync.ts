import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  signInWithGoogle,
  signOutUser,
} from '../firebase';
import type {
  AccentColor,
  AlarmConfig,
  CustomStationRecord,
  EqPresetId,
  FavoriteFolder,
  LikedSong,
  MusicPlaylist,
  MusicTrack,
  ThemeMode,
  ThemeSchedule,
  TvReminder,
} from '../types/radio';

export interface SyncablePreferences {
  favorites: string[];
  favoriteFolders: FavoriteFolder[];
  recents: string[];
  themeMode: ThemeMode;
  themeSchedule: ThemeSchedule;
  accentColor: AccentColor;
  eqPreset: EqPresetId;
  volume: number;
  muted: boolean;
  alarm: AlarmConfig | null;
  dataSaverMode: boolean;
  tvReminders: TvReminder[];
}

interface UseCloudSyncOptions {
  localPrefs: SyncablePreferences;
  localCustomStations: CustomStationRecord[];
  localPlaylists: MusicPlaylist[];
  localLikedSongs: LikedSong[];
  onApplyRemotePrefs: (prefs: SyncablePreferences) => void;
  onApplyRemoteCustomStations: (stations: CustomStationRecord[]) => void;
  onApplyRemotePlaylists: (playlists: MusicPlaylist[]) => void;
  onApplyRemoteLikedSongs: (songs: LikedSong[]) => void;
  onToast: (msg: string) => void;
}

export type CloudSyncState = 'signed-out' | 'connecting' | 'synced' | 'syncing' | 'error';

function sanitizeId(raw: string): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  return cleaned || `custom-${Date.now().toString(36)}`;
}

const VALID_THEMES = new Set<ThemeMode>(['auto', 'schedule', 'light', 'dark']);
const VALID_ACCENTS = new Set<AccentColor>(['rose', 'blue', 'emerald', 'amber', 'violet']);
const VALID_EQ = new Set<EqPresetId>(['normal', 'pop', 'rock', 'classic', 'jazz', 'bass', 'vocal', 'custom']);

function sanitizePreferences(uid: string, prefs: SyncablePreferences) {
  const favorites = Array.from(
    new Set(prefs.favorites.map((id) => String(id || '').trim()).filter((id) => id.length > 0 && id.length <= 128))
  ).slice(0, 300);

  const favoriteFolders: FavoriteFolder[] = (Array.isArray(prefs.favoriteFolders) ? prefs.favoriteFolders : [])
    .filter((f) => f && typeof f.id === 'string' && typeof f.name === 'string')
    .map((f) => ({
      id: f.id.trim().slice(0, 64) || `f-${Date.now().toString(36)}`,
      name: f.name.trim().slice(0, 60) || 'Liste',
      itemKeys: Array.from(
        new Set((Array.isArray(f.itemKeys) ? f.itemKeys : []).map((k) => String(k || '').trim()).filter((k) => k.length > 0 && k.length <= 128))
      ).slice(0, 300),
    }))
    .slice(0, 30);

  const recents = Array.from(
    new Set(prefs.recents.map((id) => String(id || '').trim()).filter((id) => id.length > 0 && id.length <= 128))
  ).slice(0, 20);

  const themeMode: ThemeMode = VALID_THEMES.has(prefs.themeMode) ? prefs.themeMode : 'auto';
  const accentColor: AccentColor = VALID_ACCENTS.has(prefs.accentColor) ? prefs.accentColor : 'rose';
  const eqPreset: EqPresetId = VALID_EQ.has(prefs.eqPreset) ? prefs.eqPreset : 'normal';

  const darkStart =
    prefs.themeSchedule && /^[0-9]{2}:[0-9]{2}$/.test(prefs.themeSchedule.darkStart)
      ? prefs.themeSchedule.darkStart
      : '19:00';
  const darkEnd =
    prefs.themeSchedule && /^[0-9]{2}:[0-9]{2}$/.test(prefs.themeSchedule.darkEnd)
      ? prefs.themeSchedule.darkEnd
      : '07:00';
  const themeSchedule: ThemeSchedule = { darkStart, darkEnd };

  const volume = Math.min(1, Math.max(0, Number.isFinite(prefs.volume) ? Number(prefs.volume) : 1));
  const muted = Boolean(prefs.muted);

  let alarm: AlarmConfig | null = null;
  if (
    prefs.alarm &&
    typeof prefs.alarm.time === 'string' &&
    /^[0-9]{2}:[0-9]{2}$/.test(prefs.alarm.time) &&
    typeof prefs.alarm.uuid === 'string' &&
    prefs.alarm.uuid.length >= 1 &&
    prefs.alarm.uuid.length <= 128
  ) {
    alarm = {
      time: prefs.alarm.time,
      uuid: prefs.alarm.uuid,
      kind: prefs.alarm.kind === 'tv' ? 'tv' : 'radio',
      label: String(prefs.alarm.label || '').slice(0, 120),
      fadeIn: prefs.alarm.fadeIn !== false,
      repeat: prefs.alarm.repeat === 'once' ? 'once' : 'daily',
      fired: String(prefs.alarm.fired || '').slice(0, 32),
    };
  }

  const dataSaverMode = Boolean(prefs.dataSaverMode);

  const tvReminders: TvReminder[] = (Array.isArray(prefs.tvReminders) ? prefs.tvReminders : [])
    .filter(
      (r) =>
        r &&
        typeof r.id === 'string' &&
        r.id.trim().length >= 1 &&
        typeof r.channelId === 'string' &&
        r.channelId.trim().length >= 1 &&
        typeof r.startTime === 'string' &&
        /^[0-9]{2}:[0-9]{2}$/.test(r.startTime)
    )
    .map((r) => {
      const cleaned: TvReminder = {
        id: r.id.trim().slice(0, 200),
        channelId: r.channelId.trim().slice(0, 128),
        channelName: String(r.channelName || '').trim().slice(0, 120),
        programTitle: String(r.programTitle || '').trim().slice(0, 200),
        startTime: r.startTime,
      };
      if (typeof r.triggeredDate === 'string' && r.triggeredDate.trim()) {
        cleaned.triggeredDate = r.triggeredDate.trim().slice(0, 64);
      }
      return cleaned;
    })
    .slice(0, 30);

  return {
    ownerId: uid,
    favorites,
    favoriteFolders,
    recents,
    themeMode,
    themeSchedule,
    accentColor,
    eqPreset,
    volume: Math.round(volume * 100) / 100,
    muted,
    alarm,
    dataSaverMode,
    tvReminders,
  };
}

function prefsSignature(p: ReturnType<typeof sanitizePreferences>): string {
  return JSON.stringify({
    favorites: p.favorites,
    favoriteFolders: p.favoriteFolders,
    recents: p.recents,
    themeMode: p.themeMode,
    themeSchedule: p.themeSchedule,
    accentColor: p.accentColor,
    eqPreset: p.eqPreset,
    volume: p.volume,
    muted: p.muted,
    alarm: p.alarm,
    dataSaverMode: p.dataSaverMode,
    tvReminders: p.tvReminders,
  });
}

function sanitizeHttpUrl(raw: unknown, maxLen = 1000): string {
  const s = String(raw || '').trim();
  return /^https?:\/\/.+/i.test(s) ? s.slice(0, maxLen) : '';
}

function sanitizeCustomStationPayload(uid: string, rec: CustomStationRecord) {
  const url = sanitizeHttpUrl(rec.url, 1000);
  const logo = sanitizeHttpUrl(rec.logo, 1000);
  return {
    ownerId: uid,
    name: rec.name.trim().slice(0, 120) || 'Özel Radyo',
    url,
    logo,
    city: rec.city.trim().slice(0, 60),
    tags: rec.tags.trim().slice(0, 200),
  };
}

function sanitizeMusicTrack(t: MusicTrack): MusicTrack | null {
  if (!t || typeof t.id !== 'string' || !t.id.trim()) return null;
  const title = String(t.title || '').trim().slice(0, 200);
  if (!title) return null;
  const out: MusicTrack = {
    id: t.id.trim().slice(0, 160),
    title,
    artist: String(t.artist || '').trim().slice(0, 160),
    artwork: sanitizeHttpUrl(t.artwork, 1000),
    source: t.source === 'preview' ? 'preview' : 'youtube',
  };
  if (typeof t.ytId === 'string' && t.ytId.trim()) {
    out.ytId = t.ytId.trim().slice(0, 32);
  }
  if (typeof t.duration === 'string' && t.duration.trim()) {
    out.duration = t.duration.trim().slice(0, 32);
  }
  if (typeof t.views === 'string' && t.views.trim()) {
    out.views = t.views.trim().slice(0, 64);
  }
  const previewUrl = sanitizeHttpUrl(t.previewUrl, 1000);
  if (previewUrl) {
    out.previewUrl = previewUrl;
  }
  return out;
}

function sanitizePlaylistPayload(uid: string, pl: MusicPlaylist) {
  const tracks = (Array.isArray(pl.tracks) ? pl.tracks : [])
    .map(sanitizeMusicTrack)
    .filter((x): x is MusicTrack => x !== null)
    .slice(0, 200);
  return {
    ownerId: uid,
    name: String(pl.name || '').trim().slice(0, 60) || 'Liste',
    tracks,
  };
}

function sanitizeLikedSongPayload(uid: string, s: LikedSong) {
  const song = String(s.song || '').trim().slice(0, 200);
  if (!song) return null;
  return {
    ownerId: uid,
    song,
    stationName: String(s.stationName || '').trim().slice(0, 120),
    stationUuid: String(s.stationUuid || '').trim().slice(0, 128),
    artwork: sanitizeHttpUrl(s.artwork, 1000),
    ytId: typeof s.ytId === 'string' ? s.ytId.trim().slice(0, 32) : '',
    previewUrl: sanitizeHttpUrl(s.previewUrl, 1000),
    timestamp: Number.isFinite(s.timestamp) && s.timestamp >= 0 ? Math.floor(s.timestamp) : Date.now(),
  };
}

function parseRemoteTrack(raw: unknown): MusicTrack | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.id !== 'string' || typeof v.title !== 'string') return null;
  const track: MusicTrack = {
    id: v.id,
    title: v.title,
    artist: typeof v.artist === 'string' ? v.artist : '',
    artwork: typeof v.artwork === 'string' ? v.artwork : '',
    source: v.source === 'preview' ? 'preview' : 'youtube',
  };
  if (typeof v.ytId === 'string' && v.ytId) track.ytId = v.ytId;
  if (typeof v.duration === 'string' && v.duration) track.duration = v.duration;
  if (typeof v.views === 'string' && v.views) track.views = v.views;
  if (typeof v.previewUrl === 'string' && v.previewUrl) track.previewUrl = v.previewUrl;
  return track;
}

export function useCloudSync({
  localPrefs,
  localCustomStations,
  localPlaylists,
  localLikedSongs,
  onApplyRemotePrefs,
  onApplyRemoteCustomStations,
  onApplyRemotePlaylists,
  onApplyRemoteLikedSongs,
  onToast,
}: UseCloudSyncOptions) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profileReady, setProfileReady] = useState(false);
  const [syncState, setSyncState] = useState<CloudSyncState>('signed-out');
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  const localPrefsRef = useRef(localPrefs);
  localPrefsRef.current = localPrefs;

  const localCustomRef = useRef(localCustomStations);
  localCustomRef.current = localCustomStations;

  const localPlaylistsRef = useRef(localPlaylists);
  localPlaylistsRef.current = localPlaylists;

  const localLikedRef = useRef(localLikedSongs);
  localLikedRef.current = localLikedSongs;

  const onApplyRemotePrefsRef = useRef(onApplyRemotePrefs);
  onApplyRemotePrefsRef.current = onApplyRemotePrefs;

  const onApplyRemoteCustomRef = useRef(onApplyRemoteCustomStations);
  onApplyRemoteCustomRef.current = onApplyRemoteCustomStations;

  const onApplyRemotePlaylistsRef = useRef(onApplyRemotePlaylists);
  onApplyRemotePlaylistsRef.current = onApplyRemotePlaylists;

  const onApplyRemoteLikedRef = useRef(onApplyRemoteLikedSongs);
  onApplyRemoteLikedRef.current = onApplyRemoteLikedSongs;

  const prefsExistsRef = useRef(false);
  const lastSyncedSignatureRef = useRef<string>('');
  const seededCustomRef = useRef(false);
  const seededPlaylistsRef = useRef(false);
  const seededLikedRef = useRef(false);
  const remotePlaylistIdsRef = useRef<Set<string>>(new Set());
  const remoteLikedIdsRef = useRef<Set<string>>(new Set());

  // 1. Auth readiness listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      setProfileReady(false);
      prefsExistsRef.current = false;
      lastSyncedSignatureRef.current = '';
      seededCustomRef.current = false;
      seededPlaylistsRef.current = false;
      seededLikedRef.current = false;
      remotePlaylistIdsRef.current.clear();
      remoteLikedIdsRef.current.clear();
      setSyncState(nextUser ? 'connecting' : 'signed-out');
    });
    return unsubscribe;
  }, []);

  // 2. Ensure parent /users/{uid} Master Gate document exists
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) return;
    let cancelled = false;
    const uid = user.uid;
    const userDocPath = `users/${uid}`;

    async function ensureUserProfile() {
      try {
        const ref = doc(db, 'users', uid);
        const snap = await getDoc(ref);
        if (!snap.exists()) {
          await setDoc(ref, {
            ownerId: uid,
            email: (user?.email || '').slice(0, 254),
            displayName: (user?.displayName || '').slice(0, 120),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          const data = snap.data();
          const nextEmail = (user?.email || '').slice(0, 254);
          const nextDisplay = (user?.displayName || '').slice(0, 120);
          if (data.email !== nextEmail || data.displayName !== nextDisplay) {
            await updateDoc(ref, {
              email: nextEmail,
              displayName: nextDisplay,
              updatedAt: serverTimestamp(),
            });
          }
        }
        if (!cancelled) {
          setProfileReady(true);
        }
      } catch (err) {
        if (!cancelled) setSyncState('error');
        handleFirestoreError(err, OperationType.WRITE, userDocPath);
      }
    }

    void ensureUserProfile();
    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  // 3. Live listeners for preferences and custom stations (after parent profile is ready)
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || !profileReady) return;
    const uid = user.uid;
    const prefsPath = `users/${uid}/sync/preferences`;
    const customPath = `users/${uid}/customStations`;

    const unsubPrefs = onSnapshot(
      doc(db, 'users', uid, 'sync', 'preferences'),
      (snap) => {
        if (!snap.exists()) {
          prefsExistsRef.current = false;
          const initialPayload = sanitizePreferences(uid, localPrefsRef.current);
          const sig = prefsSignature(initialPayload);
          lastSyncedSignatureRef.current = sig;
          setSyncState('syncing');
          setDoc(doc(db, 'users', uid, 'sync', 'preferences'), {
            ...initialPayload,
            updatedAt: serverTimestamp(),
          })
            .then(() => {
              prefsExistsRef.current = true;
              setSyncState('synced');
              setLastSyncedAt(Date.now());
            })
            .catch((err) => {
              setSyncState('error');
              handleFirestoreError(err, OperationType.CREATE, prefsPath);
            });
          return;
        }

        prefsExistsRef.current = true;
        if (snap.metadata.hasPendingWrites) return;

        const data = snap.data();
        const remoteFolders: FavoriteFolder[] = Array.isArray(data.favoriteFolders)
          ? data.favoriteFolders
              .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object' && typeof (f as Record<string, unknown>).id === 'string' && typeof (f as Record<string, unknown>).name === 'string'))
              .map((f) => ({
                id: String(f.id),
                name: String(f.name),
                itemKeys: Array.isArray(f.itemKeys) ? f.itemKeys.filter((k): k is string => typeof k === 'string') : [],
              }))
          : [];
        const rawSchedule = data.themeSchedule as Record<string, unknown> | undefined;
        const remoteSchedule: ThemeSchedule = {
          darkStart:
            rawSchedule && typeof rawSchedule.darkStart === 'string' && /^[0-9]{2}:[0-9]{2}$/.test(rawSchedule.darkStart)
              ? rawSchedule.darkStart
              : '19:00',
          darkEnd:
            rawSchedule && typeof rawSchedule.darkEnd === 'string' && /^[0-9]{2}:[0-9]{2}$/.test(rawSchedule.darkEnd)
              ? rawSchedule.darkEnd
              : '07:00',
        };
        const remoteAccent: AccentColor = VALID_ACCENTS.has(data.accentColor as AccentColor)
          ? (data.accentColor as AccentColor)
          : 'rose';
        const remoteEq: EqPresetId = VALID_EQ.has(data.eqPreset as EqPresetId)
          ? (data.eqPreset as EqPresetId)
          : 'normal';

        const remotePrefs: SyncablePreferences = {
          favorites: Array.isArray(data.favorites) ? data.favorites.filter((x): x is string => typeof x === 'string') : [],
          favoriteFolders: remoteFolders,
          recents: Array.isArray(data.recents) ? data.recents.filter((x): x is string => typeof x === 'string') : [],
          themeMode: VALID_THEMES.has(data.themeMode as ThemeMode) ? (data.themeMode as ThemeMode) : 'auto',
          themeSchedule: remoteSchedule,
          accentColor: remoteAccent,
          eqPreset: remoteEq,
          volume: typeof data.volume === 'number' ? Math.min(1, Math.max(0, data.volume)) : 1,
          muted: Boolean(data.muted),
          alarm:
            data.alarm && typeof data.alarm === 'object' && typeof data.alarm.time === 'string' && typeof data.alarm.uuid === 'string'
              ? {
                  time: data.alarm.time,
                  uuid: data.alarm.uuid,
                  kind: data.alarm.kind === 'tv' ? 'tv' : 'radio',
                  label: typeof data.alarm.label === 'string' ? data.alarm.label : '',
                  fadeIn: data.alarm.fadeIn !== false,
                  repeat: data.alarm.repeat === 'once' ? 'once' : 'daily',
                  fired: String(data.alarm.fired || ''),
                }
              : null,
          dataSaverMode: Boolean(data.dataSaverMode),
          tvReminders: Array.isArray(data.tvReminders)
            ? data.tvReminders
                .filter(
                  (r): r is Record<string, unknown> =>
                    Boolean(
                      r &&
                        typeof r === 'object' &&
                        typeof (r as Record<string, unknown>).id === 'string' &&
                        typeof (r as Record<string, unknown>).channelId === 'string' &&
                        typeof (r as Record<string, unknown>).startTime === 'string'
                    )
                )
                .map((r) => ({
                  id: String(r.id),
                  channelId: String(r.channelId),
                  channelName: String(r.channelName || ''),
                  programTitle: String(r.programTitle || ''),
                  startTime: String(r.startTime),
                  ...(typeof r.triggeredDate === 'string' && r.triggeredDate
                    ? { triggeredDate: r.triggeredDate }
                    : {}),
                }))
                .slice(0, 30)
            : localPrefsRef.current.tvReminders,
        };

        const sig = prefsSignature(sanitizePreferences(uid, remotePrefs));
        if (sig !== lastSyncedSignatureRef.current) {
          lastSyncedSignatureRef.current = sig;
          onApplyRemotePrefsRef.current(remotePrefs);
        }
        setSyncState('synced');
        setLastSyncedAt(Date.now());
      },
      (error) => {
        setSyncState('error');
        handleFirestoreError(error, OperationType.GET, prefsPath);
      }
    );

    const customQuery = query(
      collection(db, 'users', uid, 'customStations'),
      where('ownerId', '==', uid),
      limit(100)
    );

    const unsubCustom = onSnapshot(
      customQuery,
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        const remoteList: CustomStationRecord[] = snap.docs.map((d) => {
          const v = d.data();
          return {
            id: d.id,
            name: String(v.name || ''),
            url: String(v.url || ''),
            logo: String(v.logo || ''),
            city: String(v.city || ''),
            tags: String(v.tags || ''),
          };
        });

        let uploadedCount = 0;
        // Upload any local-only custom stations once upon initial sign-in
        if (!seededCustomRef.current) {
          seededCustomRef.current = true;
          const remoteUrls = new Set(remoteList.map((r) => r.url));
          const toUpload = localCustomRef.current.filter(
            (c) => /^https?:\/\/.+/i.test(c.url) && !remoteUrls.has(c.url)
          );
          uploadedCount = toUpload.length;
          for (const localRec of toUpload) {
            const safeId = sanitizeId(localRec.id);
            const payload = sanitizeCustomStationPayload(uid, localRec);
            if (!payload.url) continue;
            void setDoc(doc(db, 'users', uid, 'customStations', safeId), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }).catch((err) => handleFirestoreError(err, OperationType.CREATE, `${customPath}/${safeId}`));
          }
        }

        if (remoteList.length > 0 || uploadedCount === 0) {
          onApplyRemoteCustomRef.current(remoteList);
        }
      },
      (error) => {
        setSyncState('error');
        handleFirestoreError(error, OperationType.LIST, customPath);
      }
    );

    const playlistsPath = `users/${uid}/musicPlaylists`;
    const playlistsQuery = query(
      collection(db, 'users', uid, 'musicPlaylists'),
      where('ownerId', '==', uid),
      limit(50)
    );

    const unsubPlaylists = onSnapshot(
      playlistsQuery,
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        const nextIds = new Set<string>();
        const remoteList: MusicPlaylist[] = snap.docs
          .map((d) => {
            nextIds.add(d.id);
            const v = d.data();
            const rawCreated = v.createdAt as { toMillis?: () => number } | number | undefined;
            const createdAt =
              typeof rawCreated === 'number'
                ? rawCreated
                : typeof rawCreated?.toMillis === 'function'
                  ? rawCreated.toMillis()
                  : Date.now();
            const tracks = (Array.isArray(v.tracks) ? v.tracks : [])
              .map(parseRemoteTrack)
              .filter((x): x is MusicTrack => x !== null);
            return {
              id: d.id,
              name: String(v.name || 'Liste'),
              tracks,
              createdAt,
            };
          })
          .sort((a, b) => b.createdAt - a.createdAt);

        remotePlaylistIdsRef.current = nextIds;

        let uploadedCount = 0;
        if (!seededPlaylistsRef.current) {
          seededPlaylistsRef.current = true;
          const remoteIdSet = new Set(remoteList.map((r) => r.id));
          const remoteNameSet = new Set(remoteList.map((r) => r.name.toLocaleLowerCase('tr-TR')));
          const toUpload = localPlaylistsRef.current
            .filter(
              (pl) =>
                pl &&
                pl.name.trim() &&
                !remoteIdSet.has(sanitizeId(pl.id)) &&
                !remoteNameSet.has(pl.name.trim().toLocaleLowerCase('tr-TR'))
            )
            .slice(0, 30);
          uploadedCount = toUpload.length;
          for (const pl of toUpload) {
            const safeId = sanitizeId(pl.id);
            const payload = sanitizePlaylistPayload(uid, pl);
            remotePlaylistIdsRef.current.add(safeId);
            void setDoc(doc(db, 'users', uid, 'musicPlaylists', safeId), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }).catch((err) => {
              remotePlaylistIdsRef.current.delete(safeId);
              handleFirestoreError(err, OperationType.CREATE, `${playlistsPath}/${safeId}`);
            });
          }
        }

        if (remoteList.length > 0 || uploadedCount === 0) {
          onApplyRemotePlaylistsRef.current(remoteList);
        }
      },
      (error) => {
        setSyncState('error');
        handleFirestoreError(error, OperationType.LIST, playlistsPath);
      }
    );

    const likedPath = `users/${uid}/likedSongs`;
    const likedQuery = query(
      collection(db, 'users', uid, 'likedSongs'),
      where('ownerId', '==', uid),
      limit(200)
    );

    const unsubLiked = onSnapshot(
      likedQuery,
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        const nextIds = new Set<string>();
        const remoteList: LikedSong[] = snap.docs
          .map((d) => {
            nextIds.add(d.id);
            const v = d.data();
            const item: LikedSong = {
              id: d.id,
              song: String(v.song || ''),
              stationName: String(v.stationName || ''),
              stationUuid: String(v.stationUuid || ''),
              timestamp: typeof v.timestamp === 'number' ? v.timestamp : Date.now(),
            };
            if (typeof v.artwork === 'string' && v.artwork) item.artwork = v.artwork;
            if (typeof v.ytId === 'string' && v.ytId) item.ytId = v.ytId;
            if (typeof v.previewUrl === 'string' && v.previewUrl) item.previewUrl = v.previewUrl;
            return item;
          })
          .filter((item) => Boolean(item.song))
          .sort((a, b) => b.timestamp - a.timestamp);

        remoteLikedIdsRef.current = nextIds;

        let uploadedCount = 0;
        if (!seededLikedRef.current) {
          seededLikedRef.current = true;
          const remoteSongKeys = new Set(remoteList.map((r) => r.song.toLocaleLowerCase('tr-TR')));
          const seenLocal = new Set<string>();
          const toUpload = localLikedRef.current
            .filter((s) => {
              const key = (s.song || '').trim().toLocaleLowerCase('tr-TR');
              if (!key || remoteSongKeys.has(key) || seenLocal.has(key)) return false;
              seenLocal.add(key);
              return true;
            })
            .slice(0, 150);
          uploadedCount = toUpload.length;
          for (const s of toUpload) {
            const safeId = sanitizeId(s.id);
            const payload = sanitizeLikedSongPayload(uid, s);
            if (!payload) continue;
            remoteLikedIdsRef.current.add(safeId);
            void setDoc(doc(db, 'users', uid, 'likedSongs', safeId), {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }).catch((err) => {
              remoteLikedIdsRef.current.delete(safeId);
              handleFirestoreError(err, OperationType.CREATE, `${likedPath}/${safeId}`);
            });
          }
        }

        if (remoteList.length > 0 || uploadedCount === 0) {
          onApplyRemoteLikedRef.current(remoteList);
        }
      },
      (error) => {
        setSyncState('error');
        handleFirestoreError(error, OperationType.LIST, likedPath);
      }
    );

    return () => {
      unsubPrefs();
      unsubCustom();
      unsubPlaylists();
      unsubLiked();
    };
  }, [authReady, user, profileReady]);

  // 4. Debounced write when local preferences change (never fires on no-ops)
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || !profileReady) return;
    const uid = user.uid;
    const sanitized = sanitizePreferences(uid, localPrefs);
    const sig = prefsSignature(sanitized);
    if (sig === lastSyncedSignatureRef.current) return;

    const timer = window.setTimeout(async () => {
      const latest = sanitizePreferences(uid, localPrefsRef.current);
      const latestSig = prefsSignature(latest);
      if (latestSig === lastSyncedSignatureRef.current) return;

      const prefsPath = `users/${uid}/sync/preferences`;
      setSyncState('syncing');
      try {
        const ref = doc(db, 'users', uid, 'sync', 'preferences');
        if (prefsExistsRef.current) {
          await updateDoc(ref, {
            favorites: latest.favorites,
            favoriteFolders: latest.favoriteFolders,
            recents: latest.recents,
            themeMode: latest.themeMode,
            themeSchedule: latest.themeSchedule,
            accentColor: latest.accentColor,
            eqPreset: latest.eqPreset,
            volume: latest.volume,
            muted: latest.muted,
            alarm: latest.alarm,
            dataSaverMode: latest.dataSaverMode,
            tvReminders: latest.tvReminders,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(ref, {
            ...latest,
            updatedAt: serverTimestamp(),
          });
          prefsExistsRef.current = true;
        }
        lastSyncedSignatureRef.current = latestSig;
        setSyncState('synced');
        setLastSyncedAt(Date.now());
      } catch (err) {
        setSyncState('error');
        handleFirestoreError(err, OperationType.WRITE, prefsPath);
      }
    }, 1200);

    return () => window.clearTimeout(timer);
  }, [authReady, user, profileReady, localPrefs]);

  const syncAddCustomStation = useCallback(
    async (rec: CustomStationRecord) => {
      if (!authReady || !user || !user.emailVerified || !profileReady) return;
      const uid = user.uid;
      const safeId = sanitizeId(rec.id);
      const payload = sanitizeCustomStationPayload(uid, rec);
      if (!payload.url) return;
      const path = `users/${uid}/customStations/${safeId}`;
      try {
        await setDoc(doc(db, 'users', uid, 'customStations', safeId), {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [authReady, user, profileReady]
  );

  const syncDeleteCustomStation = useCallback(
    async (stationId: string) => {
      if (!authReady || !user || !user.emailVerified || !profileReady) return;
      const uid = user.uid;
      const safeId = sanitizeId(stationId);
      const path = `users/${uid}/customStations/${safeId}`;
      try {
        await deleteDoc(doc(db, 'users', uid, 'customStations', safeId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [authReady, user, profileReady]
  );

  const syncUpsertPlaylist = useCallback(
    async (pl: MusicPlaylist) => {
      if (!authReady || !user || !user.emailVerified || !profileReady) return;
      const uid = user.uid;
      const safeId = sanitizeId(pl.id);
      const payload = sanitizePlaylistPayload(uid, pl);
      const path = `users/${uid}/musicPlaylists/${safeId}`;
      const ref = doc(db, 'users', uid, 'musicPlaylists', safeId);
      try {
        if (remotePlaylistIdsRef.current.has(safeId)) {
          await updateDoc(ref, {
            name: payload.name,
            tracks: payload.tracks,
            updatedAt: serverTimestamp(),
          });
        } else {
          remotePlaylistIdsRef.current.add(safeId);
          await setDoc(ref, {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (code === 'not-found') {
          try {
            remotePlaylistIdsRef.current.add(safeId);
            await setDoc(ref, {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            return;
          } catch (retryErr) {
            remotePlaylistIdsRef.current.delete(safeId);
            handleFirestoreError(retryErr, OperationType.CREATE, path);
          }
        }
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    },
    [authReady, user, profileReady]
  );

  const syncDeletePlaylist = useCallback(
    async (playlistId: string) => {
      if (!authReady || !user || !user.emailVerified || !profileReady) return;
      const uid = user.uid;
      const safeId = sanitizeId(playlistId);
      remotePlaylistIdsRef.current.delete(safeId);
      const path = `users/${uid}/musicPlaylists/${safeId}`;
      try {
        await deleteDoc(doc(db, 'users', uid, 'musicPlaylists', safeId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [authReady, user, profileReady]
  );

  const syncUpsertLikedSong = useCallback(
    async (song: LikedSong) => {
      if (!authReady || !user || !user.emailVerified || !profileReady) return;
      const uid = user.uid;
      const safeId = sanitizeId(song.id);
      const payload = sanitizeLikedSongPayload(uid, song);
      if (!payload) return;
      const path = `users/${uid}/likedSongs/${safeId}`;
      const ref = doc(db, 'users', uid, 'likedSongs', safeId);
      try {
        if (remoteLikedIdsRef.current.has(safeId)) {
          await updateDoc(ref, {
            song: payload.song,
            stationName: payload.stationName,
            stationUuid: payload.stationUuid,
            artwork: payload.artwork,
            ytId: payload.ytId,
            previewUrl: payload.previewUrl,
            timestamp: payload.timestamp,
            updatedAt: serverTimestamp(),
          });
        } else {
          remoteLikedIdsRef.current.add(safeId);
          await setDoc(ref, {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (code === 'not-found') {
          try {
            remoteLikedIdsRef.current.add(safeId);
            await setDoc(ref, {
              ...payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            return;
          } catch (retryErr) {
            remoteLikedIdsRef.current.delete(safeId);
            handleFirestoreError(retryErr, OperationType.CREATE, path);
          }
        }
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    },
    [authReady, user, profileReady]
  );

  const syncDeleteLikedSong = useCallback(
    async (songId: string) => {
      if (!authReady || !user || !user.emailVerified || !profileReady) return;
      const uid = user.uid;
      const safeId = sanitizeId(songId);
      remoteLikedIdsRef.current.delete(safeId);
      const path = `users/${uid}/likedSongs/${safeId}`;
      try {
        await deleteDoc(doc(db, 'users', uid, 'likedSongs', safeId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [authReady, user, profileReady]
  );

  const syncClearLikedSongs = useCallback(
    async (songIds: string[]) => {
      if (!authReady || !user || !user.emailVerified || !profileReady) return;
      if (songIds.length === 0) return;
      const uid = user.uid;
      const uniqueIds = Array.from(new Set(songIds.map(sanitizeId)));
      try {
        for (let i = 0; i < uniqueIds.length; i += 400) {
          const batch = writeBatch(db);
          for (const id of uniqueIds.slice(i, i + 400)) {
            remoteLikedIdsRef.current.delete(id);
            batch.delete(doc(db, 'users', uid, 'likedSongs', id));
          }
          await batch.commit();
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `users/${uid}/likedSongs`);
      }
    },
    [authReady, user, profileReady]
  );

  const handleSignIn = useCallback(async () => {
    try {
      setSyncState('connecting');
      const signedInUser = await signInWithGoogle();
      onToast(`Hoş geldin, ${signedInUser.displayName || signedInUser.email || 'Kullanıcı'}`);
    } catch (err) {
      setSyncState('signed-out');
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user') return;
      onToast('Google ile giriş yapılamadı');
    }
  }, [onToast]);

  const handleSignOut = useCallback(async () => {
    try {
      await signOutUser();
      onToast('Hesaptan çıkış yapıldı');
    } catch {
      onToast('Çıkış yapılırken hata oluştu');
    }
  }, [onToast]);

  return {
    authReady,
    user,
    syncState,
    lastSyncedAt,
    handleSignIn,
    handleSignOut,
    syncAddCustomStation,
    syncDeleteCustomStation,
    syncUpsertPlaylist,
    syncDeletePlaylist,
    syncUpsertLikedSong,
    syncDeleteLikedSong,
    syncClearLikedSongs,
  };
}
