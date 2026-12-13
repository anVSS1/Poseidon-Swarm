import { clock, say } from '../format'
import { t } from '../lang'
import { symbol } from '../symbols'

const grade = (q, ok) => (!q ? 'none' : q < 50 ? 'poor' : q < 80 || !ok ? 'fair' : 'good')

/** Share of recent messages heard between every two vehicles. */
export function Signal({ frame }) {
  if (!frame.links) return <p className="soft">{t('This older mission was saved without its radio traffic.')}</p>
  const { agents, links } = frame
  const of = (i, j) => links.find(([a, b]) => (a === i && b === j) || (a === j && b === i))
  return (
    <div className="scroll">
      <table className="links">
        <caption>{t('Messages getting through, between every two vehicles')}</caption>
        <thead><tr><td />{agents.slice(0, -1).map(a => <th key={a.id} scope="col">{t(a.name)}</th>)}</tr></thead>
        <tbody>
          {agents.slice(1).map((a, r) => (
            <tr key={a.id}>
              <th scope="row">{t(a.name)}</th>
              {agents.slice(0, -1).map((b, c) => {
                if (c > r) return <td key={b.id} />
                const [, , q, ok] = of(r + 1, c)
                return <td key={b.id} className={`num ${grade(q, ok)}`}>{q ? `${q}%` : t('lost')}<i style={{ '--q': `${q}%` }} /></td>
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function Radio({ frame, frames }) {
  const name = Object.fromEntries(frame.agents.map(a => [a.id, a.name]))
  const role = Object.fromEntries(frame.agents.map(a => [a.id, a.role]))
  const said = frames.flatMap(f => f.radio ?? []).toReversed()
  if (!frame.links) return <p className="soft">{t('This older mission was saved without its radio traffic.')}</p>
  return (
    <ol className="radio" aria-label={t('Radio messages')}>
      {said.map((m, i) => (
        <li key={said.length - i} className={m.from === 'control' ? 'ours' : ''}>
          <time className="num">{clock(m.t)}</time>
          <span dangerouslySetInnerHTML={{ __html: role[m.from] ? symbol(role[m.from], 0, 18) : '' }} />
          <div>
            <b>{m.from === 'control' ? t('Control room') : t(name[m.from])}</b>
            <p>{say(m)}</p>
            {m.missed.length > 0 && <p className="missed">{t('Not heard by {names}', { names: m.missed.map(k => t(name[k])).join(', ') })}</p>}
          </div>
        </li>
      ))}
    </ol>
  )
}
