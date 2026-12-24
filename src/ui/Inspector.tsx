import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { ArrowDown, ArrowUp, FlipHorizontal2, FlipVertical2, Pipette, Trash2 } from 'lucide-react'
import { still, valueAt } from '@/core/anim'
import { EFFECT, GRADE, MASK, newGrade, newMask, SOUND, startValues, TEXT_MOVES, TRANSFORM, type Setting } from '@/core/catalog'
import { LOOKS } from '@/core/looks'
import { setFps, setSpeed, update } from '@/core/timeline'
import { BLENDS, TRANSITIONS, type Blend, type Clip, type Grade, type TextStyle, type Transition } from '@/core/types'
import { grabStill, markBeats, removeSilence, splitScenes } from '@/store/commands'
import { edit, get, say, set, useEditor } from '@/store/editor'
import { bringIn, useFonts } from '@/store/session'
import { alike, changeAll, Choice, Colour, Field, Section, Slider, Tick, useGesture } from './bits'
import { Curves, KeyGraph, Scopes, Wheels } from './Colour'
import { CHANGE_NAMES, pickFiles } from './Library'
import { useView } from './view'

type Tab = 'picture' | 'colour' | 'effects' | 'speed' | 'sound' | 'text'
const TABS: Record<Clip['kind'], Tab[]> = { video: ['picture', 'colour', 'effects', 'speed'], image: ['picture', 'colour', 'effects'], text: ['text', 'picture', 'colour', 'effects'], solid: ['picture', 'colour', 'effects'], adjust: ['colour', 'effects', 'picture'], audio: ['sound', 'speed'] }
const NAMES: Record<Tab, string> = { picture: 'Picture', colour: 'Colour', effects: 'Effects', speed: 'Speed', sound: 'Sound', text: 'Text' }

export function Inspector() {
  const { project, selected } = useEditor(useShallow((s) => ({ project: s.project, selected: s.selected }))), clip = selected.map((id) => project.clips[id]).find((c) => c?.kind !== 'audio') ?? project.clips[selected[0]]
  // Each kind of clip remembers its own tab, so a title opens on its text.
  const [tabsUsed, setUsed] = useState<Partial<Record<Clip['kind'], Tab>>>({})
  if (!clip) return <aside className="inspector" aria-label="Settings"><div className="scroll"><ProjectPanel /></div></aside>
  const partner = clip.kind === 'video' ? selected.map((id) => project.clips[id]).find((c) => c.kind === 'audio') : undefined, tabs = partner ? [...TABS[clip.kind], 'sound' as const] : TABS[clip.kind], used = tabsUsed[clip.kind], tab = used && tabs.includes(used) ? used : tabs[0]
  const same = alike(clip).length
  return (
    <aside className="inspector" aria-label="Settings">
      <nav role="tablist" aria-label="Clip settings">{tabs.map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setUsed({ ...tabsUsed, [clip.kind]: t })}>{NAMES[t]}</button>)}</nav>
      <div className="scroll" role="tabpanel" aria-label={NAMES[tab]}>
        <p className="which">{clip.name}{same > 1 && <span> and {same - 1} more</span>}</p>
        {tab === 'picture' && <PicturePanel clip={clip} />}
        {tab === 'colour' && <ColourPanel clip={clip} />}
        {tab === 'effects' && <EffectsPanel clip={clip} />}
        {tab === 'speed' && <SpeedPanel clip={clip} />}
        {tab === 'sound' && <SoundPanel clip={partner ?? clip} />}
        {tab === 'text' && <TextPanel clip={clip} />}
      </div>
    </aside>
  )
}

const prop = (s: Setting, clip: Clip) => <Field key={s.name} s={s} clip={clip} read={(c) => c.props[s.name] ?? still(s.start)} write={(c, a) => ({ ...c, props: { ...c.props, [s.name]: a } })} />
const put = (label: string, clip: Clip, change: (c: Clip) => Clip) => edit(label, (p) => changeAll(p, alike(clip), change))

