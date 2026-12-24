import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { dropKey, keyAt, putKey, setAt, valueAt } from '@/core/anim'
import type { Setting } from '@/core/catalog'
import { update } from '@/core/timeline'
import type { Anim, Clip, Project } from '@/core/types'
import { COMMAND, keyLabel } from '@/store/commands'
import { edit, gesture, get, useEditor } from '@/store/editor'
import { seek } from '@/store/session'

/** A button for one of the editor's commands. Its name and shortcut show on hover. */
export function Do({ id, icon, on, label, disabled }: { id: string; icon?: ReactNode; on?: boolean; label?: string; disabled?: boolean }) {
  const c = COMMAND[id], tip = `${c.label}${c.keys ? ` (${keyLabel(c.keys[0])})` : ''}`
  return (
    <button type="button" className={icon && !label ? 'icon' : ''} title={tip} aria-label={label ? undefined : c.label} aria-pressed={on} disabled={disabled} onClick={() => void c.run()}>
      {icon}
      {label}
    </button>
  )
}

/** One continuous change, such as a slider being dragged, that undoes in one step. */
export function useGesture(label: string) {
  const g = useRef<ReturnType<typeof gesture>>(undefined)
  return {
    to(change: (p: Project) => Project) {
      g.current ??= gesture(label)
      g.current.to(change)
    },
    done() {
      g.current?.done()
      g.current = undefined
    },
  }
}

const places = (step = 0.01) => (step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3)

export function Slider({ s, value, onChange, onDone, children }: { s: Setting; value: number; onChange: (v: number) => void; onDone: () => void; children?: ReactNode }) {
  const [typing, setTyping] = useState<string>(), digits = places(s.step), shown = String(+value.toFixed(digits))
  const commit = () => {
    const v = parseFloat(typing ?? '')
    if (Number.isFinite(v)) onChange(Math.min(s.max, Math.max(s.min, v)))
    setTyping(undefined)
    onDone()
  }
  const reset = () => {
    onChange(s.start)
    onDone()
  }
  return (
    <div className="slider">
      <span className="name" title="Double-click to reset" onDoubleClick={reset}>{s.label}</span>
      <input type="range" aria-label={s.label} min={s.min} max={s.max} step={s.step} value={value} style={{ '--at': `${((value - s.min) / (s.max - s.min)) * 100}%`, '--zero': `${((Math.min(s.max, Math.max(s.min, s.start)) - s.min) / (s.max - s.min)) * 100}%` } as React.CSSProperties} onChange={(e) => onChange(+e.target.value)} onPointerUp={onDone} onKeyUp={onDone} onBlur={onDone} onDoubleClick={reset} />
      <span className="number">
        <input type="text" inputMode="decimal" aria-label={`${s.label}, exact value`} value={typing ?? shown} onChange={(e) => setTyping(e.target.value)} onFocus={(e) => e.target.select()} onBlur={() => typing !== undefined && commit()} onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
          if (e.key === 'Escape') setTyping(undefined)
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            setTyping(undefined)
            onChange(Math.min(s.max, Math.max(s.min, +(value + (e.key === 'ArrowUp' ? 1 : -1) * (s.step ?? 0.01) * (e.shiftKey ? 10 : 1)).toFixed(4))))
            onDone()
          }
        }} />
        {s.unit && <i>{s.unit}</i>}
      </span>
      {children}
    </div>
  )
}

/** The clips a change applies to: the one being shown, and other chosen ones of the same kind. */
export const alike = (clip: Clip) => {
  const { selected, project } = get()
  return selected.includes(clip.id) ? selected.filter((id) => project.clips[id]?.kind === clip.kind) : [clip.id]
}
export const changeAll = (p: Project, ids: string[], change: (c: Clip) => Clip) => ids.reduce((q, id) => update(q, id, change), p)

