import { useEffect, useState } from 'react'
import { t } from './lang'

async function call(path, options) {
  let r
  try {
    r = await fetch(path, options)
  } catch {
    throw new Error(t('No connection to the server. Check that it is running.'))
  }
  const body = await r.json().catch(() => null)
  if (r.ok) return body
  const detail = body?.detail
  throw new Error(typeof detail === 'string' ? t(body.key ?? detail, body.p)
    : detail ? t('Some of the values are out of range. Check them and try again.')
      : t('The server could not do that (error {code}).', { code: r.status }))
}

export const get = path => call(path)
export const post = (path, data = {}) => call(path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
})
export const upload = file => {
  const form = new FormData()
  form.append('file', file)
  return call('/api/detect', { method: 'POST', body: form })
}

function add(frames, f) {
  const last = frames.at(-1)
  return last && last.t === f.t ? [...frames.slice(0, -1), f] : [...frames, f]
}

/** The running mission: its latest state, every frame so far, and how many missions have started. */
export function useRoom() {
  const [online, setOnline] = useState(false)
  const [live, setLive] = useState({ room: null, frames: [], run: 0 })

  useEffect(() => {
    let socket, timer, closed = false
    const connect = () => {
      socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)
      socket.onopen = async () => {
        setOnline(true)
        const old = await get('/api/frames').catch(() => null)
        if (old?.frames.length) setLive(s => {
          const end = old.frames.at(-1).t
          return { ...s, frames: [...old.frames, ...s.frames.filter(f => f.t > end)] }
        })
      }
      socket.onmessage = e => {
        const m = JSON.parse(e.data)
        setLive(s => m.type === 'idle' ? { ...s, room: m, frames: [] }
          : m.type === 'start' ? { room: m, frames: [m.frame], run: s.run + 1 }
            : { ...s, room: m, frames: add(s.frames, m.frame) })
      }
      socket.onclose = () => {
        setOnline(false)
        if (!closed) timer = setTimeout(connect, 1500)
      }
    }
    connect()
    return () => { closed = true; clearTimeout(timer); socket.close() }
  }, [])

  return { online, ...live }
}
