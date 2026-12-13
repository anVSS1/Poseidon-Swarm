import { clock, say } from '../format'
import { t } from '../lang'

export default function Alerts({ log, until, live, onAck }) {
  const all = log.map((e, i) => ({ ...e, i })).filter(e => (e.kind === 'alarm' || e.kind === 'warn') && e.t <= until).toReversed()
  const open = live ? all.filter(e => e.ack == null) : []
  const done = all.filter(e => !open.includes(e))
  const row = e => (
    <li key={e.i} className={`alert ${e.kind}${open.includes(e) ? ' open' : ''}`}>
      <time className="num">{clock(e.t)}</time>
      <div>
        <b>{e.kind === 'alarm' ? t('Alarm') : t('Warning')}</b>
        <p>{say(e)}</p>
        {e.ack != null && <p className="soft">{t('Acknowledged at {time}', { time: clock(e.ack) })}</p>}
      </div>
      {open.includes(e) && <button className="btn" onClick={() => onAck([e.i])}>{t('Acknowledge')}</button>}
    </li>
  )
  if (!all.length) return <p className="soft">{t('No alerts. Alarms appear here and across the top of the screen until someone acknowledges them.')}</p>
  return (
    <>
      {open.length > 1 && <button className="btn" onClick={() => onAck(null)}>{t('Acknowledge all {n}', { n: open.length })}</button>}
      <ul className="alerts">{open.map(row)}{done.map(row)}</ul>
    </>
  )
}
