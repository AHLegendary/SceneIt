import { useEffect, useId, useMemo, useRef, useState } from 'react'
import Avatar from '../../components/Avatar.jsx'
import { loadFriends } from '../../lib/friends.js'
import { userHref } from '../../lib/route.js'
import useFocusTrap from '../../lib/useFocusTrap.js'
import { useFriendGroups, useFriends } from '../../lib/useFriends.js'
import {
  BLEND_MAX_MEMBERS,
  BLEND_NAME_MAX,
  blendDisplayName,
  cancelBlendInvite,
  checkBlendName,
  inviteToBlend,
  removeBlendMember,
  renameBlend,
} from './blends.js'
import { ConfirmDialog, KitIcon } from './BlendParts.jsx'
import CreateBlendForm from './CreateBlendForm.jsx'

const INVITE_LABELS = { pending: 'Invited', declined: 'Declined', expired: 'Expired', cancelled: 'Cancelled' }

function formatDate(iso) {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

// The owner's controls for a blend: its name, removing members, and invites
// (send, cancel, invite again after a decline or expiry). Only rendered for
// the owner; the database refuses all of it for anyone else
// (20261202010000_blend_management.sql). Destructive steps ask first.
export default function ManageGroupDialog({ blendId, name, members, sentInvites, ownerId, onChanged, onGone, onClose }) {
  const titleId = useId()
  const trapRef = useFocusTrap()
  const closeButton = useRef(null)
  const confirmTrigger = useRef(null)
  const { status: friendsStatus, error: friendsError } = useFriends()
  const { friends } = useFriendGroups()
  const [draft, setDraft] = useState(name ?? '')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [inviting, setInviting] = useState(false)
  const [busyInvite, setBusyInvite] = useState(null)
  const [error, setError] = useState(null)
  // { kind: 'remove' | 'cancel', target } waiting for confirmation
  const [confirm, setConfirm] = useState(null)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const [confirmError, setConfirmError] = useState(null)

  const full = members.length >= BLEND_MAX_MEMBERS
  const open = Math.max(0, BLEND_MAX_MEMBERS - members.length)
  const defaultName = blendDisplayName(null, members.map((m) => m.username))
  const nameCheck = checkBlendName(draft)

  // Friends who aren't in the blend and don't have an open invite.
  const invitable = useMemo(() => {
    const taken = new Set(members.map((m) => m.id))
    for (const invite of sentInvites) if (invite.status === 'pending') taken.add(invite.inviteeId)
    return friends.filter((friend) => !taken.has(friend.id))
  }, [members, sentInvites, friends])
  const canReinvite = (invite) => !full && invite.status !== 'pending' && invitable.some((f) => f.id === invite.inviteeId)

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && !confirm && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, confirm])

  // blend_not_found: the blend is gone, or the owner isn't in it any more.
  function handle(e) {
    if (e?.code === 'blend_not_found') {
      onClose()
      onGone()
      return
    }
    setError(e?.message ?? 'Something went wrong.')
  }

  async function saveName(event) {
    event.preventDefault()
    setSaving(true)
    setSaved(false)
    setError(null)
    try {
      const stored = await renameBlend(blendId, draft)
      setDraft(stored ?? '')
      setSaved(true)
    } catch (e) {
      handle(e)
    } finally {
      setSaving(false)
    }
  }

  async function invite([friendId]) {
    try {
      await inviteToBlend(blendId, friendId)
    } catch (e) {
      if (e.code === 'blend_not_found') return handle(e)
      throw e
    }
    setInviting(false)
    onChanged()
  }

  async function reinvite(sent) {
    setBusyInvite(sent.id)
    setError(null)
    try {
      await inviteToBlend(blendId, sent.inviteeId)
      onChanged()
    } catch (e) {
      handle(e)
    } finally {
      setBusyInvite(null)
    }
  }

  function cancelConfirmation() {
    setConfirm(null)
    confirmTrigger.current?.focus({ preventScroll: true })
  }

  async function runConfirmed() {
    setConfirmBusy(true)
    setConfirmError(null)
    try {
      if (confirm.kind === 'remove') await removeBlendMember(blendId, confirm.target.id)
      else await cancelBlendInvite(confirm.target.id)
      setConfirm(null)
      closeButton.current?.focus({ preventScroll: true })
      onChanged()
    } catch (e) {
      if (e.code === 'blend_not_found') {
        setConfirm(null)
        handle(e)
      } else if (e.code === 'not_member' || e.code === 'invite_invalid') {
        // Already gone (they left, or answered the invite): show the list as it is now.
        setConfirm(null)
        setError(e.message)
        onChanged()
      } else {
        setConfirmError(e.message)
      }
    } finally {
      setConfirmBusy(false)
    }
  }

  return (
    <div className="overlay overlay--center" onClick={(e) => e.target === e.currentTarget && !confirm && onClose()}>
      <div ref={trapRef} className="dialog mb-manage" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="dialog__head">
          <h2 id={titleId} className="dialog__title">
            <KitIcon name="manage" size={26} />
            Manage Blend
          </h2>
          <button type="button" className="dialog__close" aria-label="Close" ref={closeButton} autoFocus onClick={onClose}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>

        {error && (
          <div className="notice notice--error" role="alert">
            <span>{error}</span>
            <button type="button" className="row__btn" onClick={() => setError(null)}>Dismiss</button>
          </div>
        )}

        <form className="mb-manage__section mb-manage__name" onSubmit={saveName}>
          <label className="mb-manage__label" htmlFor={`${titleId}-name`}>Group name</label>
          <div className="mb-manage__name-row">
            <input
              id={`${titleId}-name`}
              className="mb-input"
              value={draft}
              placeholder={defaultName}
              aria-invalid={!nameCheck.ok}
              aria-describedby={`${titleId}-name-hint`}
              onChange={(e) => { setDraft(e.target.value); setSaved(false) }}
              disabled={saving}
              autoComplete="off"
            />
            <button type="submit" className="btn btn--sm" disabled={saving || !nameCheck.ok || nameCheck.clean === (name ?? '')}>
              {saving ? 'Saving…' : 'Save name'}
            </button>
          </div>
          <p className="mb-manage__hint" id={`${titleId}-name-hint`} role="status">
            {saved
              ? 'Saved.'
              : nameCheck.length > BLEND_NAME_MAX
                ? `That's ${nameCheck.length} characters. A name can be up to ${BLEND_NAME_MAX}.`
                : nameCheck.clean && !nameCheck.visible
                  ? 'Use at least one visible character, or leave it blank.'
                  : `Leave it blank to use everyone's names. Up to ${BLEND_NAME_MAX} characters.`}
          </p>
        </form>

        <section className="mb-manage__section" aria-label="Members">
          <h3 className="mb-manage__label">
            Members <span className="mb-count">{members.length} of {BLEND_MAX_MEMBERS}</span>
          </h3>
          <ul className="mb-manage__list">
            {members.map((member) => (
              <li className="frow" key={member.id}>
                <Avatar userId={member.id} username={member.username} size={36} />
                <span className="frow__info">
                  <a className="frow__name frow__link" href={userHref(member.username)}>{member.username}</a>
                  {member.id === ownerId && <span className="frow__meta">Owner</span>}
                </span>
                {member.id !== ownerId && (
                  <span className="frow__actions">
                    <button
                      type="button"
                      className="row__btn mb-danger-link"
                      aria-label={`Remove ${member.username}`}
                      onClick={(event) => {
                        confirmTrigger.current = event.currentTarget
                        setConfirmError(null)
                        setConfirm({ kind: 'remove', target: member })
                      }}
                    >
                      Remove
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
          <p className="mb-manage__hint">
            {full
              ? `This blend is full. A blend can have up to ${BLEND_MAX_MEMBERS} people.`
              : `${open} open ${open === 1 ? 'seat' : 'seats'}. Invites don't hold a seat: the first to accept gets it.`}
          </p>
        </section>

        <section className="mb-manage__section" aria-label="Invites">
          <h3 className="mb-manage__label">Invites</h3>
          {sentInvites.length > 0 && (
            <ul className="mb-manage__list">
              {sentInvites.map((sent) => (
                <li className="frow" key={sent.id}>
                  <Avatar userId={sent.inviteeId} username={sent.username} size={36} />
                  <span className="frow__info">
                    <span className="frow__name">{sent.username}</span>
                    <span className="frow__meta">
                      {INVITE_LABELS[sent.status] ?? sent.status}
                      {sent.status === 'pending' && formatDate(sent.expiresAt) ? ` · expires ${formatDate(sent.expiresAt)}` : ''}
                    </span>
                  </span>
                  <span className="frow__actions">
                    {sent.status === 'pending' ? (
                      <button
                        type="button"
                        className="row__btn"
                        aria-label={`Cancel invite to ${sent.username}`}
                        onClick={(event) => {
                          confirmTrigger.current = event.currentTarget
                          setConfirmError(null)
                          setConfirm({ kind: 'cancel', target: sent })
                        }}
                      >
                        Cancel invite
                      </button>
                    ) : canReinvite(sent) ? (
                      <button
                        type="button"
                        className="row__btn"
                        disabled={busyInvite === sent.id}
                        aria-label={`Invite ${sent.username} again`}
                        onClick={() => reinvite(sent)}
                      >
                        {busyInvite === sent.id ? 'Sending…' : 'Invite again'}
                      </button>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {full ? null : inviting ? (
            <CreateBlendForm
              title="Invite a friend"
              friends={invitable}
              maxSelect={1}
              submitLabel="Send invite"
              onSubmit={invite}
              onCancel={() => setInviting(false)}
            />
          ) : invitable.length > 0 ? (
            <div>
              <button type="button" className="btn btn--sm" onClick={() => setInviting(true)}>Invite a friend</button>
            </div>
          ) : friendsStatus === 'loading' ? (
            <p className="friends__hint">Loading your friends…</p>
          ) : friendsStatus === 'error' ? (
            <div className="notice notice--error" role="alert">
              <span>{friendsError}</span>
              <button type="button" className="btn btn--sm" onClick={loadFriends}>Try again</button>
            </div>
          ) : friends.length === 0 ? (
            <div className="notice" role="status">
              <span>You need a friend to invite.</span>
              <a className="btn btn--sm" href="#/friends">Find friends</a>
            </div>
          ) : (
            <p className="friends__hint">All your friends are already in this blend or invited.</p>
          )}
        </section>
      </div>

      {confirm && (
        <ConfirmDialog
          title={confirm.kind === 'remove' ? `Remove ${confirm.target.username}?` : `Cancel the invite to ${confirm.target.username}?`}
          confirmLabel={confirm.kind === 'remove' ? 'Remove' : 'Cancel invite'}
          cancelLabel={confirm.kind === 'remove' ? 'Keep them' : 'Keep invite'}
          busy={confirmBusy}
          error={confirmError}
          onConfirm={runConfirmed}
          onCancel={cancelConfirmation}
        >
          {confirm.kind === 'remove' ? (
            <p>
              {confirm.target.username} will leave this blend and stop seeing its picks. Compatibility and recommendations
              update without them. You can invite them again later.
            </p>
          ) : (
            <p>{confirm.target.username} won't be able to join with this invite. You can invite them again later.</p>
          )}
        </ConfirmDialog>
      )}
    </div>
  )
}
