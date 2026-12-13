import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { bearing, course, lat as fLat, lng as fLng, position } from '../format'
import { watch } from '../glide'
import { t } from '../lang'
import PORTS from '../ports'
import { symbol } from '../symbols'

const EMODNET = '<a href="https://emodnet.ec.europa.eu/en/bathymetry">EMODnet Bathymetry</a>'
const KEYS = ['searched', 'tracks', 'drift', 'links', 'depths', 'seamarks']
const ON = Object.fromEntries(KEYS.map(k => [k, true]))
const LABELS = {
  searched: 'Searched water', tracks: 'Vehicle tracks', drift: 'Drift forecast', links: 'Radio links',
  depths: 'Depth contours', seamarks: 'Buoys and lights', truth: 'Real position (simulator only)',
}

function readLayers() {
  try { return { ...ON, ...JSON.parse(localStorage.layers), truth: false } }
  catch { return { ...ON, truth: false } }
}

/** Latitude and longitude lines with labels, redrawn when the view changes. */
const Graticule = L.Layer.extend({
  onAdd(map) {
    this.group = L.layerGroup().addTo(map)
    map.on('moveend', this.draw, this)
    this.draw()
  },
  onRemove(map) { map.off('moveend', this.draw, this); this.group.remove() },
  draw() {
    const map = this._map, b = map.getBounds()
    const span = b.getEast() - b.getWest()
    const step = [1 / 60, 2 / 60, 5 / 60, 10 / 60, 0.5, 1, 2, 5, 10, 30].find(s => span / s < 8) ?? 30
    this.group.clearLayers()
    const line = (pts, text, cls) => {
      L.polyline(pts, { className: 'grat', interactive: false }).addTo(this.group)
      L.marker(pts[0], { interactive: false, keyboard: false, icon: L.divIcon({ className: `gratlabel ${cls}`, html: text, iconSize: null }) }).addTo(this.group)
    }
    const short = t => t.replace(/\.00′/, '′')
    for (let k = Math.ceil(b.getWest() / step); k * step < b.getEast(); k++)
      line([[b.getSouth(), k * step], [b.getNorth(), k * step]], short(fLng(k * step)), 'x')
    for (let k = Math.ceil(b.getSouth() / step); k * step < b.getNorth(); k++)
      line([[k * step, b.getWest()], [k * step, b.getEast()]], short(fLat(k * step)), 'y')
  },
})

function coverage(canvas, text, night) {
  const n = 30, g = canvas.getContext('2d')
  const img = g.createImageData(n, n)
  const [r, gr, b] = night ? [110, 168, 222] : [26, 95, 166]
  for (let i = 0; i < n * n; i++) {
    const row = n - 1 - Math.floor(i / n)
    const k = (row * n + (i % n)) * 4
    img.data.set([r, gr, b, Number(text[i]) * (night ? 8 : 9)], k)
  }
  g.putImageData(img, 0, 0)
  return canvas.toDataURL()
}

/** Track through the drifting water, so it lines up with what has been searched.
    Leaves out the small shuffles of a vehicle holding its position. */
function trail(frames, i) {
  const now = frames.at(-1).area[0]
  const all = frames.map(f => [f.agents[i].lat + now[0] - f.area[0][0], f.agents[i].lng + now[1] - f.area[0][1]])
  const kept = all.slice(0, 1)
  for (const p of all) if (course(kept.at(-1), p).nm > 0.08) kept.push(p)
  return kept
}

/** Outline of the water the person may drift through, widening with time. */
function cone(person) {
  const R = 111320, cos = Math.cos(person.lat * Math.PI / 180)
  const pts = person.forecast
  const last = pts.at(-1)
  const a = Math.atan2((last.lat - person.lat), (last.lng - person.lng) * cos)
  const at = (p, off) => [p.lat + Math.sin(a + off) * p.radius_m / R, p.lng + Math.cos(a + off) * p.radius_m / (R * cos)]
  const arc = (p, from, to) => Array.from({ length: 13 }, (_, i) => at(p, from + (to - from) * i / 12))
  return [...pts.map(p => at(p, Math.PI / 2)), ...arc(last, Math.PI / 2, -Math.PI / 2),
    ...pts.toReversed().map(p => at(p, -Math.PI / 2)), ...arc(pts[0], -Math.PI / 2, -1.5 * Math.PI)]
}

