import CommunityBackground from '../components/CommunityBackground.jsx'
import ReviewsFeed from '../components/ReviewsFeed.jsx'
import Segmented from '../components/Segmented.jsx'
import { communityHref } from '../lib/route.js'
import LeaderboardPage from './LeaderboardPage.jsx'
import './ProfilePage.css' // review editor and comment styles used by the cards
import './Community.css'

const TABS = [
  { id: 'reviews', label: 'Reviews' },
  { id: 'leaderboard', label: 'Leaderboard' },
]

// The Community page: what people are saying (Reviews, the default) and what
// they're ranking (the movie Leaderboard). The tab is part of the address
// (#/community, #/community/leaderboard), so Back returns to the tab you were
// on and the old #/leaderboard link still works.
//
// Both tabs sit on the same cinematic backdrop (CommunityBackground). The
// Reviews / Leaderboard switch is a compact pill at the top right of the
// content column, level with the page title, so the title keeps its place.
export default function CommunityPage({ tab, account, onOpen, onBookmarkSignIn }) {
  const current = tab === 'leaderboard' ? 'leaderboard' : 'reviews'
  return (
    <div className={`community cm cm--${current}`}>
      <CommunityBackground variant={current} />
      <div className="cm__column">
        <div className="community__tabs cm__tabs">
          <Segmented
            label="Community sections"
            options={TABS}
            value={current}
            onChange={(id) => {
              window.location.hash = communityHref(id).slice(1)
            }}
          />
        </div>
        {current === 'leaderboard' ? <LeaderboardPage onOpen={onOpen} signedIn={account?.status === 'ready'} onBookmarkSignIn={onBookmarkSignIn} /> : <ReviewsFeed account={account} onOpen={onOpen} />}
      </div>
    </div>
  )
}
