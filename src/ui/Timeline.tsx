import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Eye, EyeOff, Headphones, Lock, LockOpen, Magnet, MousePointer2, MoveHorizontal, Plus, Scissors, Trash2, UnfoldHorizontal, Volume2, VolumeX, ZoomIn, ZoomOut, Maximize, Shrink, SeparatorVertical } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { clock } from '@/core/files'
import { clipsOn, duration, end, move, place, played, ripple, roll, slide, slip, snap, snapPoints, sourceAt, split, trim, update, withLinks } from '@/core/timeline'
import type { Anim, Clip, Frames, Project, Track } from '@/core/types'
import { gainAt, heardOn } from '@/engine/sound'
import { transitionTo } from '@/store/commands'
import { addMade, addToTimeline, edit, gesture, get, newTrack, select, set, useEditor } from '@/store/editor'
import { bringIn, player, seek, useAssets } from '@/store/session'
import { Do, drag } from './bits'
import { useRepaint } from './view'

export const HEAD = 152
const SNAP = 8

export function Timeline() {
  const project = useEditor((s) => s.project), zoom = useEditor((s) => s.zoom), tool = useEditor((s) => s.tool), selected = useEditor((s) => s.selected)
  const box = useRef<HTMLDivElement>(null), [view, setView] = useState({ left: 0, width: 1200 }), [guide, setGuide] = useState<Frames>(), [lasso, setLasso] = useState<{ x: number; y: number; w: number; h: number }>()
  const total = Math.max(duration(project) + project.fps * 20, (view.width / zoom) * 1.02), chosen = useMemo(() => new Set(selected), [selected])

  useLayoutEffect(() => {
    const el = box.current!, look = () => setView((v) => (v.left === el.scrollLeft && v.width === el.clientWidth - HEAD ? v : { left: el.scrollLeft, width: el.clientWidth - HEAD }))
    look()
    const watch = new ResizeObserver(look)
    watch.observe(el)
    el.addEventListener('scroll', look, { passive: true })
    return () => {
      watch.disconnect()
      el.removeEventListener('scroll', look)
    }
  }, [])

  // Zooming keeps the frame under the pointer, or the playhead, where it is.
  const anchor = useRef<{ frame: Frames; x: number }>(undefined), last = useRef(zoom)
  useLayoutEffect(() => {
    const el = box.current!
    if (last.current === zoom) return
    const { frame } = get(), a = anchor.current ?? { frame, x: Math.min(el.clientWidth - HEAD, Math.max(0, frame * last.current - el.scrollLeft)) }
    el.scrollLeft = a.frame * zoom - a.x
    anchor.current = undefined
    last.current = zoom
  }, [zoom])
  useEffect(() => {
    const el = box.current!, wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const x = e.clientX - el.getBoundingClientRect().left - HEAD, z = get().zoom
      anchor.current = { frame: (el.scrollLeft + x) / z, x }
      set({ zoom: Math.min(40, Math.max(0.05, z * Math.exp(-e.deltaY * 0.0022))) })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  const frameAt = useCallback((x: number) => {
    const el = box.current!
    return Math.max(0, (x - el.getBoundingClientRect().left - HEAD + el.scrollLeft) / get().zoom)
  }, [])
  const scrub = (e: React.PointerEvent) => {
    if (e.button) return
    const go = (x: number) => {
      const f = Math.round(frameAt(x)), { project: p, snapping, zoom: z } = get()
      seek(snapping ? f + snap([f], snapPoints(p, new Set(), -1), SNAP / z).by : f)
    }
    go(e.clientX)
    drag(e, (_x, _y, m) => go(m.clientX))
  }

  /** Dragging on empty mat draws a box around clips. */
  const catchClips = (e: React.PointerEvent) => {
    if (e.button || e.target !== e.currentTarget) return
    const el = box.current!, r = el.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY, keep = e.shiftKey ? get().selected : []
    drag(e, (dx, dy) => {
      const a = { x: Math.min(x0, x0 + dx), y: Math.min(y0, y0 + dy), w: Math.abs(dx), h: Math.abs(dy) }
      setLasso({ ...a, x: a.x - r.left + el.scrollLeft, y: a.y - r.top + el.scrollTop })
      const hit = [...el.querySelectorAll<HTMLElement>('.clip')].filter((c) => {
        const b = c.getBoundingClientRect()
        return b.left < a.x + a.w && b.right > a.x && b.top < a.y + a.h && b.bottom > a.y
      }).map((c) => c.dataset.id!)
      set({ selected: [...new Set([...keep, ...withLinks(get().project, hit)])] })
    }, (moved) => {
      setLasso(undefined)
      if (moved) return
      if (!e.shiftKey) set({ selected: [] })
      seek(Math.round(frameAt(x0)))
    })
  }

  const drop = async (e: React.DragEvent, track: Track) => {
    e.preventDefault()
    e.currentTarget.classList.remove('over')
    const { project: p, snapping, zoom: z, rippling } = get(), at = Math.round(frameAt(e.clientX)), to = Math.max(0, snapping ? at + snap([at], snapPoints(p, new Set(), get().frame), SNAP / z).by : at)
    const kind = e.dataTransfer.getData('kaichi/kind'), data = e.dataTransfer.getData('kaichi/data')
    if (e.dataTransfer.files.length) addToTimeline(await bringIn([...e.dataTransfer.files]), to, track.id, rippling)
    else if (kind === 'media') addToTimeline(data.split(' '), to, track.id, rippling || e.shiftKey)
    else if (kind === 'text') addMade('text', {}, JSON.parse(data), to, track.id)
    else if (kind === 'solid' || kind === 'adjust') addMade(kind, {}, undefined, to, track.id)
    else {
      const id = (e.target as HTMLElement).closest<HTMLElement>('.clip')?.dataset.id, c = id && get().project.clips[id]
      if (!c) return
      if (kind === 'transition') transitionTo(JSON.parse(data), [c])
      else if (kind === 'effect') edit('Add effect', (q) => update(q, c.id, (x) => ({ ...x, effects: [...x.effects, { ...JSON.parse(data), id: `fx-${Math.random().toString(36).slice(2)}` }] })))
    }
  }

  const from = Math.floor((view.left - 300) / 300) * 300, to = Math.ceil((view.left + view.width + 300) / 300) * 300
  return (
    <section className="timeline" aria-label="Timeline">
      <Bar />
      <div className={`lanes tool-${tool}`} ref={box}>
        <div className="top" style={{ width: HEAD + total * zoom }}>
          <div className="corner">
            <button type="button" className="quiet" onClick={() => edit('Add track', (p) => ({ ...p, tracks: [newTrack('video', `Video ${p.tracks.filter((t) => t.kind === 'video').length + 1}`), ...p.tracks] }))}><Plus />Video</button>
            <button type="button" className="quiet" onClick={() => edit('Add track', (p) => ({ ...p, tracks: [...p.tracks, newTrack('audio', `Sound ${p.tracks.filter((t) => t.kind === 'audio').length + 1}`)] }))}><Plus />Sound</button>
          </div>
          <Tape left={view.left} width={view.width} zoom={zoom} project={project} onPointerDown={scrub} />
        </div>
        {project.tracks.map((t, i) => (
          <div key={t.id} className={`row ${t.kind}${t.locked ? ' locked' : ''}${t.hidden || t.muted ? ' off' : ''}`} style={{ width: HEAD + total * zoom }}>
            <Head track={t} project={project} index={i} />
            <div className="lane" role="listbox" aria-multiselectable aria-label={t.name} onPointerDown={catchClips} onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('over') }} onDragLeave={(e) => e.currentTarget.classList.remove('over')} onDrop={(e) => void drop(e, t)} style={{ backgroundSize: `${gridStep(zoom, project.fps) * zoom}px 100%` }}>
              {clipsOn(project, t.id).filter((c) => end(c) * zoom > from && c.start * zoom < to).map((c) => (
                <ClipView key={c.id} clip={c} project={project} zoom={zoom} chosen={chosen.has(c.id)} from={from} to={to} locked={t.locked} tall={t.kind === 'video'} onGuide={setGuide} frameAt={frameAt} />
              ))}
            </div>
          </div>
        ))}
        <div className="spare" onPointerDown={catchClips} />
        {guide !== undefined && <div className="guide" style={{ left: HEAD + guide * zoom }} />}
        {lasso && <div className="lasso" style={{ left: lasso.x, top: lasso.y, width: lasso.w, height: lasso.h }} />}
        <Thread zoom={zoom} box={box} onPointerDown={scrub} />
      </div>
    </section>
  )
}

