// Small inline icon set (stroke icons, 24-unit grid). Decorative by default.
const PATHS = {
  home: 'M3 11.5 12 4l9 7.5M5.5 10.5V20h13v-9.5M10 20v-5h4v5',
  chart: 'M4 20V10M10 20V4M16 20v-8M22 20H2',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c0-3.3 3.6-5.5 8-5.5s8 2.2 8 5.5',
  friends: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 19c0-3 2.9-5 6.5-5s6.5 2 6.5 5M16 4.3a3.5 3.5 0 0 1 0 6.7M17.5 14.2c2.4.5 4 2.1 4 4.8',
  bookmark: 'M6 3h12v18l-6-4.5L6 21z',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  swords: 'M3 3l8 8M3 3h4M3 3v4M21 3l-8 8M21 3h-4M21 3v4M6 18l3-3M18 18l-3-3M4 20l2-2M20 20l-2-2M9 15l2-2M15 15l-2-2',
  card: 'M3 6h18v12H3zM7 10h4v4H7zM13 10h5M13 14h5',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  trophy: 'M7 4h10v5a5 5 0 0 1-10 0zM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M12 14v4M8 20h8',
  film: 'M4 4h16v16H4zM4 9h16M4 15h16M9 4v16M15 4v16',
  clapper: 'M3 9h18v11H3zM3 9l2-5h14l2 5M8 4l2 5M13 4l2 5',
  people: 'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 19c0-2.8 2.7-4.5 6-4.5s6 1.7 6 4.5M14 14.7c.6-.1 1.3-.2 2-.2 3.3 0 6 1.7 6 4.5',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  chevron: 'M9 6l6 6-6 6',
  chevronDown: 'M6 9l6 6 6-6',
  play: 'M7 5v14l11-7z',
  layers: 'M12 3 2 8l10 5 10-5zM2 13l10 5 10-5',
  check: 'M5 12l5 5L20 7',
  close: 'M6 6l12 12M18 6L6 18',
  logout: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
  sparkle: 'M12 3l2 5 5 2-5 2-2 5-2-5-5-2 5-2zM19 15l1 2 2 1-2 1-1 2-1-2-2-1 2-1z',
  star: 'M12 3l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.4l-5.7 3.1 1.2-6.4L2.8 9.7l6.4-.8z',
  plus: 'M12 5v14M5 12h14',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  equal: 'M5 9h14M5 15h14',
  bell: 'M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9zM10 20a2 2 0 0 0 4 0',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  // Community pages (from the approved reference kit's icon set).
  heart: 'M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78Z',
  comment: 'M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z',
  community: 'M7 3h10a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4H7l-3 4v-5a4 4 0 0 1-1-3V7a4 4 0 0 1 4-4zM8 10h.1M12 10h.1M16 10h.1',
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  eye: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  eyeOff: 'm3 3 18 18M10.6 10.7a2 2 0 0 0 2.7 2.7M6.4 6.4C3.8 8 2 12 2 12s3.6 6 10 6c1.8 0 3.4-.5 4.8-1.3M10 6c.7-.1 1.3-.2 2-.2 6.4 0 10 6.2 10 6.2s-.8 1.5-2 2.8',
  users: 'M9 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM2 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M17 4a3 3 0 0 1 0 6M22 20v-2a5 5 0 0 0-4-5',
  crown: 'm3 7 4 4 5-7 5 7 4-4-2 12H5L3 7ZM6 16h12',
  bars: 'M4 20v-6M9 20V9M14 20V5M19 20V2',
  cup: 'M8 21h8M12 17v4M7 3h10v7a5 5 0 0 1-10 0V3ZM7 5H3v2a4 4 0 0 0 4 4M17 5h4v2a4 4 0 0 1-4 4',
  find: 'M11 3.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zM16.5 16.5l5 5',
  // Upcoming releases (resources/interaction-icons/calendar.svg).
  calendar: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM7 3v4M17 3v4M3 10h18',
}

// Drawn filled instead of outlined.
const FILLED = new Set(['play', 'heartFill'])
PATHS.heartFill = PATHS.heart

export default function Icon({ name, size = 18, strokeWidth = 2, className = '', label }) {
  const d = PATHS[name]
  if (!d) return null
  return (
    <svg
      className={`icon ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={FILLED.has(name) ? 'currentColor' : 'none'}
      stroke={name === 'heartFill' ? 'none' : 'currentColor'}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-hidden={label ? undefined : 'true'}
    >
      {label && <title>{label}</title>}
      <path d={d} />
    </svg>
  )
}
