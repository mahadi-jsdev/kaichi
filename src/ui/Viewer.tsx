import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Camera, Expand, Grid3x3, Pause, Play, Repeat, SkipBack, SkipForward, StepBack, StepForward, Volume2 } from 'lucide-react'
import { setAt, valueAt } from '@/core/anim'
import { clock, readClock } from '@/core/files'
import { placeOf, toClip, toPicture } from '@/core/geometry'
import { duration, end, update } from '@/core/timeline'
import type { Clip, Project } from '@/core/types'
import { layout } from '@/engine/text'
import { saveStill } from '@/store/commands'
import { edit, gesture, get, say, select, useEditor } from '@/store/editor'
import { attach, player, seek, useAssets } from '@/store/session'
import { Do, drag } from './bits'
import { useRepaint, useView, type Quality } from './view'

export function Viewer() {
  const canvas = useRef<HTMLCanvasElement>(null), room = useRef<HTMLDivElement>(null), [box, setBox] = useState({ w: 640, h: 360 }), failed = useAssets((s) => s.broken), [life, setLife] = useState(0)
  const { width, height } = useEditor(useShallow((s) => ({ width: s.project.width, height: s.project.height }))), { quality, guides, zoom } = useView(useShallow((s) => ({ quality: s.quality, guides: s.guides, zoom: s.zoom })))

  // If the graphics card drops the picture, start again on a fresh canvas.
  useEffect(() => {
    const c = canvas.current!, stop = attach(c), lost = () => setTimeout(() => setLife((n) => n + 1), 600)
    c.addEventListener('webglcontextlost', lost)
    return () => {
      c.removeEventListener('webglcontextlost', lost)
      stop?.()
    }
  }, [life])
  useLayoutEffect(() => {
    const el = room.current!, fit = () => {
      const w = el.clientWidth - 24, h = el.clientHeight - 24, k = Math.max(0.01, Math.min(w / width, h / height)) * zoom
      setBox({ w: Math.floor(width * k), h: Math.floor(height * k) })
    }
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(el)
    return () => watch.disconnect()
  }, [width, height, zoom])
  useLayoutEffect(() => {
    const c = canvas.current!, k = quality === 'full' ? 1 : quality === 'half' ? 0.5 : quality === 'quarter' ? 0.25 : Math.min(1, (box.w * (devicePixelRatio || 1)) / width), w = Math.max(2, Math.round(width * k)), h = Math.max(2, Math.round(height * k))
    if (c.width === w && c.height === h) return
    c.width = w
    c.height = h
    void player?.draw()
  }, [box, quality, width, height, life])

  return (
    <main className="viewer" aria-label="Preview">
      <div className="room" ref={room} onPointerDown={(e) => e.target === e.currentTarget && select([])}>
        <div className="stage" style={{ width: box.w, height: box.h }}>
          <canvas key={life} ref={canvas} aria-label="The picture at the playhead" role="img" />
          {guides && <Guides />}
          <Handles w={box.w} h={box.h} />
          {failed && <p className="problem">{failed}</p>}
        </div>
      </div>
      <Transport />
    </main>
  )
}

const Guides = () => (
  <svg className="guides" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
    <path d="M33.33 0V100M66.67 0V100M0 33.33H100M0 66.67H100" />
    <path className="safe" d="M5 5H95V95H5ZM10 10H90V90H10Z" />
  </svg>
)

