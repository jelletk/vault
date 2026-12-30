// Copied from Gaar (src/lib/motion.ts): springs, momentum projection and rubber-banding, no dependency.
/**
 * Small motion kit after Apple's "Designing Fluid Interfaces": springs described by damping ratio and
 * response, momentum projection and rubber-banding. No dependency.
 */

/** True when the device asks for less movement: cross-fade instead of sliding and springing. */
export const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Where a flick would come to rest, as an offset from here. Velocity in px/s. */
export const project = (velocity: number, decelerationRate = 0.998) => ((velocity / 1000) * decelerationRate) / (1 - decelerationRate)

/** The further past the bound, the less the element follows. Keeps the sign of `overshoot`. */
export const rubberband = (overshoot: number, dimension: number, constant = 0.55) =>
  (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot))

/** Position within [min, max], rubber-banded outside it. */
export const soft = (v: number, min: number, max: number, dimension = max - min) =>
  v < min ? min + rubberband(v - min, dimension) : v > max ? max + rubberband(v - max, dimension) : v

export interface SpringOptions {
  from: number
  to: number
  /** px/s at the start, usually the finger's velocity at release. */
  velocity?: number
  /** 1 = no overshoot. Below 1 only after a gesture that carried momentum. */
  damping?: number
  /** Seconds; lower is snappier. */
  response?: number
  /** Distance and speed under which the spring counts as settled. */
  precision?: number
  onUpdate: (value: number) => void
  onDone?: () => void
}

/** One integration step of a spring with mass 1 (semi-implicit Euler). Exported for tests. */
export function springStep(value: number, velocity: number, to: number, damping: number, response: number, dt: number): [number, number] {
  const omega = (2 * Math.PI) / response
  const v = velocity + (-omega * omega * (value - to) - 2 * damping * omega * velocity) * dt
  return [value + v * dt, v]
}

export interface Spring {
  /** Stops where it is now, so a new gesture or spring can take over from the on-screen value. */
  stop: () => { value: number; velocity: number }
}

export function spring({ from, to, velocity = 0, damping = 1, response = 0.35, precision = 0.5, onUpdate, onDone }: SpringOptions): Spring {
  let value = from
  let speed = velocity
  let frame = 0
  let last: number | undefined
  const finish = () => {
    value = to
    speed = 0
    onUpdate(to)
    onDone?.()
  }
  if (reducedMotion()) {
    finish()
    return { stop: () => ({ value, velocity: 0 }) }
  }
  const tick = (now: number) => {
    let left = Math.min(0.064, last === undefined ? 1 / 60 : (now - last) / 1000)
    last = now
    while (left > 0) {
      const dt = Math.min(left, 1 / 240)
      ;[value, speed] = springStep(value, speed, to, damping, response, dt)
      left -= dt
    }
    if (Math.abs(value - to) < precision && Math.abs(speed) < precision * 20) return finish()
    onUpdate(value)
    frame = requestAnimationFrame(tick)
  }
  onUpdate(from)
  frame = requestAnimationFrame(tick)
  return {
    stop: () => {
      cancelAnimationFrame(frame)
      return { value, velocity: speed }
    },
  }
}

/** Velocity over the last 100 ms of a gesture. */
export function velocityTracker() {
  let points: { v: number; t: number }[] = []
  return {
    add(v: number, t: number) {
      points.push({ v, t })
      points = points.filter((p) => t - p.t <= 100)
    },
    reset() {
      points = []
    },
    /** px/s; 0 when the finger rested before letting go. */
    get(now: number) {
      const recent = points.filter((p) => now - p.t <= 100)
      if (recent.length < 2) return 0
      const a = recent[0]
      const b = recent[recent.length - 1]
      return b.t > a.t ? ((b.v - a.v) / (b.t - a.t)) * 1000 : 0
    },
  }
}
