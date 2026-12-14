import { useEffect, useRef, useState } from 'react'
import { motion, useDragControls } from 'framer-motion'
import { Link } from 'react-router-dom'
import PhotoImage from './PhotoImage'
import { selectionPhoto } from '../data/photos'
import type { Project } from '../data/projects'

export interface PhotoPlacement {
  left: number
  top: number
  width: number
  rotate: number
}

interface SelectionPhotoProps {
  project: Project
  placement: PhotoPlacement
  index: number
  /** Place in the pile's paint order, 1 at the bottom. */
  depth: number
  isActive: boolean
  onActivate: () => void
  constraints: { left: number; right: number; top: number; bottom: number }
}

// Touch must hold before a photo is picked up, so an ordinary swipe across the
// pile still scrolls the page.
const HOLD_MS = 200
// Movement during the hold that means "this is a scroll, not a grab".
const HOLD_SLOP = 10
// Movement past which a gesture counts as a drag rather than a tap.
const DRAG_SLOP = 4

/**
 * One photo in the garden pile.
 *
 * Drag is armed per gesture instead of being always-on: framer-motion applies
 * `touch-action: none` whenever `drag` is truthy, and that would swallow the
 * swipe used to scroll the page. Keeping `drag` off until a pointer earns it
 * means the page only stops scrolling while a photo is genuinely being moved.
 */