const TOOLS = [['select', <MousePointer2 key="a" />], ['blade', <Scissors key="b" />], ['slip', <MoveHorizontal key="c" />], ['slide', <UnfoldHorizontal key="d" />], ['roll', <SeparatorVertical key="e" />]] as const
function Bar() {
  const { tool, snapping, rippling } = useEditor(useShallow(({ tool, snapping, rippling }) => ({ tool, snapping, rippling }))), some = useEditor((s) => s.selected.length > 0), any = useEditor((s) => Object.keys(s.project.clips).length > 0)
  return (
    <div className="bar">
      <div className="group">{TOOLS.map(([id, icon]) => <Do key={id} id={id} icon={icon} on={tool === id} />)}</div>
      <div className="group">
        <Do id="split" label="Split" disabled={!any} />
        <Do id="trim-start" label="Trim start" disabled={!any} />
        <Do id="trim-end" label="Trim end" disabled={!any} />
        <Do id="delete" icon={<Trash2 />} disabled={!some} />
      </div>
      <div className="group">
        <Do id="snapping" icon={<Magnet />} on={snapping} />
        <Do id="rippling" icon={<Shrink />} on={rippling} />
      </div>
      <div className="group end">
        <Do id="zoom-out" icon={<ZoomOut />} />
        <Do id="zoom-in" icon={<ZoomIn />} />
        <Do id="fit" icon={<Maximize />} />
      </div>
    </div>
  )
}
/** Frames between two lines on the mat: a distance that reads well at any zoom. */
function gridStep(zoom: number, fps: number) {
  const steps = [1, 2, 5, 10, fps / 2, fps, fps * 2, fps * 5, fps * 10, fps * 30, fps * 60, fps * 120, fps * 300, fps * 600]
  return steps.find((s) => s * zoom >= 9 && Number.isInteger(s)) ?? fps * 600
}

