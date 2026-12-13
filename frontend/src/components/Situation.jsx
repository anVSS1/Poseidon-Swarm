import { useState } from 'react'
import { KINDS, METHODS, SOURCES, bearing, clock, compass, knots, minutes, position, say } from '../format'
import { t, when } from '../lang'
import { symbol } from '../symbols'

const LIMIT_S = 2400

function headline(f) {
  if (f.stage === 'rescued') return [t('Person recovered'), t('The mission is complete.')]
  if (f.stage === 'ended') return [t('Person not recovered'), t('The log shows what happened.')]
  if (f.stage === 'stopped') return [t('Mission ended early'), t('The operator stopped it before the search was complete.')]
  if (f.stage === 'found') {
    const boat = f.agents.filter(a => a.eta_s != null).sort((a, b) => a.eta_s - b.eta_s)[0]
    return [
      boat ? t('Person found. {who} arrives in {time}', { who: boat.name, time: minutes(boat.eta_s) })
        : t('Person found. Waiting for a boat to receive the position'),
      f.person?.age_s > 20 ? t('Last seen {time} ago. The marker is where the drift forecast puts them now.', { time: clock(f.person.age_s) })
        : t('A drone is staying with the person and saw them in the last 20 seconds.'),
    ]
  }
  const up = f.agents.filter(a => a.role !== 'rescuer' && a.in_service).length
  return [t('Searching, {n}% covered', { n: Math.round(f.searched_pct) }),
    up ? t('Drones searching: {n}. The boats stand by until someone is found.', { n: up }) : t('No drones left in service.')]
}

export function Situation({ frame, datum, report }) {
  const [big, small] = headline(frame)
  const p = frame.person
  return (
    <section>
      <h2 className="now" aria-live="polite">{big}</h2>
      <p>{small}</p>
      <dl className="facts">
        <dt>{p ? t('Position') : t('Last known')}</dt>
        <dd className="num"><bdi dir="ltr">{p ? position(p.lat, p.lng) : position(...datum)}</bdi></dd>
        <dt>{t('Drifting')}</dt><dd>{t('{v} kn towards {deg}', { v: knots(frame.drift.speed), deg: bearing(frame.drift.towards) })}</dd>
        {report && <><dt>{t('Reported')}</dt><dd>{t(KINDS[report.kind])}, {t(SOURCES[report.source])}</dd></>}
        {report?.notes && <><dt>{t('Notes')}</dt><dd dir="auto">{report.notes}</dd></>}
      </dl>
    </section>
  )
}

