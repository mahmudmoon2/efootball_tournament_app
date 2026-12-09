import { useContext, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { fileToAvatar, profilePhotos } from '../lib/image.js';
import { useProfiles } from '../lib/profiles.jsx';
import { downloadCanvas, playerCard, podiumCard } from '../lib/cards.js';
import Icon from './Icon.jsx';
import { Avatar, PhotoCtx, useUI } from './ui.jsx';
import { usePrefs } from '../lib/prefs.jsx';

const PLACES = {
  1: { cls: 'gold', badge: '🏆', role: 'wc.champion', file: 'champion', size: 112 },
  2: { cls: 'silver', badge: '🥈', role: 'wc.runnerUp', file: 'runner-up', size: 84 },
  3: { cls: 'bronze', badge: '🥉', role: 'wc.third', file: '3rd-place', size: 76 },
};

// The player's account photo; otherwise the tournament's photo context (tournament page) or that one old photo.
function usePhoto(tournamentId, playerId, profileId) {
  const { profiles } = useProfiles();
  const photos = useContext(PhotoCtx);
  const hasCtx = Object.keys(photos).length > 0;
  const [photo, setPhoto] = useState(null);
  useEffect(() => {
    if (!playerId || hasCtx) return undefined;
    return api.subscribePhoto(tournamentId, playerId, setPhoto);
  }, [tournamentId, playerId, hasCtx]);
  return (profileId && profiles[profileId]?.photo) || (playerId && photos[playerId]) || photo;
}

function Slot({ tournamentId, playerId, profileId, name, place, photo, onCard, making }) {
  const { isAdmin } = useAuth();
  const { toast, confirm } = useUI();
  const { t: tx } = usePrefs();
  const [busy, setBusy] = useState(false);
  const p = PLACES[place];

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      if (profileId) {
        const { small, large } = await profilePhotos(file);
        await api.setProfilePhoto(profileId, small, large);
      } else {
        await api.savePhoto(tournamentId, playerId, await fileToAvatar(file));
      }
      toast(tx('wc.saved', { name }), 'ok');
    } catch (err) {
      toast(err);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!(await confirm({ title: tx('wc.removeTitle', { name }), confirmText: tx('pl.remove'), danger: true }))) return;
    try {
      if (profileId) await api.setProfilePhoto(profileId, null, null);
      await api.removePhoto(tournamentId, playerId).catch(() => {});
    } catch (err) {
      toast(err);
    }
  };

  return (
    <div className={`wc-slot ${p.cls}`}>
      <div className={`wc-frame ${busy ? 'busy' : ''}`}>
        <Avatar src={photo} name={name || '?'} size={p.size} />
        <span className="wc-badge">{p.badge}</span>
        {isAdmin && (
          <label className="wc-upload" title={photo ? tx('wc.change') : tx('wc.add')}>
            <Icon name="camera" size={14} stroke={2.4} />
            <input type="file" accept="image/*" onChange={pick} disabled={busy} aria-label={photo ? tx('wc.change') : tx('wc.add')} />
          </label>
        )}
        {isAdmin && photo && (
          <button className="wc-remove" onClick={remove} aria-label={tx('wc.removeTitle', { name })}>
            <Icon name="x" size={10} stroke={3} />
          </button>
        )}
      </div>
      <b className="wc-name">{name}</b>
      <small className="wc-role">{tx(p.role)}</small>
      <button className="wc-dl" onClick={onCard} disabled={making} title={tx('card.download')} aria-label={`${tx('card.download')}: ${name}`}>
        <Icon name="download" size={13} stroke={2.4} /> {making ? '…' : tx('card.short')}
      </button>
    </div>
  );
}

// `tour` is the full tournament when the caller has it (tournament page); the home page loads it on demand.
export default function WinnerCard({ t, tour, link = true }) {
  const { t: tx, lang, locale } = usePrefs();
  const { toast } = useUI();
  const { isAdmin } = useAuth();
  const [making, setMaking] = useState(null);
  // account of each podium player (home page summary, or the full tournament on its own page)
  const pids = t.profileIds || Object.fromEntries((tour?.players || []).map((p) => [p.id, p.profileId || null]));
  const photos = {
    [t.championId]: usePhoto(t.id, t.championId, pids[t.championId]),
    [t.runnerUpId]: usePhoto(t.id, t.runnerUpId, pids[t.runnerUpId]),
    [t.thirdId]: usePhoto(t.id, t.thirdId, pids[t.thirdId]),
  };
  const date = t.updatedAt ? new Date(t.updatedAt).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' }) : '';

  const make = async (what, place) => {
    setMaking(what);
    try {
      const full = tour || (await api.get(t.id));
      const pod = { championId: t.championId, runnerUpId: t.runnerUpId, thirdId: t.thirdId };
      // posters use the large account photo when there is one
      const big = { ...photos };
      await Promise.all(
        Object.values(pod).map(async (id) => {
          const large = id && pids[id] ? await api.getProfilePhoto(pids[id]) : null;
          if (large) big[id] = large;
        })
      );
      if (what === 'podium') {
        const canvas = await podiumCard({ tour: full, pod, photos: big, tx, lang, locale });
        await downloadCanvas(canvas, `${t.name}-podium`);
      } else {
        const id = place === 1 ? t.championId : place === 2 ? t.runnerUpId : t.thirdId;
        const canvas = await playerCard({ tour: full, playerId: id, place, photo: big[id], tx, lang, locale });
        const name = place === 1 ? t.champion : place === 2 ? t.runnerUp : t.third;
        await downloadCanvas(canvas, `${t.name}-${PLACES[place].file}-${name}`);
      }
    } catch (err) {
      toast(err);
    } finally {
      setMaking(null);
    }
  };

  return (
    <div className="winner-card">
      <div className="wc-rays" aria-hidden="true" />
      <div className="wc-head">
        <span className="wc-tag">
          <Icon name="trophy" size={14} /> {tx('wc.hof')}
        </span>
        {date && <span className="wc-date">{date}</span>}
      </div>
      <h3 className="wc-title">{t.name}</h3>
      {t.format && <div className="wc-format">{tx(`format.${t.format}.name`)}</div>}
      <div className="wc-podium">
        {t.runnerUpId && (
          <Slot tournamentId={t.id} playerId={t.runnerUpId} profileId={pids[t.runnerUpId]} name={t.runnerUp} place={2} photo={photos[t.runnerUpId]} onCard={() => make('p2', 2)} making={making === 'p2'} />
        )}
        <Slot tournamentId={t.id} playerId={t.championId} profileId={pids[t.championId]} name={t.champion} place={1} photo={photos[t.championId]} onCard={() => make('p1', 1)} making={making === 'p1'} />
        {t.thirdId && (
          <Slot tournamentId={t.id} playerId={t.thirdId} profileId={pids[t.thirdId]} name={t.third} place={3} photo={photos[t.thirdId]} onCard={() => make('p3', 3)} making={making === 'p3'} />
        )}
      </div>
      {isAdmin && <div className="wc-admin-hint">{tx('wc.hint')}</div>}
      <div className="wc-actions">
        <button className="wc-podium-dl" onClick={() => make('podium')} disabled={!!making}>
          <Icon name="download" size={15} stroke={2.4} /> {making === 'podium' ? tx('card.making') : tx('card.podium')}
        </button>
        {link && (
          <Link to={`/t/${t.id}`} className="wc-link">
            {tx('wc.view')}
          </Link>
        )}
      </div>
    </div>
  );
}