/** The ruler, drawn like a tailor's tape. */
function Tape({ left, width, zoom, project, onPointerDown }: { left: number; width: number; zoom: number; project: Project; onPointerDown: (e: React.PointerEvent) => void }) {
  const ref = useRef<HTMLCanvasElement>(null), inPoint = useEditor((s) => s.inPoint), outPoint = useEditor((s) => s.outPoint), { fps } = project, repaint = useRepaint()
  useLayoutEffect(() => {
    const c = ref.current!, d = devicePixelRatio || 1, h = 30
    c.width = width * d
    c.height = h * d
    const x = c.getContext('2d')!, css = getComputedStyle(c)
    x.scale(d, d)
    x.fillStyle = css.getPropertyValue('--tape')
    x.fillRect(0, 0, width, h)
    if (inPoint !== undefined || outPoint !== undefined) {
      const a = (inPoint ?? 0) * zoom - left, b = (outPoint ?? duration(project)) * zoom - left
      x.fillStyle = css.getPropertyValue('--tape-marked')
      x.fillRect(a, 0, b - a, h)
    }
    const small = gridStep(zoom, fps), labels = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800].map((s) => s * fps), big = small * 5 * zoom > 62 && small < fps / 2 ? Math.max(small * 5, 1) : (labels.find((s) => s * zoom >= 62) ?? 3600 * fps)
    x.fillStyle = css.getPropertyValue('--tape-ink')
    x.font = `600 11px "Archivo Variable"`
    ;(x as CanvasRenderingContext2D & { fontStretch: string }).fontStretch = 'condensed'
    for (let f = Math.floor(left / zoom / small) * small; f * zoom < left + width; f += small) {
      const at = Math.round(f * zoom - left) + 0.5, major = f % big === 0
      x.fillRect(at - 0.5, 0, 1, major ? 13 : f % fps === 0 ? 8 : 5)
      if (major) x.fillText(big < fps ? clock(f, fps).slice(3) : clock(f, fps).slice(f >= fps * 3600 ? 0 : 3, 8), at + 4, 22)
    }
    // Stitching along the lower edge.
    x.fillStyle = css.getPropertyValue('--tape-edge')
    x.fillRect(0, h - 3, width, 3)
  }, [left, width, zoom, project, fps, inPoint, outPoint, repaint])
  return (
    <div className="tape" style={{ width }} onPointerDown={onPointerDown}>
      <canvas ref={ref} style={{ width, height: 30 }} />
      {project.markers.filter((m) => m.at * zoom >= left - 10 && m.at * zoom <= left + width).map((m) => (
        <button key={m.id} type="button" className="marker" style={{ left: m.at * zoom - left }} title={`${m.name || 'Marker'} at ${clock(m.at, fps)}. Double-click to rename.`} aria-label={`${m.name || 'Marker'} at ${clock(m.at, fps)}`} onPointerDown={(e) => {
          e.stopPropagation()
          const g = gesture('Move marker')
          drag(e, (dx) => g.to((p) => ({ ...p, markers: p.markers.map((x) => (x.id === m.id ? { ...x, at: Math.max(0, m.at + Math.round(dx / zoom)) } : x)) })), (moved) => (moved ? g.done() : seek(m.at)))
        }} onDoubleClick={() => {
          const name = prompt('Marker name', m.name)
          if (name !== null) edit('Rename marker', (p) => ({ ...p, markers: p.markers.map((x) => (x.id === m.id ? { ...x, name } : x)) }))
        }} onKeyDown={(e) => {
          if (e.key !== 'Delete' && e.key !== 'Backspace') return
          e.stopPropagation()
          edit('Remove marker', (p) => ({ ...p, markers: p.markers.filter((x) => x.id !== m.id) }))
        }} />
      ))}
    </div>
  )
}

