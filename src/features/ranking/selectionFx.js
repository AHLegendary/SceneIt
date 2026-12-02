// Head-to-head pick effect, adapted from the art kit's integration/selection-fx.mjs.
//
// Plays the supplied 24 fps / 72 frame / 3 s artwork over the two live cards:
// the winner gets the winner atlas (cyan glow outline + tick marks), the loser
// gets the blue-fire atlas on top and is erased through the alpha-mask atlas.
// Nothing here draws artwork: canvases only copy frames out of the PNG atlases
// in public/sceneit-art/fx/, picked by elapsed time (not by frame count).
//
// Differences from the kit helper, for the React lifecycle in CompareView:
// - a finished run keeps its last frame (loser fully masked) until release(),
//   so the caller can swap in the next pair first and the burned card never
//   flashes back;
// - cancel() restores everything at once (Back, close, unmount);
// - the winner's enlargement stays in CSS (the repo's own .pick--win), so this
//   never scales the card.

// Real-time length of the selection effect (the art is authored as 3 s).
export const PLAY_MS = 750

const ROOT = '/sceneit-art/fx/'
const cache = new Map()

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Missing SceneIt image: ${src}`))
    img.src = src
  })
}

function drawFrame(ctx, atlas, seq, index, columns) {
  const [w, h] = seq.frameSize
  ctx.clearRect(0, 0, w, h)
  ctx.drawImage(atlas, (index % columns) * w, Math.floor(index / columns) * h, w, h, 0, 0, w, h)
}

// Loads the manifest and the three atlases once, and turns each mask frame
// into a data URL usable as a CSS mask. Resolves to { m, atlases, masks }.
export function preloadSelectionFx(root = ROOT) {
  if (cache.has(root)) return cache.get(root)
  const task = (async () => {
    const response = await fetch(`${root}manifest.json`)
    if (!response.ok) throw new Error('Missing SceneIt FX manifest')
    const m = await response.json()
    const entries = await Promise.all(
      Object.entries(m.sequences).map(async ([name, seq]) => [name, await loadImage(root + seq.atlas)]),
    )
    const atlases = Object.fromEntries(entries)
    const canvas = document.createElement('canvas')
    const [w, h] = m.sequences.mask.frameSize
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    const masks = []
    for (let i = 0; i < m.frames; i++) {
      drawFrame(ctx, atlases.mask, m.sequences.mask, i, m.columns)
      masks.push(`url("${canvas.toDataURL('image/png')}")`)
    }
    return { m, atlases, masks }
  })()
  cache.set(root, task)
  task.catch(() => cache.delete(root))
  return task
}

// A canvas placed relative to the untransformed card wrapper, using the
// manifest's fractional offsets so it scales with the card.
// mirror: flip the placement horizontally (the art is drawn unchanged, the
//   canvas is shown with scaleX(-1)), so the wide side of the plume / the
//   ticks can face away from the centre of the duel.
// clipTop: viewport y above which the overlay fades out (keeps the heading
//   and progress text clear).
function overlay(wrapper, seq, { mirror = false, clipTop = null } = {}) {
  const c = document.createElement('canvas')
  ;[c.width, c.height] = seq.frameSize
  const r = seq.relativeToCard
  const left = mirror ? 1 - (r.left + r.width) : r.left
  Object.assign(c.style, {
    position: 'absolute',
    left: `${left * 100}%`,
    top: `${r.top * 100}%`,
    width: `${r.width * 100}%`,
    height: `${r.height * 100}%`,
    pointerEvents: 'none',
    mixBlendMode: 'screen',
    zIndex: '5',
    transform: mirror ? 'scaleX(-1)' : '',
  })
  if (clipTop != null) {
    const box = wrapper.getBoundingClientRect()
    const cut = clipTop - (box.top + r.top * box.height)
    if (cut > 0) {
      const fade = `linear-gradient(to bottom, transparent ${cut}px, #000 ${cut + 28}px)`
      c.style.maskImage = fade
      c.style.webkitMaskImage = fade
    }
  }
  c.className = 'pick-fx'
  c.setAttribute('aria-hidden', 'true')
  wrapper.append(c)
  return c
}