const BLEND_NAMES: Record<Blend, string> = { normal: 'Normal', multiply: 'Multiply', screen: 'Screen', overlay: 'Overlay', 'soft-light': 'Soft light', 'hard-light': 'Hard light', add: 'Add', subtract: 'Subtract', difference: 'Difference', darken: 'Darken', lighten: 'Lighten', dodge: 'Colour dodge', burn: 'Colour burn', colour: 'Colour', luminosity: 'Brightness' }

function PicturePanel({ clip: c }: { clip: Clip }) {
  const move = (label: string, from: Record<string, number>, to: Record<string, number>) => edit(label, (p) => update(p, c.id, (k) => ({ ...k, props: { ...k.props, ...Object.fromEntries(Object.keys(from).map((n) => [n, { v: from[n], keys: [{ t: 0, v: from[n], ease: 'linear' as const }, { t: k.length - 1, v: to[n], ease: 'linear' as const }] }])) } })))
  return (
    <>
      {c.kind !== 'adjust' && (
        <Section title="Size and place">
          {TRANSFORM.slice(0, 5).map((s) => prop(s, c))}
          <div className="row-actions">
            {c.media && <Choice label="Fit" value={c.fit} options={[['contain', 'Show all'], ['cover', 'Fill'], ['stretch', 'Stretch']]} onChange={(fit) => put('Fit', c, (k) => ({ ...k, fit }))} />}
            <button type="button" className="icon" aria-label="Flip left to right" title="Flip left to right" aria-pressed={!!c.flipX} onClick={() => put('Flip', c, (k) => ({ ...k, flipX: !k.flipX }))}><FlipHorizontal2 /></button>
            <button type="button" className="icon" aria-label="Flip upside down" title="Flip upside down" aria-pressed={!!c.flipY} onClick={() => put('Flip', c, (k) => ({ ...k, flipY: !k.flipY }))}><FlipVertical2 /></button>
            <button type="button" onClick={() => put('Reset place', c, (k) => ({ ...k, flipX: false, flipY: false, props: { ...k.props, ...startValues(TRANSFORM.slice(0, 5)) } }))}>Reset</button>
          </div>
          {c.media && (
            <div className="row-actions">
              <span className="name">Slow move</span>
              <button type="button" onClick={() => move('Move in', { scale: 1, x: 0, y: 0 }, { scale: 1.18, x: 0, y: 0 })}>In</button>
              <button type="button" onClick={() => move('Move out', { scale: 1.18, x: 0, y: 0 }, { scale: 1, x: 0, y: 0 })}>Out</button>
              <button type="button" onClick={() => move('Move across', { scale: 1.18, x: 0.08, y: 0 }, { scale: 1.18, x: -0.08, y: 0 })}>Across</button>
            </div>
          )}
        </Section>
      )}
      <Section title="Opacity and blending">
        {prop(TRANSFORM[5], c)}
        {c.kind !== 'adjust' && <Choice label="Blend" value={c.blend} options={BLENDS.map((b) => [b, BLEND_NAMES[b]] as const)} onChange={(blend) => put('Blend', c, (k) => ({ ...k, blend }))} />}
      </Section>
      {c.kind !== 'adjust' && <Section title="Crop" open={false}>{TRANSFORM.slice(6).map((s) => prop(s, c))}</Section>}
      <MaskSection clip={c} />
      <ChangeSection clip={c} />
      <KeyGraph clip={c} />
    </>
  )
}