/** The playhead. It moves by itself, without redrawing the rest of the timeline. */
function Thread({ zoom, box, onPointerDown }: { zoom: number; box: React.RefObject<HTMLDivElement | null>; onPointerDown: (e: React.PointerEvent) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const show = (frame: Frames, playing: boolean) => {
      const x = frame * zoom, el = box.current
      ref.current!.style.transform = `translateX(${HEAD + x}px)`
      if (!el || !playing) return
      const w = el.clientWidth - HEAD
      if (x > el.scrollLeft + w * 0.92 || x < el.scrollLeft) el.scrollTo({ left: Math.max(0, x - w * 0.12), behavior: 'instant' })
    }
    show(get().frame, false)
    return useEditor.subscribe((s, b) => {
      if (s.frame !== b.frame) show(s.frame, s.playing)
    })
  }, [zoom, box])
  return (
    <div className="thread" ref={ref}>
      <i onPointerDown={onPointerDown} />
    </div>
  )
}

const Head = memo(function Head({ track: t, project, index }: { track: Track; project: Project; index: number }) {
  const set1 = (label: string, more: Partial<Track>) => edit(label, (p) => ({ ...p, tracks: p.tracks.map((x) => (x.id === t.id ? { ...x, ...more } : x)) }))
  const swap = (by: number) => edit('Move track', (p) => {
    const tracks = [...p.tracks], [x] = tracks.splice(index, 1)
    tracks.splice(index + by, 0, x)
    return { ...p, tracks }
  })
  const can = (by: number) => project.tracks[index + by]?.kind === t.kind
  const [more, setMore] = useState(false)
  return (
    <div className="head" onDoubleClick={() => setMore(!more)}>
      <input className="title" value={t.name} aria-label="Track name" onChange={(e) => set1('Rename track', { name: e.target.value })} />
      <div className="group">
        {t.kind === 'video'
          ? <button type="button" className="icon tiny" aria-pressed={t.hidden} aria-label={`Hide ${t.name}`} title="Hide" onClick={() => set1('Hide track', { hidden: !t.hidden })}>{t.hidden ? <EyeOff /> : <Eye />}</button>
          : <button type="button" className="icon tiny" aria-pressed={t.muted} aria-label={`Mute ${t.name}`} title="Mute" onClick={() => set1('Mute track', { muted: !t.muted })}>{t.muted ? <VolumeX /> : <Volume2 />}</button>}
        <button type="button" className="icon tiny" aria-pressed={t.solo} aria-label={`Only ${t.name}`} title="Solo: only this track" onClick={() => set1('Solo track', { solo: !t.solo })}><Headphones /></button>
        <button type="button" className="icon tiny" aria-pressed={t.locked} aria-label={`Lock ${t.name}`} title="Lock" onClick={() => set1('Lock track', { locked: !t.locked })}>{t.locked ? <Lock /> : <LockOpen />}</button>
        <button type="button" className="icon tiny" aria-expanded={more} aria-label={`More for ${t.name}`} title="More" onClick={() => setMore(!more)}><ChevronDown /></button>
      </div>
      {more && (
        <div className="more" onDoubleClick={(e) => e.stopPropagation()}>
          {t.kind === 'audio' && (
            <>
              <label>Volume <input type="range" min={0} max={2} step={0.01} value={t.volume} onChange={(e) => set1('Track volume', { volume: +e.target.value })} /></label>
              <label>Lower when
                <select value={t.duck ?? ''} onChange={(e) => set1('Ducking', { duck: e.target.value || undefined })}>
                  <option value="">never</option>
                  {project.tracks.filter((x) => x.kind === 'audio' && x.id !== t.id).map((x) => <option key={x.id} value={x.id}>{x.name} is heard</option>)}
                </select>
              </label>
            </>
          )}
          <div className="group">
            <button type="button" className="quiet" disabled={!can(-1)} onClick={() => swap(-1)}><ChevronUp />Up</button>
            <button type="button" className="quiet" disabled={!can(1)} onClick={() => swap(1)}><ChevronDown />Down</button>
            <button type="button" className="quiet" onClick={() => edit('Delete track', (p) => ({ ...p, tracks: p.tracks.filter((x) => x.id !== t.id).map((x) => (x.duck === t.id ? { ...x, duck: undefined } : x)), clips: Object.fromEntries(Object.entries(p.clips).filter(([, c]) => c.track !== t.id)) }))}><Trash2 />Delete</button>
          </div>
        </div>
      )}
    </div>
  )
})

