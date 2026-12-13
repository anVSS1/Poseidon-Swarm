/** Draws what a drone camera would show: water with the right swell, the person,
    and boats nearby, at true scale and in the right place. */
import { lerp } from './glide'

const M = 111320
const N = 512
const made = {}

/** A seamless tile of water. Rougher seas have longer waves and more white water. */
function water(height, towards, fine) {
  const key = [Math.round(height * 2), Math.round(towards / 30), fine].join()
  if (made[key]) return made[key]
  const c = Object.assign(document.createElement('canvas'), { width: N, height: N })
  const g = c.getContext('2d'), img = g.createImageData(N, N)
  let seed = 7 + (fine ? 100 : 0)
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  const base = towards * Math.PI / 180
  const waves = Array.from({ length: 20 }, () => {
    const k = (fine ? 28 : 5) + rnd() * (fine ? 68 : 16), dir = base + (rnd() - 0.5) * (fine ? 2.2 : 1.7)
    return [Math.round(k * Math.sin(dir)), Math.round(-k * Math.cos(dir)), rnd() * 6.3, 1 / Math.sqrt(k)]
  })
  const total = Math.hypot(...waves.map(w => w[3])) * 0.7
  const foam = fine ? 2.4 - Math.min(height, 4) * 0.3 : 99        // only small crests break
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let v = 0
    for (const [kx, ky, p, s] of waves) v += s * Math.sin((kx * x + ky * y) * 2 * Math.PI / N + p)
    v /= total
    const white = Math.max(0, Math.min(1, (v - foam) * 0.9))
    const l = 1 + v * 0.16
    img.data.set([lerp(44 * l, 214, white), lerp(82 * l, 224, white), lerp(92 * l, 226, white), 255], (y * N + x) * 4)
  }
  g.putImageData(img, 0, 0)
  return (made[key] = c)
}

function person(g, x, y, size, t) {
  const s = Math.max(size, 3.2)
  g.save()
  g.translate(x, y + Math.sin(t * 1.7) * s * 0.08)
  g.rotate(Math.sin(t * 0.6) * 0.25)
  g.fillStyle = 'rgba(225,238,240,.35)'
  g.beginPath(); g.ellipse(0, 0, s * 0.95, s * 0.75, 0, 0, 7); g.fill()
  if (s > 8) {
    g.strokeStyle = '#d9a383'; g.lineWidth = s * 0.14; g.lineCap = 'round'
    const wave = Math.sin(t * 5) * 0.25
    g.beginPath(); g.moveTo(-s * 0.25, 0); g.lineTo(-s * 0.7, -s * (0.35 + wave)); g.moveTo(s * 0.25, 0); g.lineTo(s * 0.7, -s * (0.35 - wave)); g.stroke()
  }
  g.fillStyle = '#e8641b'
  g.beginPath(); g.ellipse(0, 0, s * 0.4, s * 0.3, 0, 0, 7); g.fill()
  g.fillStyle = '#3a2a22'
  g.beginPath(); g.arc(0, -s * 0.06, s * 0.17, 0, 7); g.fill()
  g.restore()
}

function boat(g, x, y, heading, size, moving) {
  const s = Math.max(size, 9) / 2
  g.save()
  g.translate(x, y)
  g.rotate(heading * Math.PI / 180)
  if (moving) {
    g.fillStyle = 'rgba(230,240,242,.4)'
    g.beginPath(); g.moveTo(0, -s * 0.4); g.lineTo(s * 1.1, s * 3.4); g.lineTo(-s * 1.1, s * 3.4); g.fill()
  }
  const hull = k => { g.beginPath(); g.moveTo(0, -s * k); g.quadraticCurveTo(s * 0.5 * k, -s * 0.3 * k, s * 0.38 * k, s * 0.9 * k); g.lineTo(-s * 0.38 * k, s * 0.9 * k); g.quadraticCurveTo(-s * 0.5 * k, -s * 0.3 * k, 0, -s * k) }
  g.fillStyle = '#d4581d'; hull(1); g.fill()
  g.fillStyle = '#e9ecea'; hull(0.76); g.fill()
  g.fillStyle = '#33464e'; g.fillRect(-s * 0.2, -s * 0.2, s * 0.4, s * 0.42)
  g.restore()
}

