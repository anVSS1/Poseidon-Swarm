/** The server sends one situation every 10 simulated seconds. This moves everything
    smoothly between the last two, so the chart and the camera pictures never jump. */
export const STEP_S = 10
const still = matchMedia('(prefers-reduced-motion: reduce)')
const watchers = new Set()
let a = null, b = null, start = 0, length = 0, ticking = false, loop = 0

export const lerp = (x, y, u) => x + (y - x) * u

function now() {
  const u = length ? Math.min((performance.now() - start) / length, 1) : 1
  return {
    a, b, u, seconds: b.t + (ticking ? STEP_S * u : 0),
    /** Where vehicle number i is at this moment. */
    at: i => [lerp(a.agents[i].lat, b.agents[i].lat, u), lerp(a.agents[i].lng, b.agents[i].lng, u)],
    /** The real position, which only the simulated cameras and the test layer may use. */
    truth: () => [lerp(a.truth[0], b.truth[0], u), lerp(a.truth[1], b.truth[1], u)],
  }
}

/** Show a frame. `ms` is how long the next one will take to arrive. */
export function show(frame, ms, running) {
  if (!b || frame.t !== b.t) {
    a = b && frame.t - b.t === STEP_S && !still.matches ? b : frame
    start = performance.now()
  }
  b = frame
  length = ms
  ticking = running
}

export function watch(fn) {
  watchers.add(fn)
  const tick = () => {
    if (b) watchers.forEach(f => f(now()))
    loop = watchers.size ? requestAnimationFrame(tick) : 0
  }
  if (!loop) loop = requestAnimationFrame(tick)
  return () => { watchers.delete(fn) }
}
