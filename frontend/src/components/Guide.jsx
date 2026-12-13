import { useEffect, useRef } from 'react'
import { t } from '../lang'

const STEPS = {
  start: [1, 'Someone is in the water',
    'The dashed square is the 3 × 3 km around their last known position. Two scouts and a spotter drone will search it, while two boats move to the middle and wait. The square moves with the wind and current, because the person drifts too.',
    'Begin the search'],
  search: [2, 'Watch, listen, give an order',
    'The cameras show what each drone sees. Radio lists what the vehicles tell each other and who missed it. To direct a vehicle yourself, select Boat 1 in the fleet list, choose “Send to a position”, then click inside the square.',
    'Continue the search'],
  found: [3, 'A drone has found the person',
    'The camera has locked on to them. On the chart, the shaded zone is where they can drift in the next 10 minutes. It widens because the forecast gets less certain. The alarm stays on screen until someone acknowledges it.',
    'Continue'],
  boats: [4, 'A boat is on its way',
    'The position has reached a boat by radio. In bad weather messages get lost, so this can take longer. The dashed line is its route, and the fleet list shows when it arrives.',
    'Continue to the rescue'],
  end: [5, 'That was a complete rescue',
    'Drag the timeline to look at any moment again. The panel compares the result with a standard parallel sweep. You can print a report or save the log, and every mission is kept under Past missions.',
    'Finish the demo'],
}

/** Explains the demo one moment at a time. The server has stopped the clock. */
export default function Guide({ step, onNext, onClose }) {
  const title = useRef(null)
  useEffect(() => { title.current?.focus({ preventScroll: true }) }, [step])
  const s = STEPS[step]
  if (!s) return null
  return (
    <div className="guide" role="region" aria-label={t('Demo guide')}>
      <div>
        <h2 tabIndex={-1} ref={title}>{t(s[1])} <span className="soft">{t('Demo, step {n} of 5', { n: s[0] })}</span></h2>
        <p>{t(s[2])}</p>
      </div>
      <div className="actions">
        <button className="btn main" onClick={onNext}>{t(s[3])}</button>
        <button className="btn" onClick={onClose}>{step === 'end' ? t('Look around first') : t('End the demo')}</button>
      </div>
    </div>
  )
}