export default function SelectionPhoto({
  project,
  placement,
  index,
  depth,
  isActive,
  onActivate,
  constraints,
}: SelectionPhotoProps) {
  const dragControls = useDragControls()
  const [armed, setArmed] = useState(false)
  const [dragging, setDragging] = useState(false)
  // True from the moment a hold succeeds until the finger lifts. The window
  // between arming and the first drag frame is the one that used to lose the
  // gesture: the browser was still free to scroll, and a scroll cancels the
  // pointer that framer-motion is following.
  const [pressing, setPressing] = useState(false)
  const photo = selectionPhoto(project)

  const holdTimer = useRef<number | null>(null)
  const holdOrigin = useRef<{ x: number; y: number } | null>(null)
  const originEvent = useRef<PointerEvent | null>(null)
  const startRequested = useRef(false)
  const suppressClick = useRef(false)
  // Mirrors `armed` for synchronous reads inside event handlers.
  const armedRef = useRef(false)

  function cancelHold() {
    if (holdTimer.current !== null) {
      window.clearTimeout(holdTimer.current)
      holdTimer.current = null
    }
    holdOrigin.current = null
  }

  /** The finger has gone: stop holding the page still. */
  function endPress() {
    cancelHold()
    setPressing(false)
  }

  /**
   * Begin a drag from `event`. Arming is a one-way latch: once the drag feature
   * is mounted it stays mounted, so later gestures can start immediately and no
   * teardown can interrupt the spring that settles a photo back into bounds.
   * `dragListener` is false, so a mounted feature never grabs a gesture we
   * haven't explicitly handed it.
   */
  function arm(event: PointerEvent) {
    if (armedRef.current) {
      dragControls.start(event)
      return
    }
    originEvent.current = event
    startRequested.current = true
    armedRef.current = true
    setArmed(true)
  }

  // Hand the original pointer event to framer-motion once the drag feature has
  // mounted, so the gesture picks up from where the pointer already is.
  useEffect(() => {
    if (!armed || !startRequested.current || !originEvent.current) return
    startRequested.current = false
    dragControls.start(originEvent.current)
  }, [armed, dragControls])

  // `touch-action` is latched when a gesture begins, so it can't stop the page
  // scrolling for a drag that starts later. Cancel the scroll directly instead,
  // from the moment the hold succeeds rather than from the first drag frame —
  // in between, one scrolled pixel was enough to cancel the pointer and with it
  // the drag, which is why a held photo wouldn't move.
  useEffect(() => {
    if (!pressing && !dragging) return
    const block = (event: TouchEvent) => event.preventDefault()
    document.addEventListener('touchmove', block, { passive: false })
    return () => document.removeEventListener('touchmove', block)
  }, [pressing, dragging])

  useEffect(
    () => () => {
      if (holdTimer.current !== null) window.clearTimeout(holdTimer.current)
    },
    [],
  )

  function handlePointerDown(event: React.PointerEvent) {
    suppressClick.current = false

    if (event.pointerType === 'touch') {
      const native = event.nativeEvent
      holdOrigin.current = { x: event.clientX, y: event.clientY }
      holdTimer.current = window.setTimeout(() => {
        holdTimer.current = null
        holdOrigin.current = null
        // A deliberate hold is not a tap, so it shouldn't open the project.
        suppressClick.current = true
        navigator.vibrate?.(12)
        // Only now: a finger landing on the pile is usually there to scroll
        // it, and lifting on contact shuffled the photos with every swipe.
        onActivate()
        setPressing(true)
        arm(native)
      }, HOLD_MS)
    } else {
      onActivate()
      arm(event.nativeEvent)
    }
  }

  function handlePointerMove(event: React.PointerEvent) {
    if (holdTimer.current === null || !holdOrigin.current) return
    const dx = event.clientX - holdOrigin.current.x
    const dy = event.clientY - holdOrigin.current.y
    if (Math.hypot(dx, dy) > HOLD_SLOP) cancelHold()
  }

  return (
    <motion.div
      // How the pile knows which photo the cursor has settled on.
      data-pile-index={index}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endPress}
      onPointerCancel={endPress}
      // Suppress the long-press callout/context menu on touch.
      onContextMenu={(event) => event.preventDefault()}
      drag={armed}
      dragListener={false}
      dragControls={dragControls}
      dragConstraints={constraints}
      // Low elasticity is what creates the "magnetic" feel: past the boundary
      // the photo only follows a fraction of the pointer's movement, then eases
      // back inside.
      dragElastic={0.12}
      dragMomentum={false}
      dragTransition={{ bounceStiffness: 260, bounceDamping: 42 }}
      onDragStart={() => setDragging(true)}
      onDrag={(_, info) => {
        if (Math.abs(info.offset.x) > DRAG_SLOP || Math.abs(info.offset.y) > DRAG_SLOP) {
          suppressClick.current = true
        }
      }}
      onDragEnd={() => {
        setDragging(false)
        setPressing(false)
      }}
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{
        opacity: 1,
        scale: isActive ? 1.1 : 1,
        rotate: isActive ? 0 : placement.rotate,
        // The pile's own order rather than a lift for whichever is active:
        // the photo you touch is already at the top of it, and the one you
        // touched before stays just beneath instead of dropping back through
        // everything it was lying on.
        zIndex: depth,
      }}
      // Picking a photo up should still feel immediate, so this stays quicker
      // than the hover transition below.
      whileDrag={{ scale: 1.14, zIndex: 60, transition: { duration: 0.15, ease: 'easeOut' } }}
      transition={{
        // A spring rather than a timed ease. Sweeping the cursor across the
        // pile interrupts these constantly, and a tween restarts each time
        // from a standstill — the photo jolted every time it changed its mind.
        // A spring carries the speed it already had into the new target.
        // Damping 26 against stiffness 170 is critically damped: it settles in
        // about two thirds of a second and never overshoots into a wobble.
        default: { type: 'spring', stiffness: 170, damping: 26, mass: 1 },
        // Stacking order has to change at once: interpolating it would walk the
        // photo up through its neighbours instead of lifting it clear.
        zIndex: { duration: 0 },
        opacity: { duration: 0.5, delay: index * 0.06, ease: 'easeOut' },
      }}
      style={{
        position: 'absolute',
        left: `${placement.left}%`,
        top: `${placement.top}%`,
        width: `${placement.width}%`,
        touchAction: pressing || dragging ? 'none' : 'auto',
      }}
    >
      <Link
        to={`/garden/${project.slug}`}
        draggable={false}
        onClick={(event) => {
          if (suppressClick.current) {
            event.preventDefault()
            suppressClick.current = false
          }
        }}
        className="no-callout group block cursor-grab bg-neutral-400 p-1.5 shadow-xl shadow-black/60 select-none active:cursor-grabbing"
      >
        <PhotoImage photo={photo} loading={index < 4 ? 'eager' : 'lazy'}>
          {/* Fades and rises together over half a second, so the caption
              arrives with the photo lifting rather than blinking on ahead of
              it. Tied to the photo being up as well as under the cursor, or a
              quick sweep would leave a trail of captions behind it. */}
          <div
            className={`absolute inset-x-0 bottom-0 translate-y-1 bg-gradient-to-t from-black/80 to-transparent px-3 pt-8 pb-2 opacity-0 transition duration-500 ease-out motion-reduce:transition-none ${
              isActive ? 'group-hover:translate-y-0 group-hover:opacity-100' : ''
            }`}
          >
            <h2 className="text-sm text-neutral-100">{project.title}</h2>
            <span className="text-xs text-neutral-300">{project.year}</span>
          </div>
        </PhotoImage>
      </Link>
    </motion.div>
  )
}
