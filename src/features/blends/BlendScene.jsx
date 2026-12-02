// The theater around the Movie Blend pages: film ribbons in the upper corners,
// seats in the lower corners (blue on the overview, red on a blend's page) and
// light on the floor. Feathered crops from the approved kit; none of them
// carries text. Purely decorative and never in the way of clicks.
const ART = `${import.meta.env.BASE_URL}blend/`

const PIECES = {
  overview: [
    ['film-left', 'mb-art--film-l'],
    ['film-right', 'mb-art--film-r'],
    ['floor-light', 'mb-art--floor'],
    ['theater-left', 'mb-art--seats-l'],
    ['theater-right', 'mb-art--seats-r'],
  ],
  detail: [
    ['detail-film-left', 'mb-art--film-l'],
    ['detail-film-right', 'mb-art--film-r'],
    ['detail-floor', 'mb-art--floor'],
    ['detail-seat-left', 'mb-art--seats-l'],
    ['detail-seat-right', 'mb-art--seats-r'],
  ],
}

export default function BlendScene({ variant }) {
  return (
    <div className={`mb-scene mb-scene--${variant}`} aria-hidden="true">
      <span className="mb-scene__ambient" />
      {PIECES[variant].map(([file, cls]) => (
        <img key={file} className={`mb-art ${cls}`} src={`${ART}${file}.png`} alt="" decoding="async" />
      ))}
    </div>
  )
}
