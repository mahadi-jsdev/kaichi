import { newClip, newText } from '@/core/catalog'
import type { Cue } from '@/core/files'
import { clipsOn, end, newId, place } from '@/core/timeline'
import type { Clip, Project } from '@/core/types'
import { edit, get, newTrack, say } from './editor'

export const captionTrack = (p: Project) => p.tracks.find((t) => t.captions)
export const captionsOf = (p: Project): Clip[] => {
  const t = captionTrack(p)
  return t ? clipsOn(p, t.id) : []
}
const withTrack = (p: Project): [Project, string] => {
  const t = captionTrack(p)
  if (t) return [p, t.id]
  const made = newTrack('video', 'Captions', { captions: true })
  return [{ ...p, tracks: [made, ...p.tracks] }, made.id]
}
const CAPTION = { size: 0.06, weight: 700, width: 0.8, shadow: 0.6 }

function clipFor(p: Project, track: string, c: Cue): Clip {
  const start = Math.round(c.from * p.fps), like = captionsOf(p)[0]
  // New captions look and sit like the ones already there.
  return newClip('text', {
    id: newId('clip'), track, start, length: Math.max(1, Math.round(c.to * p.fps) - start), name: c.text,
    ...(like ? { props: like.props } : {}), text: { ...newText(CAPTION), ...like?.text, text: c.text, times: c.words?.map((w) => Math.round(w * p.fps) - start) },
  })
}

/** Puts subtitles on the captions track. `replace` clears what was there first. */
export function addCues(cues: Cue[], replace = false) {
  if (!cues.length) return say('No captions were found in that file.', 'problem')
  edit('Add captions', (p) => {
    const [next, track] = withTrack(p), clips = cues.map((c) => clipFor(next, track, c)).map((c) => (captionsOf(p).length ? c : { ...c, props: { ...c.props, y: { v: 0.38 } } }))
    const kept = replace ? { ...next, clips: Object.fromEntries(Object.entries(next.clips).filter(([, c]) => c.track !== track)) } : next
    // Rounding can make neighbours touch by a frame.
    clips.sort((a, b) => a.start - b.start).forEach((c, i) => {
      const after = clips[i + 1]
      if (after && end(c) > after.start) c.length = Math.max(1, after.start - c.start)
    })
    return place(kept, clips)
  })
  say(`${cues.length} caption${cues.length === 1 ? '' : 's'} added.`)
}
export function addCaption(text = 'New caption') {
  const { frame, project } = get(), row = captionsOf(project), after = row.find((c) => c.start > frame), long = project.fps * 2
  if (row.some((c) => c.start <= frame && end(c) > frame)) return say('There is already a caption here. Move the playhead to a free spot.')
  const from = frame / project.fps
  addCuesQuietly([{ from, to: Math.min(frame + long, after?.start ?? Infinity) / project.fps, text }])
}
function addCuesQuietly(cues: Cue[]) {
  edit('Add caption', (p) => {
    const [next, track] = withTrack(p), first = !captionsOf(p).length
    return place(next, cues.map((c) => clipFor(next, track, c)).map((c) => (first ? { ...c, props: { ...c.props, y: { v: 0.38 } } } : c)))
  })
}
export const cuesOf = (p: Project): Cue[] => captionsOf(p).map((c) => ({ from: c.start / p.fps, to: end(c) / p.fps, text: c.text!.text }))

/** Gives every caption the look and place of this one. */
export const matchCaptions = (id: string) =>
  edit('Match captions', (p) => {
    const from = p.clips[id], { text: _, times: __, ...style } = from.text!
    void _
    void __
    return { ...p, clips: Object.fromEntries(Object.entries(p.clips).map(([k, c]) => [k, c.track === from.track && c.text ? { ...c, props: from.props, text: { ...c.text, ...style } } : c])) }
  })
