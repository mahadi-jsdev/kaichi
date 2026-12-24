import { useEffect, useMemo, useRef, useState } from 'react'
import { setAt, valueAt } from '@/core/anim'
import { EFFECT, FLAT, GRADE, MASK, newGrade, SOUND, TRANSFORM, WHEELS } from '@/core/catalog'
import { curveTable } from '@/core/curve'
import { update } from '@/core/timeline'
import type { Anim, Clip, Curve, Ease, Grade } from '@/core/types'
import { edit, gesture, get, useEditor } from '@/store/editor'
import { player, seek } from '@/store/session'
import { alike, changeAll, Choice, drag, Section, useGesture } from './bits'
import { useRepaint, useView } from './view'

const SCOPES = [['none', 'Off'], ['histogram', 'Histogram'], ['waveform', 'Waveform'], ['parade', 'RGB parade'], ['vector', 'Vectorscope']] as const
/** Measures the picture on screen, so colour can be judged by numbers and not only by eye. */
export function Scopes() {
  const scope = useView((s) => s.scope), ref = useRef<HTMLCanvasElement>(null), repaint = useRepaint()
  useEffect(() => {
    if (scope === 'none') return
    const x = ref.current!.getContext('2d')!, W = 256, H = 128, draw = () => {
      const w = 160, h = 90, d = player?.read(w, h)
      if (!d) return
      const out = x.createImageData(W, H), px = out.data
      for (let i = 0; i < px.length; i += 4) px.set([18, 24, 23, 255], i)
      const add = (u: number, v: number, r: number, g: number, b: number) => {
        if (u < 0 || v < 0 || u >= W || v >= H) return
        const i = (Math.floor(v) * W + Math.floor(u)) * 4
        px[i] += r
        px[i + 1] += g
        px[i + 2] += b
      }
      if (scope === 'histogram') {
        const n = [new Float32Array(W), new Float32Array(W), new Float32Array(W)]
        for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) n[c][d[i + c]]++
        const top = Math.max(...n.flatMap((a) => [...a.slice(2, 254)]), 1)
        for (let u = 0; u < W; u++) for (let c = 0; c < 3; c++) for (let v = 0; v < Math.min(1, n[c][u] / top) * H; v++) add(u, H - 1 - v, c === 0 ? 170 : 0, c === 1 ? 150 : 0, c === 2 ? 190 : 0)
      } else if (scope === 'vector') {
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255
          add(128 + (-0.1146 * r - 0.3854 * g + 0.5 * b) * 120, 64 - (0.5 * r - 0.4542 * g - 0.0458 * b) * 120, 30 + r * 70, 30 + g * 70, 30 + b * 70)
        }
      } else for (let y = 0; y < h; y++) for (let k = 0; k < w; k++) {
        const i = (y * w + k) * 4
        if (scope === 'waveform') add((k / w) * W, H - 1 - ((d[i] * 0.2126 + d[i + 1] * 0.7152 + d[i + 2] * 0.0722) / 255) * (H - 1), 34, 60, 46)
        else for (let c = 0; c < 3; c++) add(((c + (k / w) * 0.96) / 3) * W, H - 1 - (d[i + c] / 255) * (H - 1), c === 0 ? 90 : 14, c === 1 ? 80 : 14, c === 2 ? 100 : 14)
      }
      x.putImageData(out, 0, 0)
      x.strokeStyle = 'rgb(255 255 255 / .22)'
      x.beginPath()
      if (scope === 'vector') {
        x.arc(128, 64, 60, 0, 7)
        // Skin of every shade falls along this line.
        x.moveTo(128, 64)
        x.lineTo(128 - 30, 64 - 50)
      } else for (const v of [0.25, 0.5, 0.75]) {
        x.moveTo(scope === 'histogram' ? v * W : 0, scope === 'histogram' ? 0 : v * H)
        x.lineTo(scope === 'histogram' ? v * W : W, scope === 'histogram' ? H : v * H)
      }
      x.stroke()
    }
    let last = 0
    const now = () => {
      // While playing, eight times a second is plenty.
      if (player?.playing && performance.now() - last < 125) return
      last = performance.now()
      draw()
    }
    if (player) player.drawn = now
    draw()
    return () => {
      if (player) player.drawn = undefined
    }
  }, [scope, repaint])
  return (
    <div className="scopes">
      <Choice label="Scope" value={scope} options={SCOPES} onChange={(v) => useView.setState({ scope: v })} />
      {scope !== 'none' && <canvas ref={ref} width={256} height={128} role="img" aria-label={`${SCOPES.find(([k]) => k === scope)![1]} of the picture`} />}
    </div>
  )
}