interface ClipProps { clip: Clip; project: Project; zoom: number; chosen: boolean; from: number; to: number; locked: boolean; tall: boolean; onGuide: (f?: Frames) => void; frameAt: (x: number) => Frames }
const ClipView = memo(function ClipView({ clip: c, project: p, zoom, chosen, from, to, locked, tall, onGuide, frameAt }: ClipProps) {
  const x = c.start * zoom, w = Math.max(2, c.length * zoom), missing = useAssets((s) => !!c.media && s.missing.includes(c.media))
  const neighbour = clipsOn(p, c.track).some((o) => end(o) === c.start), keys = useMemo(() => keyTimes(c), [c])

  /** Finds the nearest snap point for moving edges, and shows a line there. */
  const stick = (base: Project, edges: Frames[], skip: Iterable<string>) => {
    const { snapping, zoom: z, frame } = get()
    if (!snapping) return 0
    const s = snap(edges, snapPoints(base, new Set(skip), frame), SNAP / z)
    onGuide(s.at)
    return s.by
  }
  const finish = (g: ReturnType<typeof gesture>) => () => {
    g.done()
    onGuide(undefined)
  }

  const press = (e: React.PointerEvent) => {
    if (e.button || locked) return
    e.stopPropagation()
    const { tool, zoom: z } = get()
    if (tool === 'blade') {
      const at = Math.round(frameAt(e.clientX)), f = at + stick(p, [at], [c.id])
      onGuide(undefined)
      return edit('Cut', (q) => split(q, f, e.shiftKey ? undefined : [c.id]))
    }
    const already = get().selected.includes(c.id)
    if (!already || e.shiftKey) select([c.id], e.shiftKey)
    const g = gesture(tool === 'slip' ? 'Slip' : tool === 'slide' ? 'Slide' : 'Move')
    if (tool === 'slip') return drag(e, (dx) => g.to((q) => slip(q, c.id, (-dx / z / q.fps) * (played(c.speed, c.length) / c.length) * (c.reverse ? -1 : 1))), finish(g))
    if (tool === 'slide') return drag(e, (dx) => g.to((q) => slide(q, c.id, Math.round(dx / z))), finish(g))
    const ids = get().selected.includes(c.id) ? get().selected : [c.id], rows = [...document.querySelectorAll('.row')].map((r) => r.getBoundingClientRect()), home = p.tracks.findIndex((t) => t.id === c.track), copying = e.altKey
    drag(e, (dx, _dy, m) => {
      const chosenClips = ids.map((id) => g.base.clips[id]), d = Math.round(dx / z), by = d + stick(g.base, chosenClips.flatMap((k) => [k.start + d, end(k) + d]), copying ? [] : ids)
      const over = rows.findIndex((r) => m.clientY >= r.top && m.clientY < r.bottom), aim = over < 0 ? (m.clientY < rows[0].top ? 0 : rows.length - 1) : over
      const lane = g.base.tracks.map((t, i) => ({ t, i })).filter(({ t }) => t.kind === g.base.tracks[home].kind), at = lane.findIndex(({ i }) => i === home), near = lane.reduce((b, l, k) => (Math.abs(l.i - aim) < Math.abs(lane[b].i - aim) ? k : b), at)
      // Only same-kind clips change rows together; linked sound follows in time.
      const own = ids.filter((id) => (g.base.clips[id].kind === 'audio') === (c.kind === 'audio'))
      g.to((q) => {
        const base = copying ? { ...q, clips: { ...q.clips, ...Object.fromEntries(ids.map((id) => [`${id}+`, { ...q.clips[id], id: `${id}+`, link: q.clips[id].link && `${q.clips[id].link}+` }])) } } : q
        const real = Math.max(by, -Math.min(...chosenClips.map((k) => k.start)))
        if (get().rippling && !copying && ids.length === chosenClips.length) return shuffle(base, ids, real) ?? moveAll(base, ids, own, real, near - at)
        return moveAll(base, ids, own, real, near - at)
      })
    }, (moved) => {
      finish(g)()
      if (!moved && already && !e.shiftKey) select([c.id])
    })
  }

  const edge = (side: 'head' | 'tail') => (e: React.PointerEvent) => {
    if (e.button || locked || get().tool === 'blade') return
    e.stopPropagation()
    const { tool, zoom: z } = get(), row = clipsOn(p, c.track), left = side === 'head' ? row.find((o) => end(o) === c.start) : c, joined = side === 'head' ? !!left : row.some((o) => o.start === end(c))
    if (!get().selected.includes(c.id)) select([c.id])
    const rolling = (tool === 'roll' || e.altKey) && joined && left, g = gesture(rolling ? 'Roll' : 'Trim'), edgeAt = side === 'head' ? c.start : end(c), links = withLinks(p, [c.id])
    drag(e, (dx) => {
      const d = Math.round(dx / z), by = d + stick(g.base, [edgeAt + d], links)
      g.to((q) => (rolling ? roll(q, left.id, by) : trim(q, c.id, side, by, get().rippling)))
      const now = get().project.clips[c.id]
      if (now && !player?.playing) seek(side === 'head' ? now.start : end(now) - 1)
    }, finish(g))
  }

  const fade = (which: 'fadeIn' | 'fadeOut') => (e: React.PointerEvent) => {
    e.stopPropagation()
    const g = gesture('Fade'), z = get().zoom, v = c.props[which].v
    drag(e, (dx) => g.to((q) => update(q, c.id, (k) => ({ ...k, props: { ...k.props, [which]: { v: Math.min(c.length / q.fps, Math.max(0, v + ((which === 'fadeIn' ? dx : -dx) / z) / q.fps)) } } }))), () => g.done())
  }
  const change = (e: React.PointerEvent) => {
    e.stopPropagation()
    if (!get().selected.includes(c.id)) select([c.id])
    const g = gesture('Transition length'), z = get().zoom, n = c.enter!.length
    drag(e, (dx) => g.to((q) => update(q, c.id, (k) => ({ ...k, enter: { ...k.enter!, length: Math.round(Math.max(2, Math.min(k.length, n + (dx / z) * (neighbour ? 2 : 1)))) } }))), () => g.done())
  }
  const enter = c.enter && { left: (neighbour ? -Math.floor(c.enter.length / 2) : 0) * zoom, width: Math.max(10, c.enter.length * zoom) }
  return (
    <div className={`clip ${c.kind}${chosen ? ' chosen' : ''}${c.off ? ' off' : ''}${missing ? ' missing' : ''}`} data-id={c.id} role="option" aria-selected={chosen} aria-label={`${c.name}, ${clock(c.start, p.fps)} to ${clock(end(c), p.fps)}${missing ? ', file missing' : ''}`} tabIndex={0} style={{ left: x, width: w }} onPointerDown={press} onKeyDown={(e) => e.key === 'Enter' && select([c.id], e.shiftKey)} onDoubleClick={() => seek(c.start)}>
      <div className="cloth">
        {w > 6 && <Drawing clip={c} project={p} zoom={zoom} from={Math.max(0, from - x)} to={Math.min(w, to - x)} tall={tall} />}
        {w > 26 && <span className="label">{missing ? `Missing: ${c.name}` : c.name}{tag(c)}</span>}
      </div>
      {keys.length > 0 && chosen && keys.filter((t) => t >= 0 && t <= c.length).map((t) => <KeyDot key={t} clip={c} t={t} zoom={zoom} />)}
      {c.kind === 'audio' && chosen && w > 40 && (
        <>
          <i className="fade in" style={{ left: c.props.fadeIn.v * p.fps * zoom }} title="Drag to fade in" onPointerDown={fade('fadeIn')} />
          <i className="fade out" style={{ right: c.props.fadeOut.v * p.fps * zoom }} title="Drag to fade out" onPointerDown={fade('fadeOut')} />
        </>
      )}
      <i className="edge head-edge" onPointerDown={edge('head')} />
      <i className="edge tail-edge" onPointerDown={edge('tail')} />
      {enter && <i className="change" style={enter} title={`${c.enter!.type}. Drag to change its length.`} onPointerDown={change} />}
      {c.exit && <i className="change" style={{ right: 0, width: Math.max(10, c.exit.length * zoom) }} />}
    </div>
  )
})

