import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { profilePhotos } from '../lib/image.js';
import { usePrefs } from '../lib/prefs.jsx';
import { useProfiles } from '../lib/profiles.jsx';
import Icon from '../components/Icon.jsx';
import { Avatar, useUI } from '../components/ui.jsx';

// Create or edit one account: name, club and profile picture
export function ProfileForm({ profile, onDone }) {
  const { t } = usePrefs();
  const { toast, confirm } = useUI();
  const { isAdmin } = useAuth();
  const { byName, canEdit } = useProfiles();
  const [name, setName] = useState(profile?.name || '');
  const [club, setClub] = useState(profile?.club || '');
  const [photo, setPhoto] = useState(profile?.photo || null);
  const [large, setLarge] = useState(null);
  const [busy, setBusy] = useState(false);
  const isNew = !profile;

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const { small, large: big } = await profilePhotos(file);
      setPhoto(small);
      setLarge(big);
    } catch (err) {
      toast(err);
    }
  };

  const save = async (e) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return toast(t('acc.nameRequired'));
    const same = byName(n);
    if (same && same.id !== profile?.id) return toast(t('acc.dupName', { name: n }));
    setBusy(true);
    try {
      const changedPhoto = photo !== (profile?.photo || null);
      const id = await api.saveProfile({
        id: profile?.id,
        name: n,
        club,
        ...(isNew || changedPhoto ? { photo: photo || null, photoLarge: large } : {}),
        // an admin making an account for someone else keeps it admin-managed
        ownedByMe: !isAdmin,
      });
      toast(t(isNew ? 'acc.created' : 'acc.saved'), 'ok');
      onDone?.(id);
    } catch (err) {
      toast(err);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!(await confirm({ title: t('acc.deleteTitle', { name: profile.name }), message: t('acc.deleteMsg'), confirmText: t('admin.delete'), danger: true }))) return;
    try {
      await api.deleteProfile(profile.id);
      toast(t('acc.deleted'), 'ok');
      onDone?.(null);
    } catch (err) {
      toast(err);
    }
  };

  return (
    <form className="profile-form" onSubmit={save}>
      <div className="pf-photo">
        <label className="pf-pick" title={t('acc.choosePhoto')}>
          <Avatar src={photo} name={name || '?'} size={112} />
          <span className="pf-cam">
            <Icon name="camera" size={16} stroke={2.4} />
          </span>
          <input type="file" accept="image/*" onChange={pick} aria-label={t('acc.choosePhoto')} />
        </label>
        <div className="pf-photo-actions">
          <span className="muted small">{t('acc.photo')}</span>
          {photo && (
            <button
              type="button"
              className="link-btn small"
              onClick={() => {
                setPhoto(null);
                setLarge(null);
              }}
            >
              {t('acc.removePhoto')}
            </button>
          )}
        </div>
      </div>
      <label className="field">
        <span>{t('acc.name')}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required autoFocus={isNew} />
      </label>
      <label className="field">
        <span>{t('acc.club')}</span>
        <input value={club} onChange={(e) => setClub(e.target.value)} maxLength={40} placeholder="Real Madrid" />
      </label>
      {isNew && !isAdmin && <p className="muted tiny">{t('acc.hint')}</p>}
      <div className="pf-actions">
        {!isNew && canEdit(profile) && (
          <button type="button" className="btn danger sm" onClick={remove}>
            <Icon name="trash" size={14} /> {t('admin.delete')}
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="btn ghost" onClick={() => onDone?.(profile?.id || null)}>
          {t('cancel')}
        </button>
        <button className="btn" disabled={busy}>
          <Icon name="check" size={15} /> {busy ? t('acc.saving') : t('acc.save')}
        </button>
      </div>
    </form>
  );
}

// A player asks to take over an account the admin made for them; the note helps the admin know who it is
function ClaimForm({ profile, onDone }) {
  const { t } = usePrefs();
  const { toast } = useUI();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.claimProfile(profile.id, note);
      toast(t('claim.sent'), 'ok');
      onDone();
    } catch (err) {
      toast(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="profile-form" onSubmit={send}>
      <div className="claim-who">
        <Avatar src={profile.photo} name={profile.name} size={56} />
        <span>
          <b>{profile.name}</b>
          {profile.club && <small className="muted">{profile.club}</small>}
        </span>
      </div>
      <p className="muted small">{t('claim.explain')}</p>
      <label className="field">
        <span>{t('claim.note')}</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} placeholder={t('claim.notePh')} autoFocus />
      </label>
      <div className="pf-actions">
        <span className="spacer" />
        <button type="button" className="btn ghost" onClick={onDone}>
          {t('cancel')}
        </button>
        <button className="btn" disabled={busy}>
          <Icon name="check" size={15} /> {t('claim.send')}
        </button>
      </div>
    </form>
  );
}

