import { useMemo, useState } from 'react'
import FriendAction from '../components/FriendAction.jsx'
import Icon from '../components/Icon.jsx'
import ProfileHighlights from '../components/ProfileHighlights.jsx'
import RecentlyRanked from '../components/RecentlyRanked.jsx'
import Watchlist, { WATCHLIST_PREVIEW } from '../components/Watchlist.jsx'
import WatchedWithFriends from '../components/WatchedWithFriends.jsx'
import { ArtIcon, CineStage } from '../features/library/CineStage.jsx'
import { useWatchedWithFriends } from '../lib/mentions.js'
import { userListHref, userWatchlistHref } from '../lib/route.js'
import { rememberReturn } from '../lib/returnTo.js'
import { profileImageUrl } from '../lib/profileMedia.js'
import { useProfileLookup } from '../lib/useProfileLookup.js'
import { useUserTiers } from '../lib/useUserTiers.js'
import { useUserWatchlist } from '../lib/useWatchlist.js'
import './ProfilePage.css'

const LOAD_ERROR = "Couldn't load this profile. Check your connection and try again."

// Someone else's profile, at #/u/<username>.
//   public (or you're friends)  -> pronouns, bio, and their top movies
//   private, you're logged in   -> a private notice with an Add friend button
//   private, logged out         -> can't tell it apart from a missing user
// `watchedWith` (a TMDb id, from #/u/<name>/watched-with/<id>) scrolls to that
// movie in their "Watched with friends" row and flashes it.
function logIn() {
  rememberReturn({ hash: window.location.hash })
  window.location.hash = '/login'
}

export default function UserProfilePage({ username, account, onOpen, watchedWith = null }) {
  const { view, relation, friendsReady, signedIn, retry } = useProfileLookup(username, account, '/profile')
  const list = useUserTiers(view.kind === 'profile' ? view.profile.id : null)
  const watchlist = useUserWatchlist(view.kind === 'profile' ? view.profile.id : null)
  const watched = useWatchedWithFriends(view.kind === 'profile' ? view.profile.id : null)
  const rankedIds = useMemo(() => new Set(list.tiers.flat().map((m) => m.id)), [list.tiers])
  const known = view.profile ?? view.user
  const profile = view.kind === 'profile' ? view.profile : null
  // Profile pictures live in storage keyed by user id; fall back to the
  // initial when there isn't one (the image fails to load).
  const [missingAvatarId, setMissingAvatarId] = useState(null)
  const avatar = profileImageUrl(profile?.id, 'avatar')

  // Same fixed header art as your own profile (no custom banners).
  const heading = (
    <>
      {signedIn && (
        <a className="profile__link uprofile__back" href="#/friends">
          ← Back to Friends
        </a>
      )}
      <header className="profile-hero sceneit-profile-header">
        <div className="profile-hero__body">
          {avatar && missingAvatarId !== profile.id ? (
            <img className="profile-hero__avatar profile-hero__avatar--img" src={avatar} alt="" onError={() => setMissingAvatarId(profile.id)} />
          ) : (
            <span className="profile-hero__avatar" aria-hidden="true">{(known?.username ?? username).charAt(0).toUpperCase()}</span>
          )}
          <div className="profile-hero__who">
            <h1 className="page__title profile__name">{known?.username ?? username}</h1>
            {profile && (
              <>
                <p className="profile-hero__handle">
                  @{profile.username}
                  {profile.pronouns && <span className="chip">{profile.pronouns}</span>}
                  <span className="profile-hero__vis">
                    <Icon name={profile.is_public ? 'people' : 'user'} size={14} />
                    {profile.is_public ? 'Public profile' : 'Private profile, shared with friends'}
                  </span>
                </p>
                <p className={`profile-hero__bio${profile.bio ? '' : ' profile-hero__bio--empty'}`}>
                  {profile.bio || 'No bio yet.'}
                </p>
              </>
            )}
          </div>
          {profile && (signedIn ? (
            <FriendAction key={profile.id} user={profile} relation={relation} ready={friendsReady} />
          ) : (
            <button type="button" className="btn btn--sm btn--light" onClick={logIn}>
              Log in to add friends
            </button>
          ))}
        </div>
      </header>
    </>
  )

  if (view.kind === 'loading') {
    return (
      <CineStage art="profile" className="cine-profile">
        <section className="page">
          {heading}
          <p className="page__sub">Loading profile…</p>
        </section>
      </CineStage>
    )
  }

  if (view.kind === 'error') {
    return (
      <CineStage art="profile" className="cine-profile">
        <section className="page">
          {heading}
          <div className="profile__alert" role="alert">
            {LOAD_ERROR}{' '}
            <button type="button" className="profile__link" onClick={retry}>
              Try again
            </button>
          </div>
        </section>
      </CineStage>
    )
  }

  if (view.kind === 'missing') {
    return (
      <CineStage art="profile" className="cine-profile">
        <section className="page">
          {heading}
          <p className="page__sub">No one on SceneIt goes by that username.</p>
        </section>
      </CineStage>
    )
  }

  if (view.kind === 'hidden') {
    return (
      <CineStage art="profile" className="cine-profile">
        <section className="page">
          {heading}
          <div className="uprofile">
            <p className="uprofile__muted">
              This profile is private, or the user doesn't exist. Log in to find out and to add friends.
            </p>
            <button type="button" className="btn" onClick={logIn}>
              Log in
            </button>
          </div>
        </section>
      </CineStage>
    )
  }

  if (view.kind === 'private') {
    return (
      <CineStage art="profile" className="cine-profile">
        <section className="page">
          {heading}
          <div className="uprofile">
            <span className="uprofile__tag">Private profile</span>
            <p>This profile is private. Add them as a friend to see their profile.</p>
            <FriendAction key={view.user.id} user={view.user} relation={relation} ready={friendsReady} />
          </div>
        </section>
      </CineStage>
    )
  }

  return (
    <CineStage art="profile" className="cine-profile">
      <section className="page">
        {heading}
        {list.status === 'ready' && (
          <section className="profile-stats" aria-label="Profile stats">
            <a className="pstat" href={userListHref(profile.username)}>
              <span className="pstat__value">{rankedIds.size}</span>
              <span className="pstat__label">Movies ranked</span>
            </a>
          </section>
        )}
        {list.status === 'error' ? (
          <div className="profile__alert" role="alert">
            Couldn't load these movies.{' '}
            <button type="button" className="profile__link" onClick={list.retry}>
              Try again
            </button>
          </div>
        ) : list.status !== 'ready' ? (
          <p className="uprofile__muted">Loading movies…</p>
        ) : (
          <>
            <ProfileHighlights tiers={list.tiers} onOpen={onOpen} />
            <Watchlist status={watchlist.status} movies={watchlist.movies} rankedIds={rankedIds} onRetry={watchlist.retry} onOpen={onOpen} limit={WATCHLIST_PREVIEW} fullHref={userWatchlistHref(profile.username)} row headingIcon={<ArtIcon name="profile-bookmark" size={26} />} />
            <RecentlyRanked
              key={profile.id}
              userId={profile.id}
              username={profile.username}
              tiers={list.tiers}
              fullListHref={userListHref(profile.username)}
              onOpen={onOpen}
              headingIcon={<ArtIcon name="profile-clapper" size={26} />}
            />
            <WatchedWithFriends
              status={watched.status}
              items={watched.items}
              viewerId={account?.user?.id ?? null}
              onRetry={watched.retry}
              onOpen={onOpen}
              highlight={watchedWith}
            />
          </>
        )}
      </section>
    </CineStage>
  )
}
