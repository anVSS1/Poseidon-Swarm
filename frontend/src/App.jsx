import { useCallback, useEffect, useMemo, useState } from 'react'
import { get, post, useRoom } from './api'
import Alerts from './components/Alerts'
import Cameras, { Standby } from './components/Cameras'
import Chart from './components/Chart'
import Footage from './components/Footage'
import Guide from './components/Guide'
import { Ready, Recent, Watch } from './components/Home'
import MissionBar from './components/MissionBar'
import NewMission, { Speeds } from './components/NewMission'
import Past from './components/Past'
import Radio, { Signal } from './components/Radio'
import Report from './components/Report'
import { Comparison, Fleet, Log, Sea, Situation } from './components/Situation'
import Timeline from './components/Timeline'
import { clock, download, lat, lng, pad, say } from './format'
import { show } from './glide'
import { LANGS, savedLang, setLang, t } from './lang'
import { usePlace } from './place'

const VIEWS = { operations: 'Operations', past: 'Past missions', footage: 'Check footage' }
const OVER = ['rescued', 'ended', 'stopped']
const REPLAY_MS = 250
const waiting = log => log.filter(e => (e.kind === 'alarm' || e.kind === 'warn') && e.ack == null)

setLang(savedLang())

const summarise = frames => {
  const f = frames.at(-1)
  return {
    stage: f.stage, searched_pct: f.searched_pct, found_s: frames.find(x => x.person)?.t ?? null,
    rescued_s: f.stage === 'rescued' ? f.t : null,
  }
}

function beep() {
  try {
    const ctx = new AudioContext(), tone = ctx.createOscillator(), vol = ctx.createGain(), at = ctx.currentTime
    tone.frequency.value = 880
    ;[[0.12, 0], [0, 0.15], [0.12, 0.3], [0, 0.45]].forEach(([v, d]) => vol.gain.setValueAtTime(v, at + d))
    tone.connect(vol).connect(ctx.destination)
    tone.start()
    tone.stop(at + 0.5)
    tone.onended = () => ctx.close()
  } catch { /* no audio device */ }
}

function Clock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])
  const hms = (h, m, s) => [h, m, s].map(v => pad(v)).join(':')
  return (
    <span className="clocks num" dir="ltr">
      <time>{hms(now.getHours(), now.getMinutes(), now.getSeconds())}</time>
      <time className="soft">{hms(now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds())} UTC</time>
    </span>
  )
}