/** One picture. `view` remembers where this camera was looking a moment ago. */
export function draw(canvas, i, now, weather, view, label) {
  const box = canvas.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2)
  const w = Math.round(box.width * dpr), h = Math.round(box.height * dpr)
  if (!w || !h) return
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
  const g = canvas.getContext('2d'), time = performance.now() / 1000
  const me = now.b.agents[i], [lat, lng] = now.at(i)
  const cos = Math.cos(lat * Math.PI / 180)
  const metres = ([a, b]) => [(b - lng) * M * cos, (a - lat) * M]          // east and north of the drone
  const them = metres(now.truth())
  const over = now.b.stage === 'rescued'
  const sees = me.saw_s != null && me.saw_s <= 30
  const want = sees ? 1 : 0

  if (view.k == null) Object.assign(view, { k: want, wide: 0, ox: 0, oy: 0, east: 0, north: 0 })
  view.k += (want - view.k) * 0.07
  const span = lerp(Math.max(2 * me.sight_m, 60), over ? 260 : 28, view.k)   // metres across the picture
  const scale = w / span
  const cx = them[0] * view.k + Math.sin(time * 0.7) * span * 0.006, cy = them[1] * view.k + Math.cos(time * 0.5) * span * 0.006
  const east = lng * M * cos + cx, north = lat * M + cy
  const move = [east - view.east, north - view.north]
  if (Math.hypot(...move) < 200) { view.ox = (view.ox - move[0] * scale) % N; view.oy = (view.oy + move[1] * scale) % N }
  view.east = east; view.north = north
  const px = ([x, y]) => [w / 2 + (x - cx) * scale, h / 2 - (y - cy) * scale]

  const towards = weather.wind_dir + 180, run = [Math.sin(towards * Math.PI / 180), -Math.cos(towards * Math.PI / 180)]
  const layer = (fine, alpha, speed, zoom) => {
    const p = g.createPattern(water(weather.wave_height, towards, fine), 'repeat')
    const f = v => ((v * zoom) % (N * zoom))
    p.setTransform(new DOMMatrix([zoom, 0, 0, zoom, f(view.ox / zoom) + run[0] * time * speed, f(view.oy / zoom) + run[1] * time * speed]))
    g.globalAlpha = alpha
    g.fillStyle = p
    g.fillRect(0, 0, w, h)
    g.globalAlpha = 1
  }
  const z = dpr * lerp(0.8, 1.9, view.k) * Math.max(box.width / 380, 0.55)
  layer(false, 1, 9 * dpr, z)
  layer(true, 0.5, 16 * dpr, z * 0.8)

  const size = 1.9 * scale
  if (!over) {
    // In a wide picture waves hide a swimmer much of the time.
    const hidden = (1 - view.k) * Math.min(weather.wave_height / 4, 0.6) * (0.5 + 0.5 * Math.sin(time * 1.3))
    g.globalAlpha = 1 - hidden
    person(g, ...px(them), size, time)
    g.globalAlpha = 1
  }
  now.b.agents.forEach((v, k) => {
    if (v.role !== 'rescuer') return
    const d = metres(now.at(k))
    if (Math.hypot(d[0] - cx, d[1] - cy) < span) boat(g, ...px(d), v.heading, 11 * scale, now.a.agents[k].lat !== v.lat && !over)
  })
  if (sees && !over && view.k > 0.5) {
    const [x, y] = px(them), r = Math.max(size, 12 * dpr) * 1.25
    g.strokeStyle = '#ff2fa8'
    g.lineWidth = 2 * dpr
    g.strokeRect(x - r, y - r, 2 * r, 2 * r)
    if (box.width > 220) {
      g.font = `${13 * dpr}px B612, "Noto Sans Arabic", sans-serif`
      const tw = g.measureText(label).width
      g.fillStyle = '#b01a78'
      g.fillRect(x - r - dpr, y - r - 21 * dpr, tw + 12 * dpr, 20 * dpr)
      g.fillStyle = '#fff'
      g.textAlign = 'left'
      g.fillText(label, x - r + 5 * dpr, y - r - 6 * dpr)
    }
  }
}
