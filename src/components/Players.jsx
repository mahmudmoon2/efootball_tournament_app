import { useContext, useState } from 'react';
import { uid } from '../lib/engine.js';
import { api } from '../lib/api.js';
import { fileToAvatar, profilePhotos } from '../lib/image.js';
import { useProfiles } from '../lib/profiles.jsx';
import Icon from './Icon.jsx';
import { Avatar, PhotoCtx, useUI } from './ui.jsx';
import { usePrefs } from '../lib/prefs.jsx';

// Admins tap a player's picture to add, change or remove their photo (any player, any time)
function PhotoPicker({ t, player }) {
  const { toast, confirm } = useUI();
  const { t: tx } = usePrefs();
  const photos = useContext(PhotoCtx);
  const [busy, setBusy] = useState(false);
  const has = !!photos[player.id];

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      if (player.profileId) {
        const { small, large } = await profilePhotos(file);
        await api.setProfilePhoto(player.profileId, small, large);
      } else {
        await api.savePhoto(t.id, player.id, await fileToAvatar(file));
      }
      toast(tx('wc.saved', { name: player.name }), 'ok');
    } catch (err) {
      toast(err);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (e) => {
    e.preventDefault();
    if (!(await confirm({ title: tx('wc.removeTitle', { name: player.name }), confirmText: tx('pl.remove'), danger: true }))) return;
    try {
      if (player.profileId) await api.setProfilePhoto(player.profileId, null, null);
      await api.removePhoto(t.id, player.id).catch(() => {});
    } catch (err) {
      toast(err);
    }
  };

  return (
    <span className="photo-pick">
      <label title={has ? tx('wc.change') : tx('wc.add')} className={busy ? 'busy' : ''}>
        <Avatar id={player.id} name={player.name} size={40} />
        <span className="cam">
          <Icon name="camera" size={12} stroke={2.4} />
        </span>
        <input type="file" accept="image/*" onChange={pick} disabled={busy} aria-label={has ? tx('wc.change') : tx('wc.add')} />
      </label>
      {has && (
        <button className="photo-x" onClick={remove} aria-label={tx('wc.removeTitle', { name: player.name })}>
          <Icon name="x" size={10} stroke={3} />
        </button>
      )}
    </span>
  );
}