const MASK_PROPS = ['maskImage', 'maskSize', 'maskPosition', 'maskRepeat', 'maskMode', 'webkitMaskImage', 'webkitMaskSize', 'webkitMaskPosition', 'webkitMaskRepeat', 'filter']

const smooth = (a, b, x) => {
  const q = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return q * q * (3 - 2 * q)
}

// Starts the effect. Wrappers must match the unscaled card boxes (position:
// relative, overflow visible); cards are the live DOM inside them.
// Returns { done, cancel, release }:
//   done    resolves { cancelled } when the 3 s run ends or is cancelled
//   cancel  stops now and restores the cards (safe to call more than once)
//   release removes the overlays and restores the cards after a finished run
// mirrorWinner / mirrorLoser: see overlay(). clipTop applies to the fire only
// (the ticks open outward beside the card, clear of the centred heading).
export function playSelectionFx({ assets, winnerWrapper, loserWrapper, loserCard, mirrorWinner = false, mirrorLoser = false, clipTop = null, now = () => performance.now() }) {
  const { m, atlases, masks } = assets
  const wc = overlay(winnerWrapper, m.sequences.winner, { mirror: mirrorWinner })
  const fc = overlay(loserWrapper, m.sequences.fire, { mirror: mirrorLoser, clipTop })
  const wctx = wc.getContext('2d')
  const fctx = fc.getContext('2d')
  const saved = MASK_PROPS.map((p) => [p, loserCard.style[p]])
  const zWin = winnerWrapper.style.zIndex
  const zLose = loserWrapper.style.zIndex
  winnerWrapper.style.zIndex = '2'
  loserWrapper.style.zIndex = '2'
  Object.assign(loserCard.style, {
    maskSize: '100% 100%', maskPosition: 'center', maskRepeat: 'no-repeat', maskMode: 'alpha',
    webkitMaskSize: '100% 100%', webkitMaskPosition: 'center', webkitMaskRepeat: 'no-repeat',
  })

  let raf = 0
  let last = -1
  let settled = false
  let released = false
  let resolveDone
  const done = new Promise((resolve) => { resolveDone = resolve })
  const start = now()

  function release() {
    if (released) return
    released = true
    cancelAnimationFrame(raf)
    wc.remove()
    fc.remove()
    for (const [p, v] of saved) loserCard.style[p] = v
    winnerWrapper.style.zIndex = zWin
    loserWrapper.style.zIndex = zLose
  }
  function settle(cancelled) {
    if (settled) return
    settled = true
    cancelAnimationFrame(raf)
    resolveDone({ cancelled })
  }

  function tick(time) {
    if (settled) return
    // The supplied 3 s / 72 frame sequence is played back in PLAY_MS (0.75 s):
    // same frames in the same order, just faster.
    const elapsed = (time - start) * (m.durationMs / PLAY_MS)
    const t = elapsed / 1000
    const index = Math.min(m.frames - 1, Math.max(0, Math.floor((elapsed * m.fps) / 1000)))
    if (index !== last) {
      drawFrame(wctx, atlases.winner, m.sequences.winner, index, m.columns)
      drawFrame(fctx, atlases.fire, m.sequences.fire, index, m.columns)
      loserCard.style.maskImage = masks[index]
      loserCard.style.webkitMaskImage = masks[index]
      last = index
    }
    loserCard.style.filter = `brightness(${1 - 0.42 * smooth(0.42, 1.2, t) * (1 - smooth(1.8, 2.2, t))})`
    if (elapsed >= m.durationMs) {
      settle(false)
      return
    }
    raf = requestAnimationFrame(tick)
  }
  tick(start)

  return {
    done,
    cancel() {
      settle(true)
      release()
    },
    release,
  }
}

// Position change between two canonical ranks (tied movies share a rank).
// up/down by `amount` places, 'same', 'new' (wasn't ranked before), or
// 'unavailable' when there is no after-rank to compare with.
export function rankMovement(beforeRank, afterRank) {
  if (afterRank == null) return { kind: 'unavailable', amount: null }
  if (beforeRank == null) return { kind: 'new', amount: null }
  const delta = beforeRank - afterRank
  return { kind: delta > 0 ? 'up' : delta < 0 ? 'down' : 'same', amount: Math.abs(delta) }
}
