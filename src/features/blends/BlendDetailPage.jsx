import { useEffect, useMemo, useRef, useState } from 'react'
import { useAccount } from '../../lib/useMyList.js'
import {
  BLEND_GONE,
  BLEND_MAX_MEMBERS,
  blendDisplayName,
  fetchBlendDetail,
  leaveBlend,
  loadBlends,
  setBlendNotice,
} from './blends.js'
import { BlendAvatars, BlendCover, CompatibilityMeter, ConfirmDialog, KitIcon } from './BlendParts.jsx'
import BlendPosterRow from './BlendPosterRow.jsx'
import { displayRows } from './blendRecs.js'
import BlendScene from './BlendScene.jsx'
import ManageGroupDialog from './ManageGroupDialog.jsx'
import { useBlends } from './useBlends.js'
import './movieBlend.css'

// Back to the overview, explaining why. Used when the blend has been deleted or
// the user is no longer in it (left in another tab, removed by the owner).
function returnToBlends() {
  setBlendNotice(BLEND_GONE)
  loadBlends()
  window.location.hash = '/blends'
}

// One blend: header with members and compatibility, leaving, the owner's
// Manage Blend, and the two recommendation rows.
export default function BlendDetailPage({ blendId, onOpen }) {
  const userId = useAccount().user?.id ?? null
  const storeBlend = useBlends().blends.find((b) => b.id === blendId) ?? null
  const [attempt, setAttempt] = useState(0) // bumped to reload
  // { blendId, detail, error }: says which blend the result is for, so moving
  // between blends shows "Loading" instead of the previous one.
  const [result, setResult] = useState(null)
  const [confirmLeave, setConfirmLeave] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [leaveError, setLeaveError] = useState(null)
  const [managing, setManaging] = useState(false)
  const manageButton = useRef(null)
  const leaveButton = useRef(null)
  // { text, retry } shown after leaving fails
  const [flash, setFlash] = useState(null)

  useEffect(() => {
    let current = true
    fetchBlendDetail(blendId).then(
      (detail) => {
        if (!current) return
        if (detail) setResult({ blendId, detail, error: null })
        else returnToBlends()
      },
      (error) => {
        if (!current) return
        if (error.code === 'blend_not_found') returnToBlends()
        else setResult({ blendId, detail: null, error: error.message })
      },
    )
    return () => {
      current = false
    }
  }, [blendId, attempt])

  const loaded = result?.blendId === blendId ? result : null
  const detail = loaded?.detail ?? null
  const rows = useMemo(() => displayRows(detail?.recommendations ?? []), [detail])

  async function leave() {
    setLeaving(true)
    setLeaveError(null)
    setFlash(null)
    try {
      await leaveBlend(blendId)
      window.location.hash = '/blends'
    } catch (e) {
      if (e.code === 'blend_not_found') return returnToBlends()
      setConfirmLeave(false)
      setFlash({ text: e.message, retry: e.code ? null : leave })
      setLeaving(false)
    }
  }

  if (!loaded) {
    return (
      <section className="mb mb--detail">
        <BlendScene />
        <div className="mb-wrap">
          <div className="notice" role="status"><span>Loading this blend…</span></div>
        </div>
      </section>
    )
  }

  if (loaded.error) {
    return (
      <section className="mb mb--detail">
        <BlendScene />
        <div className="mb-wrap">
          <div className="notice notice--error" role="alert">
            <span>{loaded.error}</span>
            <button type="button" className="btn btn--sm" onClick={() => { setResult(null); setAttempt((n) => n + 1) }}>
              Try again
            </button>
          </div>
          <a className="mb-back" href="#/blends"><KitIcon name="back" size={18} />Back to Movie Blend</a>
        </div>
      </section>
    )
  }

  const { members, sentInvites, recommendations, compatibility } = detail
  const owner = members.find((m) => m.isOwner) ?? null
  const isOwner = Boolean(owner && owner.id === userId)
  const name = blendDisplayName(storeBlend?.name, members.map((m) => m.username))

  return (
    <section className="mb mb--detail" aria-labelledby="mb-blend-title">
      <BlendScene />
      <div className="mb-wrap">
        <a className="mb-back" href="#/blends"><KitIcon name="back" size={18} />Movie Blend</a>

        <header className="mb-hero">
          <BlendCover blendId={blendId} className="mb-hero__cover" />
          <div className="mb-hero__meta">
            <h1 className="mb-hero__title" id="mb-blend-title" title={name}>{name}</h1>
            <p className="mb-meta">
              <span className="mb-meta__item">{members.length} of {BLEND_MAX_MEMBERS} people</span>
              {owner && (
                <>
                  <span className="mb-meta__dot" aria-hidden="true">·</span>
                  <span className="mb-meta__item mb-meta__owner">
                    <KitIcon name="crown" size={20} className="mb-crown" filled />
                    <span className="mb-ellipsis">Owner: {owner.username}</span>
                  </span>
                </>
              )}
            </p>
            <BlendAvatars members={members} size={48} />
          </div>
          <span className="mb-hero__divider" aria-hidden="true" />
          <div className="mb-hero__compat">
            <CompatibilityMeter compatibility={compatibility} size="lg" />
          </div>
          <span className="mb-hero__divider" aria-hidden="true" />
          <div className="mb-hero__actions">
            <button type="button" className="mb-btn mb-btn--dark" ref={leaveButton} onClick={() => { setLeaveError(null); setConfirmLeave(true) }}>
              Leave blend
            </button>
            {isOwner && (
              <button type="button" className="mb-btn mb-btn--outline" ref={manageButton} aria-haspopup="dialog" onClick={() => setManaging(true)}>
                <KitIcon name="manage" size={22} />
                Manage Blend
              </button>
            )}
          </div>
        </header>

        {flash && (
          <div className="notice notice--error" role="alert">
            <span>{flash.text}</span>
            {flash.retry ? (
              <button type="button" className="btn btn--sm" onClick={flash.retry}>Try again</button>
            ) : (
              <button type="button" className="row__btn" onClick={() => setFlash(null)}>Dismiss</button>
            )}
          </div>
        )}

        <section className="mb-recs" aria-label="Recommendations">
          {recommendations.length > 0 ? (
            <>
              {rows.loved.length > 0 && (
                <BlendPosterRow
                  title="Recommended for your group"
                  subtitle={rows.lovedSubtitle}
                  icon="heart"
                  items={rows.loved}
                  members={members}
                  onOpen={onOpen}
                />
              )}
              {rows.discoveries.length > 0 && (
                <BlendPosterRow
                  title="Discoveries for your group"
                  subtitle="Picks we think you'll all enjoy together"
                  icon="sparkles"
                  items={rows.discoveries}
                  members={members}
                  onOpen={onOpen}
                />
              )}
            </>
          ) : members.length < 2 ? (
            <div className="notice" role="status">
              <span>Recommendations appear once a friend joins this blend.</span>
            </div>
          ) : (
            <div className="notice" role="status">
              <span>Not enough ranking data yet. Recommendations need movies your group likes that someone hasn't seen.</span>
              <a className="btn btn--sm" href="#/my-list">Rank more movies</a>
            </div>
          )}
        </section>
      </div>

      {confirmLeave && (
        <ConfirmDialog
          title={isOwner ? `Disband ${name}?` : `Leave ${name}?`}
          confirmLabel={isOwner ? 'Disband blend' : 'Leave blend'}
          cancelLabel="Stay"
          busy={leaving}
          error={leaveError}
          onConfirm={leave}
          onCancel={() => {
            setConfirmLeave(false)
            leaveButton.current?.focus({ preventScroll: true })
          }}
        >
          {isOwner ? (
            <p>
              You own this blend. Leaving disbands it for everyone: {members.length > 1 ? `all ${members.length} members lose it` : 'it is deleted'} and
              open invites are cancelled. You can't undo this.
            </p>
          ) : (
            <p>You'll stop seeing this blend and its picks. The owner can invite you again later.</p>
          )}
        </ConfirmDialog>
      )}

      {managing && isOwner && (
        <ManageGroupDialog
          blendId={blendId}
          name={storeBlend?.name ?? null}
          members={members}
          sentInvites={sentInvites}
          ownerId={owner.id}
          onChanged={() => setAttempt((n) => n + 1)}
          onGone={returnToBlends}
          onClose={() => {
            setManaging(false)
            manageButton.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </section>
  )
}
