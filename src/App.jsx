import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import './App.css'
import './Mobile.css'
import MovieDetails from './components/MovieDetails.jsx'
import RecsUnlockedDialog from './components/RecsUnlockedDialog.jsx'
import { TrailerProvider } from './components/TrailerPlayer.jsx'
import SearchDialog from './components/SearchDialog.jsx'
import CompareView from './features/ranking/CompareView.jsx'
import { BLEND_MAX_MEMBERS } from './features/blends/blends.js'
import { justUnlockedRecs } from './features/recommendations/unlockNotice.js'
import TopNav from './components/TopNav.jsx'
import { PageStatus, SignInPrompt } from './components/SignInPrompt.jsx'
import { getMovie } from './lib/localStore.js'
import { PUBLIC_PAGES } from './lib/pages.js'
import { onNavigate, startNavMemory } from './lib/navMemory.js'
import { isUpcoming } from './lib/releaseDates.js'
import { rememberReturn, takeReturn } from './lib/returnTo.js'
import { parseHash } from './lib/route.js'
import { loadMyList } from './lib/supabaseStore.js'
import { useAccount } from './lib/useMyList.js'
import ForYouPage from './pages/ForYouPage.jsx'
import HomePage from './pages/HomePage.jsx'
import LoginPage from './pages/LoginPage.jsx'
import MyListPage from './pages/MyListPage.jsx'
import ReviewPage from './pages/ReviewPage.jsx'
import UserListPage from './pages/UserListPage.jsx'
import UserProfilePage from './pages/UserProfilePage.jsx'
import WatchlistPage from './pages/WatchlistPage.jsx'

// Pages most visitors never open load on demand to keep the first download small.
const BlendDetailPage = lazy(() => import('./features/blends/BlendDetailPage.jsx'))
const BlendsPage = lazy(() => import('./features/blends/BlendsPage.jsx'))
const CommunityPage = lazy(() => import('./pages/CommunityPage.jsx'))
const ModerationPage = lazy(() => import('./pages/ModerationPage.jsx'))
const FriendsPage = lazy(() => import('./pages/FriendsPage.jsx'))
const ProfilePage = lazy(() => import('./pages/ProfilePage.jsx'))

// Pages live in the URL hash (#/my-list, #/u/name) so refresh and
// back/forward work without a router or any server config on Vercel.
// Movie Blend stays in the nav when logged out as a teaser, so its sign-in
// screen says what a blend is instead of the generic ranking copy.
const BLEND_SIGN_IN = {
  title: 'Find a movie your whole group will like',
  text:
    `Blend your rankings with up to ${BLEND_MAX_MEMBERS - 1} friends and SceneIt picks movies ` +
    "the group loves that someone hasn't seen yet.",
}

function navigate(id) {
  window.location.hash = `/${id}`
}

