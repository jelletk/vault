import { describe, expect, it } from 'vitest'
import { project, rubberband, soft, springStep, velocityTracker } from './motion'

const run = (damping: number) => {
  let value = 300
  let velocity = 0
  let lowest = value
  for (let i = 0; i < 240; i++) {
    ;[value, velocity] = springStep(value, velocity, 0, damping, 0.35, 1 / 240)
    lowest = Math.min(lowest, value)
  }
  return { value, lowest }
}

describe('motion', () => {
  it('settles within a second, without overshoot when critically damped', () => {
    const r = run(1)
    expect(Math.abs(r.value)).toBeLessThan(1)
    expect(r.lowest).toBeGreaterThan(-0.5)
  })
  it('overshoots when under-damped', () => {
    expect(run(0.6).lowest).toBeLessThan(-5)
  })
  it('projects a flick forward and resists past a bound', () => {
    expect(project(1000)).toBeCloseTo(499, 0)
    expect(rubberband(100, 400)).toBeLessThan(100)
    expect(rubberband(-100, 400)).toBeGreaterThan(-100)
    expect(soft(50, 0, 100)).toBe(50)
    expect(soft(150, 0, 100)).toBeGreaterThan(100)
    expect(soft(150, 0, 100)).toBeLessThan(150)
  })
  it('measures velocity and forgets a resting finger', () => {
    const t = velocityTracker()
    t.add(0, 0)
    t.add(50, 50)
    expect(t.get(50)).toBe(1000)
    expect(t.get(400)).toBe(0)
  })
})
