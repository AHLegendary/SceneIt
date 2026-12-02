const ART = `${import.meta.env.BASE_URL}blend/`

export default function BlendScene() {
  return (
    <div className="mb-scene" aria-hidden="true">
      <img className="mb-art mb-art--film-l" src={`${ART}refined-film-left.png`} alt="" decoding="async" />
      <img className="mb-art mb-art--film-r" src={`${ART}refined-film-right.png`} alt="" decoding="async" />
    </div>
  )
}