export default function Players({ t, isAdmin, update }) {
  const { confirm, toast } = useUI();
  const { t: tx } = usePrefs();
  const [name, setName] = useState('');
  const [team, setTeam] = useState('');
  const [bulk, setBulk] = useState('');
  const [showBulk, setShowBulk] = useState(false);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [accountQuery, setAccountQuery] = useState('');
  const { list: accounts, byName } = useProfiles();
  const canAddRemove = isAdmin && t.status === 'setup';

  const exists = (n, exceptId) =>
    t.players.some((p) => p.id !== exceptId && p.name.trim().toLowerCase() === n.trim().toLowerCase());

  // Every tournament player is linked to an account: reuse one with the same name or create it
  const ensureAccount = async (n, club) => {
    const found = byName(n);
    if (found) return { profileId: found.id, name: found.name, team: club || found.club || '' };
    const profileId = await api.saveProfile({ name: n, club, photo: null, ownedByMe: false });
    return { profileId, team: club };
  };

  const inTournament = new Set(t.players.map((p) => p.profileId).filter(Boolean));
  const aq = accountQuery.trim().toLocaleLowerCase();
  const available = accounts.filter((p) => !inTournament.has(p.id) && !exists(p.name) && (!aq || `${p.name} ${p.club}`.toLocaleLowerCase().includes(aq)));

  const addAccount = (p) =>
    update((d) => {
      d.players.push({ id: uid(), name: p.name, team: p.club || '', profileId: p.id });
      return d;
    });

  const add = async (e) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    if (exists(n)) return toast(tx('pl.dup', { name: n }));
    setBusy(true);
    try {
      const acc = await ensureAccount(n, team.trim());
      update((d) => {
        d.players.push({ id: uid(), name: n, ...acc });
        return d;
      });
      setName('');
      setTeam('');
    } catch (err) {
      toast(err);
    } finally {
      setBusy(false);
    }
  };

  const addBulk = async () => {
    const lines = bulk
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    setBusy(true);
    try {
      const rows = [];
      for (const line of lines) {
        const [n, tm = ''] = line.split(/\s*[-,|]\s*/);
        if (!n || exists(n) || rows.some((r) => r.name.toLowerCase() === n.toLowerCase())) continue;
        rows.push({ id: uid(), name: n, ...(await ensureAccount(n, tm)) });
      }
      update((d) => {
        d.players.push(...rows);
        return d;
      });
      toast(tx('pl.addedN', { n: rows.length }), 'ok');
      setBulk('');
      setShowBulk(false);
    } catch (err) {
      toast(err);
    } finally {
      setBusy(false);
    }
  };

  const del = async (p) => {
    if (!(await confirm({ title: tx('pl.removeTitle', { name: p.name }), confirmText: tx('pl.remove'), danger: true }))) return;
    update((d) => {
      d.players = d.players.filter((x) => x.id !== p.id);
      return d;
    });
  };

  const saveEdit = () => {
    const n = editing.name.trim();
    if (!n) return;
    if (exists(n, editing.id)) return toast(tx('pl.dup', { name: n }));
    update((d) => {
      const p = d.players.find((x) => x.id === editing.id);
      p.name = n;
      p.team = editing.team.trim();
      return d;
    });
    setEditing(null);
  };

  return (
    <div className="stack">
      {canAddRemove && (
        <div className="panel">
          <h3 className="panel-title">
            <Icon name="plus" /> {tx('pl.add')}
          </h3>
          <form className="player-form" onSubmit={add}>
            <input placeholder={tx('pl.name')} value={name} onChange={(e) => setName(e.target.value)} />
            <input placeholder={tx('pl.club')} value={team} onChange={(e) => setTeam(e.target.value)} />
            <button className="btn" disabled={!name.trim() || busy}>
              <Icon name="plus" size={16} /> {tx('pl.addBtn')}
            </button>
          </form>
          <button className="link-btn small" onClick={() => setShowBulk(!showBulk)}>
            <Icon name="list" size={14} /> {showBulk ? tx('pl.bulkHide') : tx('pl.bulkShow')}
          </button>
          {showBulk && (
            <div className="bulk">
              <textarea
                rows={6}
                placeholder={tx('pl.bulkPh')}
                value={bulk}
                onChange={(e) => setBulk(e.target.value)}
              />
              <button className="btn sm" onClick={addBulk} disabled={!bulk.trim() || busy}>
                {tx('pl.addAll')}
              </button>
            </div>
          )}
        </div>
      )}
      {canAddRemove && accounts.length > 0 && (
        <div className="panel">
          <h3 className="panel-title">
            <Icon name="users" /> {tx('pl.fromAccounts')} <span className="count">{available.length}</span>
          </h3>
          <label className="search-box">
            <Icon name="search" size={17} />
            <input type="search" value={accountQuery} onChange={(e) => setAccountQuery(e.target.value)} placeholder={tx('acc.search')} aria-label={tx('acc.search')} />
          </label>
          {available.length === 0 ? (
            <div className="muted small" style={{ marginTop: 10 }}>{aq ? tx('acc.none', { q: accountQuery.trim() }) : tx('pl.allAdded')}</div>
          ) : (
            <div className="account-picks">
              {available.slice(0, 40).map((p) => (
                <button key={p.id} className="account-pick" onClick={() => addAccount(p)}>
                  <Avatar src={p.photo} name={p.name} size={30} />
                  <span>
                    <b>{p.name}</b>
                    {p.club && <small className="muted">{p.club}</small>}
                  </span>
                  <Icon name="plus" size={15} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {isAdmin && t.status !== 'setup' && (
        <div className="alert info">{tx('pl.started')}</div>
      )}

      <div className="panel">
        <h3 className="panel-title">
          <Icon name="users" /> {tx('pl.title')} <span className="count">{t.players.length}</span>
        </h3>
        {t.players.length === 0 && <div className="muted small">{tx('pl.none')}</div>}
        <ul className="player-list">
          {t.players.map((p, i) => (
            <li key={p.id}>
              {editing?.id === p.id ? (
                <div className="player-edit">
                  <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} autoFocus />
                  <input value={editing.team} placeholder={tx('pl.clubShort')} onChange={(e) => setEditing({ ...editing, team: e.target.value })} />
                  <div className="row">
                    <button className="btn sm" onClick={saveEdit}>
                      {tx('save')}
                    </button>
                    <button className="btn ghost sm" onClick={() => setEditing(null)}>
                      {tx('cancel')}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <span className="p-num">{i + 1}</span>
                  {isAdmin ? <PhotoPicker t={t} player={p} /> : <Avatar id={p.id} name={p.name} />}
                  <span className="p-name">
                    <b>
                      {p.name} {t.championId === p.id && '🏆'}
                    </b>
                    {p.team && <small className="muted">{p.team}</small>}
                  </span>
                  {isAdmin && (
                    <span className="p-actions">
                      <button
                        className="icon-btn"
                        aria-label={tx('pl.edit', { name: p.name })}
                        onClick={() => setEditing({ id: p.id, name: p.name, team: p.team || '' })}
                      >
                        <Icon name="edit" size={16} />
                      </button>
                      {canAddRemove && (
                        <button className="icon-btn danger" aria-label={tx('pl.removeTitle', { name: p.name })} onClick={() => del(p)}>
                          <Icon name="trash" size={16} />
                        </button>
                      )}
                    </span>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
