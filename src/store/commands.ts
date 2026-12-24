import { beats, cuts, silences } from '@/core/find'
import { clipsOn, cutOut, duplicate, duration, end, freeze, insert, layerAt, newId, place, remove, ripple, split, trackOf, trim, update } from '@/core/timeline'
import type { Clip, Transition } from '@/core/types'
import { stillImage } from '@/engine/export'
import { thumbnails } from '@/engine/media'
import { edit, get, range, redo, say, select, set, undo, type Tool } from './editor'
import { bringIn, download, fitTimeline, levelsOf, player, seek } from './session'
import { useDialogs } from './dialogs'

let board: Clip[] = [], look: Clip | undefined

const chosen = () => get().selected.map((id) => get().project.clips[id]).filter(Boolean)
/** The clip people most likely mean: the chosen one, or the top picture under the playhead. */
export const subject = (): Clip | undefined => {
  const { project: p, frame } = get()
  return chosen().find((c) => c.kind !== 'audio') ?? chosen()[0] ?? p.tracks.filter((t) => t.kind === 'video' && !t.hidden).map((t) => layerAt(clipsOn(p, t.id), frame)?.clip).find(Boolean)
}
const points = () => {
  const { project: p } = get()
  return [...new Set([0, ...Object.values(p.clips).flatMap((c) => [c.start, end(c)]), ...p.markers.map((m) => m.at)])].sort((a, b) => a - b)
}
const copy = () => {
  if (!chosen().length) return
  board = chosen()
  say(`${board.length} clip${board.length === 1 ? '' : 's'} copied.`)
}
const put = (push: boolean) => {
  if (!board.length) return say('Nothing has been copied yet.')
  const { frame } = get(), first = Math.min(...board.map((c) => c.start)), links = new Map<string, string>()
  const clips = board.map((c) => {
    if (c.link && !links.has(c.link)) links.set(c.link, newId('link'))
    return { ...c, id: newId('clip'), link: c.link && links.get(c.link), start: c.start - first + frame }
  })
  edit('Paste', (p) => {
    const spare = (c: Clip) => p.tracks.find((t) => t.kind === (c.kind === 'audio' ? 'audio' : 'video') && !t.locked)?.id ?? c.track
    const ready = clips.filter((c) => !c.media || p.media[c.media]).map((c) => (trackOf(p, c) && !trackOf(p, c)!.locked ? c : { ...c, track: spare(c) }))
    return push ? insert(p, ready, frame) : place(p, ready)
  })
  set({ selected: clips.map((c) => c.id) })
  seek(Math.max(...clips.map(end)))
}
/** Q and W: cut away everything before or after the playhead in the clip under it, and close up. */
const topTail = (side: 'head' | 'tail') => {
  const c = subject(), { frame } = get()
  if (!c || frame <= c.start || frame >= end(c)) return say('Put the playhead over a clip first.')
  edit(side === 'head' ? 'Trim start' : 'Trim end', (p) => trim(p, c.id, side, side === 'head' ? frame - c.start : frame - end(c), true))
  if (side === 'head') seek(c.start)
}
export const transitionTo = (t: Transition, clips = chosen()) => {
  if (!clips.length) return say('Choose a clip first. The transition goes at its start.')
  edit('Add transition', (p) => clips.reduce((q, c) => update(q, c.id, (x) => ({ ...x, enter: { ...t, length: Math.min(t.length, x.length) } })), p))
}
const nudge = (by: number) => {
  const { selected } = get()
  if (selected.length) edit('Nudge', (p) => {
    const ids = new Set(selected), clips = selected.map((id) => p.clips[id]), room = Math.max(by, -Math.min(...clips.map((c) => c.start)))
    return ids.size ? place(p, clips.map((c) => ({ ...c, start: c.start + room }))) : p
  })
}
/** Cuts the stretch between the in and out points out of every track. */
const extract = (close: boolean) => {
  const { from, to } = range()
  if (get().inPoint === undefined && get().outPoint === undefined) return say('Mark a stretch first with I and O.')
  edit(close ? 'Extract' : 'Lift', (p) => {
    let q = split(split(p, from), to)
    const inside = Object.values(q.clips).filter((c) => c.start >= from && end(c) <= to && !trackOf(q, c)?.locked).map((c) => c.id)
    q = remove(q, inside)
    return close ? ripple(q, to, from - to) : q
  })
  set({ inPoint: undefined, outPoint: undefined })
  seek(from)
}

