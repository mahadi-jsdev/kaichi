import { create } from 'zustand'
import { newClip, newText } from '@/core/catalog'
import { clipsOn, duration, end, newId, place, ripple, split, withLinks } from '@/core/timeline'
import type { Clip, Frames, Media, Project, TextStyle, Track } from '@/core/types'

export type Tool = 'select' | 'blade' | 'slip' | 'slide' | 'roll'
export type Panel = 'media' | 'text' | 'captions' | 'effects' | 'transitions'

export const newTrack = (kind: Track['kind'], name: string, more: Partial<Track> = {}): Track => ({ id: newId('track'), kind, name, muted: false, solo: false, locked: false, hidden: false, volume: 1, ...more })
export const emptyProject = (name = 'Untitled'): Project => ({
  version: 1, id: newId('project'), name, width: 1920, height: 1080, fps: 30, background: '#000000', media: {}, clips: {}, markers: [], luts: {},
  tracks: [newTrack('video', 'Titles'), newTrack('video', 'Video'), newTrack('audio', 'Sound'), newTrack('audio', 'Music')],
})

interface State {
  project: Project
  past: { project: Project; label: string }[]
  future: { project: Project; label: string }[]
  selected: string[]
  frame: Frames
  playing: boolean
  rate: number
  /** Pixels for one frame on the timeline. */
  zoom: number
  tool: Tool
  snapping: boolean
  /** Edits close gaps and push later clips along. */
  rippling: boolean
  panel: Panel
  inPoint?: Frames
  outPoint?: Frames
  looping: boolean
  notice?: { text: string; kind: 'info' | 'problem'; id: number }
  saving: 'saved' | 'saving' | 'failed'
  ready: boolean
}
export const useEditor = create<State>(() => ({
  project: emptyProject(), past: [], future: [], selected: [], frame: 0, playing: false, rate: 1, zoom: 4, tool: 'select', snapping: true, rippling: false, panel: 'media', looping: false, saving: 'saved', ready: false,
}))
const { getState: get, setState: set } = useEditor
export { get, set }

const HISTORY = 200
/** Drops chosen clips that no longer exist. */
const tidy = (project: Project, selected: string[]) => (selected.every((id) => project.clips[id]) ? selected : selected.filter((id) => project.clips[id]))

/** Changes the project as one step that can be undone. */
export function edit(label: string, change: (p: Project) => Project) {
  const { project, past, selected } = get(), next = change(project)
  if (next !== project) set({ project: next, past: [...past.slice(-HISTORY), { project, label }], future: [], selected: tidy(next, selected) })
}

/**
 * A drag, or a slider being moved: every step starts again from how things were, and the whole gesture is one undo.
 */
export function gesture(label: string) {
  const { project: base, past } = get()
  let changed = false
  return {
    base,
    to(change: (p: Project) => Project) {
      const next = change(base)
      changed = next !== base
      set({ project: next })
    },
    done() {
      if (changed) set({ past: [...past.slice(-HISTORY), { project: base, label }], future: [], selected: tidy(get().project, get().selected) })
    },
    cancel: () => set({ project: base }),
  }
}

export function undo() {
  const { past, future, project, selected } = get(), last = past.at(-1)
  if (last) set({ project: last.project, past: past.slice(0, -1), future: [{ project, label: last.label }, ...future], selected: tidy(last.project, selected) })
}
export function redo() {
  const { past, future, project, selected } = get(), next = future[0]
  if (next) set({ project: next.project, future: future.slice(1), past: [...past, { project, label: next.label }], selected: tidy(next.project, selected) })
}

let notices = 0
export const say = (text: string, kind: 'info' | 'problem' = 'info') => set({ notice: { text, kind, id: ++notices } })

export const select = (ids: string[], add = false) => {
  const { project, selected } = get(), all = withLinks(project, ids)
  // Clicking a chosen clip with Shift lets go of it.
  set({ selected: add ? (ids.every((id) => selected.includes(id)) ? selected.filter((id) => !all.includes(id)) : [...new Set([...selected, ...all])]) : all })
}

