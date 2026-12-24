import { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Captions, Download, FolderOpen, Languages, Mic, Plus, Sparkles, Trash2, Type, Blend as BlendIcon, Film } from 'lucide-react'
import { EFFECTS, startValues, type EffectType } from '@/core/catalog'
import { clock, writeSubtitles } from '@/core/files'
import { TITLES } from '@/core/looks'
import { end, remove, split, update } from '@/core/timeline'
import { TRANSITIONS, type Media, type TransitionType } from '@/core/types'
import { transitionTo } from '@/store/commands'
import { addCaption, captionsOf, cuesOf, matchCaptions } from '@/store/captions'
import { openDialog } from '@/store/dialogs'
import { addMade, addToTimeline, edit, get, say, set, useEditor, type Panel } from '@/store/editor'
import { bringIn, download, relink, seek, useAssets } from '@/store/session'
import { useGesture } from './bits'
import { useRepaint } from './view'

const TABS: [Panel, string, React.ReactNode][] = [['media', 'Media', <Film key="a" />], ['text', 'Titles', <Type key="b" />], ['captions', 'Captions', <Captions key="c" />], ['transitions', 'Transitions', <BlendIcon key="d" />], ['effects', 'Effects', <Sparkles key="e" />]]

export function Library() {
  const panel = useEditor((s) => s.panel)
  return (
    <aside className="library" aria-label="Library">
      <nav role="tablist" aria-label="Library" onKeyDown={(e) => {
        const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
        if (!by) return
        e.stopPropagation()
        const next = TABS[(TABS.findIndex(([id]) => id === panel) + by + TABS.length) % TABS.length][0]
        set({ panel: next })
        document.getElementById(`tab-${next}`)?.focus()
      }}>
        {TABS.map(([id, label, icon]) => <button key={id} id={`tab-${id}`} type="button" role="tab" tabIndex={panel === id ? 0 : -1} aria-selected={panel === id} onClick={() => set({ panel: id })}>{icon}{label}</button>)}
      </nav>
      <div className="scroll" role="tabpanel" aria-labelledby={`tab-${panel}`}>
        {panel === 'media' && <MediaPanel />}
        {panel === 'text' && <TextPanel />}
        {panel === 'captions' && <CaptionPanel />}
        {panel === 'transitions' && <TransitionPanel />}
        {panel === 'effects' && <EffectPanel />}
      </div>
    </aside>
  )
}

const give = (kind: string, data: string) => (e: React.DragEvent) => {
  e.dataTransfer.setData('kaichi/kind', kind)
  e.dataTransfer.setData('kaichi/data', data)
  e.dataTransfer.effectAllowed = 'copy'
}

export function pickFiles(accept: string, done: (files: File[]) => void, many = true) {
  const i = document.createElement('input')
  i.type = 'file'
  i.accept = accept
  i.multiple = many
  i.onchange = () => i.files?.length && done([...i.files])
  i.click()
}

function MediaPanel() {
  const media = useEditor((s) => s.project.media), { importing, missing } = useAssets(useShallow((s) => ({ importing: s.importing, missing: s.missing }))), [find, setFind] = useState('')
  const list = Object.values(media).filter((m) => m.name.toLowerCase().includes(find.toLowerCase()))
  return (
    <>
      <div className="row-actions">
        <button type="button" className="main" onClick={() => pickFiles('video/*,audio/*,image/*,.mkv,.mov,.srt,.vtt,.cube,.ttf,.otf,.woff2,.kaichi', (f) => void bringIn(f))}><FolderOpen />Import</button>
        <button type="button" onClick={() => openDialog('record')}><Mic />Record</button>
      </div>
      {Object.keys(media).length > 6 && <input type="search" placeholder="Find a file" aria-label="Find a file" value={find} onChange={(e) => setFind(e.target.value)} />}
      {importing > 0 && <p className="note" role="status">Opening {importing} file{importing === 1 ? '' : 's'}…</p>}
      {!Object.keys(media).length && !importing && <p className="note">Drop video, sound or pictures anywhere in this window. Subtitles, .cube LUTs and fonts work too. Nothing is uploaded.</p>}
      <ul className="media">{list.map((m) => <Item key={m.id} m={m} missing={missing.includes(m.id)} />)}</ul>
      <h2>Made here</h2>
      <div className="row-actions">
        <button type="button" draggable onDragStart={give('solid', '')} onClick={() => addMade('solid')}>Colour</button>
        <button type="button" draggable onDragStart={give('adjust', '')} title="Its colour and effects apply to everything below it" onClick={() => addMade('adjust')}>Adjustment layer</button>
      </div>
    </>
  )
}

