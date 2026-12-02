// The art behind the welcome text: the approved V4 welcome plate (floating
// film strips on navy, no seats), used as supplied. Purely decorative.
export const HOME_WELCOME_ART = `${import.meta.env.BASE_URL}sceneit-art/backgrounds/home-welcome.png`

export default function CinematicBackdrop() {
  return (
    <div className="ch-backdrop" aria-hidden="true">
      <img className="ch-art ch-art--welcome" src={HOME_WELCOME_ART} alt="" width="658" height="302" decoding="async" draggable="false" />
    </div>
  )
}
