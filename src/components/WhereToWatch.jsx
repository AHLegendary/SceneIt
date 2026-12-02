import { useEffect, useState } from 'react'
import { imageUrl } from '../lib/localStore.js'
import { getProviders } from '../lib/movies.js'

const GROUPS = [['stream', 'Stream'], ['rent', 'Rent'], ['buy', 'Buy']]
const CREDIT = 'Options and prices by JustWatch, via TMDb.'

// Where to watch a movie in the US: the services that stream it, rent it and sell
// it, as logos. Each logo goes to TMDb's page, which links to the service. The
// section is always there, so a missing answer is never mistaken for "nowhere":
// it says when it's still checking, when no service has the movie, and when the
// lookup failed (with a retry). tmdbId null = nothing to look the movie up by.
export default function WhereToWatch({ tmdbId }) {
  // Keyed by movie (and attempt), so an answer for a previous movie is never shown.
  const [loaded, setLoaded] = useState(null) // { tmdbId, attempt, found } | { tmdbId, attempt, failed }
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!tmdbId) return undefined
    let current = true
    getProviders(tmdbId).then(
      (found) => current && setLoaded({ tmdbId, attempt, found }),
      // 404 / 400: TMDb doesn't know this id, so there's nothing to look up
      // (like the IMDb / Rotten Tomatoes tiles). Anything else is a failure.
      (error) => current && setLoaded({ tmdbId, attempt, ...(error?.status === 404 || error?.status === 400 ? { missing: true } : { failed: true }) }),
    )
    return () => {
      current = false
    }
  }, [tmdbId, attempt])

  const answer = loaded?.tmdbId === tmdbId && loaded.attempt === attempt ? loaded : null
  const info = answer?.found ?? null
  const groups = GROUPS.filter(([key]) => info?.[key]?.length)

  let body
  if (!tmdbId || answer?.missing) {
    body = <p className="watchwhere__state">Not available for this movie.</p>
  } else if (!answer) {
    body = (
      <p className="watchwhere__state watchwhere__state--loading" role="status" aria-busy="true">
        Checking streaming, rental and purchase options…
      </p>
    )
  } else if (answer.failed) {
    body = (
      <p className="watchwhere__state watchwhere__state--failed">
        Couldn&apos;t load where to watch right now.
        <button type="button" className="watchwhere__retry" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
      </p>
    )
  } else if (!groups.length) {
    body = (
      <>
        <p className="watchwhere__state">Not streaming, for rent or for sale in the US right now.</p>
        <p className="watchwhere__credit">{CREDIT}</p>
      </>
    )
  } else {
    body = (
      <>
        {groups.map(([key, label]) => (
          <div key={key} className="watchwhere__group">
            <span className="watchwhere__label">{label}</span>
            <ul className="watchwhere__logos">
              {info[key].map((provider) => (
                <li key={provider.id}>
                  <a
                    href={info.link}
                    target="_blank"
                    rel="noreferrer"
                    title={`${provider.name} (${label.toLowerCase()})`}
                    aria-label={`${provider.name}, ${label.toLowerCase()}, opens TMDb`}
                  >
                    {provider.logo_path ? (
                      <img src={imageUrl(provider.logo_path, 'w92')} alt="" />
                    ) : (
                      <span>{provider.name}</span>
                    )}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <p className="watchwhere__credit">{CREDIT}</p>
      </>
    )
  }

  return (
    <section className="watchwhere" aria-label="Where to watch">
      <h3 className="watchwhere__title">Where to watch</h3>
      {body}
    </section>
  )
}