function MaskSection({ clip: c }: { clip: Clip }) {
  const mode = useView((s) => s.mode), m = c.mask, shapes = [['none', 'None'], ['rect', 'Box'], ['ellipse', 'Oval'], ['path', 'Drawn']] as const
  return (
    <Section title="Mask" open={!!m}>
      <Choice label="Shape" value={m?.shape ?? 'none'} options={shapes} onChange={(shape) => {
        edit('Mask', (p) => update(p, c.id, (k) => {
          if (shape === 'none') return { ...k, mask: undefined }
          const next = { ...newMask(shape), ...(k.mask && { props: k.mask.props, invert: k.mask.invert }) }
          return { ...k, mask: shape === 'path' ? { ...next, props: { ...next.props, w: still(1), h: still(1) }, points: k.mask?.points } : next }
        }))
        useView.setState({ mode: shape === 'path' && !m?.points ? 'draw' : shape === 'none' ? 'move' : 'mask' })
      }} />
      {m && (
        <>
          {mode === 'draw' ? <p className="note">Press on the picture to place points. Press the first point, or double-click, to finish.</p> : (
            <div className="row-actions">
              <button type="button" aria-pressed={mode === 'mask'} onClick={() => useView.setState({ mode: mode === 'mask' ? 'move' : 'mask' })}>Move on the picture</button>
              {m.shape === 'path' && <button type="button" onClick={() => useView.setState({ mode: 'draw' })}>Draw again</button>}
              <Tick label="Outside" on={m.invert} onChange={(invert) => put('Invert mask', c, (k) => ({ ...k, mask: k.mask && { ...k.mask, invert } }))} />
            </div>
          )}
          {MASK.filter((s) => m.shape === 'rect' || s.name !== 'round').map((s) => <Field key={s.name} s={s} clip={c} read={(k) => (k.mask ?? m).props[s.name as 'x']} write={(k, a) => (k.mask ? { ...k, mask: { ...k.mask, props: { ...k.mask.props, [s.name]: a } } } : k)} />)}
        </>
      )}
    </Section>
  )
}

function ChangeSection({ clip: c }: { clip: Clip }) {
  const fps = useEditor((s) => s.project.fps), g = useGesture('Transition')
  const one = (side: 'enter' | 'exit', label: string) => {
    const t = c[side], write = (n?: Transition) => (k: Clip) => ({ ...k, [side]: n })
    return (
      <>
        <Choice label={label} value={t?.type ?? 'none'} options={[['none', 'None'] as const, ...TRANSITIONS.map((x) => [x, CHANGE_NAMES[x]] as const)]} onChange={(type) => put('Transition', c, write(type === 'none' ? undefined : { length: Math.round(fps * 0.8), angle: 0, ...t, type }))} />
        {t && <Slider s={{ name: 'length', label: 'Length', min: 0.05, max: 5, start: 0.8, step: 0.05, unit: 's' }} value={t.length / fps} onChange={(v) => g.to((p) => update(p, c.id, write({ ...t, length: Math.max(1, Math.min(c.length, Math.round(v * fps))) })))} onDone={g.done} />}
        {t && ['wipe', 'slide', 'push'].includes(t.type) && <Slider s={{ name: 'angle', label: 'Direction', min: 0, max: 360, start: 0, step: 15, unit: '°' }} value={t.angle} onChange={(angle) => g.to((p) => update(p, c.id, write({ ...t, angle })))} onDone={g.done} />}
      </>
    )
  }
  return <Section title={c.kind === 'audio' ? 'Crossfade' : 'Transitions'} open={!!(c.enter || c.exit)}>{one('enter', 'At the start')}{one('exit', 'At the end')}</Section>
}