export function Fleet({ frame, selected, onSelect, live, picking, setPicking, onRelease, onRecall }) {
  const [sure, ask] = useState(false)
  return (
    <section>
      <div className="head">
        <h2>{t('Fleet')}</h2>
        {live && frame.agents.some(a => a.height_m > 0 && a.in_service && !a.recalled) && (sure
          ? <span className="head"><button className="link bad" onClick={() => { onRecall(null); ask(false) }}>{t('Yes, call back')}</button>
            <button className="link" onClick={() => ask(false)}>{t('Cancel')}</button></span>
          : <button className="link" onClick={() => ask(true)}>{t('Call all drones back')}</button>)}
      </div>
      <ul className="fleet">
        {frame.agents.map(a => {
          const on = a.id === selected
          const silent = a.in_service && a.silent_s >= 60
          return (
            <li key={a.id} className={on ? 'on' : ''}>
              <button className="row" aria-expanded={on} onClick={() => onSelect(on ? null : a.id)}>
                <span dangerouslySetInnerHTML={{ __html: symbol(a.role) }} />
                <span className="who">
                  <b>{t(a.name)}</b>
                  <span className={(a.in_service && !silent) || a.landed ? 'soft' : 'bad'}>
                    {silent ? t('No radio contact for {time}', { time: clock(a.silent_s) }) : t(a.task)}{a.eta_s != null && ` (${minutes(a.eta_s)})`}
                  </span>
                </span>
                <span className={`num charge${a.battery < 20 ? ' bad' : ''}`} aria-label={t('Battery {n}%', { n: a.battery })}>
                  <i style={{ '--level': `${a.battery}%` }} />{a.battery}%
                </span>
              </button>
              {on && (
                <div className="detail">
                  <dl className="facts">
                    <dt>{t('Position')}</dt><dd className="num"><bdi dir="ltr">{position(a.lat, a.lng)}</bdi></dd>
                    <dt>{t('Heading')}</dt><dd className="num">{bearing(a.heading)}</dd>
                    {a.sight_m > 0 && <><dt>{t('Sees a person')}</dt><dd>{t('within about {n} m', { n: a.sight_m })}</dd></>}
                    {a.height_m > 0 && <><dt>{t('Height')}</dt><dd>{t('{v} m', { v: a.height_m })}</dd></>}
                    <dt>{t('Radio contact')}</dt><dd>{a.silent_s ? t('{time} ago', { time: clock(a.silent_s) }) : t('now')}</dd>
                  </dl>
                  {live && a.in_service && (
                    <div className="actions">
                      <button className="btn" onClick={() => setPicking(!picking)}>{picking ? t('Cancel order') : t('Send to a position')}</button>
                      {(a.ordered_to || a.recalled) && <button className="btn" onClick={onRelease}>{t('Return to the search plan')}</button>}
                      {a.height_m > 0 && !a.recalled && <button className="btn" onClick={() => onRecall(a.id)}>{t('Call back')}</button>}
                    </div>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Arrow({ deg, kind, len }) {
  return <path className={kind} transform={`rotate(${deg})`} d={`M0 ${len}V${-len}M-5 ${8 - len}L0 ${-len}L5 ${8 - len}`} />
}

export function Sea({ weather: w, note }) {
  return (
    <section>
      <h2>{t('Sea and weather')}</h2>
      <div className="wx">
        <svg width="78" height="84" viewBox="-39 -47 78 84" aria-hidden="true">
          <circle r="30" className="rose" /><path className="rose" d="M0 30V35M-30 0H-35M30 0H35" />
          <text y="-34" textAnchor="middle">N</text>
          <Arrow deg={w.wind_dir + 180} kind="wind" len={22} /><Arrow deg={w.current_dir} kind="current" len={14} />
        </svg>
        <dl className="facts">
          <dt className="k-wind">{t('Wind')}</dt><dd>{t('{v} kn from {dir}', { v: knots(w.wind_speed), dir: compass(w.wind_dir) })}</dd>
          <dt className="k-current">{t('Current')}</dt><dd>{t('{v} kn to {dir}', { v: knots(w.current_speed), dir: compass(w.current_dir) })}</dd>
          <dt>{t('Waves')}</dt><dd>{t('{v} m', { v: w.wave_height.toFixed(1) })}</dd>
          <dt>{t('Visibility')}</dt><dd>{t('{v} nm', { v: (w.visibility_km / 1.852).toFixed(1) })}</dd>
        </dl>
      </div>
      <p className="soft">{t(w.label)}. {note ?? (w.read ? t('Live from Open-Meteo, read at {time}.', { time: when(w.read, { hour: '2-digit', minute: '2-digit' }) }) : `${t('Source')}: ${t(w.source)}.`)}</p>
    </section>
  )
}

export function Log({ log, until }) {
  const items = log.filter(e => e.t <= until).toReversed()
  return (
    <ol className="log">
      {items.map((e, i) => (
        <li key={items.length - i} className={`is-${e.kind}`}><time className="num">{clock(e.t)}</time><span>{say(e)}</span></li>
      ))}
    </ol>
  )
}

export function Comparison({ summary, comparison, method }) {
  if (!comparison) return null
  const rows = [[METHODS[method], summary], [METHODS.sweep, comparison]]
  const max = Math.max(...rows.map(r => r[1].rescued_s ?? LIMIT_S))
  return (
    <section>
      <h2>{t('Same person and sea, with a parallel sweep')}</h2>
      <div className="versus">
        {rows.map(([n, s], i) => (
          <div key={n}>
            <span>{t(n)}</span>
            <span className="meter"><i className={i ? 'other' : ''} style={{ width: `${100 * (s.rescued_s ?? LIMIT_S) / max}%` }} /></span>
            <span className="num">{s.rescued_s != null ? clock(s.rescued_s) : t('failed')}</span>
          </div>
        ))}
      </div>
      <p className="soft">{t('Minutes until the person was recovered. A single mission is partly luck, so compare several.')}</p>
    </section>
  )
}
