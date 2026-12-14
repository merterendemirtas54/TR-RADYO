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
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  signInWithGoogle,
  signOutUser,
} from '../firebase';
import type { AlarmConfig, CustomStationRecord, EqPreset, ThemeMode } from '../types/radio';

export interface SyncablePreferences {
  favorites: string[];
  recents: string[];
  themeMode: ThemeMode;
  eqPreset: EqPreset;
  volume: number;
  muted: boolean;
  alarm: AlarmConfig | null;
}

interface UseCloudSyncOptions {
  localPrefs: SyncablePreferences;
  localCustomStations: CustomStationRecord[];
  onApplyRemotePrefs: (prefs: SyncablePreferences) => void;
  onApplyRemoteCustomStations: (stations: CustomStationRecord[]) => void;
  onToast: (msg: string) => void;
}

export type CloudSyncState = 'signed-out' | 'connecting' | 'synced' | 'syncing' | 'error';

function sanitizeId(raw: string): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  return cleaned || `custom-${Date.now().toString(36)}`;
}

function sanitizePreferences(uid: string, prefs: SyncablePreferences) {
  const favorites = Array.from(
    new Set(prefs.favorites.map((id) => String(id || '').trim()).filter((id) => id.length > 0 && id.length <= 128))
  ).slice(0, 300);

  const recents = Array.from(
    new Set(prefs.recents.map((id) => String(id || '').trim()).filter((id) => id.length > 0 && id.length <= 128))
  ).slice(0, 20);

  const themeMode: ThemeMode =
    prefs.themeMode === 'light' || prefs.themeMode === 'dark' || prefs.themeMode === 'auto'
      ? prefs.themeMode
      : 'auto';

  const eqPreset: EqPreset =
    prefs.eqPreset === 'bass' || prefs.eqPreset === 'vocal' || prefs.eqPreset === 'night' || prefs.eqPreset === 'normal'
      ? prefs.eqPreset
      : 'normal';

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
      fired: String(prefs.alarm.fired || '').slice(0, 32),
    };
  }

  return {
    ownerId: uid,
    favorites,
    recents,
    themeMode,
    eqPreset,
    volume: Math.round(volume * 100) / 100,
    muted,
    alarm,
  };
}

function prefsSignature(p: ReturnType<typeof sanitizePreferences>): string {
  return JSON.stringify({
    favorites: p.favorites,
    recents: p.recents,
    themeMode: p.themeMode,
    eqPreset: p.eqPreset,
    volume: p.volume,
    muted: p.muted,
    alarm: p.alarm,
  });
}

function sanitizeCustomStationPayload(uid: string, rec: CustomStationRecord) {
  const url = /^https?:\/\/.+/i.test(rec.url.trim()) ? rec.url.trim().slice(0, 1000) : '';
  const logoRaw = rec.logo.trim();
  const logo = /^https?:\/\/.+/i.test(logoRaw) ? logoRaw.slice(0, 1000) : '';
  return {
    ownerId: uid,
    name: rec.name.trim().slice(0, 120) || 'Özel Radyo',
    url,
    logo,
    city: rec.city.trim().slice(0, 60),
    tags: rec.tags.trim().slice(0, 200),
  };
}

export function useCloudSync({
  localPrefs,
  localCustomStations,
  onApplyRemotePrefs,
  onApplyRemoteCustomStations,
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

  const onApplyRemotePrefsRef = useRef(onApplyRemotePrefs);
  onApplyRemotePrefsRef.current = onApplyRemotePrefs;

  const onApplyRemoteCustomRef = useRef(onApplyRemoteCustomStations);
  onApplyRemoteCustomRef.current = onApplyRemoteCustomStations;

  const prefsExistsRef = useRef(false);
  const lastSyncedSignatureRef = useRef<string>('');
  const seededCustomRef = useRef(false);

  // 1. Auth readiness listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      setProfileReady(false);
      prefsExistsRef.current = false;
      lastSyncedSignatureRef.current = '';
      seededCustomRef.current = false;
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
        const remotePrefs: SyncablePreferences = {
          favorites: Array.isArray(data.favorites) ? data.favorites.filter((x): x is string => typeof x === 'string') : [],
          recents: Array.isArray(data.recents) ? data.recents.filter((x): x is string => typeof x === 'string') : [],
          themeMode:
            data.themeMode === 'light' || data.themeMode === 'dark' || data.themeMode === 'auto'
              ? data.themeMode
              : 'auto',
          eqPreset:
            data.eqPreset === 'bass' || data.eqPreset === 'vocal' || data.eqPreset === 'night' || data.eqPreset === 'normal'
              ? data.eqPreset
              : 'normal',
          volume: typeof data.volume === 'number' ? Math.min(1, Math.max(0, data.volume)) : 1,
          muted: Boolean(data.muted),
          alarm:
            data.alarm && typeof data.alarm === 'object' && typeof data.alarm.time === 'string' && typeof data.alarm.uuid === 'string'
              ? {
                  time: data.alarm.time,
                  uuid: data.alarm.uuid,
                  fired: String(data.alarm.fired || ''),
                }
              : null,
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

        // Upload any local-only custom stations once upon initial sign-in
        if (!seededCustomRef.current) {
          seededCustomRef.current = true;
          const remoteUrls = new Set(remoteList.map((r) => r.url));
          const toUpload = localCustomRef.current.filter(
            (c) => /^https?:\/\/.+/i.test(c.url) && !remoteUrls.has(c.url)
          );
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

        if (remoteList.length > 0 || snap.docs.length === 0) {
          onApplyRemoteCustomRef.current(remoteList);
        }
      },
      (error) => {
        setSyncState('error');
        handleFirestoreError(error, OperationType.LIST, customPath);
      }
    );

    return () => {
      unsubPrefs();
      unsubCustom();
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
            recents: latest.recents,
            themeMode: latest.themeMode,
            eqPreset: latest.eqPreset,
            volume: latest.volume,
            muted: latest.muted,
            alarm: latest.alarm,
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
  };
}
