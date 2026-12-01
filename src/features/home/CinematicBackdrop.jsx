// Theater art behind the welcome text: rows of seats and the film ribbon,
// cut from the approved design. Purely decorative.
const BASE = `${import.meta.env.BASE_URL}home/`

const PIECES = [
  ['film-top-arc', 'ch-art--arc'],
  ['film-edge-left', 'ch-art--edge'],
  ['film-left', 'ch-art--film-l'],
  ['theater-seats', 'ch-art--seats'],
  ['film-right', 'ch-art--film-r'],
]

export default function CinematicBackdrop() {
  return (
    <div className="ch-backdrop" aria-hidden="true">
      {PIECES.map(([file, cls]) => (
        <img key={file} className={`ch-art ${cls}`} src={`${BASE}${file}.png`} alt="" decoding="async" />
      ))}
    </div>
  )
}