// ------------------------------------------------------------------ automatic tools

export async function removeSilence(c: Clip, below: number) {
  const audio = c.kind === 'audio' ? c : Object.values(get().project.clips).find((x) => x.link && x.link === c.link && x.kind === 'audio')
  const levels = audio?.media && (await levelsOf(audio.media))
  if (!audio || !levels) return say('This clip has no sound to listen to.', 'problem')
  if (audio.speed.keys?.length || audio.reverse || audio.speed.v !== 1) return say('Silence can only be found at normal speed.', 'problem')
  const { fps } = get().project, quiet = silences(levels, { below }).map(([a, b]) => [Math.ceil((a - audio.from) * fps) + audio.start, Math.floor((b - audio.from) * fps) + audio.start]).map(([a, b]) => [Math.max(a, audio.start), Math.min(b, end(audio))]).filter(([a, b]) => b - a > fps / 4)
  if (!quiet.length) return say('No silent parts were found.')
  const lost = quiet.reduce((n, [a, b]) => n + b - a, 0)
  edit('Remove silence', (p) => cutOut(p, audio.id, quiet.map(([a, b]) => [a, b])))
  say(`${quiet.length} silent part${quiet.length === 1 ? '' : 's'} removed, ${(lost / fps).toFixed(1)} seconds shorter.`)
}
export async function markBeats(c: Clip) {
  const levels = c.media && (await levelsOf(c.media)), { fps } = get().project
  const found = levels ? beats(levels).map((b) => c.start + Math.round((b - c.from) * fps)).filter((f) => f >= c.start && f < end(c)) : []
  if (!found.length) return say('No steady beat was found.')
  edit('Mark beats', (p) => ({ ...p, markers: [...p.markers, ...found.filter((f) => !p.markers.some((m) => m.at === f)).map((at) => ({ id: newId('mark'), at, name: 'Beat' }))].sort((a, b) => a.at - b.at) }))
  say(`${found.length} beats marked. Clips snap to them.`)
}
export async function splitScenes(c: Clip) {
  const p = get().project, m = c.media ? p.media[c.media] : undefined
  if (m?.kind !== 'video') return say('Choose a video clip first.')
  const count = Math.min(900, Math.ceil(m.duration * 8)), frames: { at: number; grey: Uint8Array }[] = [], pen = new OffscreenCanvas(32, 18).getContext('2d', { willReadFrequently: true })!
  say('Looking for cuts…')
  await thumbnails(m, count, 18, (at, image) => {
    pen.drawImage(image, 0, 0, 32, 18)
    image.close()
    const { data } = pen.getImageData(0, 0, 32, 18)
    frames.push({ at, grey: Uint8Array.from({ length: 576 }, (_, i) => data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11) })
  }, new AbortController().signal)
  // Each look is an eighth of a second or more apart; the cut lies half a step earlier.
  const step = m.duration / count, found = cuts(frames).map((at) => c.start + Math.round((at - step / 2 - c.from) * p.fps)).filter((f) => f > c.start && f < end(c))
  if (!found.length || c.speed.keys?.length || c.speed.v !== 1 || c.reverse) return say('No cuts were found.')
  edit('Split at scenes', (q) => found.reduce((r, f) => split(r, f, Object.values(r.clips).filter((x) => x.track === c.track && x.start < f && end(x) > f).map((x) => x.id)), q))
  say(`Split into ${found.length + 1} scenes.`)
}
export async function saveStill() {
  const { project, frame } = get()
  download(await stillImage(project, frame), `${project.name} ${frame}.png`)
}
/** Turns the frame on screen into a picture in the media list. */
export async function grabStill() {
  const { project, frame } = get()
  await bringIn([new File([await stillImage(project, frame)], `Frame ${frame}.png`, { type: 'image/png' })])
  say('The frame is in your media list.')
}