function Item({ m, missing }: { m: Media; missing: boolean }) {
  const thumbs = useAssets((s) => s.thumbs[m.id]), used = useEditor((s) => Object.values(s.project.clips).some((c) => c.media === m.id)), ref = useRef<HTMLCanvasElement>(null), [at, setAt] = useState(0.2), repaint = useRepaint()
  const image = thumbs?.[Math.min(thumbs.length - 1, Math.floor(at * thumbs.length))]?.image
  useEffect(() => {
    const c = ref.current
    if (!c || !image) return
    c.width = image.width
    c.height = image.height
    c.getContext('2d')!.drawImage(image, 0, 0)
  }, [image, repaint])
  return (
    <li draggable={!missing} onDragStart={give('media', m.id)} className={missing ? 'missing' : ''}>
      {/* Moving across the picture runs through the video. */}
      <div className="cover" onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(0.999, (e.clientX - r.left) / r.width))) }} onDoubleClick={() => addToTimeline([m.id])}>
        {m.kind === 'audio' ? <Wave id={m.id} /> : <canvas ref={ref} aria-hidden />}
        {m.duration > 0 && <span>{clock(m.duration * 30, 30).slice(m.duration >= 3600 ? 0 : 3, 8)}</span>}
      </div>
      <p title={`${m.name}${m.width ? `, ${m.width}×${m.height}` : ''}${m.fps ? `, ${+m.fps.toFixed(2)} fps` : ''}`}>{m.name}</p>
      <div className="over">
        {missing
          ? <button type="button" onClick={() => pickFiles('*', ([f]) => void relink(m.id, f), false)}>Find file</button>
          : <button type="button" className="icon" aria-label={`Add ${m.name} at the playhead`} title="Add at the playhead" onClick={() => addToTimeline([m.id])}><Plus /></button>}
        <button type="button" className="icon" aria-label={`Remove ${m.name}`} title={used ? 'Remove it and its clips' : 'Remove'} onClick={() => edit('Remove file', (p) => ({ ...p, media: Object.fromEntries(Object.entries(p.media).filter(([k]) => k !== m.id)), clips: Object.fromEntries(Object.entries(p.clips).filter(([, c]) => c.media !== m.id)) }))}><Trash2 /></button>
      </div>
    </li>
  )
}
function Wave({ id }: { id: string }) {
  const levels = useAssets((s) => s.peaks[id]), d = useMemo(() => {
    if (!levels) return ''
    return Array.from({ length: 40 }, (_, i) => {
      const a = Math.floor((i / 40) * levels.length), b = Math.max(a + 1, Math.floor(((i + 1) / 40) * levels.length))
      let top = 0
      for (let k = a; k < b; k++) top = Math.max(top, levels[k])
      const h = Math.max(1, Math.sqrt(top) * 24)
      return `M${i * 3 + 2} ${28 - h}V${28 + h}`
    }).join('')
  }, [levels])
  return <svg viewBox="0 0 122 56" aria-hidden><path d={d} /></svg>
}

function TextPanel() {
  return (
    <ul className="titles">
      {TITLES.map((t) => (
        <li key={t.name}>
          <button type="button" draggable onDragStart={give('text', JSON.stringify(t.style))} onClick={() => {
            addMade('text', {}, t.style)
            if (t.y) edit('Add title', (p) => update(p, get().selected[0], (c) => ({ ...c, props: { ...c.props, y: { v: t.y } } })))
          }}>
            <span className="sample" style={{ fontFamily: `"${t.style.font}"`, fontWeight: t.style.weight, color: t.style.colour, background: t.style.box ? t.style.boxColour : undefined, WebkitTextStroke: t.style.outline ? `1px ${t.style.outlineColour}` : undefined }}>{t.style.text!.split('\n')[0]}</span>
            {t.name}
          </button>
        </li>
      ))}
    </ul>
  )
}

