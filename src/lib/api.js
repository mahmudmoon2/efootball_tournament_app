// Data + auth layer. Uses Firebase (Firestore + Auth) when configured,
// otherwise a local demo mode backed by localStorage.
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { onAuthStateChanged, signInAnonymously, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { auth, db, firebaseEnabled } from './firebase.js';
import { podium, uid as newId } from './engine.js';
import { resizeDataUrl } from './image.js';

export const isDemo = !firebaseEnabled;

// Plain usernames are mapped to this email domain, so admins can log in with "moon" instead of an email.
export const USERNAME_DOMAIN = 'efootball.local';
const toEmail = (u) => (u.includes('@') ? u : `${u}@${USERNAME_DOMAIN}`).toLowerCase();
const displayName = (email) => (email || '').replace(`@${USERNAME_DOMAIN}`, '');

// Errors carry a translation key (see i18n.js); message stays English for logs.
export class ApiError extends Error {
  constructor(key, code, message) {
    super(message || key);
    this.key = key;
    this.code = code;
  }
}

function friendly(e) {
  if (e instanceof ApiError) return e;
  console.error('[firebase]', e);
  const code = e?.code || '';
  if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found') || code.includes('invalid-email'))
    return new ApiError('err.auth', 'AUTH');
  if (code.includes('operation-not-allowed')) return new ApiError('err.authDisabled', 'AUTH');
  if (code.includes('too-many-requests')) return new ApiError('err.tooMany', 'AUTH');
  if (code.includes('permission-denied')) return new ApiError('err.perm', 'PERM');
  if (code.includes('unavailable') || code.includes('network')) return new ApiError('err.net', 'NET');
  if (e?.key) return e;
  const err = new ApiError('err.generic', code, e?.message);
  if (e?.message) err.key = null; // show the raw message when we have one
  return err;
}

function summary(t) {
  const nameOf = (id) => (id ? t.players.find((p) => p.id === id)?.name || null : null);
  const pod = podium(t);
  return {
    id: t.id,
    name: t.name,
    status: t.status,
    format: t.format || null,
    players: t.players.length,
    champion: nameOf(pod?.championId),
    championId: pod?.championId || null,
    runnerUp: nameOf(pod?.runnerUpId),
    runnerUpId: pod?.runnerUpId || null,
    third: nameOf(pod?.thirdId),
    thirdId: pod?.thirdId || null,
    // player accounts of the podium, so the home page can show their account photos
    profileIds: Object.fromEntries([pod?.championId, pod?.runnerUpId, pod?.thirdId].filter(Boolean).map((pid) => [pid, t.players.find((p) => p.id === pid)?.profileId || null])),
    updatedAt: t.updatedAt,
    version: t.version,
  };
}

// Player accounts are matched by name, ignoring case and extra spaces
export const profileKey = (name) => (name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();

// ---------------- Firebase ----------------
const tournamentsCol = () => collection(db, 'tournaments');

const firebaseApi = {
  subscribeList(cb, onErr) {
    const q = query(tournamentsCol(), orderBy('updatedAt', 'desc'));
    return onSnapshot(
      q,
      (snap) => cb(snap.docs.map((d) => summary(JSON.parse(d.data().data)))),
      (e) => onErr?.(friendly(e))
    );
  },

  subscribeTournament(id, cb, onErr) {
    return onSnapshot(
      doc(db, 'tournaments', id),
      (snap) => {
        // A missing doc in the local cache does not mean it is missing on the server; wait for the server answer
        if (!snap.exists() && snap.metadata.fromCache) return;
        cb(snap.exists() ? JSON.parse(snap.data().data) : null);
      },
      (e) => onErr?.(friendly(e))
    );
  },

  async get(id) {
    const snap = await getDoc(doc(db, 'tournaments', id));
    if (!snap.exists()) throw new ApiError('err.notFound', 'NOT_FOUND');
    return JSON.parse(snap.data().data);
  },

  async save(t) {
    try {
      return await runTransaction(db, async (tx) => {
        const ref = doc(db, 'tournaments', t.id);
        const snap = await tx.get(ref);
        if (snap.exists() && snap.data().version !== t.version) throw new ApiError('err.conflict', 'CONFLICT');
        const saved = { ...t, version: (t.version || 0) + 1, updatedAt: new Date().toISOString() };
        const { id, ...meta } = summary(saved);
        tx.set(ref, { ...meta, data: JSON.stringify(saved) });
        return { version: saved.version, updatedAt: saved.updatedAt };
      });
    } catch (e) {
      throw friendly(e);
    }
  },

  async remove(id) {
    try {
      const photos = await getDocs(query(collection(db, 'photos'), where('tournamentId', '==', id)));
      const batch = writeBatch(db);
      photos.forEach((p) => batch.delete(p.ref));
      batch.delete(doc(db, 'tournaments', id));
      await batch.commit();
    } catch (e) {
      throw friendly(e);
    }
  },

  // Player photos live in their own docs (photos/{tournamentId}_{playerId}) to keep tournament docs small.
  subscribePhotos(tournamentId, cb) {
    return onSnapshot(
      query(collection(db, 'photos'), where('tournamentId', '==', tournamentId)),
      (snap) => cb(Object.fromEntries(snap.docs.map((d) => [d.data().playerId, d.data().dataUrl]))),
      () => cb({})
    );
  },

  subscribePhoto(tournamentId, playerId, cb) {
    return onSnapshot(
      doc(db, 'photos', `${tournamentId}_${playerId}`),
      (snap) => cb(snap.exists() ? snap.data().dataUrl : null),
      () => cb(null)
    );
  },

  async savePhoto(tournamentId, playerId, dataUrl) {
    try {
      await setDoc(doc(db, 'photos', `${tournamentId}_${playerId}`), {
        tournamentId,
        playerId,
        dataUrl,
        updatedAt: new Date().toISOString(),
      });
    } catch (e) {
      throw friendly(e);
    }
  },

  async removePhoto(tournamentId, playerId) {
    try {
      await deleteDoc(doc(db, 'photos', `${tournamentId}_${playerId}`));
    } catch (e) {
      throw friendly(e);
    }
  },

  // ---------- player accounts ----------
  // profiles/{id}: { name, club, photo (small), ownerUid, createdAt, updatedAt }
  // profilePhotos/{id}: { dataUrl } — the large photo, read only when making a poster
  subscribeProfiles(cb) {
    return onSnapshot(
      collection(db, 'profiles'),
      (snap) => cb(Object.fromEntries(snap.docs.map((d) => [d.id, { id: d.id, ...d.data() }]))),
      () => cb({})
    );
  },

  async getProfilePhoto(id) {
    try {
      const snap = await getDoc(doc(db, 'profilePhotos', id));
      return snap.exists() ? snap.data().dataUrl : null;
    } catch {
      return null;
    }
  },

  // Players sign up without a password: an anonymous Firebase session ties the account to this device
  async ensureSession() {
    if (auth.currentUser) return auth.currentUser.uid;
    try {
      const cred = await signInAnonymously(auth);
      return cred.user.uid;
    } catch (e) {
      if ((e?.code || '').includes('operation-not-allowed') || (e?.code || '').includes('admin-restricted')) throw new ApiError('err.anonDisabled', 'AUTH');
      throw friendly(e);
    }
  },

  // Creates (no id) or updates an account. ownedByMe=false makes an admin-managed account.
  async saveProfile({ id, name, club, photo, photoLarge, ownedByMe = true }) {
    try {
      const me = await firebaseApi.ensureSession();
      const ref = doc(db, 'profiles', id || newId() + newId());
      const now = new Date().toISOString();
      const data = { name: name.trim(), club: (club || '').trim(), updatedAt: now };
      if (photo !== undefined) data.photo = photo;
      if (!id) Object.assign(data, { ownerUid: ownedByMe ? me : null, createdAt: now, photo: photo ?? null });
      await setDoc(ref, data, { merge: true });
      if (photoLarge) await setDoc(doc(db, 'profilePhotos', ref.id), { dataUrl: photoLarge });
      if (photo === null && id) await deleteDoc(doc(db, 'profilePhotos', ref.id)).catch(() => {});
      return ref.id;
    } catch (e) {
      throw friendly(e);
    }
  },

  async setProfilePhoto(id, photo, photoLarge) {
    try {
      await setDoc(doc(db, 'profiles', id), { photo: photo || null, updatedAt: new Date().toISOString() }, { merge: true });
      if (photoLarge) await setDoc(doc(db, 'profilePhotos', id), { dataUrl: photoLarge });
      else if (!photo) await deleteDoc(doc(db, 'profilePhotos', id)).catch(() => {});
    } catch (e) {
      throw friendly(e);
    }
  },

  // ---------- claiming an admin-made account ----------
  // A player asks for an account the admin created (claimUid = their device); an admin approves it,
  // which makes them its owner so they can change the photo, name and club themselves.
  async claimProfile(id, note) {
    try {
      const me = await firebaseApi.ensureSession();
      await setDoc(doc(db, 'profiles', id), { claimUid: me, claimNote: (note || '').trim().slice(0, 80), claimAt: new Date().toISOString() }, { merge: true });
    } catch (e) {
      throw friendly(e);
    }
  },

  async cancelClaim(id) {
    try {
      await setDoc(doc(db, 'profiles', id), { claimUid: null, claimNote: null, claimAt: null }, { merge: true });
    } catch (e) {
      throw friendly(e);
    }
  },

  async resolveClaim(id, approve) {
    try {
      const ref = doc(db, 'profiles', id);
      const snap = await getDoc(ref);
      if (!snap.exists()) return;
      const owner = approve ? snap.data().claimUid || null : snap.data().ownerUid ?? null;
      await setDoc(ref, { ownerUid: owner, claimUid: null, claimNote: null, claimAt: null, updatedAt: new Date().toISOString() }, { merge: true });
    } catch (e) {
      throw friendly(e);
    }
  },

  async deleteProfile(id) {
    try {
      await deleteDoc(doc(db, 'profilePhotos', id)).catch(() => {});
      await deleteDoc(doc(db, 'profiles', id));
    } catch (e) {
      throw friendly(e);
    }
  },

  // Admin, once per visit: every tournament player without an account gets one (matched by name),
  // carrying over their tournament photo. Returns how many accounts were created.
  async migrateProfiles() {
    const [tSnap, pSnap] = await Promise.all([getDocs(collection(db, 'tournaments')), getDocs(collection(db, 'profiles'))]);
    const byName = new Map();
    pSnap.forEach((d) => byName.set(profileKey(d.data().name), d.id));
    let created = 0;
    for (const td of tSnap.docs) {
      const t = JSON.parse(td.data().data);
      const missing = t.players.filter((p) => !p.profileId);
      if (!missing.length) continue;
      for (const p of missing) {
        let pid = byName.get(profileKey(p.name));
        if (!pid) {
          const old = await getDoc(doc(db, 'photos', `${t.id}_${p.id}`));
          const large = old.exists() ? old.data().dataUrl : null;
          const small = large ? await resizeDataUrl(large, 256) : null;
          pid = await firebaseApi.saveProfile({ name: p.name, club: p.team || '', photo: small, photoLarge: large, ownedByMe: false });
          byName.set(profileKey(p.name), pid);
          created++;
        }
        p.profileId = pid;
      }
      await firebaseApi.save(t);
    }
    return created;
  },

  async login(username, password) {
    try {
      await signInWithEmailAndPassword(auth, toEmail(username.trim()), password);
    } catch (e) {
      throw friendly(e);
    }
  },

  logout: () => signOut(auth),

  // cb receives null or { uid, email, name, isAdmin, isAnonymous } (anonymous = a player's device session)
  onAuth(cb) {
    return onAuthStateChanged(auth, async (u) => {
      if (!u) return cb(null);
      let isAdmin = false;
      try {
        isAdmin = (await getDoc(doc(db, 'admins', u.uid))).exists();
      } catch {
        isAdmin = false;
      }
      cb({ uid: u.uid, email: u.email, name: displayName(u.email), isAdmin, isAnonymous: u.isAnonymous });
    });
  },
};

// ---------------- Demo (localStorage) ----------------
const LS_KEY = 'eft_demo_tournaments';
const LS_AUTH = 'eft_demo_auth';
const listeners = new Set();
const authListeners = new Set();
const later = (fn) => setTimeout(fn, 60);

const readAll = () => {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || '{}');
  } catch {
    return {};
  }
};
const writeAll = (all) => {
  localStorage.setItem(LS_KEY, JSON.stringify(all));
  listeners.forEach((l) => l());
};
const LS_PHOTOS = 'eft_demo_photos';
const readPhotos = () => {
  try {
    return JSON.parse(localStorage.getItem(LS_PHOTOS) || '{}');
  } catch {
    return {};
  }
};
const writePhotos = (photos) => {
  localStorage.setItem(LS_PHOTOS, JSON.stringify(photos));
  listeners.forEach((l) => l());
};
const LS_PROFILES = 'eft_demo_profiles';
const LS_PROFILE_PHOTOS = 'eft_demo_profile_photos';
const readJson = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key) || '{}');
  } catch {
    return {};
  }
};
const writeJson = (key, value) => {
  localStorage.setItem(key, JSON.stringify(value));
  listeners.forEach((l) => l());
};
const demoDevice = () => {
  let id = localStorage.getItem('eft_demo_device');
  if (!id) {
    id = 'device-' + newId();
    localStorage.setItem('eft_demo_device', id);
  }
  return id;
};
const demoUser = () => (localStorage.getItem(LS_AUTH) ? { uid: 'demo', email: 'admin', name: 'admin', isAdmin: true } : null);

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if ([LS_KEY, LS_PHOTOS, LS_PROFILES, LS_PROFILE_PHOTOS].includes(e.key)) listeners.forEach((l) => l());
    if (e.key === LS_AUTH) authListeners.forEach((l) => l(demoUser()));
  });
}