// ------------------------------------------------------------------ the list

export interface Command {
  id: string
  label: string
  group: 'Play' | 'Edit' | 'Tools' | 'Mark' | 'View' | 'Project'
  /** As pressed, e.g. "Mod+Shift+Z". Mod is Command on a Mac and Control elsewhere. */
  keys?: string[]
  run: () => unknown
}
const tool = (id: Tool, label: string, key: string): Command => ({ id, label, group: 'Tools', keys: [key], run: () => set({ tool: id }) })
const shuttle = (way: 1 | -1) => {
  const { playing, rate } = get()
  player?.play(playing && Math.sign(rate) === way ? Math.min(8, Math.abs(rate) * 2) * way : way)
}

export const COMMANDS: Command[] = [
  { id: 'play', label: 'Play or pause', group: 'Play', keys: ['Space'], run: () => (player?.playing ? player.pause() : player?.play()) },
  { id: 'back', label: 'Play backwards, faster each press', group: 'Play', keys: ['J'], run: () => shuttle(-1) },
  { id: 'stop', label: 'Stop', group: 'Play', keys: ['K'], run: () => player?.pause() },
  { id: 'forward', label: 'Play forwards, faster each press', group: 'Play', keys: ['L'], run: () => shuttle(1) },
  { id: 'prev', label: 'One frame back', group: 'Play', keys: ['ArrowLeft'], run: () => seek(get().frame - 1) },
  { id: 'next', label: 'One frame on', group: 'Play', keys: ['ArrowRight'], run: () => seek(get().frame + 1) },
  { id: 'prev-second', label: 'One second back', group: 'Play', keys: ['Shift+ArrowLeft'], run: () => seek(get().frame - get().project.fps) },
  { id: 'next-second', label: 'One second on', group: 'Play', keys: ['Shift+ArrowRight'], run: () => seek(get().frame + get().project.fps) },
  { id: 'prev-cut', label: 'Previous cut or marker', group: 'Play', keys: ['ArrowUp'], run: () => seek(points().findLast((f) => f < get().frame) ?? 0) },
  { id: 'next-cut', label: 'Next cut or marker', group: 'Play', keys: ['ArrowDown'], run: () => seek(points().find((f) => f > get().frame) ?? get().frame) },
  { id: 'start', label: 'Go to the start', group: 'Play', keys: ['Home'], run: () => seek(0) },
  { id: 'end', label: 'Go to the end', group: 'Play', keys: ['End'], run: () => seek(duration(get().project)) },
  { id: 'loop', label: 'Loop', group: 'Play', keys: ['Mod+L'], run: () => set({ looping: !get().looping }) },

  tool('select', 'Select and trim', 'V'), tool('blade', 'Cut', 'C'), tool('slip', 'Slip: change what shows', 'Y'), tool('slide', 'Slide between neighbours', 'U'), tool('roll', 'Roll the cut', 'N'),
  { id: 'snapping', label: 'Snapping', group: 'Tools', keys: ['S'], run: () => set({ snapping: !get().snapping }) },
  { id: 'rippling', label: 'Ripple: close gaps when editing', group: 'Tools', keys: ['R'], run: () => set({ rippling: !get().rippling }) },

  { id: 'undo', label: 'Undo', group: 'Edit', keys: ['Mod+Z'], run: undo },
  { id: 'redo', label: 'Redo', group: 'Edit', keys: ['Mod+Shift+Z', 'Mod+Y'], run: redo },
  { id: 'split', label: 'Split at the playhead', group: 'Edit', keys: ['Mod+B', 'B'], run: () => {
    const { frame, selected, project } = get(), under = selected.filter((id) => project.clips[id].start < frame && end(project.clips[id]) > frame)
    edit('Split', (p) => split(p, frame, under.length ? under : undefined))
  } },
  { id: 'trim-start', label: 'Trim start to the playhead', group: 'Edit', keys: ['Q'], run: () => topTail('head') },
  { id: 'trim-end', label: 'Trim end to the playhead', group: 'Edit', keys: ['W'], run: () => topTail('tail') },
  { id: 'delete', label: 'Delete', group: 'Edit', keys: ['Delete', 'Backspace'], run: () => edit('Delete', (p) => remove(p, get().selected, get().rippling)) },
  { id: 'ripple-delete', label: 'Delete and close the gap', group: 'Edit', keys: ['Shift+Delete', 'Shift+Backspace'], run: () => edit('Ripple delete', (p) => remove(p, get().selected, true)) },
  { id: 'cut', label: 'Cut to clipboard', group: 'Edit', keys: ['Mod+X'], run: () => { copy(); edit('Cut', (p) => remove(p, get().selected, get().rippling)) } },
  { id: 'copy', label: 'Copy', group: 'Edit', keys: ['Mod+C'], run: copy },
  { id: 'paste', label: 'Paste at the playhead', group: 'Edit', keys: ['Mod+V'], run: () => put(false) },
  { id: 'paste-insert', label: 'Paste and push the rest along', group: 'Edit', keys: ['Mod+Shift+V'], run: () => put(true) },
  { id: 'copy-look', label: 'Copy look', group: 'Edit', keys: ['Mod+Alt+C'], run: () => { look = subject(); if (look) say('Look copied: colour, effects, size and place.') } },
  { id: 'paste-look', label: 'Paste look', group: 'Edit', keys: ['Mod+Alt+V'], run: () => {
    const from = look
    if (!from) return say('Copy a look from a clip first.')
    edit('Paste look', (p) => chosen().filter((c) => (c.kind === 'audio') === (from.kind === 'audio')).reduce((q, c) => update(q, c.id, (x) => ({ ...x, props: { ...x.props, ...from.props }, effects: from.effects.map((e) => ({ ...e, id: newId('fx') })), grade: from.grade, mask: from.mask, blend: from.blend, fit: from.fit })), p))
  } },
  { id: 'duplicate', label: 'Duplicate', group: 'Edit', keys: ['Mod+D'], run: () => {
    let ids: string[] = []
    edit('Duplicate', (p) => { const d = duplicate(p, get().selected); ids = d.ids; return d.project })
    if (ids.length) set({ selected: ids })
  } },
  { id: 'all', label: 'Select everything', group: 'Edit', keys: ['Mod+A'], run: () => select(Object.keys(get().project.clips)) },
  { id: 'from-here', label: 'Select everything from here on', group: 'Edit', keys: ['A'], run: () => select(Object.values(get().project.clips).filter((c) => end(c) > get().frame).map((c) => c.id)) },
  { id: 'none', label: 'Select nothing', group: 'Edit', keys: ['Escape'], run: () => set({ selected: [], tool: 'select' }) },
  { id: 'link', label: 'Link or unlink', group: 'Edit', keys: ['Mod+G'], run: () => {
    const c = chosen(), linked = c.some((x) => x.link), id = newId('link')
    if (linked || c.length > 1) edit(linked ? 'Unlink' : 'Link', (p) => c.reduce((q, x) => update(q, x.id, (y) => ({ ...y, link: linked ? undefined : id })), p))
  } },
  { id: 'toggle', label: 'Turn clip on or off', group: 'Edit', keys: ['Shift+E'], run: () => edit('Turn on or off', (p) => chosen().reduce((q, c) => update(q, c.id, (x) => ({ ...x, off: !x.off })), p)) },
  { id: 'freeze', label: 'Freeze this frame for 2 seconds', group: 'Edit', keys: ['Shift+F'], run: () => { const c = subject(); if (c) edit('Freeze frame', (p) => freeze(p, c.id, get().frame, p.fps * 2)) } },
  { id: 'transition', label: 'Add a dissolve', group: 'Edit', keys: ['Mod+T'], run: () => transitionTo({ type: 'dissolve', length: Math.round(get().project.fps * 0.8), angle: 0 }) },
  { id: 'nudge-back', label: 'Move clip one frame back', group: 'Edit', keys: ['Alt+ArrowLeft'], run: () => nudge(-1) },
  { id: 'nudge-on', label: 'Move clip one frame on', group: 'Edit', keys: ['Alt+ArrowRight'], run: () => nudge(1) },
  { id: 'lift', label: 'Lift out the marked stretch', group: 'Edit', keys: [';'], run: () => extract(false) },
  { id: 'extract', label: 'Extract the marked stretch and close up', group: 'Edit', keys: ["'"], run: () => extract(true) },

  { id: 'in', label: 'Mark in', group: 'Mark', keys: ['I'], run: () => { const { frame, outPoint } = get(); set({ inPoint: frame, outPoint: outPoint !== undefined && outPoint <= frame ? undefined : outPoint }) } },
  { id: 'out', label: 'Mark out', group: 'Mark', keys: ['O'], run: () => { const { frame, inPoint } = get(); set({ outPoint: frame + 1, inPoint: inPoint !== undefined && inPoint > frame ? undefined : inPoint }) } },
  { id: 'clear', label: 'Clear in and out', group: 'Mark', keys: ['Alt+X'], run: () => set({ inPoint: undefined, outPoint: undefined }) },
  { id: 'mark-clip', label: 'Mark the chosen clips', group: 'Mark', keys: ['X'], run: () => { const c = chosen(); if (c.length) set({ inPoint: Math.min(...c.map((x) => x.start)), outPoint: Math.max(...c.map(end)) }) } },
  { id: 'marker', label: 'Add or remove a marker', group: 'Mark', keys: ['M'], run: () => {
    const { frame } = get()
    edit('Marker', (p) => ({ ...p, markers: p.markers.some((m) => m.at === frame) ? p.markers.filter((m) => m.at !== frame) : [...p.markers, { id: newId('mark'), at: frame, name: '' }].sort((a, b) => a.at - b.at) }))
  } },

  { id: 'zoom-in', label: 'Zoom in', group: 'View', keys: ['=', 'Mod+='], run: () => set({ zoom: Math.min(40, get().zoom * 1.4) }) },
  { id: 'zoom-out', label: 'Zoom out', group: 'View', keys: ['-', 'Mod+-'], run: () => set({ zoom: Math.max(0.05, get().zoom / 1.4) }) },
  { id: 'fit', label: 'Show the whole project', group: 'View', keys: ['Shift+Z'], run: fitTimeline },
  { id: 'full', label: 'Full screen', group: 'View', keys: ['F'], run: () => (document.fullscreenElement ? document.exitFullscreen() : document.querySelector('.stage')?.requestFullscreen()) },
  { id: 'shortcuts', label: 'Keyboard shortcuts', group: 'View', keys: ['?'], run: () => useDialogs.setState({ open: 'keys' }) },

  { id: 'export', label: 'Export', group: 'Project', keys: ['Mod+E'], run: () => useDialogs.setState({ open: 'export' }) },
  { id: 'projects', label: 'Projects', group: 'Project', keys: ['Mod+O'], run: () => useDialogs.setState({ open: 'projects' }) },
  { id: 'still', label: 'Save this frame as a picture', group: 'Project', keys: ['Shift+S'], run: saveStill },
]
export const COMMAND = Object.fromEntries(COMMANDS.map((c) => [c.id, c]))
export const run = (id: string) => COMMAND[id].run()

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
export const keyLabel = (k: string) => k.replace('Mod', mac ? '⌘' : 'Ctrl').replace('ArrowLeft', '←').replace('ArrowRight', '→').replace('ArrowUp', '↑').replace('ArrowDown', '↓').replaceAll('+', mac ? '' : ' ').replace(/^=$/, '+')
const byKey = new Map(COMMANDS.flatMap((c) => (c.keys ?? []).map((k) => [k.toLowerCase(), c] as const)))

export function pressed(e: KeyboardEvent): Command | undefined {
  const mod = mac ? e.metaKey : e.ctrlKey, name = e.code === 'Space' ? 'Space' : /^Key[A-Z]$/.test(e.code) && (e.altKey || !/^[a-z]$/i.test(e.key)) ? e.code.slice(3) : e.key === '+' ? '=' : e.key
  const plain = name === '?' // Shift is part of typing this one.
  return byKey.get(`${mod ? 'mod+' : ''}${e.altKey ? 'alt+' : ''}${e.shiftKey && !plain && name !== '=' ? 'shift+' : ''}${name.toLowerCase()}`)
}