function ColourPanel({ clip: c }: { clip: Clip }) {
  const luts = useEditor((s) => s.project.luts), g = c.grade ?? newGrade()
  const write = (label: string, change: (g: Grade) => Grade) => put(label, c, (k) => ({ ...k, grade: change(k.grade ?? newGrade()) }))
  const row = (s: Setting) => <Field key={s.name} s={s} clip={c} read={(k) => (k.grade ?? g).props[s.name] ?? still(s.start)} write={(k, a) => ({ ...k, grade: { ...(k.grade ?? newGrade()), props: { ...(k.grade ?? newGrade()).props, [s.name]: a } } })} />
  return (
    <>
      <Scopes />
      <Section title="Looks">
        <div className="looks">{LOOKS.map((l) => <button key={l.name} type="button" onClick={() => put(l.name, c, (k) => ({ ...k, grade: { ...l.grade, lut: k.grade?.lut } }))}>{l.name}</button>)}</div>
        <div className="row-actions">
          {c.grade && <Tick label="Show colour changes" on={g.on} onChange={(on) => write('Colour on or off', (x) => ({ ...x, on }))} />}
          {c.grade && <button type="button" onClick={() => put('Reset colour', c, (k) => ({ ...k, grade: undefined }))}>Reset</button>}
        </div>
      </Section>
      <Section title="Light">{GRADE.slice(0, 6).map(row)}</Section>
      <Section title="Colour">{GRADE.slice(6, 12).map(row)}</Section>
      <Section title="Wheels"><Wheels clip={c} grade={g} /></Section>
      <Section title="Curves"><Curves clip={c} grade={g} /></Section>
      <Section title="LUT" open={!!Object.keys(luts).length}>
        <div className="row-actions">
          <Choice label="Table" value={g.lut ?? ''} options={[['', 'None'], ...Object.values(luts).map((l) => [l.id, l.name] as const)]} onChange={(lut) => write('LUT', (x) => ({ ...x, lut: lut || undefined }))} />
          <button type="button" onClick={() => pickFiles('.cube', (f) => void bringIn(f))}>Open .cube</button>
        </div>
        {g.lut && row(GRADE[12])}
      </Section>
      <KeyGraph clip={c} />
    </>
  )
}

function EffectsPanel({ clip: c }: { clip: Clip }) {
  const change = (label: string, f: (list: Clip['effects']) => Clip['effects']) => edit(label, (p) => update(p, c.id, (k) => ({ ...k, effects: f(k.effects) })))
  if (!c.effects.length) return <p className="note">No effects yet. Choose one under Effects on the left, or drag it onto a clip.</p>
  return (
    <>
      {c.effects.map((e, i) => {
        const type = EFFECT[e.type]
        if (!type) return null
        return (
          <Section key={e.id} title={type.label} actions={
            <>
              <input type="checkbox" checked={e.on} aria-label={`${type.label} on`} onClick={(x) => { x.preventDefault(); x.stopPropagation(); change('Effect on or off', (l) => l.map((y) => (y.id === e.id ? { ...y, on: !y.on } : y))) }} readOnly />
              <button type="button" className="icon tiny" aria-label={`Move ${type.label} up`} disabled={!i} onClick={() => change('Move effect', (l) => l.with(i - 1, l[i]).with(i, l[i - 1]))}><ArrowUp /></button>
              <button type="button" className="icon tiny" aria-label={`Move ${type.label} down`} disabled={i === c.effects.length - 1} onClick={() => change('Move effect', (l) => l.with(i + 1, l[i]).with(i, l[i + 1]))}><ArrowDown /></button>
              <button type="button" className="icon tiny" aria-label={`Remove ${type.label}`} onClick={() => change('Remove effect', (l) => l.filter((y) => y.id !== e.id))}><Trash2 /></button>
            </>
          }>
            {e.type === 'chroma' && <button type="button" onClick={() => {
              say('Press on the colour to remove.')
              useView.setState({ mode: 'pick', without: e.id, picked: ([r, gr, b]) => {
                const max = Math.max(r, gr, b), d = max - Math.min(r, gr, b)
                if (!d) return say('That spot is grey. Press on the coloured screen.')
                set({ notice: undefined })
                const h = max === r ? ((gr - b) / d + 6) % 6 : max === gr ? (b - r) / d + 2 : (r - gr) / d + 4
                change('Pick screen colour', (l) => l.map((y) => (y.id === e.id ? { ...y, props: { ...y.props, hue: still(Math.round(h * 60)) } } : y)))
              } })
            }}><Pipette />Pick from the picture</button>}
            {type.settings.map((s) => <Field key={s.name} s={s} clip={c} read={(k) => k.effects.find((x) => x.id === e.id)?.props[s.name] ?? k.effects.find((x) => x.type === e.type)?.props[s.name] ?? still(s.start)} write={(k, a) => {
              const target = k.effects.find((x) => x.id === e.id) ?? k.effects.find((x) => x.type === e.type)
              return { ...k, effects: k.effects.map((x) => (x === target ? { ...x, props: { ...x.props, [s.name]: a } } : x)) }
            }} />)}
          </Section>
        )
      })}
      <KeyGraph clip={c} />
    </>
  )
}

