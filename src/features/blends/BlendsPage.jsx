import { useEffect, useRef, useState } from 'react'
import { loadFriends } from '../../lib/friends.js'
import { posterUrl } from '../../lib/localStore.js'
import { blendHref } from '../../lib/route.js'
import { useFriendGroups, useFriends } from '../../lib/useFriends.js'
import { useMyList } from '../../lib/useMyList.js'
import {
  BLEND_MAX_MEMBERS,
  BLEND_MIN_RANKINGS,
  blendDisplayName,
  createBlend,
  loadBlends,
  loadSummaries,
  openInvites,
  respondToInvite,
  setBlendNotice,
} from './blends.js'
import { BlendAvatars, BlendCover, CompatibilityMeter, KitIcon, SectionHead } from './BlendParts.jsx'
import BlendScene from './BlendScene.jsx'
import CreateBlendForm from './CreateBlendForm.jsx'
import { useBlends, useBlendSummaries } from './useBlends.js'
import './movieBlend.css'

function openBlend(blendId) {
  window.location.hash = blendHref(blendId)
}

// The Movie Blend overview: invites waiting for you, your blends with their
// compatibility and first picks, and a way to start a new one.
export default function BlendsPage({ onRank }) {
  const { status, blends, invites: allInvites, error, notice } = useBlends()
  const summaries = useBlendSummaries()
  const { status: friendsStatus, error: friendsError } = useFriends()
  const { friends } = useFriendGroups()
  const rankedCount = useMyList().length
  const [creating, setCreating] = useState(false)
  const newBlendButton = useRef(null)
  const restoreCreateFocus = useRef(false)
  const [busyInvite, setBusyInvite] = useState(null)
  // { text, retry } shown after an invite answer fails
  const [flash, setFlash] = useState(null)
  const invites = openInvites(allInvites)

  // Not in a blend and no invite waiting. Only known once the first load is done.
  const hasNothingYet = status === 'ready' && blends.length === 0 && invites.length === 0
  const needsRankings = rankedCount < BLEND_MIN_RANKINGS
  const needsFriends = friendsStatus === 'ready' && friends.length === 0
  const canCreate = !needsRankings && friendsStatus === 'ready' && friends.length > 0

  // Someone may have invited you, or joined one of your blends, since the last
  // load. Blends already on screen stay there while this runs.
  useEffect(() => {
    loadBlends()
  }, [])

  useEffect(() => {
    if (creating || !restoreCreateFocus.current) return
    restoreCreateFocus.current = false
    newBlendButton.current?.focus()
  }, [creating])

  async function respond(invite, accept) {
    if (busyInvite) return
    setBusyInvite(invite.id)
    setFlash(null)
    try {
      const blendId = await respondToInvite(invite.id, accept)
      if (accept) openBlend(blendId)
    } catch (e) {
      // Only connection failures are worth retrying. A full or expired invite won't change.
      setFlash({ text: e.message, retry: e.code ? null : () => respond(invite, accept) })
    } finally {
      setBusyInvite(null)
    }
  }

  async function create(friendIds) {
    openBlend(await createBlend(friendIds))
  }

  return (
    <section className="mb mb--overview" aria-labelledby="mb-title">
      <BlendScene />
      <div className="mb-wrap">
        <header className="mb-head">
          <div>
            <h1 className="mb-head__title" id="mb-title">Movie <em>Blend</em></h1>
            <p className="mb-head__sub">
              Blend your rankings with up to {BLEND_MAX_MEMBERS - 1} friends and find something to watch together.
            </p>
          </div>
          {canCreate && !creating && (
            <button type="button" className="mb-btn mb-btn--primary mb-head__new" ref={newBlendButton} onClick={() => setCreating(true)}>
              <KitIcon name="plus" size={24} />
              New Blend
            </button>
          )}
        </header>

        <div className="mb-notices" aria-live="polite">
          {notice && (
            <div className="notice" role="status">
              <span>{notice}</span>
              <button type="button" className="row__btn" onClick={() => setBlendNotice(null)}>Dismiss</button>
            </div>
          )}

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
        </div>

        {needsRankings && status === 'loading' ? null : needsRankings && hasNothingYet ? (
          <BlendLocked count={rankedCount} onRank={onRank} />
        ) : needsRankings ? (
          <div className="notice" role="status">
            <span>
              You've ranked {rankedCount} of the {BLEND_MIN_RANKINGS} movies needed to create a blend.
            </span>
            <button type="button" className="btn btn--sm" onClick={onRank}>Rank more movies</button>
          </div>
        ) : friendsStatus === 'loading' ? (
          <div className="notice" role="status"><span>Loading your friends…</span></div>
        ) : friendsStatus === 'error' ? (
          <div className="notice notice--error" role="alert">
            <span>{friendsError}</span>
            <button type="button" className="btn btn--sm" onClick={loadFriends}>Try again</button>
          </div>
        ) : needsFriends ? (
          <div className="notice" role="status">
            <span>You need at least one friend to create a blend.</span>
            <a className="btn btn--sm" href="#/friends">Find friends</a>
          </div>
        ) : null}

        {creating && canCreate && (
          <div className="mb-glass mb-panel">
            <CreateBlendForm
              title="New Blend"
              friends={friends}
              maxSelect={BLEND_MAX_MEMBERS - 1}
              submitLabel="Create and invite"
              onSubmit={create}
              onCancel={() => {
                restoreCreateFocus.current = true
                setCreating(false)
              }}
            />
          </div>
        )}

        {status === 'loading' ? (
          <div className="notice" role="status"><span>Loading your blends…</span></div>
        ) : status === 'error' ? (
          <div className="notice notice--error" role="alert">
            <span>{error}</span>
            <button type="button" className="btn btn--sm" onClick={loadBlends}>Try again</button>
          </div>
        ) : (
          <>
            {invites.length > 0 && (
              <section className="mb-section" aria-label="Invites">
                <SectionHead icon="mail" title="Invites" count={invites.length} />
                <ul className="mb-list">
                  {invites.map((invite) => (
                    <InviteCard
                      key={invite.id}
                      invite={invite}
                      busy={busyInvite === invite.id}
                      disabled={busyInvite !== null}
                      onRespond={respond}
                    />
                  ))}
                </ul>
              </section>
            )}

            {hasNothingYet && canCreate && !creating && (
              <div className="notice" role="status">
                <span>No blends yet. Start one and invite up to {BLEND_MAX_MEMBERS - 1} friends.</span>
              </div>
            )}

            {(blends.length > 0 || invites.length > 0) && (
              <section className="mb-section" aria-label="Your blends">
                <SectionHead icon="users" title="Your Blends" count={blends.length} />
                {blends.length === 0 ? (
                  <p className="mb-empty">No blends yet. Accept an invite to join one.</p>
                ) : (
                  <ul className="mb-list">
                    {blends.map((blend) => (
                      <BlendCard
                        key={blend.id}
                        blend={blend}
                        summary={summaries.byId[blend.id] ?? null}
                        summaryStatus={summaries.status}
                      />
                    ))}
                  </ul>
                )}
                {summaries.status === 'error' && (
                  <div className="notice notice--error mb-summary-error" role="alert">
                    <span>Couldn't load compatibility and previews.</span>
                    <button type="button" className="btn btn--sm" onClick={loadSummaries}>Try again</button>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </section>
  )
}

function formatDate(iso) {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? 'soon' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function InviteCard({ invite, busy, disabled, onRespond }) {
  return (
    <li className="mb-glass mb-invite">
      <span className="mb-invite__avatar" aria-hidden="true">{invite.inviterUsername.charAt(0).toUpperCase()}</span>
      <span className="mb-invite__info">
        <span className="mb-invite__name">{invite.inviterUsername} invited you</span>
        <span className="mb-meta">
          <span className="mb-meta__item">
            <KitIcon name="users" size={20} />
            {invite.memberCount} of {BLEND_MAX_MEMBERS} people
          </span>
          <span className="mb-meta__dot" aria-hidden="true">·</span>
          <span className="mb-meta__item">
            <KitIcon name="clock" size={20} />
            Expires {formatDate(invite.expiresAt)}
          </span>
        </span>
      </span>
      <span className="mb-invite__actions">
        <button type="button" className="mb-btn mb-btn--primary" disabled={disabled} aria-busy={busy} onClick={() => onRespond(invite, true)}>
          Accept
        </button>
        <button type="button" className="mb-btn mb-btn--ghost" disabled={disabled} onClick={() => onRespond(invite, false)}>
          Decline
        </button>
      </span>
    </li>
  )
}

// One blend: cover, who's in it, compatibility, its first three picks, and a
// link to open it. The whole card opens the blend (the link's hit area is
// stretched over it); the compatibility "i" sits above that.
function BlendCard({ blend, summary, summaryStatus }) {
  const name = blendDisplayName(blend.name, blend.memberUsernames)
  const members = blend.memberUsernames.map((username, i) => ({ id: blend.memberIds[i] ?? null, username }))
  const loading = !summary && (summaryStatus === 'loading' || summaryStatus === 'idle')
  const preview = summary?.preview ?? []
  const more = summary ? Math.max(0, summary.total - preview.length) : 0

  return (
    <li className="mb-glass mb-card">
      <BlendCover blendId={blend.id} className="mb-card__cover" />
      <div className="mb-card__meta">
        <h3 className="mb-card__name" title={name}>{name}</h3>
        <p className="mb-meta">
          <span className="mb-meta__item">
            <KitIcon name="users" size={20} />
            {blend.memberCount} of {BLEND_MAX_MEMBERS} people
          </span>
          <span className="mb-meta__dot" aria-hidden="true">·</span>
          <span className="mb-meta__item mb-meta__owner">
            <KitIcon name="crown" size={20} />
            <span className="mb-ellipsis">Owner: {blend.ownerUsername}</span>
          </span>
        </p>
        <BlendAvatars members={members} size={40} />
      </div>
      <span className="mb-card__divider" aria-hidden="true" />
      <div className="mb-card__compat">
        <CompatibilityMeter compatibility={summary?.compatibility ?? null} loading={loading} />
      </div>
      <div className="mb-card__previews">
        {loading ? (
          Array.from({ length: 3 }, (_, i) => <span key={i} className="mb-thumb mb-thumb--loading" aria-hidden="true" />)
        ) : preview.length ? (
          <>
            <ul className="mb-thumbs" aria-label="First recommendations">
              {preview.map((movie) => (
                <li key={movie.id} className="mb-thumb">
                  {posterUrl(movie, 'w185') ? (
                    <img src={posterUrl(movie, 'w185')} alt={movie.title} loading="lazy" decoding="async" />
                  ) : (
                    <span className="mb-thumb__blank">{movie.title}</span>
                  )}
                </li>
              ))}
            </ul>
            {more > 0 && (
              <span className="mb-more" aria-label={`${more} more ${more === 1 ? 'recommendation' : 'recommendations'}`}>
                +{more}
              </span>
            )}
          </>
        ) : summary ? (
          <span className="mb-previews__none">{blend.memberCount < 2 ? 'Picks appear once a friend joins' : 'No picks yet'}</span>
        ) : null}
      </div>
      <span className="mb-card__divider" aria-hidden="true" />
      <a className="mb-btn mb-btn--primary mb-card__open" href={blendHref(blend.id)} aria-label={`Open Blend: ${name}`}>
        <KitIcon name="play" size={20} />
        Open Blend
      </a>
    </li>
  )
}

// What a blend is and how far you are from making one. Shown instead of an
// empty "Your blends: 0" list. Joining a friend's blend needs no rankings, so
// that's a quiet second line rather than the headline.
function BlendLocked({ count, onRank }) {
  return (
    <div className="empty blend-locked mb-glass">
      <h2 className="empty__title">Rank {BLEND_MIN_RANKINGS} movies to start a blend</h2>
      <p className="blend-locked__how">
        <span>Rank movies</span>
        <span aria-hidden="true">→</span>
        <span>Invite friends</span>
        <span aria-hidden="true">→</span>
        <span>Get group picks</span>
      </p>
      <div
        className="unlock__bar unlock__bar--wide"
        role="progressbar"
        aria-label="Movies ranked toward creating a blend"
        aria-valuemin={0}
        aria-valuemax={BLEND_MIN_RANKINGS}
        aria-valuenow={Math.min(count, BLEND_MIN_RANKINGS)}
      >
        <span style={{ width: `${(Math.min(count, BLEND_MIN_RANKINGS) / BLEND_MIN_RANKINGS) * 100}%` }} />
      </div>
      <p className="empty__note">{count}/{BLEND_MIN_RANKINGS} ranked</p>
      <button type="button" className="btn btn--accent" onClick={onRank}>Rank more movies</button>
      <p className="empty__note">You can still join a friend's blend if they invite you.</p>
    </div>
  )
}