function App() {
  const account = useAccount()
  const signedIn = account.status === 'ready'
  const [route, setRoute] = useState(() => parseHash(window.location.hash))
  const page = route.page
  const resumeAfterLogin = useRef(null)
  // null | { mode: 'rank', query }
  const [search, setSearch] = useState(null)
  const closeSearch = useCallback(() => setSearch(null), [])
  // Movie being placed head-to-head: { movie, rerank }
  const [ranking, setRanking] = useState(null)
  const [justRanked, setJustRanked] = useState(null)
  const [detailsId, setDetailsId] = useState(null)
  const openDetails = useCallback((id) => setDetailsId(id), [])
  const closeDetails = useCallback(() => setDetailsId(null), [])
  const detailsMovie = detailsId ? getMovie(detailsId) : null

  // Watch the ranked count and announce recommendations the moment it
  // reaches the unlock line. The count is forgotten when the user changes,
  // so loading someone's existing list never counts as "just unlocked".
  const rankedCount = account.tiers.reduce((n, tier) => n + tier.length, 0)
  const userId = account.status === 'ready' ? account.user?.id : null
  const lastCount = useRef({ userId: null, count: null })
  const [recsUnlocked, setRecsUnlocked] = useState(false)
  useEffect(() => {
    if (!userId) return
    const prev = lastCount.current.userId === userId ? lastCount.current.count : null
    lastCount.current = { userId, count: rankedCount }
    if (justUnlockedRecs(prev, rankedCount)) setRecsUnlocked(true)
  }, [userId, rankedCount])
  const closeRecsUnlocked = useCallback(() => setRecsUnlocked(false), [])

  function openAuth(mode, intent = {}) {
    if (page !== 'login' && page !== 'signup') {
      rememberReturn({ hash: window.location.hash || '#/home', ...intent })
    }
    navigate(mode)
  }

  function leaveAuth(event) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    takeReturn()
    window.location.replace('#/home')
  }

  // Resume the exact page and requested action after signing in.
  function requireAccount(intent, go) {
    if (signedIn) return go()
    openAuth('login', intent)
    return undefined
  }

  const openRankSearch = () => requireAccount({ action: 'rank' }, () => setSearch({ mode: 'rank', query: '' }))

  const signInToBookmark = (movie) => requireAccount({ action: 'details', movieId: movie.id }, () => {})

  // Picking a movie in search starts the head-to-head flow for it. A movie
  // that isn't out yet can't be ranked: its details (release date, bookmark)
  // open instead.
  function startRanking(movie) {
    if (isUpcoming(movie)) {
      setSearch(null)
      setDetailsId(movie.id)
      return
    }
    requireAccount({ action: 'details', movieId: movie.id }, () => {
      setSearch(null)
      setDetailsId(null)
      setRanking({ movie, rerank: false })
    })
  }

  function startRerank(movie) {
    requireAccount({ action: 'details', movieId: movie.id }, () => {
      setDetailsId(null)
      setRanking({ movie, rerank: true })
    })
  }

  function finishRanking({ next }) {
    setJustRanked(ranking.movie.id)
    setRanking(null)
    if (next === 'search') setSearch({ mode: 'rank', query: '' })
    else navigate('my-list')
  }

  // Back and forward restore the page as it was (scroll position, loaded
  // lists); a link click opens the new page at the top. See lib/navMemory.js.
  useEffect(() => startNavMemory(), [])
  useEffect(() => {
    const onHash = () => {
      onNavigate()
      const next = parseHash(window.location.hash)
      setRoute(next)
      if (next.page === 'login' || next.page === 'signup') {
        setSearch(null)
        setDetailsId(null)
        setRanking(null)
        setRecsUnlocked(false)
      }
      const pending = resumeAfterLogin.current
      resumeAfterLogin.current = null
      if (pending?.hash !== window.location.hash) return
      if (pending.action === 'rank') setSearch({ mode: 'rank', query: '' })
      else if (pending.action === 'details' && pending.movieId && getMovie(pending.movieId)) setDetailsId(pending.movieId)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // Once logged in there's nothing to do on the login page: go back to what
  // the user was doing before, or home.
  useEffect(() => {
    if (!signedIn || (page !== 'login' && page !== 'signup')) return
    const intent = takeReturn() ?? {}
    const hash = typeof intent.hash === 'string' && intent.hash.startsWith('#/')
      ? intent.hash
      : `#/${intent.page ?? 'home'}`
    const destination = ['login', 'signup'].includes(parseHash(hash).page) ? '#/home' : hash
    resumeAfterLogin.current = { ...intent, hash: destination }
    // Replace the login entry so Back doesn't land on a completed form.
    window.location.replace(destination)
  }, [signedIn, page])

  const needsAccount = !PUBLIC_PAGES.has(page)
  const loginPage = page === 'login' || page === 'signup'

  return (
    // One trailer player for the whole app; nothing plays during a head-to-head comparison.
    <TrailerProvider disabled={Boolean(ranking)}>
    <div className={loginPage ? "app app--auth" : "app"}>
      <TopNav
        current={page === 'blend' ? 'blends' : page === 'review' ? 'community' : page}
        account={account}
        onNavigate={navigate}
        onOpen={openDetails}
        onRank={openRankSearch}
        onLogin={() => openAuth('login')}
        onSignUp={() => openAuth('signup')}
      />
      <main className="main">
        <Suspense fallback={<PageStatus>Loading page…</PageStatus>}>
        {needsAccount && account.status === 'loading' ? (
          <PageStatus>Loading your account…</PageStatus>
        ) : needsAccount && account.status === 'signed-out' ? (
          <SignInPrompt {...(page === 'blends' || page === 'blend' ? BLEND_SIGN_IN : {})} onLogin={() => openAuth('login')} onSignUp={() => openAuth('signup')} />
        ) : needsAccount && account.status === 'error' ? (
          <PageStatus error onRetry={loadMyList}>{account.error}</PageStatus>
        ) : loginPage ? (
          <LoginPage key={page} initialMode={page === 'signup' ? 'signup' : 'login'} onExit={leaveAuth} />
        ) : page === 'profile' ? (
          <ProfilePage account={account} onOpen={openDetails} onNavigate={navigate} onRank={startRanking} />
        ) : page === 'user' ? (
          <UserProfilePage username={route.username} account={account} onOpen={openDetails} watchedWith={route.watchedWith ?? null} />
        ) : page === 'review' ? (
          <ReviewPage key={route.reviewId} reviewId={route.reviewId} commentId={route.commentId ?? null} account={account} onOpen={openDetails} />
        ) : page === 'user-list' ? (
          <UserListPage username={route.username} account={account} onOpen={openDetails} />
        ) : page === 'user-watchlist' ? (
          <UserListPage username={route.username} account={account} onOpen={openDetails} watchlist />
        ) : page === 'watchlist' ? (
          <WatchlistPage onOpen={openDetails} onRank={startRanking} />
        ) : page === 'my-list' ? (
          <MyListPage onAdd={openRankSearch} onRerank={startRerank} onOpen={openDetails} highlightId={justRanked} />
        ) : page === 'for-you' ? (
          <ForYouPage onOpen={openDetails} onAdd={openRankSearch} />
        ) : page === 'friends' ? (
          <FriendsPage />
        ) : page === 'blends' ? (
          <BlendsPage onRank={openRankSearch} />
        ) : page === 'blend' ? (
          <BlendDetailPage key={route.blendId} blendId={route.blendId} onOpen={openDetails} />
        ) : page === 'moderation' ? (
          <ModerationPage account={account} />
        ) : page === 'community' ? (
          <CommunityPage tab={route.tab} account={account} onOpen={openDetails} onBookmarkSignIn={signInToBookmark} />
        ) : (
          <HomePage account={account} onOpen={openDetails} onRank={openRankSearch} onNavigate={navigate} onBookmarkSignIn={signInToBookmark} />
        )}
        </Suspense>
        <footer className="credit">
          Movie data from <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer">TMDB</a>.
          This product uses the TMDB API but is not endorsed or certified by TMDB.
          IMDb and Rotten Tomatoes scores via <a href="https://www.omdbapi.com" target="_blank" rel="noreferrer">OMDb</a>.
        </footer>
      </main>
      {search && (
        <SearchDialog
          initialQuery={search.query}
          signedIn={signedIn}
          onClose={closeSearch}
          onPick={startRanking}
          onOpen={openDetails}
        />
      )}
      {detailsMovie && (
        <MovieDetails movie={detailsMovie} signedIn={signedIn} onClose={closeDetails} onRank={startRanking} onRerank={startRerank} onSignIn={signInToBookmark} />
      )}
      {/* Waits for the ranking result screen to close so it doesn't cover it. */}
      {recsUnlocked && !ranking && (
        <RecsUnlockedDialog
          onClose={closeRecsUnlocked}
          onSeeRecs={() => {
            setRecsUnlocked(false)
            setSearch(null)
            setDetailsId(null)
            navigate('for-you')
          }}
        />
      )}
      {ranking && (
        <CompareView
          key={`${ranking.movie.id}-${ranking.rerank}`}
          movie={ranking.movie}
          rerank={ranking.rerank}
          onSignIn={() => openAuth('login', { action: 'details', movieId: ranking.movie.id })}
          onClose={() => setRanking(null)}
          onRankAnother={ranking.rerank ? undefined : () => finishRanking({ next: 'search' })}
          onSeeList={() => finishRanking({ next: 'list' })}
        />
      )}
    </div>
    </TrailerProvider>
  )
}

export default App
