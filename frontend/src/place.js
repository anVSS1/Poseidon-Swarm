import { useEffect, useState } from 'react'
import { get } from './api'
import { course } from './format'
import { STATIONS } from './ports'

const read = key => { try { return JSON.parse(localStorage[key]) } catch { return null } }

/**
 * Where this console stands. By default the device says so (GPS where there is one, otherwise
 * what the browser can work out) and the server finds the coast in front of it. A console on a
 * ship keeps following. The officer can also choose a station by hand.
 */
export function usePlace(online) {
  const [chosen, choose] = useState(() => localStorage.station ?? 'auto')
  const [fix, setFix] = useState(null)                        // {at, accuracy}
  const [found, setFound] = useState(() => read('coast'))     // the last coast, until a new one is known
  const [problem, setProblem] = useState(null)                // 'denied' | 'unavailable'
  const auto = chosen === 'auto'

  useEffect(() => { localStorage.station = chosen }, [chosen])
  useEffect(() => {
    if (!auto) return
    if (!navigator.geolocation) return void Promise.resolve().then(() => setProblem('unavailable'))
    const id = navigator.geolocation.watchPosition(p => {
      setProblem(null)
      setFix({ at: [p.coords.latitude, p.coords.longitude], accuracy: p.coords.accuracy })
    }, e => setProblem(e.code === e.PERMISSION_DENIED ? 'denied' : 'unavailable'), { enableHighAccuracy: true, maximumAge: 15_000, timeout: 30_000 })
    return () => navigator.geolocation.clearWatch(id)
  }, [auto])

  // Look the coast up again only after moving about half a mile.
  const moved = fix && (!found?.from || course(found.from, fix.at).nm > 0.5)
  useEffect(() => {
    if (!auto || !online || !moved) return
    let gone = false
    get(`/api/coast?lat=${fix.at[0].toFixed(5)}&lng=${fix.at[1].toFixed(5)}`).then(c => {
      if (gone || !c.sea) return
      const next = { ...c, from: fix.at }
      localStorage.coast = JSON.stringify(next)
      setFound(next)
    }).catch(() => {})
    return () => { gone = true }
  }, [auto, online, moved, fix])

  const station = auto ? found : STATIONS.find(s => s.name === chosen) ?? STATIONS[0]
  return { station, chosen, choose, auto, fix: auto ? fix : null, problem: auto ? problem : null }
}
