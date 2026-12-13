/** Chart symbols. Each role has its own shape, so colour is never the only cue. */
const SHAPES = {
  scout: '<path d="M0-10L8 8L0 4L-8 8Z"/>',
  spotter: '<path d="M0-10L9 0L0 10L-9 0Z"/><circle r="3" class="hole"/>',
  rescuer: '<path d="M0-11C5-6 6 0 5 10H-5C-6 0-5-6 0-11Z"/>',
  person: '<circle r="9" class="ring"/><path d="M0-5V5M-5 0H5" class="ring"/>',
}

export const symbol = (role, heading = 0, size = 26) =>
  `<svg class="sym ${role}" width="${size}" height="${size}" viewBox="-13 -13 26 26" aria-hidden="true">` +
  `<g transform="rotate(${role === 'spotter' ? 0 : heading})">${SHAPES[role]}</g></svg>`
