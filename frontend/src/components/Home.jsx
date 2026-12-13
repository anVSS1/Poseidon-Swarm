import { useEffect, useState } from 'react'
import { get, post } from '../api'
import { STAGES, clock, position } from '../format'
import { t, when } from '../lang'
import { STATIONS } from '../ports'
import { symbol } from '../symbols'
import { Sea } from './Situation'

const FLEET = [['scout', 'Scout 1'], ['scout', 'Scout 2'], ['spotter', 'Spotter'], ['rescuer', 'Boat 1'], ['rescuer', 'Boat 2']]
const HM = { hour: '2-digit', minute: '2-digit' }

/** The watch between two missions: which station, what the sea is doing, what to do next. */
export function Watch({ place, onReport, fail }) {
  const { station, chosen, choose, auto, fix, problem } = place
  const [busy, setBusy] = useState(false)
  const [sea, setSea] = useState({})
  const [seaLat, seaLng] = station?.sea ?? []
  const key = `${seaLat},${seaLng}`
  useEffect(() => {
    if (seaLat == null) return
    let gone = false
    const load = () => get(`/api/weather?lat=${seaLat}&lng=${seaLng}`)
      .then(w => { if (!gone) setSea({ at: `${seaLat},${seaLng}`, w }) }).catch(() => {})
    load()
    const timer = setInterval(load, 600_000)
    return () => { gone = true; clearInterval(timer) }
  }, [seaLat, seaLng])
  const here = sea.at === key ? sea : null
  const demo = async () => {
    setBusy(true)
    fail(null)
    try { await post('/api/demo') } catch (e) { fail(e.message) } finally { setBusy(false) }
  }
  return (
    <>
      <section>
        <label>{t('Station')}
          <select value={chosen} onChange={e => choose(e.target.value)}>
            <option value="auto">{auto && station ? t('{place}, located automatically', { place: station.name }) : t('Locate automatically')}</option>
            {STATIONS.map(s => <option key={s.name} value={s.name}>{t(s.name)}</option>)}
          </select>
        </label>
        {auto && (
          <p className={problem ? 'where bad' : 'where soft'} role="status">
            {problem === 'denied' ? t('This browser may not use the location. Allow it in the address bar, or choose the station here.')
              : problem ? t('The location is not available. Choose the station here.')
                : !fix ? t('Finding this position…')
                  : <><bdi dir="ltr" className="num">{position(...fix.at)}</bdi> ({t('accurate to {n} m', { n: Math.round(fix.accuracy) })})
                    {station?.away_km > 20 && <><br />{t('The nearest coast is {n} km away.', { n: Math.round(station.away_km) })}</>}</>}
          </p>
        )}
        <h2 className="now">{t('No mission running')}</h2>
        <p>{t('All vehicles are ready to leave.')}</p>
        <button className="btn danger wide" onClick={onReport}>{t('Report a person in distress')}</button>
        <button className="btn wide" disabled={busy} onClick={demo}>{t('Run the system demo')}</button>
        <p className="soft after">{t('The demo plays a complete rescue in a few minutes and explains each part of the screen.')}</p>
      </section>
      {!station ? null : !here ? <section><h2>{t('Sea and weather')}</h2><p className="soft">{t('Loading…')}</p></section>
        : here.w.source === 'live' ? <Sea weather={here.w} note={t('Live from Open-Meteo, read at {time}.', { time: when(here.w.read, HM) })} />
          : <section><h2>{t('Sea and weather')}</h2><p className="soft">{t('Live weather is not available for this station right now.')}</p></section>}
    </>
  )
}

export function Ready() {
  return (
    <section>
      <h2>{t('Fleet')}</h2>
      <ul className="fleet">
        {FLEET.map(([role, n]) => (
          <li key={n} className="row still">
            <span dangerouslySetInnerHTML={{ __html: symbol(role) }} />
            <span className="who"><b>{t(n)}</b></span><span className="soft">{t('Ready')}</span>
            <span className="num charge"><i style={{ '--level': '100%' }} />100%</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function Recent({ onOpen, onAll, fail }) {
  const [rows, setRows] = useState(null)
  useEffect(() => { get('/api/history').then(r => setRows(r.slice(0, 5))).catch(() => setRows([])) }, [])
  const open = id => get(`/api/history/${id}`).then(onOpen).catch(e => fail(e.message))
  return (
    <section>
      <div className="head"><h2>{t('Recent missions')}</h2>{rows?.length > 0 && <button className="link" onClick={onAll}>{t('Show all')}</button>}</div>
      {rows && !rows.length && <p className="soft">{t('Nothing here yet. Finished missions are saved on this computer and can be replayed.')}</p>}
      <ul className="fleet">
        {rows?.map(r => (
          <li key={r.id}>
            <button className="row" onClick={() => open(r.id)} aria-label={t('Replay mission {id}', { id: r.reference ?? r.id })}>
              <span className="who"><b className="num">{r.demo ? t('Demo') : r.reference ?? t('Mission')}</b>
                <span className="soft">{when(r.ended, { day: 'numeric', month: 'short', ...HM })}</span></span>
              <span className={r.summary.stage === 'ended' ? 'bad' : ''}>{t(STAGES[r.summary.stage])}
                {r.summary.rescued_s != null && <span className="num"> {clock(r.summary.rescued_s)}</span>}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