const RAMPS: [string, [number, number][]][] = [['Slow in the middle', [[0, 1.6], [0.35, 0.35], [0.65, 0.35], [1, 1.6]]], ['Fast in the middle', [[0, 0.6], [0.4, 3], [0.6, 3], [1, 0.6]]], ['Speed up', [[0, 0.5], [1, 2.5]]], ['Slow down', [[0, 2.5], [1, 0.5]]]]
function SpeedPanel({ clip: c }: { clip: Clip }) {
  const g = useGesture('Speed'), partner = () => Object.values(get().project.clips).filter((x) => x.id === c.id || (c.link && x.link === c.link)).map((x) => x.id), ramp = !!c.speed.keys?.length
  const both = (label: string, change: (k: Clip) => Clip) => edit(label, (p) => changeAll(p, partner(), change)), steady = valueAt(c.speed, 0)
  if (!c.media) return null
  return (
    <>
      <Section title="Speed">
        {!ramp && steady > 0 && <Slider s={{ name: 'speed', label: 'Speed', min: 0.1, max: 8, start: 1, step: 0.05, unit: '×' }} value={steady} onChange={(v) => g.to((p) => setSpeed(p, c.id, v, get().rippling))} onDone={g.done} />}
        <div className="row-actions">{[0.25, 0.5, 1, 2, 4].map((v) => <button key={v} type="button" aria-pressed={!ramp && steady === v} onClick={() => edit('Speed', (p) => setSpeed(ramp ? changeAll(p, partner(), (k) => ({ ...k, speed: still(1) })) : p, c.id, v, get().rippling))}>{v}×</button>)}</div>
        <div className="row-actions">
          <Tick label="Backwards" on={c.reverse} onChange={(reverse) => both('Reverse', (k) => ({ ...k, reverse }))} />
          <Tick label="Keep the pitch" on={!c.loosePitch} onChange={(on) => both('Pitch', (k) => ({ ...k, loosePitch: !on }))} />
        </div>
      </Section>
      <Section title="Speed ramp" open={ramp}>
        <div className="looks">{RAMPS.map(([name, points]) => <button key={name} type="button" onClick={() => {
          // The ramp is scaled so the clip still plays the same part of the file in the same time.
          both(name, (k) => {
            const make = (m: number) => ({ v: 1, keys: points.map(([t, v]) => ({ t: Math.round(t * k.length), v: v * m, ease: 'both' as const })) })
            const probe = make(1)
            let sum = 0
            for (let i = 0; i < k.length; i++) sum += valueAt(probe, i + 0.5)
            const used = k.speed.keys?.length ? k.length : k.speed.v * k.length
            return { ...k, speed: make(used / sum) }
          })
        }}>{name}</button>)}</div>
        {ramp && <Field s={{ name: 'speed', label: 'Speed here', min: 0.05, max: 8, start: 1, step: 0.05, unit: '×' }} clip={c} read={(k) => k.speed} write={(k, a) => ({ ...k, speed: a })} />}
        {ramp && <button type="button" onClick={() => both('Remove ramp', (k) => ({ ...k, speed: still(1) }))}>Remove ramp</button>}
        <KeyGraph clip={c} only="Speed" />
      </Section>
      <Section title="Tools">
        {c.kind === 'video' && <div className="row-actions"><button type="button" onClick={() => void splitScenes(c)}>Split at scene changes</button><button type="button" onClick={() => void grabStill()}>Take a still</button></div>}
        {(c.kind === 'audio' || c.link) && <Silence clip={c} />}
        {c.kind === 'audio' && <button type="button" onClick={() => void markBeats(c)}>Mark the beats</button>}
      </Section>
    </>
  )
}
function Silence({ clip }: { clip: Clip }) {
  const [below, setBelow] = useState(-38)
  return (
    <>
      <Slider s={{ name: 'below', label: 'Quieter than', min: -60, max: -15, start: -38, step: 1, unit: 'dB' }} value={below} onChange={setBelow} onDone={() => undefined} />
      <button type="button" onClick={() => void removeSilence(clip, below)}>Remove silent parts</button>
    </>
  )
}

