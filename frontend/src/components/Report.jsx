import { KINDS, METHODS, SOURCES, STAGES, bearing, clock, compass, knots, position, say } from '../format'
import { t, when } from '../lang'

/** Only visible on paper. */
export default function Report({ ex }) {
  const { summary: s, weather: w, comparison: c, drift, report: r } = ex
  const moment = d => when(d, { dateStyle: 'medium', timeStyle: 'short' })
  const rows = [
    r && [t('Mission'), r.reference],
    r && [t('Reported'), `${moment(r.opened)}, ${t(KINDS[r.kind])}, ${t(SOURCES[r.source])}`],
    r?.notes && [t('Notes'), r.notes],
    [t('Last known position'), position(...ex.datum)],
    r && [t('Last seen, minutes ago'), r.last_seen_min],
    [t('Drifting'), t('{v} kn towards {deg}', { v: knots(drift.speed), deg: bearing(drift.towards) })],
    [t('Sea and weather'), [`${t(w.label)} (${t(w.source)})`,
      `${t('Wind')} ${t('{v} kn from {dir}', { v: knots(w.wind_speed), dir: compass(w.wind_dir) })}`,
      `${t('Current')} ${t('{v} kn to {dir}', { v: knots(w.current_speed), dir: compass(w.current_dir) })}`,
      `${t('Waves')} ${t('{v} m', { v: w.wave_height })}`,
      `${t('Visibility')} ${t('{v} nm', { v: (w.visibility_km / 1.852).toFixed(1) })}`].join('; ')],
    [t('Search method'), t(METHODS[ex.method])],
    [t('Result'), t(STAGES[s.stage])],
    s.found_s != null && [t('Found'), clock(s.found_s)],
    s.rescued_s != null && [t('Recovered'), clock(s.rescued_s)],
    [t('Area covered'), `${s.searched_pct}%`],
    c && [t('Parallel sweep, same conditions'), c.rescued_s != null ? clock(c.rescued_s) : t('Not recovered')],
  ].filter(Boolean)
  const said = ex.frames.flatMap(f => f.radio ?? [])
  const name = Object.fromEntries(ex.frames[0].agents.map(a => [a.id, a.name]))
  return (
    <article className="report">
      <h1>{t('Search and rescue mission report')}</h1>
      <p>{t('Simulated mission. No real vehicles or people were involved.')} {moment(new Date())}</p>
      <table><tbody>{rows.map(([k, v]) => <tr key={k}><th>{k}</th><td dir="auto">{v}</td></tr>)}</tbody></table>
      <h2>{t('Log')}</h2>
      <table><tbody>{ex.log.map((e, i) => <tr key={i}><td className="num">{clock(e.t)}</td><td>{say(e)}</td></tr>)}</tbody></table>
      {said.length > 0 && <>
        <h2>{t('Radio messages')}</h2>
        <table><tbody>{said.map((m, i) => (
          <tr key={i}><td className="num">{clock(m.t)}</td><td>{t(name[m.from] ?? 'Control room')}</td><td>{say(m)}</td></tr>))}</tbody></table>
      </>}
    </article>
  )
}