export function Wheels({ clip: c, grade }: { clip: Clip; grade: Grade }) {
  const g = useGesture('Colour wheel'), at = useEditor((s) => (Object.values(grade.props).some((a) => a.keys?.length) ? s.frame - c.start : 0))
  const write = (values: Record<string, number>) => g.to((p) => changeAll(p, alike(c), (k) => {
    const old = k.grade ?? newGrade(), t = get().frame - k.start
    return { ...k, grade: { ...old, props: { ...old.props, ...Object.fromEntries(Object.entries(values).map(([n, v]) => [n, setAt(old.props[n] ?? { v: 0 }, t, v)])) } } }
  }))
  return (
    <div className="wheels">
      {WHEELS.map(([w, label]) => {
        const v = (k: string) => (grade.props[w + k] ? valueAt(grade.props[w + k], at) : 0), x = v('X'), y = v('Y'), l = v('L')
        const set = (nx: number, ny: number) => {
          const r = Math.hypot(nx, ny), k = r > 1 ? 1 / r : 1
          write({ [`${w}X`]: nx * k, [`${w}Y`]: ny * k })
        }
        return (
          <div key={w}>
            <div className="wheel" role="slider" tabIndex={0} aria-label={`${label} colour. Use the arrow keys.`} aria-valuenow={Math.round(Math.hypot(x, y) * 100)} aria-valuemin={0} aria-valuemax={100} aria-valuetext={`${Math.round(Math.hypot(x, y) * 100)} percent towards ${Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360)} degrees`}
              onPointerDown={(e) => drag(e, (dx, dy, m) => { const k = m.shiftKey ? 180 : 60; set(x + dx / k, y - dy / k) }, g.done)}
              onDoubleClick={() => { write({ [`${w}X`]: 0, [`${w}Y`]: 0, [`${w}L`]: 0 }); g.done() }}
              onKeyDown={(e) => {
                const d = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, 0.02], ArrowDown: [0, -0.02] }[e.key]
                if (!d) return
                e.preventDefault()
                e.stopPropagation()
                set(x + d[0], y + d[1])
                g.done()
              }}>
              <i style={{ left: `${50 + x * 42}%`, top: `${50 - y * 42}%` }} />
            </div>
            <input type="range" aria-label={`${label} brightness`} min={-1} max={1} step={0.01} value={l} style={{ '--at': `${(l + 1) * 50}%`, '--zero': '50%' } as React.CSSProperties} onChange={(e) => write({ [`${w}L`]: +e.target.value })} onPointerUp={g.done} onKeyUp={g.done} onBlur={g.done} />
            <span>{label}</span>
          </div>
        )
      })}
    </div>
  )
}

