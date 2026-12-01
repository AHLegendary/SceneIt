import { useSyncExternalStore } from 'react'
import { getBlendsState, getSummaries, subscribe, subscribeSummaries } from './blends.js'

// Blends store state ({ status, blends, invites, error, notice }). Re-renders
// when it changes.
export function useBlends() {
  return useSyncExternalStore(subscribe, getBlendsState)
}

// The overview's per-blend compatibility and previews ({ status, byId }).
export function useBlendSummaries() {
  return useSyncExternalStore(subscribeSummaries, getSummaries)
}
