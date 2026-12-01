import { useCallback, useEffect, useRef, useState } from 'react'

// Geometry for the curved homepage rows. The rail is an ordinary horizontal
// scroller with fixed-size slots; this hook only writes each slot's distance
// from the middle of the visible rail as `--d` (-1 at the left edge, 0 in the
// middle, 1 at the right edge). CSS turns that into the yaw, roll and lift of
// the card inside the slot, so the slots themselves never move and scrolling
// stays native.
//
//   d = clamp((slotCenter - visibleCenter) / (visibleWidth / 2), -1, 1)
//
// Also reports whether the rail can scroll each way, for the arrow buttons.
// Measures on scroll and resize (ResizeObserver), at most once per frame.
export function railDistance(slotLeft, slotWidth, scrollLeft, padStart, visibleWidth) {
  if (!(visibleWidth > 0)) return 0
  const half = visibleWidth / 2
  const d = (slotLeft + slotWidth / 2 - (scrollLeft + padStart + half)) / half
  return Math.max(-1, Math.min(1, d))
}

export default function useCurvedRail(itemCount) {
  const railRef = useRef(null)
  const [canPrev, setCanPrev] = useState(false)
  const [canNext, setCanNext] = useState(false)

  useEffect(() => {
    const rail = railRef.current
    if (!rail) return undefined
    let frame = 0

    const measure = () => {
      frame = 0
      const style = getComputedStyle(rail)
      const padStart = parseFloat(style.paddingLeft) || 0
      const padEnd = parseFloat(style.paddingRight) || 0
      const visible = rail.clientWidth - padStart - padEnd
      const { scrollLeft } = rail
      for (const slot of rail.children) {
        const d = railDistance(slot.offsetLeft, slot.offsetWidth, scrollLeft, padStart, visible)
        slot.style.setProperty('--d', d.toFixed(4))
      }
      setCanPrev(scrollLeft > 2)
      setCanNext(scrollLeft + rail.clientWidth < rail.scrollWidth - 2)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure)
    }

    measure()
    rail.addEventListener('scroll', schedule, { passive: true })
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null
    observer?.observe(rail)
    window.addEventListener('resize', schedule)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      rail.removeEventListener('scroll', schedule)
      observer?.disconnect()
      window.removeEventListener('resize', schedule)
    }
  }, [itemCount])

  // Arrows move 80% of the visible rail.
  const scrollByPage = useCallback((dir) => {
    const rail = railRef.current
    if (!rail) return
    const style = getComputedStyle(rail)
    const visible = rail.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    rail.scrollBy({ left: dir * Math.max(240, visible * 0.8), behavior: reduce ? 'auto' : 'smooth' })
  }, [])

  return { railRef, canPrev, canNext, scrollByPage }
}