function SoundPanel({ clip: c }: { clip: Clip }) {
  const moving = new Set(['volume', 'pan', 'low', 'mid', 'high', 'lowCut', 'highCut', 'echo', 'room'])
  const row = (s: Setting) => <Field key={s.name} s={s} clip={c} still={!moving.has(s.name)} read={(k) => k.props[s.name] ?? still(s.start)} write={(k, a) => ({ ...k, props: { ...k.props, [s.name]: a } })} />
  const preset = (label: string, v: Record<string, number>) => <button type="button" onClick={() => put(label, c, (k) => ({ ...k, props: { ...k.props, ...startValues(SOUND.slice(4)), ...Object.fromEntries(Object.entries(v).map(([n, x]) => [n, still(x)])) } }))}>{label}</button>
  return (
    <>
      <Section title="Level">{SOUND.slice(0, 4).map(row)}</Section>
      <Section title="Quick fixes"><div className="looks">{preset('Clear voice', { lowCut: 90, mid: 2, high: 3, compress: 0.45, clean: 0.5 })}{preset('Radio', { lowCut: 380, highCut: 3400, mid: 6, compress: 0.8 })}{preset('Big room', { room: 0.5 })}{preset('Under water', { highCut: 2000, low: 6 })}{preset('Warm music', { low: 4, high: -2 })}{preset('None', {})}</div></Section>
      <Section title="Tone">{SOUND.slice(4, 9).map(row)}</Section>
      <Section title="Clean and space">{SOUND.slice(9).map(row)}</Section>
      <ChangeSection clip={c} />
      <KeyGraph clip={c} />
    </>
  )
}

const MOVE_NAMES: Record<(typeof TEXT_MOVES)[number], string> = { none: 'None', fade: 'Fade', rise: 'Rise', drop: 'Drop', slide: 'Slide', type: 'Typing', pop: 'Pop', words: 'Word by word', blur: 'Blur', spin: 'Spin' }
function TextPanel({ clip: c }: { clip: Clip }) {
  const t = c.text!, g = useGesture('Text'), fonts = useFonts(), change = (more: Partial<TextStyle>) => (k: Clip) => ({ ...k, text: k.text && { ...k.text, ...more } })
  const live = (more: Partial<TextStyle>) => g.to((p) => changeAll(p, alike(c), change(more))), set = (label: string, more: Partial<TextStyle>) => put(label, c, change(more))
  const row = (name: keyof TextStyle, label: string, min: number, max: number, start: number, step = 0.01) => <Slider s={{ name, label, min, max, start, step }} value={t[name] as number} onChange={(v) => live({ [name]: v })} onDone={g.done} />
  return (
    <>
      <textarea className="words" aria-label="Text" rows={3} value={t.text} onChange={(e) => g.to((p) => update(p, c.id, (k) => ({ ...k, name: e.target.value.split('\n')[0] || 'Title', text: { ...k.text!, text: e.target.value } })))} onBlur={g.done} />
      <Section title="Letters">
        <Choice label="Font" value={t.font} options={fonts.map((f) => [f, f.replace(' Variable', '')] as const)} onChange={(font) => set('Font', { font })} />
        <div className="row-actions">
          <button type="button" onClick={() => pickFiles('.ttf,.otf,.woff,.woff2', (f) => void bringIn(f))}>Add your font</button>
          <Tick label="Italic" on={t.italic} onChange={(italic) => set('Italic', { italic })} />
          <Choice label="Line up" value={t.align} options={[['left', 'Left'], ['center', 'Middle'], ['right', 'Right']]} onChange={(align) => set('Line up', { align })} />
        </div>
        {row('size', 'Size', 0.02, 0.5, 0.12)}
        {row('weight', 'Weight', 100, 900, 700, 10)}
        {row('tracking', 'Letter gap', -0.1, 0.6, 0, 0.005)}
        {row('leading', 'Line gap', 0.7, 2, 1.1)}
        {row('width', 'Widest line', 0.2, 1, 0.86)}
      </Section>
      <Section title="Colour and edge">
        <Colour label="Letters" value={t.colour} onChange={(colour) => live({ colour })} onDone={g.done} />
        {row('outline', 'Outline', 0, 2, 0)}
        {t.outline > 0 && <Colour label="Outline colour" value={t.outlineColour} onChange={(outlineColour) => live({ outlineColour })} onDone={g.done} />}
        {row('shadow', 'Shadow', 0, 1, 0.3)}
        <Tick label="Box behind" on={t.box} onChange={(box) => set('Box', { box })} />
        {t.box && <Colour label="Box colour" value={t.boxColour} onChange={(boxColour) => live({ boxColour })} onDone={g.done} />}
        {t.times && <Tick label="Light up the spoken word" on={!!t.highlight} onChange={(on) => set('Spoken word', { highlight: on ? '#f4c430' : undefined })} />}
        {t.highlight && <Colour label="Spoken word" value={t.highlight} onChange={(highlight) => live({ highlight })} onDone={g.done} />}
      </Section>
      <Section title="Movement">
        <Choice label="Comes in" value={t.animIn} options={TEXT_MOVES.map((m) => [m, MOVE_NAMES[m]] as const)} onChange={(animIn) => set('Text movement', { animIn })} />
        <Choice label="Goes out" value={t.animOut} options={TEXT_MOVES.map((m) => [m, MOVE_NAMES[m]] as const)} onChange={(animOut) => set('Text movement', { animOut })} />
        {row('animTime', 'Takes (seconds)', 0.1, 4, 0.6, 0.05)}
      </Section>
    </>
  )
}