const demoApi = {
  subscribeList(cb) {
    const emit = () =>
      cb(Object.values(readAll()).map(summary).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')));
    listeners.add(emit);
    later(emit);
    return () => listeners.delete(emit);
  },
  subscribeTournament(id, cb) {
    const emit = () => cb(readAll()[id] || null);
    listeners.add(emit);
    later(emit);
    return () => listeners.delete(emit);
  },
  async get(id) {
    const t = readAll()[id];
    if (!t) throw new ApiError('err.notFound', 'NOT_FOUND');
    return t;
  },
  async save(t) {
    if (!demoUser()) throw new ApiError('err.login', 'AUTH');
    const all = readAll();
    const cur = all[t.id];
    if (cur && cur.version !== t.version) throw new ApiError('err.conflict', 'CONFLICT');
    const saved = { ...t, version: (t.version || 0) + 1, updatedAt: new Date().toISOString() };
    all[t.id] = saved;
    writeAll(all);
    return { version: saved.version, updatedAt: saved.updatedAt };
  },
  async remove(id) {
    const all = readAll();
    delete all[id];
    writeAll(all);
    const photos = readPhotos();
    Object.keys(photos)
      .filter((k) => k.startsWith(`${id}_`))
      .forEach((k) => delete photos[k]);
    writePhotos(photos);
  },
  subscribePhotos(tournamentId, cb) {
    const emit = () => {
      const prefix = `${tournamentId}_`;
      cb(Object.fromEntries(Object.entries(readPhotos()).filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length), v])));
    };
    listeners.add(emit);
    later(emit);
    return () => listeners.delete(emit);
  },
  subscribePhoto(tournamentId, playerId, cb) {
    const emit = () => cb(readPhotos()[`${tournamentId}_${playerId}`] || null);
    listeners.add(emit);
    later(emit);
    return () => listeners.delete(emit);
  },
  async savePhoto(tournamentId, playerId, dataUrl) {
    const photos = readPhotos();
    photos[`${tournamentId}_${playerId}`] = dataUrl;
    writePhotos(photos);
  },
  async removePhoto(tournamentId, playerId) {
    const photos = readPhotos();
    delete photos[`${tournamentId}_${playerId}`];
    writePhotos(photos);
  },
  subscribeProfiles(cb) {
    const emit = () => cb(readJson(LS_PROFILES));
    listeners.add(emit);
    later(emit);
    return () => listeners.delete(emit);
  },
  async getProfilePhoto(id) {
    return readJson(LS_PROFILE_PHOTOS)[id] || null;
  },
  async ensureSession() {
    return demoUser() ? 'demo' : demoDevice();
  },
  async saveProfile({ id, name, club, photo, photoLarge, ownedByMe = true }) {
    const me = await demoApi.ensureSession();
    const all = readJson(LS_PROFILES);
    const pid = id || newId() + newId();
    const now = new Date().toISOString();
    const cur = all[pid] || { id: pid, ownerUid: ownedByMe ? me : null, createdAt: now, photo: null };
    all[pid] = { ...cur, name: name.trim(), club: (club || '').trim(), updatedAt: now, ...(photo !== undefined ? { photo } : {}) };
    writeJson(LS_PROFILES, all);
    const big = readJson(LS_PROFILE_PHOTOS);
    if (photoLarge) big[pid] = photoLarge;
    else if (photo === null) delete big[pid];
    writeJson(LS_PROFILE_PHOTOS, big);
    return pid;
  },
  async setProfilePhoto(id, photo, photoLarge) {
    const all = readJson(LS_PROFILES);
    if (!all[id]) return;
    all[id] = { ...all[id], photo: photo || null, updatedAt: new Date().toISOString() };
    writeJson(LS_PROFILES, all);
    const big = readJson(LS_PROFILE_PHOTOS);
    if (photoLarge) big[id] = photoLarge;
    else if (!photo) delete big[id];
    writeJson(LS_PROFILE_PHOTOS, big);
  },
  async claimProfile(id, note) {
    const me = await demoApi.ensureSession();
    const all = readJson(LS_PROFILES);
    if (!all[id]) return;
    all[id] = { ...all[id], claimUid: me, claimNote: (note || '').trim().slice(0, 80), claimAt: new Date().toISOString() };
    writeJson(LS_PROFILES, all);
  },
  async cancelClaim(id) {
    const all = readJson(LS_PROFILES);
    if (!all[id]) return;
    all[id] = { ...all[id], claimUid: null, claimNote: null, claimAt: null };
    writeJson(LS_PROFILES, all);
  },
  async resolveClaim(id, approve) {
    const all = readJson(LS_PROFILES);
    if (!all[id]) return;
    all[id] = { ...all[id], ownerUid: approve ? all[id].claimUid || null : all[id].ownerUid ?? null, claimUid: null, claimNote: null, claimAt: null };
    writeJson(LS_PROFILES, all);
  },
  async deleteProfile(id) {
    const all = readJson(LS_PROFILES);
    delete all[id];
    writeJson(LS_PROFILES, all);
    const big = readJson(LS_PROFILE_PHOTOS);
    delete big[id];
    writeJson(LS_PROFILE_PHOTOS, big);
  },
  async migrateProfiles() {
    const byName = new Map(Object.values(readJson(LS_PROFILES)).map((p) => [profileKey(p.name), p.id]));
    const photos = readPhotos();
    let created = 0;
    for (const t of Object.values(readAll())) {
      const missing = t.players.filter((p) => !p.profileId);
      if (!missing.length) continue;
      for (const p of missing) {
        let pid = byName.get(profileKey(p.name));
        if (!pid) {
          const large = photos[`${t.id}_${p.id}`] || null;
          const small = large ? await resizeDataUrl(large, 256) : null;
          pid = await demoApi.saveProfile({ name: p.name, club: p.team || '', photo: small, photoLarge: large, ownedByMe: false });
          byName.set(profileKey(p.name), pid);
          created++;
        }
        p.profileId = pid;
      }
      await demoApi.save(t);
    }
    return created;
  },
  async login(username, password) {
    if (username.trim() !== 'admin' || password !== 'admin') throw new ApiError('err.auth', 'AUTH');
    localStorage.setItem(LS_AUTH, '1');
    authListeners.forEach((l) => l(demoUser()));
  },
  async logout() {
    localStorage.removeItem(LS_AUTH);
    authListeners.forEach((l) => l(null));
  },
  onAuth(cb) {
    authListeners.add(cb);
    later(() => cb(demoUser()));
    return () => authListeners.delete(cb);
  },
};

export const api = isDemo ? demoApi : firebaseApi;