/** A value of a clip that can be animated: slider, exact number and key buttons. */
export function Field({ s, clip, read, write, still }: { s: Setting; clip: Clip; read: (c: Clip) => Anim; write: (c: Clip, a: Anim) => Clip; still?: boolean }) {
  const anim = read(clip), at = useEditor((e) => (anim.keys?.length ? e.frame - clip.start : 0)), now = () => get().frame - clip.start, g = useGesture(s.label)
  const here = keyAt(anim, at), keys = anim.keys ?? []
  const change = (v: number) => {
    const ids = alike(clip)
    g.to((p) => changeAll(p, ids, (c) => write(c, setAt(read(c) ?? { v: s.start }, get().frame - c.start, v))))
  }
  const toggle = () => edit(here ? 'Remove key' : 'Add key', (p) => update(p, clip.id, (c) => {
    const a = read(c), t = now()
    return write(c, keyAt(a, t) ? dropKey(a, t) : putKey(a, { t, v: valueAt(a, t), ease: 'both' }))
  }))
  const before = keys.findLast((k) => k.t < at), after = keys.find((k) => k.t > at)
  return (
    <Slider s={s} value={valueAt(anim, at)} onChange={change} onDone={g.done}>
      {!still && (
        <span className="keys">
          {keys.length > 0 && <button type="button" className="icon tiny" aria-label={`Previous ${s.label} key`} disabled={!before} onClick={() => before && seek(clip.start + before.t)}><ChevronLeft /></button>}
          <button type="button" className={`key${keys.length ? ' some' : ''}`} aria-pressed={!!here} aria-label={here ? `Remove ${s.label} key` : `Add ${s.label} key here`} title={here ? 'Remove this key' : 'Add a key here, so the value can change over time'} onClick={toggle} />
          {keys.length > 0 && <button type="button" className="icon tiny" aria-label={`Next ${s.label} key`} disabled={!after} onClick={() => after && seek(clip.start + after.t)}><ChevronRight /></button>}
        </span>
      )}
    </Slider>
  )
}

export function Section({ title, open = true, children, actions }: { title: string; open?: boolean; children: ReactNode; actions?: ReactNode }) {
  return (
    <details className="section" open={open}>
      <summary>
        {title}
        {actions && <span className="actions" onClick={(e) => e.preventDefault()}>{actions}</span>}
      </summary>
      <div>{children}</div>
    </details>
  )
}

export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return (
    <label className="choice">
      <span className="name">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </label>
  )
}

export function Tick({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="tick">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  )
}

/** Colour with a hex value and, where it makes sense, see-through. */
export function Colour({ label, value, onChange, onDone }: { label: string; value: string; onChange: (v: string) => void; onDone: () => void }) {
  const tail = value.slice(7)
  return (
    <label className="choice">
      <span className="name">{label}</span>
      <input type="color" value={value.slice(0, 7)} onChange={(e) => onChange(e.target.value + tail)} onBlur={onDone} />
    </label>
  )
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
  }, [])
  return (
    <dialog ref={ref} className={wide ? 'wide' : ''} aria-label={title} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()}>
      <div className="sheet">
        <header>
          <h2>{title}</h2>
          <button type="button" className="quiet" onClick={() => ref.current?.close()}>Close</button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

/** Follows a pointer from press to release. */
export function drag(e: React.PointerEvent | PointerEvent, move: (dx: number, dy: number, e: PointerEvent) => void, done?: (moved: boolean) => void) {
  const x = e.clientX, y = e.clientY, id = e.pointerId
  let moved = false
  const on = (m: PointerEvent) => {
    if (m.pointerId !== id) return
    // A few pixels of wobble are still a click.
    if (!moved && Math.hypot(m.clientX - x, m.clientY - y) < 3) return
    moved = true
    move(m.clientX - x, m.clientY - y, m)
  }
  const off = (m: PointerEvent) => {
    if (m.pointerId !== id) return
    removeEventListener('pointermove', on)
    removeEventListener('pointerup', off)
    removeEventListener('pointercancel', off)
    done?.(moved)
  }
  addEventListener('pointermove', on)
  addEventListener('pointerup', off)
  addEventListener('pointercancel', off)
}
