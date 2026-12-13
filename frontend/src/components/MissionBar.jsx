import { useEffect, useRef } from 'react'
import { KINDS, clock } from '../format'
import { watch } from '../glide'
import { t, when } from '../lang'

const STEPS = ['Reported', 'Searching', 'Person found', 'Boat on its way', 'Recovered']

function reached(f) {
  if (f.stage === 'rescued') return 5
  if (f.stage === 'found') return f.agents.some(a => a.eta_s != null) ? 3 : 2
  return f.person ? 2 : 1
}

/** Counts every second, also when the simulation runs at real speed. */
function Elapsed() {
  const el = useRef(null)
  useEffect(() => watch(now => { el.current.textContent = clock(now.seconds) }), [])
  return <span className="elapsed num" ref={el} />
}

export default function MissionBar({ frame, report }) {
  const at = reached(frame), failed = frame.stage === 'ended' || frame.stage === 'stopped'
  const state = i => (i < at ? 'done' : i === at && !failed ? 'now' : '')
  return (
    <div className="missionbar">
      <div className="which">
        <b className="num">{report?.reference === 'DEMO' ? t('Demo') : report?.reference ?? t('Mission')}</b>
        {report && <span className="soft">{t(KINDS[report.kind])}, {when(report.opened, { hour: '2-digit', minute: '2-digit' })}</span>}
      </div>
      <ol className="steps">
        {STEPS.map((s, i) => (
          <li key={s} className={state(i)} aria-current={state(i) === 'now' ? 'step' : undefined}>{t(s)}</li>
        ))}
        {failed && <li className="failed">{frame.stage === 'ended' ? t('Not recovered') : t('Ended early')}</li>}
      </ol>
      <Elapsed />
    </div>
  )
}
