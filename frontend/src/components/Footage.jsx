import { useState } from 'react'
import { upload } from '../api'
import { clock } from '../format'
import { t } from '../lang'

const pct = v => `${100 * v}%`

function Shot({ f }) {
  return (
    <figure>
      <div className="shot">
        <img src={f.image} alt={t('People found: {n}', { n: f.people.length })} />
        {f.people.map(({ box: [x0, y0, x1, y1], confidence }, k) => (
          <span key={k} className="hit" style={{ left: pct(x0), top: pct(y0), width: pct(x1 - x0), height: pct(y1 - y0) }}>
            <em className="num">{Math.round(100 * confidence)}%</em>
          </span>
        ))}
      </div>
      <figcaption>
        {f.at_s != null && <span className="num">{clock(f.at_s)}: </span>}
        {t('People found: {n}', { n: f.people.length })}
      </figcaption>
    </figure>
  )
}

export default function Footage({ system, fail }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [over, setOver] = useState(false)

  const check = async file => {
    if (!file || busy) return
    setBusy(true)
    fail(null)
    setResult(null)
    try { setResult({ name: file.name, ...(await upload(file)) }) } catch (e) { fail(e.message) } finally { setBusy(false) }
  }

  if (system && !system.detector) return (
    <main className="page">
      <h1>{t('Check drone footage')}</h1>
      <p>{t('The detection model is not installed on this computer, so footage cannot be checked here. Contact the author for access.')}</p>
    </main>
  )
  const most = result && Math.max(...result.frames.map(f => f.people.length))
  const many = result?.frames.length > 1
  return (
    <main className="page">
      <h1>{t('Check drone footage')}</h1>
      <p className="soft">{t('Choose a photo or a short video taken by a drone over water. The detection model marks every person it finds. The file stays on this computer.')}</p>
      <label className={`drop${over ? ' over' : ''}`} onDragOver={e => { e.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); check(e.dataTransfer.files[0]) }}>
        <input type="file" accept="image/jpeg,image/png,image/webp,video/*" disabled={busy}
          onChange={e => { check(e.target.files[0]); e.target.value = '' }} />
        <b aria-live="polite">{busy ? t('Checking. This can take up to a minute.') : t('Choose a file, or drop it here')}</b>
        <span className="soft">{t('JPG, PNG, WebP, MP4 or MOV, up to 50 MB. In a video, eight moments are checked.')}</span>
      </label>
      {result && (
        <section>
          <h2><bdi>{result.name}</bdi>: {many ? t('most people found at once: {n}', { n: most }) : t('People found: {n}', { n: most })}</h2>
          {!most && <p>{t('This does not prove nobody is there. Look at the footage yourself as well.')}</p>}
          <div className="shots">{result.frames.map((f, i) => <Shot key={i} f={f} />)}</div>
        </section>
      )}
    </main>
  )
}
