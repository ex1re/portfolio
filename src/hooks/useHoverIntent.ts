import { useEffect, useMemo, useRef } from 'react'

/** How long the cursor has to settle before it counts as looking at a photo. */
const REST_MS = 110
/** How far it may drift in that time and still count as settled, in px. */
const REST_SLOP = 14

/**
 * Tells a cursor that has come to a photo from one that is only crossing it.
 *
 * The pile used to lift whatever the cursor entered. A quick sweep entered half
 * a dozen photos in as many frames, and each one jumped to the top through the
 * others on its way past. Here a photo is picked only once the cursor settles on
 * it, so a sweep disturbs nothing and the photo it ends on rises once.
 *
 * Settling is judged by movement rather than by time since entering: a slow
 * drag of the cursor across a large photo takes longer than any delay that
 * would still feel responsive.
 *
 * It listens on the pile rather than on each photo, because a photo straightens
 * and grows as it rises and can slide out from under a still cursor. Browsers
 * report that as entering the neighbour, which would rise in turn, and so on.
 * Only the cursor's own movement counts here, so the pile can't set itself off.
 *
 * Touch is left out altogether: a finger arriving is as likely to be a scroll.
 */
export default function useHoverIntent(onIntent: (index: number) => void) {
  const callback = useRef(onIntent)
  useEffect(() => {
    callback.current = onIntent
  }, [onIntent])

  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  return useMemo(() => {
    const nowhere = { index: -1, x: NaN, y: NaN }
    /** Where the cursor is trying to settle, and where it last did. */
    let anchor = nowhere
    let picked = nowhere

    const near = (spot: { x: number; y: number }, x: number, y: number) =>
      Math.hypot(x - spot.x, y - spot.y) <= REST_SLOP

    const cancel = () => {
      window.clearTimeout(timer.current)
      anchor = nowhere
      picked = nowhere
    }

    return {
      onPointerMove(event: React.PointerEvent) {
        // A held button is a drag, and the photo in hand is already on top.
        if (event.pointerType === 'touch' || event.buttons !== 0) return cancel()

        const { clientX: x, clientY: y } = event
        const card = (event.target as Element).closest<HTMLElement>('[data-pile-index]')
        if (!card) return cancel()

        // Still where the last photo was picked. If something else is under the
        // cursor now, it's because the pile moved, not the hand.
        if (near(picked, x, y)) return

        const index = Number(card.dataset.pileIndex)
        if (index === anchor.index && near(anchor, x, y)) return

        const spot = { index, x, y }
        anchor = spot
        picked = nowhere
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => {
          picked = spot
          callback.current(index)
        }, REST_MS)
      },
      onPointerLeave: cancel,
      onPointerDown: cancel,
    }
  }, [])
}
