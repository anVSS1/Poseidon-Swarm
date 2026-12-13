import { useState } from 'react'
import { post } from '../api'
import { KINDS, METHODS, SOURCES, lat as fLat, lng as fLng, parseAngle } from '../format'
import { t } from '../lang'

const SEAS = { live: 'Live weather', calm: 'Calm', choppy: 'Choppy', storm: 'Storm', custom: 'By hand' }
const KN = 1.94384
const FIELDS = [
  ['wind_speed', 'Wind (kn)', 58, KN], ['wind_dir', 'Wind from (°)', 360, 1],
  ['wave_height', 'Waves (m)', 10, 1], ['wave_period', 'Wave period (s)', 20, 1],
  ['current_speed', 'Current (kn)', 5.8, KN], ['current_dir', 'Current towards (°)', 360, 1],
]
const METHOD_HELP = {
  trained: 'A neural network directs each vehicle from what that vehicle knows.',
  adaptive: 'Each drone heads for the nearest water that has not been searched well.',
  sweep: 'Drones fly fixed parallel lines, as in a standard search pattern.',
}

export function Speeds({ value, onChange }) {
  return (
    <span className="seg" role="group" aria-label={t('Speed compared with real time')} dir="ltr">
      {[1, 10, 20, 60].map(s => (
        <button type="button" key={s} aria-pressed={value === s} onClick={() => onChange(s)}>{s}×</button>
      ))}
    </span>
  )
}

const Select = ({ label, options, value, onChange }) => (
  <label>{label}
    <select value={value} onChange={e => onChange(e.target.value)}>
      {Object.entries(options).map(([k, n]) => <option key={k} value={k}>{t(n)}</option>)}
    </select>
  </label>
)

/** What the watch officer writes down when the call comes in. */
export default function NewMission({ system, draft, setDraft, text, setText, fail, onCancel }) {
  const [kind, setKind] = useState('overboard')
  const [source, setSource] = useState('radio')
  const [ago, setAgo] = useState('5')
  const [notes, setNotes] = useState('')
  const [sea, setSea] = useState('live')
  const [own, setOwn] = useState({
    wind_speed: '14', wind_dir: '350', wave_height: '1.5', wave_period: '7', current_speed: '0.8', current_dir: '215',
  })
  const [method, setMethod] = useState(null)
  const [speed, setSpeed] = useState(1)
  const [busy, setBusy] = useState(false)
  const chosen = method ?? (system?.trained_model ? 'trained' : 'adaptive')

  const type = (k, v) => {
    const next = { ...text, [k]: v }
    setText(next)
    const a = parseAngle(next.lat, 90), b = parseAngle(next.lng, 180)
    setDraft(a != null && b != null ? [a, b] : null)
  }
  const tidy = () => draft && setText({ lat: fLat(draft[0]), lng: fLng(draft[1]) })
  const start = async e => {
    e.preventDefault()
    if (!draft) return fail(t('Enter the last known position, or click it on the chart.'))
    const minutes = Number(ago || NaN)
    if (!(minutes >= 0 && minutes <= 180)) return fail(t('Enter how long ago the person was last seen, up to 180 minutes.'))
    const weather = sea === 'custom'
      ? Object.fromEntries(FIELDS.map(([k, , , unit]) => [k, Number(own[k] || NaN) / unit])) : null
    if (weather && Object.values(weather).some(Number.isNaN)) return fail(t('Fill in every weather value.'))
    setBusy(true)
    fail(null)
    try {
      await post('/api/start', {
        lat: draft[0], lng: draft[1], sea, weather, method: chosen, speed, kind, source, notes, last_seen_min: minutes,
      })
    } catch (err) { fail(err.message) } finally { setBusy(false) }
  }

  return (
    <form onSubmit={start} noValidate>
      <section>
        <div className="head"><h2 className="now">{t('Distress report')}</h2><button type="button" className="link" onClick={onCancel}>{t('Cancel')}</button></div>
        <div className="fields">
          <Select label={t('What happened')} options={KINDS} value={kind} onChange={setKind} />
          <Select label={t('Reported by')} options={SOURCES} value={source} onChange={setSource} />
        </div>
      </section>
      <section>
        <h2>{t('Last known position')}</h2>
        <p className="soft">{t('Type it, or click it on the chart.')}</p>
        <div className="fields">
          <div className="pair">
            <label>{t('Latitude')}
              <input className="num" dir="ltr" value={text.lat} spellCheck="false" aria-invalid={parseAngle(text.lat, 90) == null}
                onChange={e => type('lat', e.target.value)} onBlur={tidy} />
            </label>
            <label>{t('Longitude')}
              <input className="num" dir="ltr" value={text.lng} spellCheck="false" aria-invalid={parseAngle(text.lng, 180) == null}
                onChange={e => type('lng', e.target.value)} onBlur={tidy} />
            </label>
          </div>
          <label>{t('Last seen, minutes ago')}
            <input className="num" type="number" min="0" max="180" value={ago} onChange={e => setAgo(e.target.value)} />
          </label>
        </div>
        <p className="soft after">{t('The search area, 3 × 3 km, is moved to where wind and current have carried the person since then.')}</p>
      </section>
      <section>
        <label>{t('Notes')}
          <textarea rows="2" maxLength="500" value={notes} onChange={e => setNotes(e.target.value)} placeholder={t('For example clothing, life jacket, name of the boat')} />
        </label>
        <button className="btn danger wide" disabled={busy}>{busy ? t('Starting…') : t('Launch the search')}</button>
      </section>
      <details>
        <summary>{t('Simulation settings')}</summary>
        <p className="soft">{t('No real vehicles are connected, so the fleet and the person are simulated.')}</p>
        <fieldset><legend>{t('Speed')}</legend><Speeds value={speed} onChange={setSpeed} /></fieldset>
        <fieldset>
          <legend>{t('Sea and weather')}</legend>
          <div className="chips">
            {Object.entries(SEAS).map(([k, n]) => (
              <label key={k} className="chip"><input type="radio" name="sea" checked={sea === k} onChange={() => setSea(k)} />{t(n)}</label>
            ))}
          </div>
        </fieldset>
        {sea === 'custom' && (
          <div className="pair">
            {FIELDS.map(([k, n, max]) => (
              <label key={k}>{t(n)}
                <input className="num" type="number" step="any" min="0" max={max} value={own[k]} onChange={e => setOwn({ ...own, [k]: e.target.value })} />
              </label>
            ))}
          </div>
        )}
        <fieldset>
          <legend>{t('Search method')}</legend>
          {Object.entries(METHODS).map(([k, n]) => {
            const off = k === 'trained' && !system?.trained_model
            return (
              <label key={k} className={`option${off ? ' off' : ''}`}>
                <input type="radio" name="method" checked={chosen === k} disabled={off} onChange={() => setMethod(k)} />
                <span><b>{t(n)}</b><br />{off ? t('Not installed on this computer. Contact the author for access.') : t(METHOD_HELP[k])}</span>
              </label>
            )
          })}
        </fieldset>
      </details>
    </form>
  )
}