/** A track with nothing between two moments, starting from the bottom one. Makes a new track when all are taken. */
export function freeTrack(p: Project, kind: Track['kind'], from: Frames, to: Frames, above = false): [Project, string] {
  const rows = p.tracks.filter((t) => t.kind === kind && !t.locked && !t.captions), order = kind === 'video' ? rows.toReversed() : rows
  const free = (above && order.length > 1 ? order.slice(1) : order).find((t) => clipsOn(p, t.id).every((c) => end(c) <= from || c.start >= to))
  if (free) return [p, free.id]
  const t = newTrack(kind, `${kind === 'video' ? 'Video' : 'Sound'} ${rows.length + 1}`), at = p.tracks.findIndex((x) => x.kind === 'audio')
  return [{ ...p, tracks: kind === 'video' ? [t, ...p.tracks] : at < 0 ? [...p.tracks, t] : [...p.tracks, t] }, t.id]
}

/** The clips a file becomes: a video brings its sound along on its own track, linked to the picture. */
export function clipsFor(p: Project, m: Media, at: Frames, track?: string): [Project, Clip[]] {
  const length = m.kind === 'image' ? p.fps * 5 : Math.max(1, Math.floor(m.duration * p.fps + 1e-3)), chosen = p.tracks.find((t) => t.id === track && !t.locked), clips: Clip[] = []
  const lane = (kind: Track['kind']) => {
    if (chosen?.kind === kind) return chosen.id
    const [next, id] = freeTrack(p, kind, at, at + length)
    p = next
    return id
  }
  const link = m.kind === 'video' && m.hasAudio ? newId('link') : undefined, base = { start: at, length, media: m.id, name: m.name, link }
  if (m.kind !== 'audio') clips.push(newClip(m.kind, { ...base, id: newId('clip'), track: lane('video') }))
  if (m.hasAudio) clips.push(newClip('audio', { ...base, id: newId('clip'), track: lane('audio') }))
  return [p, clips]
}

/** The first video dropped into an empty project sets its size and frame rate, as people expect. */
export function matchFirst(p: Project, m: Media): Project {
  if (m.kind !== 'video' || Object.keys(p.clips).length) return p
  const fps = [24, 25, 30, 50, 60].reduce((a, b) => (Math.abs(b - m.fps) < Math.abs(a - m.fps) ? b : a)), k = Math.min(1, 1920 / Math.max(m.width, m.height)), even = (n: number) => Math.round((n * k) / 2) * 2
  return { ...p, fps, width: even(m.width), height: even(m.height) }
}

export function addToTimeline(ids: string[], at?: Frames, track?: string, pushing = false) {
  const made: string[] = []
  edit(ids.length > 1 ? 'Add clips' : 'Add clip', (p) => {
    let t = at
    for (const id of ids) {
      const m = p.media[id]
      if (!m) continue
      p = matchFirst(p, m)
      t ??= get().frame
      const [next, clips] = clipsFor(p, m, t, track)
      p = pushing ? place(ripple(split(next, t), t, clips[0].length), clips) : place(next, clips)
      made.push(...clips.map((c) => c.id))
      t += clips[0].length
    }
    return p
  })
  if (made.length) set({ selected: made })
  return made
}

export function addMade(kind: 'text' | 'solid' | 'adjust', more: Partial<Clip> = {}, text?: Partial<TextStyle>, at = get().frame, track?: string) {
  const id = newId('clip')
  edit(kind === 'text' ? 'Add title' : kind === 'solid' ? 'Add colour' : 'Add adjustment layer', (p) => {
    const length = more.length ?? p.fps * (kind === 'text' ? 4 : 5)
    let lane = track
    if (!lane || p.tracks.find((t) => t.id === lane)?.kind !== 'video') [p, lane] = freeTrack(p, 'video', at, at + length, kind !== 'solid')
    const name = kind === 'text' ? (text?.text ?? 'Title').split('\n')[0] : kind === 'solid' ? 'Colour' : 'Adjustment'
    return place(p, [newClip(kind, { id, track: lane, start: at, name, ...(kind === 'text' ? { text: newText(text) } : kind === 'solid' ? { colour: '#1d4f45' } : {}), ...more, length })])
  })
  set({ selected: [id] })
}

export const range = () => {
  const { inPoint, outPoint, project } = get()
  return { from: inPoint ?? 0, to: outPoint ?? duration(project) }
}
