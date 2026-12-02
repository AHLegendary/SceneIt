import { useMemo } from 'react'
import Watchlist from '../components/Watchlist.jsx'
import { ArtIcon, CineStage } from '../features/library/CineStage.jsx'
import { useMyTiers } from '../lib/useMyList.js'
import { retryMyWatchlist, useMyWatchlist } from '../lib/useWatchlist.js'
import { removeFromWatchlist } from '../lib/watchlist.js'
import './ProfilePage.css'

// Your whole watchlist, at #/watchlist. The profile shows the first few.
// `onRank` starts ranking a movie you've watched. The cinema stage (curtains,
// projector, popcorn, seats) is one supplied background plate behind the list.
export default function WatchlistPage({ onOpen, onRank }) {
  const tiers = useMyTiers()
  const { status, movies } = useMyWatchlist()
  const rankedIds = useMemo(() => new Set(tiers.flat().map((m) => m.id)), [tiers])

  return (
    <CineStage art="watchlist" className="cine-watchlist">
      <section className="page">
        <header className="page__head">
          <div>
            <a className="profile__link uprofile__back" href="#/profile">← Back to your profile</a>
            <h1 className="page__title cine-title">
              <ArtIcon name="watchlist-bookmark" size={44} className="cine-title__lead" />
              Your watchlist
              <ArtIcon name="watchlist-yellow-ticks" size={40} className="cine-title__ticks" />
            </h1>
          </div>
        </header>
        <Watchlist status={status} movies={movies} rankedIds={rankedIds} onRetry={retryMyWatchlist} onOpen={onOpen} onRemove={removeFromWatchlist} onRank={onRank} heading={false} />
      </section>
    </CineStage>
  )
}
