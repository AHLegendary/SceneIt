// Movie Blend compatibility: how much a group's rankings agree, 0-100.
//
// Ported from the approved kit's reference implementation
// (resources/sceneit-movie-blend-complete/qa/compatibility.mjs) and kept
// behaviour-identical to it; tests/unit/blendCompatibility.test.js runs the
// kit's 12 cases against this file.
//
// Runs on the server only (api/_lib/blendInsights.js): it needs every member's
// rankings, which members can't read from each other. Only the group result
// and evidence counts leave the server, never anyone's list.
//
// For each pair of members:
//   * rank agreement: over the movies both ranked, every pair of movies is
//     compared. Same order or both tied = 1, one tied = 0.5, opposite = 0.
//     Needs MIN_SHARED shared movies.
//   * genre similarity: cosine of the two members' genre profiles. A movie's
//     weight is its rank percentile (top = 1), split across its genres; tied
//     movies share the average of their positions. Needs MIN_GENRE ranked
//     movies with genres from each member.
//   * both: rank counts for 0.7 x shared/FULL_SHARED (capped at 0.7), genre
//     for the rest. Fewer than FULL_SHARED shared movies = 'preliminary'.
//   * only one of them: that one alone ('rank-only' or 'genre-only').
// Group: the plain mean over every pair (1, 3, 6 or 10 pairs for 2-5
// members), only when every pair has a score. Otherwise no number at all.
//
// 70/30 and the 5/10 thresholds are product heuristics, not validated
// confidence levels. Lower rank = better (rankings.position, 0 = best tier).

export const COMPATIBILITY_OPTIONS = Object.freeze({
  minShared: 5, // shared ranked movies before rank agreement counts
  fullShared: 10, // shared ranked movies for the full 70% rank weight
  minGenre: 5, // ranked movies with genres each member needs for genre similarity
  rankWeight: 0.7, // rank agreement's share at full evidence
})

// Drops entries without an id or rank. The same movie twice with different
// ranks can't be trusted, so that throws; an exact repeat is ignored.
export function normalize(entries) {
  const byId = new Map()
  for (const e of entries ?? []) {
    if (e?.id == null || !Number.isFinite(e.rank)) continue
    const id = String(e.id)
    if (byId.has(id) && byId.get(id).rank !== e.rank) throw new Error('Conflicting duplicate rank')
    byId.set(id, { ...e, id })
  }
  return [...byId.values()]
}

// Genre -> weight, and how many movies had any genre.
export function genreProfile(entries) {
  const sorted = [...entries].sort((a, b) => a.rank - b.rank)
  const out = new Map()
  let known = 0
  for (let i = 0; i < sorted.length; ) {
    let j = i + 1
    while (j < sorted.length && sorted[j].rank === sorted[i].rank) j++
    // Tied movies (i..j-1) share the average of their positions.
    const weight = 1 - (i + (j - i - 1) / 2) / Math.max(1, sorted.length)
    for (let k = i; k < j; k++) {
      const genres = [...new Set((sorted[k].genres ?? []).map(String).filter(Boolean))]
      if (!genres.length) continue
      known++
      for (const g of genres) out.set(g, (out.get(g) ?? 0) + weight / genres.length)
    }
    i = j
  }
  return { out, known }
}

export function cosine(a, b) {
  let dot = 0
  let aa = 0
  let bb = 0
  for (const [k, v] of a) {
    aa += v * v
    dot += v * (b.get(k) ?? 0)
  }
  for (const v of b.values()) bb += v * v
  return aa && bb ? Math.min(1, Math.max(0, dot / Math.sqrt(aa * bb))) : null
}

// { score 0-1 | null, rank, genre, weight, mode, shared } for two members.
// mode: 'hybrid' | 'preliminary' | 'rank-only' | 'genre-only' | 'unavailable'
export function pairScore(a, b, options = {}) {
  const { minShared, fullShared, minGenre, rankWeight } = { ...COMPATIBILITY_OPTIONS, ...options }
  a = normalize(a)
  b = normalize(b)
  const A = new Map(a.map((e) => [e.id, e.rank]))
  const B = new Map(b.map((e) => [e.id, e.rank]))
  const ids = [...A.keys()].filter((k) => B.has(k))

  let sum = 0
  let n = 0
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const x = Math.sign(A.get(ids[i]) - A.get(ids[j]))
      const y = Math.sign(B.get(ids[i]) - B.get(ids[j]))
      sum += x === y ? 1 : x === 0 || y === 0 ? 0.5 : 0
      n++
    }
  }
  const rank = ids.length >= minShared ? sum / n : null

  const ga = genreProfile(a)
  const gb = genreProfile(b)
  const genre = ga.known >= minGenre && gb.known >= minGenre ? cosine(ga.out, gb.out) : null

  let score = null
  let weight = null
  let mode = 'unavailable'
  if (rank != null && genre != null) {
    weight = rankWeight * Math.min(1, ids.length / fullShared)
    score = weight * rank + (1 - weight) * genre
    mode = ids.length >= fullShared ? 'hybrid' : 'preliminary'
  } else if (rank != null) {
    score = rank
    weight = 1
    mode = ids.length >= fullShared ? 'rank-only' : 'preliminary'
  } else if (genre != null) {
    score = genre
    weight = 0
    mode = 'genre-only'
  }
  return { score, rank, genre, weight, mode, shared: ids.length }
}

// The whole group. members: one entry list per member.
// { percent 0-100 | null, mode: 'standard' | 'preliminary' | 'unavailable', pairs }
export function compatibilityReport(members, options) {
  if (members.length < 2 || members.length > 5) return { percent: null, mode: 'unavailable', pairs: [] }
  const pairs = []
  for (let i = 0; i < members.length; i++) {
    for (let j = i + 1; j < members.length; j++) pairs.push(pairScore(members[i], members[j], options))
  }
  if (pairs.some((p) => p.score == null)) return { percent: null, mode: 'unavailable', pairs }
  return {
    percent: Math.round((100 * pairs.reduce((s, p) => s + p.score, 0)) / pairs.length),
    mode: pairs.every((p) => p.mode === 'hybrid' || p.mode === 'rank-only') ? 'standard' : 'preliminary',
    pairs,
  }
}

// What the client is allowed to see: the group number and how strong the
// evidence is, counted over pairs. No per-pair scores, no shared-movie lists.
export function publicCompatibility(report, memberCount) {
  const count = (mode) => report.pairs.filter((p) => p.mode === mode).length
  return {
    percent: report.percent,
    mode: report.mode,
    memberCount,
    pairCount: report.pairs.length,
    coverage: {
      full: count('hybrid') + count('rank-only'),
      reduced: count('preliminary'),
      genreOnly: count('genre-only'),
      missing: count('unavailable'),
    },
  }
}

// Rankings rows ({ movie_id, position, movies: { genres } }) -> entries.
export function rowsToEntries(rows) {
  return (rows ?? []).map((row) => ({
    id: row.movie_id,
    rank: row.position,
    genres: Array.isArray(row.movies?.genres) ? row.movies.genres : [],
  }))
}