const tag = (c: Clip) => {
  const bits = [c.speed.keys?.length ? 'speed ramp' : c.speed.v !== 1 && c.media && c.speed.v > 0 ? `${+c.speed.v.toFixed(2)}×` : '', c.reverse ? 'reversed' : ''].filter(Boolean)
  return bits.length ? ` (${bits.join(', ')})` : ''
}
const keyTimes = (c: Clip) => [...new Set([...Object.values(c.props), c.speed, ...c.effects.flatMap((e) => Object.values(e.props)), ...Object.values(c.grade?.props ?? {}), ...Object.values(c.mask?.props ?? {})].flatMap((a) => a.keys?.map((k) => k.t) ?? []))].sort((a, b) => a - b)

/** Moves clips in time, and those of one kind up or down as well. */
function moveAll(p: Project, ids: string[], own: string[], by: Frames, rows: number): Project {
  const chosen = new Set(ids), direct = new Set(own), loose = { ...p, clips: Object.fromEntries(Object.entries(p.clips).map(([k, c]) => [k, chosen.has(k) ? { ...c, link: undefined } : c])) }
  let q = loose
  const kinds = [ids.filter((id) => direct.has(id)), ids.filter((id) => !direct.has(id))]
  // Lift everything first, so clips in the same group don't cover each other on the way.
  const moved = kinds.flatMap((group, i) => {
    if (!group.length) return []
    const only = { ...q, clips: Object.fromEntries(group.map((id) => [id, q.clips[id]])) }
    return Object.values(move(only, group, by, i ? 0 : rows).clips)
  })
  q = place(q, moved.map((c) => ({ ...c, link: p.clips[c.id].link })))
  return q
}

