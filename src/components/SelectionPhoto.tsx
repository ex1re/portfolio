import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { animate, motion, useDragControls, useMotionValue, useTransform } from 'framer-motion'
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
  /** How high it lies in the pile. Only the order matters, not the gaps. */
  height: number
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
// How long a raised photo takes to dissolve through whatever was covering it.
const SURFACE_S = 0.32

/**
 * One photo in the garden pile.
 *
 * It is drawn twice, and the second copy is what makes the pile fluid. Stacking
 * order can't be animated: a photo is under its neighbour in one frame and over
 * it in the next, and on a tilted, overlapping pile that snap looks like the two
 * passing through each other. Delaying it until the cursor rests was tried and
 * only made the pile feel frozen. So a raised photo goes to the top at once but
 * transparent, and fades in there, while the copy stays solid at the height it
 * came from. Both follow the same motion values, so wherever the photo was
 * already showing nothing changes, and only the covered part dissolves through.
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
  height,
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

  // Shared by the photo and its copy, so the two can never drift apart.
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const scale = useMotionValue(0.9)
  const rotate = useMotionValue(placement.rotate)

  const entrance = useMotionValue(0)
  useEffect(() => {
    const controls = animate(entrance, 1, {
      duration: 0.5,
      delay: index * 0.06,
      ease: 'easeOut',
    })
    return () => controls.stop()
  }, [entrance, index])

  const surfaced = useMotionValue(1)
  const opacity = useTransform(() => entrance.get() * surfaced.get())
  // The copy's shadow hands over to the photo's own as it arrives. Both at full
  // strength would darken the pile around it for the length of the fade.
  const copyShadow = useTransform(() => 1 - surfaced.get())

  const [copyHeight, setCopyHeight] = useState(height)
  const latestHeight = useRef(height)
  const surfacing = useRef(false)
  // Before paint, so the photo is never seen on top at full strength first.
  useLayoutEffect(() => {
    if (latestHeight.current === height) return
    latestHeight.current = height
    // Raised again before it had finished: carry on from where the fade is.
    if (surfacing.current) return
    surfacing.current = true
    surfaced.set(0)
    animate(surfaced, 1, {
      duration: SURFACE_S,
      ease: 'easeOut',
      onComplete: () => {
        surfacing.current = false
        setCopyHeight(latestHeight.current)
      },
    })
  }, [height, surfaced])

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
    onActivate()

    if (event.pointerType === 'touch') {
      const native = event.nativeEvent
      holdOrigin.current = { x: event.clientX, y: event.clientY }
      holdTimer.current = window.setTimeout(() => {
        holdTimer.current = null
        holdOrigin.current = null
        // A deliberate hold is not a tap, so it shouldn't open the project.
        suppressClick.current = true
        navigator.vibrate?.(12)
        setPressing(true)
        arm(native)
      }, HOLD_MS)
    } else {
      arm(event.nativeEvent)
    }
  }

  function handlePointerMove(event: React.PointerEvent) {
    // Picked on the cursor moving over it, not on `pointerenter`: a photo
    // straightens as it rises and can slide out from under a still cursor, which
    // counts as entering its neighbour and would set that one off in turn. A
    // held button is a drag, and the photo in hand keeps its place.
    if (
      event.pointerType !== 'touch' &&
      event.buttons === 0 &&
      !isActive &&
      (event.movementX !== 0 || event.movementY !== 0)
    ) {
      onActivate()
    }

    if (holdTimer.current === null || !holdOrigin.current) return
    const dx = event.clientX - holdOrigin.current.x
    const dy = event.clientY - holdOrigin.current.y
    if (Math.hypot(dx, dy) > HOLD_SLOP) cancelHold()
  }

  const place = {
    position: 'absolute',
    left: `${placement.left}%`,
    top: `${placement.top}%`,
    width: `${placement.width}%`,
  } as const

  return (
    <>
      <motion.div
        aria-hidden
        className="pointer-events-none"
        style={{ ...place, x, y, scale, rotate, opacity: entrance, zIndex: copyHeight }}
      >
        <motion.div
          className="absolute inset-0 shadow-xl shadow-black/60"
          style={{ opacity: copyShadow }}
        />
        {/* Always mounted, tucked exactly behind the photo, rather than added when
            it's needed: a fresh image would flash its placeholder first. */}
        <div className="relative bg-neutral-400 p-1.5">
          <PhotoImage photo={photo} loading={index < 4 ? 'eager' : 'lazy'} />
        </div>
      </motion.div>
      <motion.div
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
        animate={{
          scale: isActive ? 1.1 : 1,
          rotate: isActive ? 0 : placement.rotate,
        }}
        // Picking a photo up should still feel immediate, so this stays quicker
        // than the hover transition below.
        whileDrag={{ scale: 1.14, transition: { duration: 0.15, ease: 'easeOut' } }}
        transition={{
          // A spring rather than a timed ease. Sweeping the cursor across the
          // pile interrupts these constantly, and a tween restarts each time
          // from a standstill — the photo jolted every time it changed its mind.
          // A spring carries the speed it already had into the new target.
          // Damping 26 against stiffness 170 is critically damped: it settles in
          // about two thirds of a second and never overshoots into a wobble.
          default: { type: 'spring', stiffness: 170, damping: 26, mass: 1 },
        }}
        style={{
          ...place,
          x,
          y,
          scale,
          rotate,
          opacity,
          zIndex: height,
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
                it. */}
            <div className="absolute inset-x-0 bottom-0 translate-y-1 bg-gradient-to-t from-black/80 to-transparent px-3 pt-8 pb-2 opacity-0 transition duration-500 ease-out group-hover:translate-y-0 group-hover:opacity-100 motion-reduce:transition-none">
              <h2 className="text-sm text-neutral-100">{project.title}</h2>
              <span className="text-xs text-neutral-300">{project.year}</span>
            </div>
          </PhotoImage>
        </Link>
      </motion.div>
    </>
  )
}
