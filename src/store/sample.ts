import { newClip, newGrade, newText, startValues, TRANSFORM } from '@/core/catalog'
import type { Anim, Clip, Ease, Media, Project, TextStyle } from '@/core/types'
import { inspect } from '@/engine/media'
import * as disk from './disk'
import { emptyProject, newTrack } from './editor'
import { openProject } from './session'

const FILES = [['camera', 'Camera.mp4'], ['lamps', 'Lamps.mp4'], ['rickshaw', 'Rickshaw.mp4'], ['music', 'Music.m4a']] as const

const keys = (...points: [number, number, Ease?][]): Anim => ({ v: points[0][1], keys: points.map(([t, v, ease = 'both']) => ({ t, v, ease })) })
const still = (v: number): Anim => ({ v })
const at = (more: Record<string, Anim>) => ({ ...startValues(TRANSFORM), ...more })

/** Twenty seconds cut to music at 100 beats a minute: a beat is 18 frames and a bar is 72. */
function build(m: Record<string, Media>): Project {
  const tracks = [newTrack('video', 'Titles'), newTrack('video', 'Finish'), newTrack('video', 'Middle'), newTrack('video', 'Left'), newTrack('video', 'Video'), newTrack('audio', 'Music')]
  const [titles, finish, middle, left, video, music] = tracks.map((t) => t.id), BAR = 72, clips: Clip[] = []
  let n = 0
  const add = (kind: Clip['kind'], track: string, start: number, length: number, more: Partial<Clip>) => clips.push(newClip(kind, { id: `sample-${n++}`, track, start, length, fit: 'cover', ...more }))
  const title = (start: number, length: number, name: string, text: Partial<TextStyle>, more: Partial<Clip> = {}) => add('text', titles, start, length, { name, text: newText({ text: name, font: 'Archivo Variable', weight: 850, size: 0.17, tracking: -0.03, shadow: 0, animIn: 'rise', animOut: 'fade', animTime: 0.5, ...text }), ...more })

  add('solid', video, 0, BAR, { name: 'Cutting mat', colour: '#1d5246' })
  title(9, BAR - 9, 'Three things,\none tab', { size: 0.2, animIn: 'words', animTime: 1.1, colour: '#f4c430' })

  add('video', video, BAR, BAR * 2, { name: 'Camera', media: m.camera.id, from: 0.4, speed: keys([0, 0.6], [44, 0.7], [72, 3.2], [108, 1.1], [143, 0.7]), enter: { type: 'wipe', length: 22, angle: 20 }, props: at({ scale: keys([0, 1], [143, 1.08]) }) })
  title(BAR + 72, 62, 'One camera', { size: 0.13, animIn: 'slide' }, { props: at({ y: still(0.36), x: still(0.2) }) })

  add('video', video, BAR * 3, BAR * 2, { name: 'Lamps', media: m.lamps.id, from: 0.3, enter: { type: 'zoom', length: 20, angle: 0 }, props: at({ scale: keys([0, 1.7], [143, 1.55]), x: still(-0.27), y: still(0.2) }) })
  title(BAR * 3 + 18, 112, 'Ten lamps', { size: 0.13, animIn: 'pop', colour: '#ffd9a0' }, { props: at({ y: still(-0.35), x: still(0.2) }) })

  // This one stays to the end, and makes room on the right when the other two come back over it.
  add('video', video, BAR * 5, BAR * 2 + 96, { name: 'Rickshaw', media: m.rickshaw.id, from: 0.2, speed: still(0.75), enter: { type: 'spin', length: 20, angle: 0 }, props: at({ scale: keys([0, 1.15], [143, 1]), x: keys([158, 0], [180, 0.2]) }) })
  title(BAR * 5 + 18, 112, 'One rickshaw', { size: 0.15, font: 'Anton', weight: 400, tracking: 0.01, colour: '#f4c430', outline: 0.5, outlineColour: '#15211e', animIn: 'drop' }, { props: at({ y: still(0.33) }) })

  // The camera and the lamps slide back in, a beat apart, for all three side by side.
  const third = (track: string, start: number, media: Media, name: string, x: number, from: number, pan: number) => add('video', track, start, BAR * 7 + 96 - start, {
    name, media: media.id, from, props: at({ x: still(x), left: still(1 / 3 + pan), right: still(1 / 3 - pan), y: keys([0, 1], [14, 0, 'out']) }),
  })
  third(left, BAR * 7, m.camera, 'Camera', -1 / 3, 4.2, 0)
  third(middle, BAR * 7 + 18, m.lamps, 'Lamps', -0.09, 2.2, 0.09)
  title(BAR * 7 + 36, 60, 'Cut in a browser', { size: 0.15, box: true, boxColour: '#d62f26', animIn: 'words', animTime: 0.7 })
  const last = clips.at(-1)!
  last.exit = { type: 'dip-black', length: 14, angle: 0 }

  add('adjust', finish, 0, BAR * 7 + 96, {
    name: 'Film finish', grade: { ...newGrade(), props: { ...newGrade().props, contrast: still(0.06), vibrance: still(0.12) } },
    effects: [{ id: 'sample-corners', type: 'vignette', on: true, props: {} }, { id: 'sample-grain', type: 'grain', on: true, props: { amount: still(0.12) } }],
  })
  add('audio', music, 0, BAR * 7 + 96, { name: 'Music', media: m.music.id, props: { ...newClip('audio', { id: '', track: '', start: 0, length: 1 }).props, volume: still(0.8), fadeOut: still(1.2) } })
  return {
    ...emptyProject('Three things, one tab'), width: 1280, height: 720, tracks, media: Object.fromEntries(Object.values(m).map((x) => [x.id, x])), clips: Object.fromEntries(clips.map((c) => [c.id, c])),
    markers: [[BAR, 'Camera'], [BAR * 3, 'Lamps'], [BAR * 5, 'Rickshaw'], [BAR * 7, 'All three']].map(([f, name]) => ({ id: `sample-mark-${f}`, at: f as number, name: name as string })),
  }
}

/** Opens a fresh copy of the sample. The files keep the same ids, so they are stored once. */
export async function openSample() {
  const media = await Promise.all(FILES.map(async ([id, name]) => {
    const r = await fetch(`${import.meta.env.BASE_URL}sample/${id}.${name.split('.')[1]}`)
    if (!r.ok) throw new Error('The sample could not be downloaded.')
    const file = new File([await r.blob()], name, { type: name.endsWith('mp4') ? 'video/mp4' : 'audio/mp4' }), m = await inspect(file, `sample-${id}`)
    await disk.save('files', m.id, file).catch(() => undefined)
    return [id, m] as const
  }))
  await openProject(build(Object.fromEntries(media)))
}