/** With ripple on, dragging one clip along its row swaps it past its neighbours instead of covering them. */
function shuffle(p: Project, ids: string[], by: Frames): Project | undefined {
  const clips = ids.map((id) => p.clips[id]), start = Math.min(...clips.map((c) => c.start)), stop = Math.max(...clips.map(end)), size = stop - start
  if (clips.some((c) => c.start !== start || end(c) !== stop) || !by) return
  const lane = clipsOn(p, clips[0].track).filter((c) => !ids.includes(c.id)), aim = by > 0 ? stop + by : start + by
  // Where the dragged edge has passed the middle of a neighbour, the clip goes to that neighbour's far side.
  const past = by > 0 ? lane.filter((c) => c.start >= stop && c.start + c.length / 2 < aim) : lane.filter((c) => end(c) <= start && c.start + c.length / 2 > aim)
  if (!past.length) return p
  const at = by > 0 ? end(past[past.length - 1]) - size : past[0].start, without = ripple({ ...p, clips: Object.fromEntries(Object.entries(p.clips).filter(([k]) => !ids.includes(k))) }, stop, -size)
  return place(ripple(without, at, size), clips.map((c) => ({ ...c, start: at })))
}

function KeyDot({ clip, t, zoom }: { clip: Clip; t: Frames; zoom: number }) {
  return (
    <i className="dot" style={{ left: t * zoom }} title="Drag to move this key" onPointerDown={(e) => {
      e.stopPropagation()
      const g = gesture('Move key')
      drag(e, (dx) => {
        const to = Math.max(0, Math.min(clip.length, t + Math.round(dx / zoom)))
        const shift = (a: Anim): Anim => (a.keys?.some((k) => k.t === t) ? { ...a, keys: a.keys.filter((k) => k.t === t || k.t !== to).map((k) => (k.t === t ? { ...k, t: to } : k)).sort((m, n) => m.t - n.t) } : a)
        const all = <T extends Record<string, Anim>>(r: T) => Object.fromEntries(Object.entries(r).map(([k, a]) => [k, shift(a)])) as T
        g.to((q) => update(q, clip.id, (c) => ({ ...c, speed: shift(c.speed), props: all(c.props), effects: c.effects.map((x) => ({ ...x, props: all(x.props) })), grade: c.grade && { ...c.grade, props: all(c.grade.props) }, mask: c.mask && { ...c.mask, props: all(c.mask.props) } })))
      }, (moved) => (moved ? g.done() : seek(clip.start + t)))
    }} />
  )
}

