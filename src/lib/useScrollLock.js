import { useEffect } from 'react'

let locks = 0
let originalOverflow = ''

// Dialogs can overlap or be replaced in one render. Only the last dialog
// to close restores scrolling, regardless of the order they unmount.
export default function useScrollLock() {
  useEffect(() => {
    if (locks === 0) originalOverflow = document.body.style.overflow
    locks += 1
    document.body.style.overflow = 'hidden'
    return () => {
      locks -= 1
      if (locks === 0) document.body.style.overflow = originalOverflow
    }
  }, [])
}
