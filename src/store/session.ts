import { create } from 'zustand'
import { inspect, addFile, hasFile, thumbnails, opened } from '@/engine/media'
import { Player } from '@/engine/player'
import { peaks } from '@/engine/sound'
import { fontsChanged } from '@/engine/compositor'
import { fontsFor } from '@/engine/text'
import { duration } from '@/core/timeline'
import { readCube, readSubtitles } from '@/core/files'
import type { Media, Project, Seconds } from '@/core/types'
import { edit, emptyProject, get, say, set, useEditor } from './editor'
import { addCues } from './captions'
import * as disk from './disk'
import { useView } from '@/ui/view'

/** What the timeline draws inside clips. Made from the files, never saved with the project. */
export const useAssets = create<{ thumbs: Record<string, { at: Seconds; image: ImageBitmap }[]>; peaks: Record<string, Float32Array>; missing: string[]; importing: number; broken?: string }>(() => ({ thumbs: {}, peaks: {}, missing: [], importing: 0 }))

const closing = new AbortController()

// Small pictures and waveforms are made one file at a time, so a big import doesn't freeze the page.
let line = Promise.resolve()
function prepare(m: Media) {
  line = line.then(async () => {
    const stop = closing.signal
    const jobs: Promise<unknown>[] = []
    if (m.kind !== 'audio' && !useAssets.getState().thumbs[m.id]) {
      const count = m.kind === 'image' ? 1 : Math.min(120, Math.max(6, Math.ceil(m.duration / 1.5)))
      jobs.push(thumbnails(m, count, 72, (at, image) => useAssets.setState((s) => ({ thumbs: { ...s.thumbs, [m.id]: [...(s.thumbs[m.id] ?? []), { at, image }] } })), stop))
    }
    if (m.hasAudio && !useAssets.getState().peaks[m.id]) jobs.push((async () => {
      const kept = await disk.load<Float32Array>('peaks', m.id), p = kept ?? (await peaks(m.id, m.duration, stop))
      useAssets.setState((s) => ({ peaks: { ...s.peaks, [m.id]: p } }))
      if (!kept) await disk.save('peaks', m.id, p)
    })())
    await Promise.all(jobs)
  }).catch((e) => console.warn(`No preview for ${m.name}`, e))
}
export const levelsOf = async (id: string) => {
  await line
  return useAssets.getState().peaks[id]
}

/** Brings in files of any kind the editor knows. Returns the ids of new media. */
export async function bringIn(files: Iterable<File>): Promise<string[]> {
  const ids: string[] = []
  for (const file of files) {
    const name = file.name.toLowerCase()
    useAssets.setState((s) => ({ importing: s.importing + 1 }))
    try {
      if (/\.(srt|vtt)$/.test(name)) addCues(readSubtitles(await file.text()))
      else if (name.endsWith('.cube')) {
        const lut = readCube(await file.text(), file.name)
        edit('Add LUT', (p) => ({ ...p, luts: { ...p.luts, [lut.id]: lut } }))
        say(`${lut.name} is ready under Colour.`)
      } else if (/\.(ttf|otf|woff2?)$/.test(name)) await addFont(file.name.replace(/\.\w+$/, ''), file, true)
      else if (name.endsWith('.kaichi')) await openProject(await disk.unpack(file))
      else {
        const m = await inspect(file)
        edit('Import', (p) => ({ ...p, media: { ...p.media, [m.id]: m } }))
        ids.push(m.id)
        prepare(m)
        void disk.save('files', m.id, file).catch(() => say(`${m.name} is too big to keep in this browser. It works until you close the tab.`, 'problem'))
      }
    } catch (e) {
      say(e instanceof Error ? e.message : `${file.name} could not be opened.`, 'problem')
    }
    useAssets.setState((s) => ({ importing: s.importing - 1 }))
  }
  return ids
}

/** Gives a missing file back to the project. */
export async function relink(id: string, file: File) {
  const m = get().project.media[id]
  await addFile(id, file, m.kind)
  await disk.save('files', id, file)
  useAssets.setState((s) => ({ missing: s.missing.filter((x) => x !== id) }))
  prepare(m)
  void player?.draw()
}

// ------------------------------------------------------------------ fonts

export const FONTS = ['Archivo Variable', 'Anton', 'Bebas Neue', 'Space Grotesk Variable', 'Playfair Display Variable', 'Caveat Variable', 'Hind Siliguri']
export const useFonts = create<string[]>(() => FONTS)
async function addFont(name: string, file: Blob, keep: boolean) {
  document.fonts.add(await new FontFace(name, await file.arrayBuffer()).load())
  useFonts.setState((s) => [...new Set([...s, name])], true)
  redrawText()
  if (!keep) return
  await disk.save('fonts', name, file)
  say(`${name} is ready to use in titles.`)
}
function redrawText() {
  fontsChanged()
  void player?.draw()
}
document.fonts.addEventListener('loadingdone', redrawText)

// ------------------------------------------------------------------ the player