/** Pictures or a waveform inside a clip; only the part on screen is drawn. */
function Drawing({ clip: c, project: p, zoom, from, to, tall }: { clip: Clip; project: Project; zoom: number; from: number; to: number; tall: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null), thumbs = useAssets((s) => (c.media ? s.thumbs[c.media] : undefined)), levels = useAssets((s) => (c.media ? s.peaks[c.media] : undefined)), width = Math.max(1, Math.round(to - from)), height = tall ? 46 : 40, repaint = useRepaint()
  useLayoutEffect(() => {
    const el = ref.current!, d = Math.min(2, devicePixelRatio || 1)
    el.width = width * d
    el.height = height * d
    const x = el.getContext('2d')!
    x.scale(d, d)
    if (c.kind === 'audio') {
      if (!levels) return
      const heard = heardOn(p, c.track).find((h) => h.clip.id === c.id), middle = height / 2 + 5
      x.fillStyle = getComputedStyle(el).color
      x.beginPath()
      const bars: number[] = []
      for (let i = 0; i <= width; i += 2) {
        const f = (from + i) / zoom, a = sourceAt(c, f, p.fps), b = sourceAt(c, f + 2 / zoom, p.fps), lo = Math.floor(Math.min(a, b) * 100), hi = Math.max(lo + 1, Math.ceil(Math.max(a, b) * 100))
        let top = 0
        for (let k = Math.max(0, lo), stride = Math.max(1, (hi - lo) >> 5); k < hi; k += stride) top = Math.max(top, levels[k] ?? 0)
        // A square root makes quiet speech visible next to loud music.
        bars.push(Math.min(1, Math.sqrt(top * (heard ? gainAt(heard, c.start + f, p.fps) : 1))) * (height / 2 - 7))
      }
      bars.forEach((h, i) => x.rect(i * 2, middle - h, 1.4, Math.max(1, h * 2)))
      x.fill()
    } else if (thumbs?.length) {
      const first = thumbs[0].image, w = (first.width / first.height) * height, start = Math.floor(from / w) * w
      for (let left = start; left < to; left += w) {
        const s = sourceAt(c, (left + w / 2) / zoom, p.fps), near = thumbs.reduce((a, b) => (Math.abs(b.at - s) < Math.abs(a.at - s) ? b : a))
        x.drawImage(near.image, left - from, 0, w, height)
      }
    } else if (c.kind === 'solid') {
      x.fillStyle = c.colour ?? '#888'
      x.fillRect(0, 0, width, height)
    }
  }, [c, p, zoom, from, width, to, height, thumbs, levels, repaint])
  return <canvas ref={ref} style={{ left: from, width, height }} />
}