// Admins approve or reject requests to take over an account
function ClaimRequests({ claims }) {
  const { t } = usePrefs();
  const { toast } = useUI();
  const resolve = async (p, approve) => {
    try {
      await api.resolveClaim(p.id, approve);
      toast(t(approve ? 'claim.approved' : 'claim.rejected', { name: p.name }), 'ok');
    } catch (err) {
      toast(err);
    }
  };
  return (
    <div className="panel claims-panel">
      <h3 className="panel-title">
        <Icon name="shield" /> {t('claim.requests')} <span className="count">{claims.length}</span>
      </h3>
      <ul className="claim-list">
        {claims.map((p) => (
          <li key={p.id}>
            <Avatar src={p.photo} name={p.name} size={40} />
            <span className="claim-info">
              <b>{p.name}</b>
              <small className="muted">{p.claimNote ? `“${p.claimNote}”` : t('claim.noNote')}</small>
            </span>
            <button className="btn sm" onClick={() => resolve(p, true)}>
              <Icon name="check" size={14} /> {t('claim.approve')}
            </button>
            <button className="btn ghost sm" onClick={() => resolve(p, false)}>
              {t('claim.reject')}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function Accounts() {
  const { t } = usePrefs();
  const { toast } = useUI();
  const { isAdmin } = useAuth();
  const { list, ready, mine, pending, claims, canEdit } = useProfiles();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null); // 'new' | profile id | null
  const [claiming, setClaiming] = useState(null); // profile

  const q = query.trim().toLocaleLowerCase();
  const shown = q ? list.filter((p) => `${p.name} ${p.club}`.toLocaleLowerCase().includes(q)) : list;
  const current = editing && editing !== 'new' ? list.find((p) => p.id === editing) : null;
  // a visitor with no account (and no request waiting) can claim an admin-made account
  const canClaim = (p) => !isAdmin && !mine && !pending && !p.ownerUid && !p.claimUid;

  const cancel = async () => {
    try {
      await api.cancelClaim(pending.id);
      toast(t('claim.cancelled'), 'ok');
    } catch (err) {
      toast(err);
    }
  };

  return (
    <div className="stack">
      <div className="t-header">
        <div className="t-title-row">
          <h1>{t('acc.title')}</h1>
          {mine ? (
            <button className="btn ghost" onClick={() => setEditing(mine.id)}>
              <Avatar src={mine.photo} name={mine.name} size={24} /> {t('acc.mine')}
            </button>
          ) : (
            !pending && (
              <button className="btn" onClick={() => setEditing('new')}>
                <Icon name="plus" size={16} /> {t('acc.create')}
              </button>
            )
          )}
        </div>
        <p className="muted">{t('acc.sub')}</p>
      </div>

      {isAdmin && claims.length > 0 && <ClaimRequests claims={claims} />}

      {pending && (
        <div className="alert info claim-pending">
          <span>{t('claim.waiting', { name: pending.name })}</span>
          <button className="link-btn small" onClick={cancel}>
            {t('claim.cancel')}
          </button>
        </div>
      )}
      {!isAdmin && !mine && !pending && list.some((p) => !p.ownerUid) && <div className="muted small">{t('claim.hint')}</div>}

      {editing && (
        <div className="modal-back" onClick={() => setEditing(null)}>
          <div className="modal panel" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <h3>{editing === 'new' ? t('acc.createTitle') : t('acc.editTitle')}</h3>
            <ProfileForm key={editing} profile={current} onDone={() => setEditing(null)} />
          </div>
        </div>
      )}
      {claiming && (
        <div className="modal-back" onClick={() => setClaiming(null)}>
          <div className="modal panel" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <h3>{t('claim.title')}</h3>
            <ClaimForm profile={claiming} onDone={() => setClaiming(null)} />
          </div>
        </div>
      )}

      <label className="search-box panel slim">
        <Icon name="search" size={17} />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('acc.search')} aria-label={t('acc.search')} />
      </label>

      {!ready && <div className="grid">{[0, 1, 2].map((i) => <div key={i} className="panel skeleton" />)}</div>}
      {ready && list.length === 0 && <div className="empty panel">{t('acc.empty')}</div>}
      {ready && list.length > 0 && shown.length === 0 && <div className="empty panel">{t('acc.none', { q: query.trim() })}</div>}

      <div className="profile-grid">
        {shown.map((p) => {
          const editable = canEdit(p);
          return (
            <div key={p.id} className={`profile-card panel ${editable ? 'editable' : ''}`}>
              <Avatar src={p.photo} name={p.name} size={84} />
              <b className="pc-name">{p.name}</b>
              {p.club && <small className="pc-club">{p.club}</small>}
              {mine?.id === p.id && <span className="badge green">{t('acc.you')}</span>}
              {pending?.id === p.id && <span className="badge orange">{t('claim.pendingBadge')}</span>}
              {isAdmin && p.claimUid && !p.ownerUid && <span className="badge orange">{t('claim.requested')}</span>}
              {canClaim(p) && (
                <button className="pc-claim" onClick={() => setClaiming(p)}>
                  {t('claim.thisIsMe')}
                </button>
              )}
              {editable && (
                <button className="pc-edit" onClick={() => setEditing(p.id)} aria-label={t('acc.editTitle')}>
                  <Icon name="edit" size={13} />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
