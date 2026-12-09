// Player accounts (name, club, photo), shared by every page.
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { api, profileKey } from './api.js';
import { useAuth } from './auth.jsx';

const ProfilesCtx = createContext({ profiles: {}, list: [], ready: false, mine: null, canEdit: () => false, byName: () => null });

export function ProfilesProvider({ children }) {
  const { deviceUid, isAdmin } = useAuth();
  const [profiles, setProfiles] = useState({});
  const [ready, setReady] = useState(false);

  useEffect(
    () =>
      api.subscribeProfiles((map) => {
        setProfiles(map);
        setReady(true);
      }),
    []
  );

  const value = useMemo(() => {
    const list = Object.values(profiles).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    const mine = deviceUid ? list.find((p) => p.ownerUid && p.ownerUid === deviceUid) || null : null;
    // an admin-made account this device has asked to take over, waiting for an admin
    const pending = deviceUid && !mine ? list.find((p) => !p.ownerUid && p.claimUid === deviceUid) || null : null;
    const claims = list.filter((p) => !p.ownerUid && p.claimUid);
    return {
      profiles,
      list,
      ready,
      mine,
      pending,
      claims,
      canEdit: (p) => isAdmin || (!!p?.ownerUid && p.ownerUid === deviceUid),
      byName: (name) => list.find((p) => profileKey(p.name) === profileKey(name)) || null,
    };
  }, [profiles, ready, deviceUid, isAdmin]);

  return <ProfilesCtx.Provider value={value}>{children}</ProfilesCtx.Provider>;
}

export const useProfiles = () => useContext(ProfilesCtx);

// Photo for a tournament player: their account photo, else the old per-tournament photo
export function photoFor(profiles, player, tournamentPhotos = {}) {
  if (!player) return null;
  return (player.profileId && profiles[player.profileId]?.photo) || tournamentPhotos[player.id] || null;
}