export let player: Player | undefined
/** The project as the preview draws it: an effect steps aside while its colour is picked, so the true colour is what gets picked. */
function shownProject(): Project {
  const { project } = get(), { without } = useView.getState()
  if (!without) return project
  return { ...project, clips: Object.fromEntries(Object.entries(project.clips).map(([id, c]) => [id, c.effects.some((e) => e.id === without) ? { ...c, effects: c.effects.filter((e) => e.id !== without) } : c])) }
}
useView.subscribe((s, before) => {
  if (s.without !== before.without) void player?.draw()
})
export function attach(canvas: HTMLCanvasElement) {
  try {
    player = new Player(canvas, shownProject, (s) => set(s))
  } catch (e) {
    return void useAssets.setState({ broken: e instanceof Error ? e.message : 'The preview could not start.' })
  }
  if (get().frame) player.seek(get().frame)
  if (import.meta.env.DEV) Object.assign(window, { kaichi: { player, get, set, assets: useAssets } })
  void player.draw()
  return () => {
    player?.stop()
    player = undefined
  }
}
export const seek = (f: number) => (player ? player.seek(f) : set({ frame: Math.max(0, Math.round(f)) }))

let soundOf = ''
/** Only what can be heard, so moving a title doesn't restart the sound. */
const soundKey = (p: Project) => JSON.stringify([p.fps, p.tracks.filter((t) => t.kind === 'audio'), Object.values(p.clips).filter((c) => c.kind === 'audio')])
let timer = 0, soundTimer = 0
useEditor.subscribe((s, before) => {
  if (player) {
    player.range = { from: s.inPoint, to: s.outPoint }
    player.looping = s.looping
  }
  if (s.project === before.project) return
  if (s.ready && s.project.id === before.project.id && !Object.keys(before.project.clips).length && Object.keys(s.project.clips).length) queueMicrotask(fitTimeline)
  void fontsFor(s.project)
  if (!player?.playing) void player?.draw()
  clearTimeout(soundTimer)
  soundTimer = window.setTimeout(() => {
    const key = soundKey(s.project)
    if (key !== soundOf && player?.playing) player.refresh(true)
    soundOf = key
  }, 150)
  if (!s.ready || s.project.id !== before.project.id) return
  set({ saving: 'saving' })
  clearTimeout(timer)
  timer = window.setTimeout(keep, 700)
})
const keep = async () => {
  try {
    const { project } = get()
    await disk.save('projects', project.id, { project, at: Date.now(), cover: await cover() } satisfies disk.Saved)
    localStorage.setItem('kaichi-last', project.id)
    if (get().project === project) set({ saving: 'saved' })
  } catch {
    set({ saving: 'failed' })
  }
}
addEventListener('pagehide', () => get().saving === 'saving' && void keep())

async function cover(): Promise<Blob | undefined> {
  const { project: p } = get(), w = 240, h = Math.max(1, Math.round((p.height / p.width) * w)), data = player?.read(w, h)
  if (!data) return
  const c = new OffscreenCanvas(w, h)
  c.getContext('2d')!.putImageData(new ImageData(data, w, h), 0, 0)
  return c.convertToBlob({ type: 'image/webp', quality: 0.7 })
}

// ------------------------------------------------------------------ projects

export async function openProject(project: Project) {
  player?.pause()
  // The last edits of the project being left are saved before the next one opens.
  if (get().saving === 'saving') {
    clearTimeout(timer)
    await keep()
  }
  const missing: string[] = []
  for (const m of Object.values(project.media)) {
    if (!hasFile(m.id)) {
      const file = await disk.load<Blob>('files', m.id).catch(() => undefined)
      if (file) await addFile(m.id, file, m.kind).catch(() => missing.push(m.id))
      else missing.push(m.id)
    }
    if (!missing.includes(m.id)) prepare(m)
  }
  useAssets.setState({ missing })
  set({ project, past: [], future: [], selected: [], frame: 0, inPoint: undefined, outPoint: undefined, ready: true, saving: 'saved' })
  localStorage.setItem('kaichi-last', project.id)
  void fontsFor(project)
  fitTimeline()
  // Opening counts as saving, so a sample or an opened file is in the list of projects straight away.
  if (Object.keys(project.clips).length) void Promise.resolve(player?.draw()).then(keep)
  else void player?.draw()
  if (missing.length) say(`${missing.length === 1 ? 'A file is' : `${missing.length} files are`} missing. Find ${missing.length === 1 ? 'it' : 'them'} again in the media list.`, 'problem')
}
export const newProject = () => openProject(emptyProject())

/** Shows the whole project on the timeline. */
export function fitTimeline() {
  const { project } = get(), width = document.querySelector('.lanes')?.clientWidth ?? 900
  set({ zoom: Math.min(16, Math.max(0.05, (width - 152 - 40) / Math.max(duration(project), project.fps * 10))) })
}

export async function start() {
  for (const name of await disk.names('fonts').catch(() => [])) {
    const f = await disk.load<Blob>('fonts', name)
    if (f) await addFont(name, f, false).catch(() => undefined)
  }
  const id = localStorage.getItem('kaichi-last'), last = id ? await disk.load<disk.Saved>('projects', id).catch(() => undefined) : undefined
  if (last) await openProject(last.project)
  else set({ ready: true })
  void navigator.storage?.persist?.()
  return !!last
}
export const fileOf = async (id: string) => (await opened(id)).file

export function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}