export default function Chart({ frame, frames, datum, picking, hint, onPick, selected, onSelect, night, draft, station, here, lang }) {
  const box = useRef(null), m = useRef(null), handlers = useRef({})
  const [show, setShow] = useState(readLayers)
  const [open, setOpen] = useState(false)
  const [cursor, setCursor] = useState(null)
  const [tilesDown, setTilesDown] = useState(false)

  useEffect(() => {
    const map = L.map(box.current, { zoomControl: false, zoomSnap: 0.25, attributionControl: false }).setView([30.42, -9.9], 11)
    L.control.zoom({ position: 'topright' }).addTo(map)
    L.control.scale({ position: 'bottomright', maxWidth: 140, imperial: false }).addTo(map)
    L.control.attribution({ position: 'bottomright', prefix: false }).addTo(map)
    map.createPane('chart').style.zIndex = 250
    map.createPane('coverage').style.zIndex = 350
    L.tileLayer('https://tiles.emodnet-bathymetry.eu/2020/baselayer/web_mercator/{z}/{x}/{y}.png', {
      maxNativeZoom: 13, maxZoom: 19, className: 'basetiles', attribution: `Not for navigation. Chart © ${EMODNET}`,
    }).on('tileerror', () => setTilesDown(true)).on('tileload', () => setTilesDown(false)).addTo(map)
    new Graticule().addTo(map)
    map.on('click', e => handlers.current.picking ? handlers.current.onPick(e.latlng.lat, e.latlng.lng) : handlers.current.onSelect?.(null))
    map.on('mousemove', e => setCursor([e.latlng.lat, e.latlng.lng]))
    const letGo = () => { m.current.follow = false }
    map.on('dragstart', letGo)
    L.DomEvent.on(map.getContainer(), 'wheel', letGo)
    map.on('mouseout', () => setCursor(null))
    m.current = { map, live: L.layerGroup().addTo(map), vehicles: {}, moving: [], heard: null, canvas: Object.assign(document.createElement('canvas'), { width: 30, height: 30 }) }
    const stop = watch(now => m.current.moving.forEach(move => move(now)))
    const size = new ResizeObserver(() => {
      if (!box.current?.clientWidth) return
      map.invalidateSize()
      if (m.current.follow) handlers.current.fit()
    })
    size.observe(box.current)
    return () => { stop(); size.disconnect(); map.remove(); m.current = null }
  }, [])

  useEffect(() => {
    const g = L.layerGroup(PORTS.map(([name, a, b]) => L.marker([a, b], {
      interactive: false, keyboard: false, pane: 'chart', icon: L.divIcon({ className: 'port', html: `<i></i>${t(name)}`, iconSize: [7, 7] }),
    }))).addTo(m.current.map)
    return () => g.remove()
  }, [lang])
  useEffect(() => { if (station) m.current.map.fitBounds([station.port, station.sea], { padding: [90, 110], maxZoom: 11 }) }, [station])

  // This console's own position, as reported by the device.
  const [hereLat, hereLng] = here ?? []
  useEffect(() => {
    if (hereLat == null) return
    const dot = L.marker([hereLat, hereLng], {
      interactive: false, keyboard: false, icon: L.divIcon({ className: 'here', html: `<i></i><b>${t('You are here')}</b>`, iconSize: [16, 16] }),
    }).addTo(m.current.map)
    return () => dot.remove()
  }, [hereLat, hereLng, lang])

  useEffect(() => {
    if (!show.depths) return
    const t = L.tileLayer.wms('https://ows.emodnet-bathymetry.eu/wms', {
      layers: 'emodnet:contours', format: 'image/png', transparent: true, pane: 'chart', className: 'depthtiles',
    }).addTo(m.current.map)
    return () => t.remove()
  }, [show.depths])
  useEffect(() => {
    if (!show.seamarks) return
    const t = L.tileLayer('https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png', {
      maxZoom: 18, pane: 'chart', attribution: '© <a href="https://www.openseamap.org">OpenSeaMap</a>',
    }).addTo(m.current.map)
    return () => t.remove()
  }, [show.seamarks])
  useEffect(() => { localStorage.layers = JSON.stringify(show) }, [show])

  const fit = () => {
    const { map } = m.current
    m.current.follow = true
    if (!box.current.clientWidth) return             // another page is open
    if (frame) map.fitBounds(L.latLngBounds(frame.area), { paddingTopLeft: [40, 48], paddingBottomRight: [60, 56] })
    else if (draft) map.panTo(draft)
  }
  useEffect(() => { handlers.current = { picking, onPick, onSelect, fit } })
  const key = datum ? datum.join() : ''
  useEffect(() => { if (key) fit() }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  // Position chosen before a mission starts, with the area it would search.
  useEffect(() => {
    if (frame || !draft) return
    const { map } = m.current
    const dy = 1500 / 111320, dx = dy / Math.cos(draft[0] * Math.PI / 180)
    const g = L.layerGroup([
      L.rectangle([[draft[0] - dy, draft[1] - dx], [draft[0] + dy, draft[1] + dx]], { className: 'area', interactive: false }),
      L.marker(draft, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'mark', html: symbol('person') + `<b>${t('Last known position')}</b>`, iconSize: [26, 26] }) }),
    ]).addTo(map)
    if (!map.getBounds().contains(draft)) map.panTo(draft)
    return () => g.remove()
  }, [frame, draft, lang])

  useEffect(() => {
    const s = m.current, { map, live, vehicles } = s
    live.clearLayers()
    s.moving = []
    const follow = (layer, line) => { layer.addTo(live); s.moving.push(now => layer.setLatLngs(line(now))) }
    const line = { interactive: false }
    if (frame && s.follow && !map.getBounds().contains(L.latLngBounds(frame.area))) fit()
    if (!frame) {
      Object.values(vehicles).forEach(v => v.remove())
      s.vehicles = {}
      return
    }
    if (show.searched)
      L.imageOverlay(coverage(s.canvas, frame.searched, night), L.latLngBounds(frame.area), { pane: 'coverage', className: 'covered' }).addTo(live)
    L.polygon(frame.area, { ...line, className: 'area' }).addTo(live)
    L.marker(frame.area[3], { ...line, keyboard: false, icon: L.divIcon({ className: 'arealabel', html: t('Search area, 3 × 3 km'), iconSize: null }) }).addTo(live)
    if (datum) L.circleMarker(datum, { ...line, radius: 4, className: 'datum' }).addTo(live)
    if (show.tracks) frame.agents.forEach((a, i) => {
      const past = trail(frames.length > 1 ? frames.slice(0, -1) : frames, i)
      follow(L.polyline(past, { ...line, className: `trail ${a.role}` }), now => [...past, now.at(i)])
    })
    if (show.links) frame.links?.forEach(([i, j, quality, ok]) => {
      if (!quality) return
      const a = frame.agents[i], b = frame.agents[j]
      follow(L.polyline([[a.lat, a.lng], [b.lat, b.lng]], { ...line, className: `radiolink ${!ok ? 'missed' : quality < 50 ? 'poor' : ''}` }), now => [now.at(i), now.at(j)])
    })
    const p = frame.person
    if (p && frame.stage !== 'rescued') {
      if (show.drift) {
        L.polygon(cone(p), { ...line, className: 'cone' }).addTo(live)
        p.forecast.filter(f => f.min >= 5).forEach(f => L.marker([f.lat, f.lng], { ...line, keyboard: false, icon: L.divIcon({ className: 'tick', html: `<i></i>${t('{n} min', { n: f.min })}`, iconSize: [6, 6] }) }).addTo(live))
      }
      frame.agents.forEach((a, i) => a.eta_s != null
        && follow(L.polyline([[a.lat, a.lng], [p.lat, p.lng]], { ...line, className: 'route' }), now => [now.at(i), [p.lat, p.lng]]))
    }
    if (p) L.marker([p.lat, p.lng], { ...line, keyboard: false, zIndexOffset: 500, icon: L.divIcon({ className: 'mark', html: symbol('person', 0, 32) + `<b>${frame.stage === 'rescued' ? t('Recovered here') : t('Person')}</b>`, iconSize: [32, 32] }) }).addTo(live)
    if (show.truth) {
      const c = L.circleMarker(frame.truth, { ...line, radius: 6, className: 'truth' }).addTo(live)
      s.moving.push(now => c.setLatLng(now.truth()))
    }
    frame.agents.filter(a => a.ordered_to).forEach(a => {
      L.polyline([[a.lat, a.lng], a.ordered_to], { ...line, className: 'ordered' }).addTo(live)
      L.circleMarker(a.ordered_to, { ...line, radius: 5, className: 'ordered' }).addTo(live)
    })
    const k = frame.agents.findIndex(a => a.id === selected), sel = frame.agents[k]
    if (sel?.sight_m) {
      const c = L.circle([sel.lat, sel.lng], { ...line, radius: sel.sight_m, className: 'sight' }).addTo(live)
      s.moving.push(now => c.setLatLng(now.at(k)))
    }

    frame.agents.forEach((a, i) => {
      const icon = L.divIcon({
        className: `vehicle${a.id === selected ? ' selected' : ''}${a.in_service ? '' : ' lost'}`,
        html: `${symbol(a.role, a.heading, 30)}<b>${t(a.name)}</b>`, iconSize: [30, 30],
      })
      let v = vehicles[a.id]
      if (!v) {
        v = vehicles[a.id] = L.marker([a.lat, a.lng], { icon, zIndexOffset: 1000, alt: t(a.name) }).addTo(map)
        v.on('click', e => {
          if (handlers.current.picking) handlers.current.onPick(e.latlng.lat, e.latlng.lng)
          else handlers.current.onSelect?.(a.id)
        })
      }
      s.moving.push(now => v.setLatLng(now.at(i)))
      const look = icon.options.className + icon.options.html
      if (v.look !== look) { v.setIcon(icon); v.look = look }
      // A ring around a vehicle that has just spoken on the radio.
      if (s.heard !== frame.t && frame.radio?.some(r => r.from === a.id)) {
        const ring = L.marker([a.lat, a.lng], { ...line, keyboard: false, icon: L.divIcon({ className: `ping ${a.role}`, iconSize: [30, 30] }) }).addTo(map)
        setTimeout(() => ring.remove(), 1400)
      }
    })
    s.heard = frame.t
  }, [frame, frames, selected, night, show, datum, lang]) // eslint-disable-line react-hooks/exhaustive-deps

  const ref = frame && selected ? frame.agents.find(a => a.id === selected) : null
  const from = ref ? { name: t(ref.name), at: [ref.lat, ref.lng] } : datum ? { name: t('last known position'), at: datum } : null
  const c = cursor && from && course(from.at, cursor)

  return (
    <div className={`chart${picking ? ' picking' : ''}`}>
      <div ref={box} className="leaflet" role="application" dir="ltr" aria-label={t('Sea chart. Use the arrow keys to move and plus or minus to zoom.')} />
      {hint && <p className="hint" role="status">{hint}</p>}
      <div className="chartbtns">
        <button className="btn" onClick={fit} disabled={!frame && !draft}>{t('Centre')}</button>
        <button className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>{t('Layers')}</button>
      </div>
      {open && <fieldset className="layers"><legend>{t('Show on the chart')}</legend>
        {[...KEYS, 'truth'].map(k => (
          <label key={k}><input type="checkbox" checked={show[k]} onChange={e => setShow({ ...show, [k]: e.target.checked })} />{t(LABELS[k])}</label>))}
      </fieldset>}
      <p className="cursor num">
        {cursor ? <><bdi dir="ltr">{position(...cursor)}</bdi>{c && <bdi> · {t('{deg}, {nm} nm from {who}', { deg: bearing(c.deg), nm: c.nm.toFixed(2), who: from.name })}</bdi>}</>
          : tilesDown ? t('Background chart unavailable. Positions are still correct.') : t('Point at the chart to read a position')}
      </p>
    </div>
  )
}