export default function App() {
  const { online, room, frames: liveFrames, run } = useRoom()
  const [lang, setLanguage] = useState(() => document.documentElement.lang)
  const [view, setView] = useState('operations')
  const [night, setNight] = useState(() => localStorage.night ? localStorage.night === '1' : matchMedia('(prefers-color-scheme: dark)').matches)
  const [sound, setSound] = useState(() => localStorage.sound !== '0')
  const [system, setSystem] = useState(null)
  const [error, fail] = useState(null)
  const place = usePlace(online)
  const station = place.station
  const [reporting, setReporting] = useState(false)
  const [draft, setDraft] = useState(null)
  const [text, setText] = useState({ lat: '', lng: '' })
  const [closed, setClosed] = useState(true)       // a finished mission is not shown
  const [replay, setReplay] = useState(null)
  const [at, setAt] = useState(null)               // null follows the newest frame
  const [playing, setPlaying] = useState(false)
  const [selected, setSelected] = useState(null)
  const [picking, setPicking] = useState(false)
  const [tab, setTab] = useState('radio')
  const [hideGuide, setHideGuide] = useState(false)
  const [confirmEnd, setConfirmEnd] = useState(false)

  useEffect(() => {
    document.documentElement.dataset.theme = night ? 'night' : 'day'
    localStorage.night = night ? '1' : '0'
  }, [night])
  useEffect(() => { localStorage.sound = sound ? '1' : '0' }, [sound])
  useEffect(() => { if (online) get('/api/system').then(setSystem).catch(() => {}) }, [online])
  useEffect(() => { document.title = `${t('Poseidon Swarm control room')}` }, [lang])

  // A new mission started, here or on another console: show it.
  const [seenRun, setSeenRun] = useState(0)
  if (run !== seenRun) {
    setSeenRun(run)
    setReplay(null); setAt(null); setPlaying(false); setClosed(false); setHideGuide(false); setReporting(false)
    setSelected(null); setPicking(false); setConfirmEnd(false); setView('operations'); setTab('radio')
  }

  const active = !!room && room.type !== 'idle' && liveFrames.length > 0
  const running = active && !OVER.includes(room.frame.stage)
  if (running && closed) setClosed(false)
  const ex = useMemo(() => {
    if (replay) return { ...replay, drift: replay.frames.at(-1).drift }
    if (!active || (closed && !running)) return null
    return {
      frames: liveFrames, log: room.log, weather: room.weather, datum: room.datum, method: room.frame.method, report: room.report,
      comparison: room.comparison, summary: summarise(liveFrames), drift: room.frame.drift, demo: room.demo,
    }
  }, [replay, active, closed, running, room, liveFrames])
  const live = running && !replay
  const frames = ex?.frames
  const count = frames?.length ?? 0
  const index = at == null ? count - 1 : Math.min(at, count - 1)
  const frame = frames?.[index] ?? null
  const shown = useMemo(() => frames?.slice(0, index + 1) ?? [], [frames, index])
  const atEnd = !!ex && !live && index === count - 1
  if (playing && atEnd) setPlaying(false)

  const newest = live && at == null, speed = room?.speed ?? 1, moving = newest && !room?.paused
  useEffect(() => { if (frame) show(frame, newest ? 10_000 / speed : REPLAY_MS, moving) }, [frame, newest, speed, moving])

  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => setAt(i => (i ?? 0) + 1), REPLAY_MS)
    return () => clearInterval(timer)
  }, [playing])

  const open = ex && !replay ? waiting(room.log) : []
  const alarms = open.filter(e => e.kind === 'alarm')
  const ringing = sound && alarms.length > 0
  useEffect(() => {
    if (!ringing) return
    beep()
    const timer = setInterval(beep, 8000)
    return () => clearInterval(timer)
  }, [ringing, alarms.length])

  const act = useCallback(async (path, data) => {
    fail(null)
    try { await post(path, data); return true } catch (e) { fail(e.message); return false }
  }, [])
  const control = (action, extra) => act('/api/control', { action, ...extra })
  const toggle = () => control(room.paused ? 'resume' : 'pause')
  const acknowledge = entries => act('/api/ack', { entries })

  useEffect(() => {
    const key = e => {
      if (e.key === 'Escape') { setPicking(false); setConfirmEnd(false) }
      if (e.key === ' ' && live && !e.target.closest('button,input,select,textarea,summary,a,[role=application]')) { e.preventDefault(); toggle() }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  const mark = (a, b) => {
    const w = ((b + 540) % 360) - 180
    setDraft([a, w])
    setText({ lat: lat(a), lng: lng(w) })
  }
  const pick = async (a, b) => {
    if (!ex) return mark(a, b)
    if (await act('/api/order', { agent: selected, lat: a, lng: b })) setPicking(false)
  }
  const speak = code => { setLang(code); setLanguage(code); fail(null) }
  const choose = id => { setSelected(id); setPicking(false) }
  const close = () => { setReplay(null); setAt(null); setPlaying(false); setClosed(true); setSelected(null) }
  const play = () => { if (!playing && atEnd) setAt(0); setPlaying(!playing) }
  const openPast = r => { setReplay(r); setAt(0); setPlaying(true); setSelected(null); setPicking(false); setReporting(false); setView('operations') }
  const saveLog = () => download(`${ex.report?.reference ?? 'mission'}-log.csv`, '﻿' + [[t('Time'), t('Type'), t('Event')],
    ...ex.log.map(e => [clock(e.t), e.kind, say(e)])].map(r => r.map(v => `"${v.replaceAll('"', '""')}"`).join(',')).join('\r\n'), 'text/csv')
  const name = frame?.agents.find(a => a.id === selected)?.name
  const guide = ex && !replay && !hideGuide ? room.guide : null
  const tabs = { radio: t('Radio'), signal: t('Signal'), alerts: t('Alerts'), log: t('Log') }

  return (
    <>
      <div className="app">
        <header>
          <strong className="brand">Poseidon Swarm</strong>
          <nav aria-label={t('Main')}>
            {Object.entries(VIEWS).map(([k, n]) => (
              <button key={k} aria-current={view === k ? 'page' : undefined} onClick={() => { setView(k); fail(null) }}>{t(n)}</button>
            ))}
          </nav>
          <span className="tag" title={t('No real vehicles are connected, so the fleet and the person are simulated.')}>
            {replay ? t('Replay') : ex?.demo ? t('Demo') : t('Simulated fleet')}</span>
          <span className={`status${online ? '' : ' bad'}`} role="status">{online ? t('Connected') : t('No connection, retrying')}</span>
          <Clock />
          <button className="btn" onClick={() => setSound(!sound)}>{sound ? t('Mute alarms') : t('Unmute alarms')}</button>
          <button className="btn" onClick={() => setNight(!night)}>{night ? t('Day display') : t('Night display')}</button>
          <select className="lang" aria-label={t('Language')} value={lang} onChange={e => speak(e.target.value)}>
            {Object.entries(LANGS).map(([k, n]) => <option key={k} value={k} lang={k}>{n}</option>)}
          </select>
        </header>

        {alarms.length > 0 && (
          <div className="notice alarmbar" role="alert">
            <time className="num">{clock(alarms.at(-1).t)}</time><b>{say(alarms.at(-1))}</b>
            {alarms.length > 1 && <span>{t('{n} more under Alerts', { n: alarms.length - 1 })}</span>}
            <button className="btn" onClick={() => acknowledge(room.log.flatMap((e, i) => (e.kind === 'alarm' ? [i] : [])))}>{t('Acknowledge')}</button>
          </div>
        )}
        {error && (
          <div className="notice errorbar" role="alert"><span>{error}</span><button className="btn" onClick={() => fail(null)}>{t('Close')}</button></div>
        )}

        {view === 'past' && <Past fail={fail} onOpen={openPast} />}
        {view === 'footage' && <Footage system={system} fail={fail} />}
        {/* Kept alive while another page is open, so the chart stays where the operator left it. */}
        <main className="ops" hidden={view !== 'operations'}>
          <aside key={ex ? 'mission' : reporting ? 'report' : 'watch'} className="situation" aria-label={t('Situation')}>
            {!ex && !reporting && <Watch place={place} fail={fail} onReport={() => { if (station) mark(...station.sea); setReporting(true) }} />}
            {!ex && reporting && (
              <NewMission system={system} draft={draft} setDraft={setDraft} text={text} setText={setText} fail={fail} onCancel={() => setReporting(false)} />
            )}
            {ex && (
              <>
                <Situation frame={frame} datum={ex.datum} report={ex.report} />
                {atEnd && (
                  <section className="actions">
                    <button className="btn main" onClick={close}>{t('Close mission')}</button>
                    <button className="btn" onClick={() => print()}>{t('Print report')}</button>
                    <button className="btn" onClick={saveLog}>{t('Save log')}</button>
                  </section>
                )}
                {atEnd && <Comparison summary={ex.summary} comparison={ex.comparison} method={ex.method} />}
                <Fleet frame={frame} selected={selected} onSelect={choose} live={newest}
                  picking={picking} setPicking={setPicking} onRelease={() => act('/api/order', { agent: selected })} onRecall={agent => act('/api/recall', { agent })} />
                <Sea weather={ex.weather} />
              </>
            )}
          </aside>

          <div className="stage">
            {ex && <MissionBar frame={frame} report={ex.report} />}
            {guide && (
              <Guide step={guide} onNext={() => guide === 'end' ? close() : control('resume')}
                onClose={() => guide === 'end' ? setHideGuide(true) : control('end')} />
            )}
            <div className="sea">
              <Chart frame={frame} frames={shown} datum={ex?.datum} draft={!ex && reporting ? draft : null} night={night} lang={lang}
                station={ex ? null : station} here={place.fix?.at} picking={(!ex && reporting) || picking} onPick={pick} selected={selected} onSelect={choose}
                hint={picking ? t('Click inside the search area to send {who} there. Press Esc to cancel.', { who: name }) : null} />
            </div>
          </div>

          <aside className="feeds" aria-label={t('Cameras and radio')}>
            {!ex ? <><Standby /><Ready /><Recent fail={fail} onOpen={openPast} onAll={() => setView('past')} /></> : (
              <>
                <Cameras frame={frame} weather={ex.weather} onSelect={choose} />
                <div className="tabs" role="tablist">
                  {Object.entries(tabs).map(([k, n]) => (
                    <button key={k} role="tab" id={`tab-${k}`} aria-selected={tab === k} aria-controls="feed" onClick={() => setTab(k)}>
                      {n}{k === 'alerts' && open.length > 0 && <em className="num">{open.length}</em>}
                    </button>
                  ))}
                </div>
                <div className="feed" role="tabpanel" id="feed" aria-labelledby={`tab-${tab}`}>
                  {tab === 'radio' && <Radio frame={frame} frames={shown} />}
                  {tab === 'signal' && <Signal frame={frame} />}
                  {tab === 'alerts' && <Alerts log={ex.log} until={frame.t} live={!replay} onAck={acknowledge} />}
                  {tab === 'log' && <Log log={ex.log} until={frame.t} />}
                </div>
              </>
            )}
          </aside>

          {ex && (
            <footer>
              {live ? <button className="btn play" onClick={toggle}>{room.paused ? t('Resume') : t('Pause')}</button>
                : <button className="btn play" onClick={play}>{playing ? t('Stop') : t('Replay')}</button>}
              <Timeline frames={frames} log={ex.log} at={at} live={live} onSeek={i => { setAt(i); setPlaying(false) }} />
              {live && at != null && <button className="btn main" onClick={() => setAt(null)}>{t('Back to now')}</button>}
              {live && <span className="speed"><span className="soft">{t('Simulation speed')}</span><Speeds value={room.speed} onChange={s => control('speed', { speed: s })} /></span>}
              {live && !confirmEnd && <button className="btn" onClick={() => setConfirmEnd(true)}>{t('End mission')}</button>}
              {live && confirmEnd && (
                <span className="actions">
                  <button className="btn danger" onClick={() => control('end')}>{t('End it now')}</button>
                  <button className="btn" onClick={() => setConfirmEnd(false)}>{t('Keep going')}</button>
                </span>
              )}
            </footer>
          )}
        </main>
      </div>
      {atEnd && <Report ex={ex} />}
    </>
  )
}
