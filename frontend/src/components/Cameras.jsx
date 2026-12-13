import { useEffect, useRef, useState } from 'react'
import { clock } from '../format'
import { watch } from '../glide'
import { t } from '../lang'
import { draw } from '../picture'

const DRONES = [0, 1, 2]

/** Radio carries the picture, so a drone out of contact leaves the last one standing. */
function status(a) {
  if (a.landed) return ['off', t('Landed')]
  if (!a.in_service) return ['off', t('No signal')]
  if (a.silent_s >= 60) return ['off', t('No signal for {time}', { time: clock(a.silent_s) })]
  if (a.silent_s > 0) return ['late', t('Delayed {n} s', { n: a.silent_s })]
  if (a.saw_s != null && a.saw_s <= 30) return ['sees', t('Person in sight')]
  return ['', t(a.task)]
}

function Camera({ index, agent, weather, main, onClick }) {
  const canvas = useRef(null), box = useRef(null), state = useRef({})
  const [kind, text] = status(agent)
  const frozen = agent.silent_s > 0 || !agent.in_service
  const label = t('Person')
  useEffect(() => { state.current = { frozen, weather, label } })
  useEffect(() => {
    const view = {}
    let last = 0
    return watch(now => {
      const s = state.current, time = performance.now()
      if (time - last < (main ? 33 : 66) || (s.frozen && view.k != null) || !now.b.agents[index]) return
      last = time
      draw(canvas.current, index, now, s.weather, view, s.label)
    })
  }, [index, main])
  const press = () => {
    if (!main) return onClick()
    if (document.fullscreenElement) document.exitFullscreen()
    else box.current.requestFullscreen?.()
  }

  return (
    <figure className={`cam ${main ? 'main' : ''} ${kind}`} ref={box}>
      <button onClick={press} aria-label={main ? t('{who}: show full screen', { who: agent.name }) : t('{who}: show large', { who: agent.name })}>
        <canvas ref={canvas} />
      </button>
      <figcaption><b>{t(agent.name)}</b><span>{text}</span></figcaption>
    </figure>
  )
}

/** Opens on whichever drone sees the person, unless the operator chose a camera. */
export default function Cameras({ frame, weather, onSelect }) {
  const [chosen, choose] = useState(null)
  const [auto, setAuto] = useState(0)
  const seeing = DRONES.filter(i => {
    const a = frame.agents[i]
    return a.saw_s != null && a.saw_s <= 30 && a.in_service && !a.silent_s
  })
  if (seeing.length && !seeing.includes(auto)) setAuto(seeing[0])
  const main = chosen ?? auto
  return (
    <section className="cams">
      <div className="head">
        <h2>{t('Drone cameras')}</h2>
        {chosen == null ? <span className="soft">{t('Simulated picture')}</span>
          : <button className="link" onClick={() => choose(null)}>{t('Switch automatically')}</button>}
      </div>
      {[main, ...DRONES.filter(i => i !== main)].map((i, k) => (
        <Camera key={`${i}-${k === 0}`} index={i} main={k === 0} agent={frame.agents[i]} weather={weather}
          onClick={() => { choose(i); onSelect(frame.agents[i].id) }} />
      ))}
    </section>
  )
}

export function Standby() {
  return (
    <section className="cams">
      <div className="head"><h2>{t('Drone cameras')}</h2><span className="soft">{t('Standing by')}</span></div>
      {['Scout 1', 'Scout 2', 'Spotter'].map((n, i) => (
        <figure key={n} className={`cam idle ${i ? '' : 'main'}`}>
          <div className="dark">{i ? '' : t('The picture starts when the drones take off.')}</div>
          <figcaption><b>{t(n)}</b></figcaption>
        </figure>
      ))}
    </section>
  )
}
