import { t } from './lang'

export const pad = (n, k = 2) => String(n).padStart(k, '0')
export const clock = s => `${pad(Math.floor(s / 60))}:${pad(Math.floor(s % 60))}`
export const minutes = s => (s < 45 ? t('less than 1 min') : t('{n} min', { n: Math.round(s / 60) }))
export const knots = ms => (ms * 1.94384).toFixed(1)
export const bearing = d => `${pad(Math.round(d) % 360, 3)}°`

const WINDS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west']
export const compass = d => t(WINDS[Math.round(d / 45) % 8])

/** Degrees and decimal minutes, as on a chart: 30°25.20′N */
function dm(v, pos, neg, width) {
  let total = Math.round(Math.abs(v) * 6000)
  const deg = Math.floor(total / 6000)
  total -= deg * 6000
  return `${pad(deg, width)}°${(total / 100).toFixed(2).padStart(5, '0')}′${v < 0 ? neg : pos}`
}
export const lat = v => dm(v, 'N', 'S', 2)
export const lng = v => dm(v, 'E', 'W', 3)
export const position = (a, b) => `${lat(a)} ${lng(b)}`

/** Accepts 30.42, -10.5, 30°25.2N, 30 25.2 N, 30°25'12"N. Returns null when unreadable. */
export function parseAngle(text, limit) {
  const t = text.trim().toUpperCase().replace(',', '.')
  const n = t.match(/\d+(\.\d+)?/g)
  if (!n || n.length > 3 || /[^\d\s.°º′″'"NSEW+-]/.test(t)) return null
  const [d, m = 0, s = 0] = n.map(Number)
  if (m >= 60 || s >= 60) return null
  const v = (d + m / 60 + s / 3600) * (/[SW]/.test(t) || t.startsWith('-') ? -1 : 1)
  return Math.abs(v) <= limit ? v : null
}

/** Distance in nautical miles and true bearing between two [lat, lng] points. */
export function course(a, b) {
  const rad = Math.PI / 180
  const dy = (b[0] - a[0]) * 60
  const dx = (b[1] - a[1]) * 60 * Math.cos(a[0] * rad)
  return { nm: Math.hypot(dx, dy), deg: (Math.atan2(dx, dy) / rad + 360) % 360 }
}

export const METHODS = {
  trained: 'Trained model', adaptive: 'Adaptive search', sweep: 'Parallel sweep',
}
export const STAGES = {
  searching: 'Searching', found: 'Person found', rescued: 'Rescued', ended: 'Not recovered', stopped: 'Ended early',
}
export const KINDS = {
  overboard: 'Person overboard', swimmer: 'Swimmer in difficulty', sinking: 'Person from a sinking boat', other: 'Other',
}
export const SOURCES = {
  radio: 'Marine radio', phone: 'Phone call', beacon: 'Distress beacon', lookout: 'Lookout on shore',
}

/** A log entry or radio message. Records saved by older versions only have English text. */
export const say = e => (e.key ? t(e.key, e.p) : e.text)

export function download(name, text, type) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
