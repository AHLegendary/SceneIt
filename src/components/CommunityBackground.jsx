// The Community pages' cinematic backdrop: the approved reference artwork for
// the left and right edges (film strips, tickets, popcorn, portals, orbs),
// over a dark navy glow. One fixed layer per page, behind the content: it
// never takes clicks, isn't read by screen readers, and doesn't scroll away
// under a long feed. The art drifts a few pixels, very slowly, unless the
// viewer prefers reduced motion. variant: 'reviews' | 'leaderboard'.
export default function CommunityBackground({ variant = 'reviews' }) {
  return (
    <div className={`cm-bg cm-bg--${variant}`} aria-hidden="true">
      <img className="cm-bg__edge cm-bg__edge--left" src={`/community/${variant}-left.webp`} alt="" decoding="async" draggable="false" />
      <img className="cm-bg__edge cm-bg__edge--right" src={`/community/${variant}-right.webp`} alt="" decoding="async" draggable="false" />
    </div>
  )
}