export function Curves({ clip: c, grade }: { clip: Clip; grade: Grade }) {
  const [which, setWhich] = useState<keyof Grade['curves']>('rgb'), ref = useRef<SVGSVGElement>(null), points = grade.curves[which], table = useMemo(() => curveTable(points, 64), [points])
  const write = (next: Curve) => (k: Clip): Clip => ({ ...k, grade: { ...(k.grade ?? newGrade()), curves: { ...(k.grade ?? newGrade()).curves, [which]: next } } })
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  const hold = (e: React.PointerEvent, start: Curve, i: number) => {
    const g = gesture('Curve'), r = ref.current!.getBoundingClientRect()
    if (start !== points) g.to((p) => changeAll(p, alike(c), write(start)))
    drag(e, (_x, _y, m) => {
      const x = clamp((m.clientX - r.left) / r.width), y = clamp(1 - (m.clientY - r.top) / r.height), out = m.clientX < r.left - 24 || m.clientX > r.right + 24 || m.clientY < r.top - 24 || m.clientY > r.bottom + 24
      // Pulling an inner point well outside the box removes it.
      const edge = i === 0 || i === start.length - 1, next = out && !edge ? start.filter((_, k) => k !== i) : start.map((q, k): [number, number] => (k === i ? [edge ? q[0] : Math.min(start[i + 1][0] - 0.02, Math.max(start[i - 1][0] + 0.02, x)), y] : q))
      g.to((p) => changeAll(p, alike(c), write(next)))
    }, g.done)
  }
  return (
    <div className="curves">
      <div className="row-actions">
        {([['rgb', 'All'], ['r', 'Red'], ['g', 'Green'], ['b', 'Blue']] as const).map(([k, t]) => <button key={k} type="button" aria-pressed={which === k} onClick={() => setWhich(k)}>{t}</button>)}
        <button type="button" onClick={() => edit('Reset curve', (p) => changeAll(p, alike(c), write(FLAT)))}>Reset</button>
      </div>
      <svg ref={ref} className={which} viewBox="0 0 100 100" onPointerDown={(e) => {
        const r = ref.current!.getBoundingClientRect(), x = clamp((e.clientX - r.left) / r.width), y = clamp(1 - (e.clientY - r.top) / r.height), near = points.findIndex((q) => Math.hypot(q[0] - x, q[1] - y) < 0.07)
        if (near >= 0) return hold(e, points, near)
        const next = ([...points, [x, y]] as Curve).sort((a, b) => a[0] - b[0])
        if (next.length <= 12) hold(e, next, next.findIndex((q) => q[0] === x))
      }}>
        <path className="grid" d="M25 0V100M50 0V100M75 0V100M0 25H100M0 50H100M0 75H100M0 100L100 0" />
        <path className="line" d={`M${[...table].map((v, i) => `${(i / 63) * 100} ${100 - v * 100}`).join('L')}`} />
        {points.map((q, i) => <circle key={i} cx={q[0] * 100} cy={100 - q[1] * 100} r={2.6} />)}
      </svg>
      <p className="note">Press on the line to add a point. Drag a point out of the box to remove it.</p>
    </div>
  )
}

interface Lane { label: string; anim: Anim; write: (c: Clip, a: Anim) => Clip }
/** Every value of a clip that has keys. */
function lanes(c: Clip): Lane[] {
  const out: Lane[] = [], add = (label: string, anim: Anim | undefined, write: Lane['write']) => anim?.keys?.length && out.push({ label, anim, write })
  add('Speed', c.speed, (k, a) => ({ ...k, speed: a }))
  for (const s of [...TRANSFORM, ...SOUND]) add(s.label, c.props[s.name], (k, a) => ({ ...k, props: { ...k.props, [s.name]: a } }))
  for (const [n, a] of Object.entries(c.grade?.props ?? {})) add(GRADE.find((s) => s.name === n)?.label ?? `Wheel ${n}`, a, (k, x) => ({ ...k, grade: k.grade && { ...k.grade, props: { ...k.grade.props, [n]: x } } }))
  for (const s of MASK) add(`Mask: ${s.label.toLowerCase()}`, c.mask?.props[s.name as 'x'], (k, a) => ({ ...k, mask: k.mask && { ...k.mask, props: { ...k.mask.props, [s.name]: a } } }))
  for (const e of c.effects) for (const s of EFFECT[e.type]?.settings ?? []) add(`${EFFECT[e.type].label}: ${s.label.toLowerCase()}`, e.props[s.name], (k, a) => ({ ...k, effects: k.effects.map((x) => (x.id === e.id ? { ...x, props: { ...x.props, [s.name]: a } } : x)) }))
  return out
}
const EASES: [string, string, Ease][] = [['linear', 'Steady', 'linear'], ['in', 'Slow start', 'in'], ['out', 'Slow end', 'out'], ['both', 'Slow both ends', 'both'], ['hold', 'Hold, then jump', 'hold'], ['own', 'Own curve', [0.7, 0, 0.2, 1]]]
const HANDLES: Record<string, [number, number, number, number]> = { linear: [0.33, 0.33, 0.67, 0.67], in: [0.42, 0, 1, 1], out: [0, 0, 0.58, 1], both: [0.42, 0, 0.58, 1] }

