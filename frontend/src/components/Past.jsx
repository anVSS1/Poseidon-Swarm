import { useEffect, useState } from 'react'
import { get } from '../api'
import { KINDS, METHODS, STAGES, clock, position } from '../format'
import { t, when } from '../lang'

const time = s => (s != null ? clock(s) : '–')

export default function Past({ onOpen, fail }) {
  const [rows, setRows] = useState(null)
  useEffect(() => {
    get('/api/history').then(setRows).catch(e => { fail(e.message); setRows([]) })
  }, [fail])
  const open = id => get(`/api/history/${id}`).then(onOpen).catch(e => fail(e.message))

  return (
    <main className="page">
      <h1>{t('Past missions')}</h1>
      {!rows ? <p className="soft">{t('Loading…')}</p>
        : !rows.length ? <p className="soft">{t('Nothing here yet. Finished missions are saved on this computer and can be replayed.')}</p>
          : (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>{t('Number')}</th><th>{t('Ended')}</th><th>{t('What happened')}</th><th>{t('Last known position')}</th><th>{t('Sea')}</th>
                    <th>{t('Method')}</th><th>{t('Result')}</th><th className="r">{t('Found')}</th><th className="r">{t('Recovered')}</th><th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map(r => (
                    <tr key={r.id}>
                      <td className="num">{r.demo ? t('Demo') : r.reference ?? '–'}</td>
                      <td>{when(r.ended, { dateStyle: 'medium', timeStyle: 'short' })}</td>
                      <td>{r.report ? t(KINDS[r.report.kind]) : '–'}</td>
                      <td className="num"><bdi dir="ltr">{position(...r.datum)}</bdi></td>
                      <td>{t(r.weather.label)}</td>
                      <td>{t(METHODS[r.method])}</td>
                      <td className={r.summary.stage === 'ended' ? 'bad' : ''}>{t(STAGES[r.summary.stage])}</td>
                      <td className="num r">{time(r.summary.found_s)}</td>
                      <td className="num r">{time(r.summary.rescued_s)}</td>
                      <td className="r"><button className="btn" onClick={() => open(r.id)} aria-label={t('Replay mission {id}', { id: r.reference ?? r.id })}>{t('Replay')}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
    </main>
  )
}