function CaptionPanel() {
  const project = useEditor((s) => s.project), row = captionsOf(project), frame = useEditor((s) => row.findIndex((c) => c.start <= s.frame && end(c) > s.frame)), g = useGesture('Edit caption')
  const saveAs = (kind: 'srt' | 'vtt') => download(new Blob([writeSubtitles(cuesOf(project), kind)], { type: 'text/plain' }), `${project.name}.${kind}`)
  return (
    <>
      <div className="row-actions">
        <button type="button" className="main" onClick={() => openDialog('transcribe')}><Languages />Make from speech</button>
        <button type="button" onClick={() => addCaption()}><Plus />Add</button>
        <button type="button" onClick={() => pickFiles('.srt,.vtt', (f) => void bringIn(f))}><FolderOpen />Open SRT</button>
      </div>
      {!row.length && <p className="note">Captions can be written by hand, opened from a file, or made from the speech in your clips.</p>}
      <ol className="captions">
        {row.map((c, i) => (
          <li key={c.id} className={i === frame ? 'now' : ''}>
            <button type="button" className="when" title="Go here" onClick={() => { seek(c.start); set({ selected: [c.id] }) }}>{clock(c.start, project.fps).slice(3)}</button>
            <textarea rows={Math.max(1, Math.ceil(c.text!.text.length / 30))} value={c.text!.text} aria-label={`Caption ${i + 1}`} onChange={(e) => g.to((p) => update(p, c.id, (x) => ({ ...x, name: e.target.value, text: { ...x.text!, text: e.target.value, times: x.text!.text.split(/\s+/).length === e.target.value.split(/\s+/).length ? x.text!.times : undefined } })))} onBlur={g.done} />
            <button type="button" className="icon tiny" aria-label={`Split caption ${i + 1} at the playhead`} title="Split at the playhead" onClick={() => {
              const { frame: f } = get()
              if (f <= c.start || f >= end(c)) return say('Put the playhead inside this caption first.')
              const words = c.text!.text.split(' '), n = Math.max(1, Math.min(words.length - 1, Math.round((words.length * (f - c.start)) / c.length)))
              edit('Split caption', (p) => {
                const q = split(p, f, [c.id]), right = Object.values(q.clips).find((x) => x.track === c.track && x.start === f)
                const half = (part: string[], times?: number[]) => (x: typeof c) => ({ ...x, name: part.join(' '), text: { ...x.text!, text: part.join(' '), times } })
                return right && words.length > 1 ? update(update(q, c.id, half(words.slice(0, n), c.text!.times?.slice(0, n))), right.id, (x) => half(words.slice(n), x.text!.times?.slice(n))(x)) : q
              })
            }}>⌶</button>
            <button type="button" className="icon tiny" aria-label={`Delete caption ${i + 1}`} title="Delete" onClick={() => edit('Delete caption', (p) => remove(p, [c.id]))}><Trash2 /></button>
          </li>
        ))}
      </ol>
      {row.length > 0 && (
        <div className="row-actions">
          <button type="button" onClick={() => saveAs('srt')}><Download />SRT</button>
          <button type="button" onClick={() => saveAs('vtt')}><Download />WebVTT</button>
          <button type="button" title="Style one caption, choose it, then press this" onClick={() => { const id = get().selected.find((x) => row.some((c) => c.id === x)) ?? row[0].id; matchCaptions(id); say('All captions now look alike.') }}>Style all like this one</button>
        </div>
      )}
    </>
  )
}

const CHANGE_NAMES: Record<TransitionType, string> = { dissolve: 'Dissolve', 'dip-black': 'Dip to black', 'dip-white': 'Dip to white', wipe: 'Wipe', slide: 'Slide over', push: 'Push', zoom: 'Zoom', spin: 'Spin', iris: 'Circle', blur: 'Blur', glitch: 'Glitch', luma: 'By brightness' }
export { CHANGE_NAMES }
function TransitionPanel() {
  const fps = useEditor((s) => s.project.fps), of = (type: TransitionType) => ({ type, length: Math.round(fps * 0.8), angle: 0 })
  return (
    <>
      <p className="note">Choose clips and press one, or drag it onto a clip. It goes at the clip's start, across the cut when clips touch. On sound it makes a crossfade.</p>
      <ul className="tiles">{TRANSITIONS.map((t) => <li key={t}><button type="button" draggable onDragStart={give('transition', JSON.stringify(of(t)))} onClick={() => transitionTo(of(t))}><i className={`demo ${t}`} aria-hidden />{CHANGE_NAMES[t]}</button></li>)}</ul>
    </>
  )
}

const made = (e: EffectType) => ({ type: e.type, on: true, props: startValues(e.settings) })
export const addEffect = (e: EffectType) => {
  const { selected, project } = get(), ids = selected.filter((id) => project.clips[id].kind !== 'audio')
  if (!ids.length) return say('Choose a clip first, then press an effect.')
  edit(`Add ${e.label.toLowerCase()}`, (p) => ids.reduce((q, id) => update(q, id, (c) => ({ ...c, effects: [...c.effects, { ...made(e), id: `fx-${Math.random().toString(36).slice(2)}` }] })), p))
}
function EffectPanel() {
  const groups = Map.groupBy(EFFECTS, (e) => e.group)
  return [...groups].map(([name, list]) => (
    <div key={name}>
      <h2>{name}</h2>
      <ul className="tiles plain">{list.map((e) => <li key={e.type}><button type="button" draggable onDragStart={give('effect', JSON.stringify(made(e)))} onClick={() => addEffect(e)}>{e.label}</button></li>)}</ul>
    </div>
  ))
}