/** How keyed values move over time. Keys and their easing handles can be dragged. */
export function KeyGraph({ clip: c, only }: { clip: Clip; only?: string }) {
  const all = lanes(c).filter((l) => (only ? l.label === only : l.label !== 'Speed')), [name, setName] = useState(''), lane = all.find((l) => l.label === name) ?? all[0], frame = useEditor((s) => s.frame - c.start), [picked, setPicked] = useState(0)
  if (!lane) return null
  const keys = lane.anim.keys!, i = Math.min(picked, keys.length - 1), key = keys[i], next = keys[i + 1], W = 260, H = 110, pad = 12
  const values = keys.map((k) => k.v), low = Math.min(...values), high = Math.max(...values), gap = high - low || 1, x = (t: number) => pad + (t / c.length) * (W - pad * 2), y = (v: number) => H - pad - ((v - low + gap * 0.12) / (gap * 1.24)) * (H - pad * 2)
  const path = Array.from({ length: 121 }, (_, n) => { const t = (n / 120) * c.length; return `${x(t).toFixed(1)} ${y(valueAt(lane.anim, t)).toFixed(1)}` }).join('L')
  const put = (a: Anim) => (p: Parameters<typeof update>[0]) => update(p, c.id, (k) => lane.write(k, a)), scale = (e: React.PointerEvent) => W / (e.target as Element).closest('svg')!.getBoundingClientRect().width
  const ease = key.ease, bend = typeof ease === 'string' ? HANDLES[ease] : ease
  const body = (
    <>
      {all.length > 1 && <Choice label="Value" value={lane.label} options={all.map((l) => [l.label, l.label] as const)} onChange={(v) => { setName(v); setPicked(0) }} />}
      <svg className="graph" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${lane.label} over time, ${keys.length} keys`} onPointerDown={(e) => seek(c.start + Math.round((((e.clientX - e.currentTarget.getBoundingClientRect().left) * scale(e) - pad) / (W - pad * 2)) * c.length))}>
        <path className="grid" d={`M${pad} ${H - pad}H${W - pad}M${pad} ${pad}H${W - pad}`} />
        {frame >= 0 && frame <= c.length && <path className="now" d={`M${x(frame)} 0V${H}`} />}
        <path className="line" d={`M${path}`} />
        {next && bend && ([[bend[0], bend[1], key], [bend[2], bend[3], next]] as const).map(([bx, by, from], n) => {
          const hx = x(key.t + bx * (next.t - key.t)), hy = y(key.v + by * (next.v - key.v))
          return (
            <g key={n} className="bend">
              <path d={`M${x(from.t)} ${y(from.v)}L${hx} ${hy}`} />
              <circle cx={hx} cy={hy} r={4} onPointerDown={(e) => {
                e.stopPropagation()
                const g = gesture('Easing'), k = scale(e)
                drag(e, (dx, dy) => {
                  const nx = Math.min(1, Math.max(0, bx + (dx * k) / Math.max(1, x(next.t) - x(key.t)))), span = y(next.v) - y(key.v), ny = Math.min(2, Math.max(-1, by + (Math.abs(span) > 1 ? (dy * k) / span : 0))), own = [...bend] as [number, number, number, number]
                  own[n * 2] = nx
                  own[n * 2 + 1] = ny
                  g.to(put({ ...lane.anim, keys: keys.map((q, m) => (m === i ? { ...q, ease: own } : q)) }))
                }, g.done)
              }} />
            </g>
          )
        })}
        {keys.map((k, n) => <rect key={n} className={n === i ? 'chosen' : ''} x={x(k.t) - 4} y={y(k.v) - 4} width={8} height={8} transform={`rotate(45 ${x(k.t)} ${y(k.v)})`} onPointerDown={(e) => {
          e.stopPropagation()
          setPicked(n)
          const g = gesture('Move key'), s = scale(e)
          drag(e, (dx, dy) => {
            const t = Math.round(Math.min((keys[n + 1]?.t ?? c.length + 1) - 1, Math.max((keys[n - 1]?.t ?? -1) + 1, k.t + ((dx * s) / (W - pad * 2)) * c.length))), v = k.v - ((dy * s) / (H - pad * 2)) * gap * 1.24
            g.to(put({ ...lane.anim, keys: keys.map((q, m) => (m === n ? { ...q, t, v: lane.label === 'Speed' ? Math.max(0.05, v) : v } : q)) }))
          }, (moved) => (moved ? g.done() : seek(c.start + k.t)))
        }} />)}
      </svg>
      {next && <Choice label="Between keys" value={typeof ease === 'string' ? ease : 'own'} options={EASES.map(([v, t]) => [v, t] as const)} onChange={(v) => edit('Easing', put({ ...lane.anim, keys: keys.map((q, m) => (m === i ? { ...q, ease: EASES.find(([k]) => k === v)![2] } : q)) }))} />}
    </>
  )
  return only ? body : <Section title="Movement over time">{body}</Section>
}