function Transport() {
  const { playing, looping, rate } = useEditor(useShallow((s) => ({ playing: s.playing, looping: s.looping, rate: s.rate }))), total = useEditor((s) => duration(s.project)), fps = useEditor((s) => s.project.fps), { guides, quality, zoom } = useView(useShallow((s) => ({ guides: s.guides, quality: s.quality, zoom: s.zoom })))
  const [volume, setVolume] = useState(1)
  return (
    <div className="transport">
      <div className="group">
        <Time />
        <span className="of">of {clock(total, fps)}</span>
      </div>
      <div className="group">
        <Do id="prev-cut" icon={<SkipBack />} />
        <Do id="prev" icon={<StepBack />} />
        <button type="button" className="play" aria-label={playing ? 'Pause' : 'Play'} title="Play or pause (Space)" onClick={() => (playing ? player?.pause() : player?.play())}>{playing ? <Pause /> : <Play />}</button>
        <Do id="next" icon={<StepForward />} />
        <Do id="next-cut" icon={<SkipForward />} />
        <Do id="loop" icon={<Repeat />} on={looping} />
        {playing && rate !== 1 && <span className="rate">{rate}×</span>}
      </div>
      <div className="group">
        <label className="volume" title="Preview volume"><Volume2 /><input type="range" min={0} max={1} step={0.01} value={volume} aria-label="Preview volume" onChange={(e) => { setVolume(+e.target.value); player?.setVolume(+e.target.value) }} /></label>
        <Meter />
        <select aria-label="Preview size" value={zoom} onChange={(e) => useView.setState({ zoom: +e.target.value })}>{[[1, 'Fit'], [0.5, '50%'], [1.5, '150%'], [2, '200%'], [4, '400%']].map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
        <select aria-label="Preview quality" value={quality} onChange={(e) => useView.setState({ quality: e.target.value as Quality })}><option value="auto">Auto quality</option><option value="full">Full</option><option value="half">Half</option><option value="quarter">Quarter</option></select>
        <button type="button" className="icon" aria-label="Guides" title="Guides: thirds and safe areas" aria-pressed={guides} onClick={() => useView.setState({ guides: !guides })}><Grid3x3 /></button>
        <button type="button" className="icon" aria-label="Save this frame as a picture" title="Save this frame as a picture (Shift S)" onClick={() => void saveStill()}><Camera /></button>
        <Do id="full" icon={<Expand />} />
      </div>
    </div>
  )
}

function Time() {
  const frame = useEditor((s) => s.frame), fps = useEditor((s) => s.project.fps), [typing, setTyping] = useState<string>()
  return (
    <input className="time" aria-label="Playhead position" title="Type a time, a frame number, or +15 to move" value={typing ?? clock(frame, fps)} onFocus={(e) => e.target.select()} onChange={(e) => setTyping(e.target.value)} onBlur={() => setTyping(undefined)} onKeyDown={(e) => {
      if (e.key !== 'Enter') return
      const f = readClock(e.currentTarget.value, fps, frame)
      if (f === undefined) say('Type a time like 1:20:05, or +15 to move by frames.')
      else seek(f)
      e.currentTarget.blur()
    }} />
  )
}

/** Left and right level, with a mark that stays lit after the sound has clipped. */
function Meter() {
  const ref = useRef<HTMLCanvasElement>(null), playing = useEditor((s) => s.playing), repaint = useRepaint()
  useEffect(() => {
    const x = ref.current!.getContext('2d')!, hold = [0, 0]
    let id = 0, over = -Infinity
    const css = getComputedStyle(ref.current!)
    const draw = () => {
      const l = player?.levels() ?? [0, 0]
      x.clearRect(0, 0, 84, 12)
      if (Math.max(...l) >= 1) over = performance.now()
      l.forEach((v, i) => {
        hold[i] = Math.max(v, hold[i] * 0.93)
        // From -48 dB to full.
        const w = Math.max(0, 1 + (20 * Math.log10(Math.max(hold[i], 1e-5))) / 48) * 76
        x.fillStyle = css.getPropertyValue('--line')
        x.fillRect(0, i * 7, 76, 5)
        x.fillStyle = css.getPropertyValue(w > 71 ? '--thread' : w > 58 ? '--tape' : '--mat')
        x.fillRect(0, i * 7, Math.min(76, w), 5)
      })
      x.fillStyle = css.getPropertyValue(performance.now() - over < 1500 ? '--thread' : '--line')
      x.fillRect(78, 0, 5, 12)
      if (playing) id = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(id)
  }, [playing, repaint])
  return <canvas className="meter" ref={ref} width={84} height={12} role="img" aria-label="Sound level" />
}

/** The part of a text layer that holds letters, so its box hugs the words. */
let pen: OffscreenCanvasRenderingContext2D | undefined
function hug(p: Project, c: Clip): { x: number; y: number; w: number; h: number } | undefined {
  if (!c.text) return
  pen ??= new OffscreenCanvas(8, 8).getContext('2d')!
  const l = layout(pen, c.text, p.width, p.height), pad = l.size * 0.25, left = Math.min(...l.lines.map((r) => r.x)) - pad, right = Math.max(...l.lines.map((r) => r.x + r.w)) + pad, top = l.lines[0].y - l.size * 0.6, bottom = l.lines[l.lines.length - 1].y + l.size * 0.6
  return right > left ? { x: left / p.width, y: top / p.height, w: (right - left) / p.width, h: (bottom - top) / p.height } : undefined
}

function Handles({ w, h }: { w: number; h: number }) {
  const { project: p, selected, frame, playing } = useEditor(useShallow((s) => ({ project: s.project, selected: s.selected, frame: s.frame, playing: s.playing }))), { mode, picked } = useView(useShallow((s) => ({ mode: s.mode, picked: s.picked })))
  const ref = useRef<SVGSVGElement>(null), [lines, setLines] = useState<{ x?: boolean; y?: boolean }>({}), [draft, setDraft] = useState<[number, number][]>([])
  const c = selected.map((id) => p.clips[id]).find((x) => x && x.kind !== 'audio' && x.start <= frame && end(x) > frame)
  const at = c ? frame - c.start : 0, g = c && placeOf(p, c, at)
  const spot = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = ref.current!.getBoundingClientRect()
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]
  }
  const px = ([x, y]: [number, number]) => [x * w, y * h] as const
  const finishPath = (points: [number, number][]) => {
    setDraft([])
    useView.setState({ mode: 'mask' })
    if (c?.mask && points.length > 2) edit('Draw mask', (q) => update(q, c.id, (x) => ({ ...x, mask: { ...x.mask!, points } })))
  }
  /** Finds the clip under the pointer, top layer first. */
  const hit = (x: number, y: number) => player?.layers().toReversed().map((l) => l.clip).find((k) => {
    const pl = placeOf(p, k, frame - k.start), [u, v] = toClip(p, pl, x, y), b = hug(p, k) ?? { x: 0, y: 0, w: 1, h: 1 }
    return k.kind !== 'adjust' && !p.tracks.find((t) => t.id === k.track)?.locked && u >= b.x && u <= b.x + b.w && v >= b.y && v <= b.y + b.h
  })

  const press = (e: React.PointerEvent) => {
    if (e.button) return
    const [x, y] = spot(e)
    if (mode === 'pick') {
      const d = player?.read(p.width >> 2, p.height >> 2), i = (Math.floor(y * (p.height >> 2)) * (p.width >> 2) + Math.floor(x * (p.width >> 2))) * 4
      if (d) picked?.([d[i], d[i + 1], d[i + 2]])
      return useView.setState({ mode: 'move', picked: undefined, without: undefined })
    }
    if (mode === 'draw' && c && g) {
      const q = toClip(p, g, x, y), first = draft[0] && px(toPicture(p, g, ...draft[0]))
      if (draft.length > 2 && first && Math.hypot(first[0] - x * w, first[1] - y * h) < 10) return finishPath(draft)
      if (draft.length < 32) setDraft([...draft, q])
      return
    }
    if (mode === 'mask' && c?.mask && g) {
      const m = c.mask, move = gesture('Move mask'), x0 = valueAt(m.props.x, at), y0 = valueAt(m.props.y, at)
      return drag(e, (dx, dy) => {
        const a = toClip(p, g, x, y), b = toClip(p, g, x + dx / w, y + dy / h)
        move.to((q) => update(q, c.id, (k) => ({ ...k, mask: { ...k.mask!, props: { ...k.mask!.props, x: setAt(m.props.x, at, x0 + b[0] - a[0]), y: setAt(m.props.y, at, y0 + b[1] - a[1]) } } })))
      }, move.done)
    }
    // A press on another clip picks that one up instead.
    const inside = c && g && !e.altKey && (([u, v]) => ((b) => u >= b.x && u <= b.x + b.w && v >= b.y && v <= b.y + b.h)(hug(p, c) ?? { x: 0, y: 0, w: 1, h: 1 }))(toClip(p, g, x, y)), over = hit(x, y), target = over?.kind === 'text' ? over : inside ? c : over
    if (!target) return select([])
    if (!selected.includes(target.id)) select([target.id])
    const t = placeOf(p, target, frame - target.start), when = frame - target.start, move = gesture('Move')
    drag(e, (dx, dy, m) => {
      let nx = t.x / p.width + dx / w, ny = t.y / p.height + dy / h
      if (m.shiftKey && Math.abs(dx) > Math.abs(dy)) ny = t.y / p.height
      else if (m.shiftKey) nx = t.x / p.width
      const sx = get().snapping && Math.abs(nx * w) < 7, sy = get().snapping && Math.abs(ny * h) < 7
      if (sx) nx = 0
      if (sy) ny = 0
      setLines({ x: sx, y: sy })
      move.to((q) => update(q, target.id, (k) => ({ ...k, props: { ...k.props, x: setAt(k.props.x, when, nx), y: setAt(k.props.y, when, ny) } })))
    }, () => {
      setLines({})
      move.done()
    })
  }

  let shape = null
  if (c && g && !playing && mode !== 'pick') {
    const b = hug(p, c) ?? { x: 0, y: 0, w: 1, h: 1 }, corner = (u: number, v: number) => px(toPicture(p, g, b.x + b.w * u, b.y + b.h * v)), quad = [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)], middle = px(toPicture(p, g, 0.5, 0.5)), top = corner(0.5, 0), away = Math.hypot(top[0] - middle[0], top[1] - middle[1]) || 1, knob = [top[0] + ((top[0] - middle[0]) / away) * 22, top[1] + ((top[1] - middle[1]) / away) * 22]
    const grab = (what: 'size' | 'turn') => (e: React.PointerEvent) => {
      e.stopPropagation()
      const s = gesture(what === 'size' ? 'Resize' : 'Turn'), r = ref.current!.getBoundingClientRect(), cx = r.left + middle[0], cy = r.top + middle[1], d0 = Math.hypot(e.clientX - cx, e.clientY - cy), a0 = Math.atan2(e.clientY - cy, e.clientX - cx)
      drag(e, (_x, _y, m) => {
        if (what === 'size') return s.to((q) => update(q, c.id, (k) => ({ ...k, props: { ...k.props, scale: setAt(k.props.scale, at, Math.max(0.01, (g.sy * Math.hypot(m.clientX - cx, m.clientY - cy)) / d0)) } })))
        let deg = ((g.turn + Math.atan2(m.clientY - cy, m.clientX - cx) - a0) * 180) / Math.PI
        const near = Math.round(deg / 45) * 45
        if (m.shiftKey) deg = Math.round(deg / 15) * 15
        else if (Math.abs(deg - near) < 2) deg = near
        s.to((q) => update(q, c.id, (k) => ({ ...k, props: { ...k.props, rotate: setAt(k.props.rotate, at, deg) } })))
      }, s.done)
    }
    if (mode === 'move') shape = (
      <>
        <polygon points={quad.map((q) => q.join()).join(' ')} />
        <path d={`M${top.join()}L${knob.join()}`} />
        {quad.map((q, i) => <rect key={i} className={i % 2 ? 'ne' : 'nw'} x={q[0] - 5} y={q[1] - 5} width={10} height={10} onPointerDown={grab('size')} />)}
        <circle cx={knob[0]} cy={knob[1]} r={6} onPointerDown={grab('turn')} />
      </>
    )
    else if (c.mask) {
      const m = c.mask, v = (k: keyof typeof m.props) => valueAt(m.props[k], at), turn = (v('rotate') * Math.PI) / 180, points = mode === 'draw' ? draft : (m.points ?? [])
      const put = ([x, y]: [number, number]): [number, number] => {
        const a = (x - 0.5) * v('w') * g.w, b2 = (y - 0.5) * v('h') * g.h
        return [0.5 + v('x') + (a * Math.cos(turn) - b2 * Math.sin(turn)) / g.w, 0.5 + v('y') + (a * Math.sin(turn) + b2 * Math.cos(turn)) / g.h]
      }
      const outline: [number, number][] = mode === 'draw' ? draft : m.shape === 'path' ? points.map(put) : m.shape === 'rect' ? ([[0, 0], [1, 0], [1, 1], [0, 1]] as [number, number][]).map(put) : Array.from({ length: 48 }, (_, i) => put([0.5 + Math.cos((i / 48) * 6.2832) / 2, 0.5 + Math.sin((i / 48) * 6.2832) / 2]))
      const shown = outline.map((q) => px(toPicture(p, g, ...q)))
      shape = (
        <>
          {mode === 'draw' ? <polyline points={shown.map((q) => q.join()).join(' ')} /> : <polygon className="mask" points={shown.map((q) => q.join()).join(' ')} />}
          {(mode === 'draw' || m.shape === 'path') && shown.map((q, i) => <circle key={i} cx={q[0]} cy={q[1]} r={5} onPointerDown={mode === 'draw' ? undefined : (e) => {
            e.stopPropagation()
            const s = gesture('Move point'), [x0, y0] = points[i]
            drag(e, (dx, dy) => s.to((r) => update(r, c.id, (k) => ({ ...k, mask: { ...k.mask!, points: points.map((o, n) => (n === i ? [x0 + dx / w / g.sx / v('w') * (p.width / g.w), y0 + dy / h / g.sy / v('h') * (p.height / g.h)] : o)) } }))), s.done)
          }} />)}
        </>
      )
    }
  }
  return (
    <svg className={`handles ${mode}`} ref={ref} width={w} height={h} onPointerDown={press} onDoubleClick={() => mode === 'draw' && finishPath(draft)}>
      {lines.x && <path className="snap" d={`M${w / 2} 0V${h}`} />}
      {lines.y && <path className="snap" d={`M0 ${h / 2}H${w}`} />}
      {shape}
    </svg>
  )
}
