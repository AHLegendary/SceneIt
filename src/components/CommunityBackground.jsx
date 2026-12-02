// The Community pages' backdrop: the single approved V4 plate
// (sceneit-art/backgrounds/community-reviews.png). It already holds the film
// strips, portals, popcorn, stars and both corrected tickets, so nothing else
// is layered on it. On narrow screens the plate gives way to its own supplied
// left/right edge crops, pushed mostly off-screen and faded behind the
// content. One fixed layer per page, behind the content: it never takes
// clicks, isn't read by screen readers, and doesn't scroll away under a long
// feed. The images are CSS backgrounds (Community.css), so each viewport
// only downloads the art it shows. variant: 'reviews' | 'leaderboard'.
export default function CommunityBackground({ variant = 'reviews' }) {
  return (
    <div className={`cm-bg cm-bg--${variant}`} aria-hidden="true">
      <div className="cm-bg__plate" />
      <div className="cm-bg__edge cm-bg__edge--left" />
      <div className="cm-bg__edge cm-bg__edge--right" />
    </div>
  )
}