const SIZES = [['1920x1080', 'Wide 16:9'], ['1080x1920', 'Tall 9:16'], ['1080x1080', 'Square 1:1'], ['1080x1350', 'Portrait 4:5'], ['1440x1080', 'Classic 4:3'], ['2560x1080', 'Cinema 21:9'], ['3840x2160', '4K 16:9']] as const
export function ProjectPanel() {
  const p = useEditor((s) => s.project), g = useGesture('Background'), size = `${p.width}x${p.height}`, known = SIZES.some(([s]) => s === size)
  const resize = (width: number, height: number) => width >= 16 && height >= 16 && edit('Picture size', (q) => ({ ...q, width: Math.min(4096, Math.round(width / 2) * 2), height: Math.min(4096, Math.round(height / 2) * 2) }))
  return (
    <>
      <Section title="Project">
        <Choice label="Shape" value={known ? size : 'own'} options={[...SIZES, ...(known ? [] : [['own', `${p.width}×${p.height}`] as const])]} onChange={(v) => v !== 'own' && resize(...(v.split('x').map(Number) as [number, number]))} />
        <div className="row-actions two">
          <label>Width <input key={`w${p.width}`} type="number" min={16} max={4096} step={2} defaultValue={p.width} onBlur={(e) => +e.target.value !== p.width && resize(+e.target.value, p.height)} /></label>
          <label>Height <input key={`h${p.height}`} type="number" min={16} max={4096} step={2} defaultValue={p.height} onBlur={(e) => +e.target.value !== p.height && resize(p.width, +e.target.value)} /></label>
        </div>
        <Choice label="Frames a second" value={String(p.fps)} options={[24, 25, 30, 50, 60].map((n) => [String(n), String(n)] as const)} onChange={(n) => edit('Frame rate', (q) => setFps(q, +n))} />
        <Colour label="Background" value={p.background} onChange={(background) => g.to((q) => ({ ...q, background }))} onDone={g.done} />
      </Section>
      <p className="note">Choose a clip to change its picture, colour, speed or sound.</p>
    </>
  )
}
