import { clock } from '../format'
import { t } from '../lang'

export default function Timeline({ frames, log, at, onSeek, live }) {
  const last = frames.length - 1
  const i = at ?? last
  const end = frames[last]?.t || 0
  return (
    <div className="timeline" dir="ltr">
      <span className="num">{clock(frames[i]?.t ?? 0)}</span>
      <div className="slider">
        <div className="marks" aria-hidden="true">
          {log.filter(e => e.kind !== 'info').map((e, k) => (
            <i key={k} className={`at-${e.kind}`} style={{ left: `${100 * e.t / (end || 1)}%` }} />
          ))}
        </div>
        <input type="range" min="0" max={Math.max(last, 0)} value={i} aria-label={t('Moment in the mission')}
          aria-valuetext={clock(frames[i]?.t ?? 0)} style={{ '--at': `${last > 0 ? 100 * i / last : 0}%` }}
          onChange={e => onSeek(Number(e.target.value) === last && live ? null : Number(e.target.value))} />
      </div>
      <span className="num soft">{clock(end)}</span>
    </div>
  )
}
