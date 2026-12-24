import { shift, still, valueAt } from './anim'
import type { Anim, Clip, ClipKind, Frames, Media, Project, Seconds, Track, Transition } from './types'

let count = 0
export const newId = (kind = 'x') => `${kind}-${Date.now().toString(36)}-${(count++).toString(36)}${Math.random().toString(36).slice(2, 6)}`

export const end = (c: Clip): Frames => c.start + c.length
export const clipsOn = (p: Project, track: string) => Object.values(p.clips).filter((c) => c.track === track).sort((a, b) => a.start - b.start)
export const duration = (p: Project): Frames => Object.values(p.clips).reduce((n, c) => Math.max(n, end(c)), 0)
export const trackOf = (p: Project, c: Clip) => p.tracks.find((t) => t.id === c.track)
export const fitsTrack = (kind: ClipKind, track: Track) => (kind === 'audio') === (track.kind === 'audio')

// ------------------------------------------------------------------ clip time and file time

/** How many frames of the file have gone by after `f` frames of the clip. Speed can change from frame to frame. */
export function played(speed: Anim, f: Frames): number {
  if (!speed.keys?.length) return speed.v * f
  if (f < 0) return f * valueAt(speed, 0)
  let sum = 0
  const whole = Math.floor(f)
  for (let i = 0; i < whole; i++) sum += valueAt(speed, i + 0.5)
  return sum + (f - whole) * valueAt(speed, whole + 0.5)
}

/** Seconds of the file a clip uses. */
export const span = (c: Clip, fps: number): Seconds => played(c.speed, c.length) / fps

/** The second of the file to show, `f` frames into the clip. */
export function sourceAt(c: Clip, f: Frames, fps: number): Seconds {
  const t = played(c.speed, f) / fps
  return c.reverse ? c.from + span(c, fps) - t : c.from + t
}

/** How many more frames could be uncovered at each end. */
export function room(c: Clip, media: Media | undefined, fps: number): { head: Frames; tail: Frames } {
  if (!media || media.kind === 'image') return { head: Infinity, tail: Infinity }
  const before = Math.max(0, c.from) * fps, after = Math.max(0, media.duration - c.from - span(c, fps)) * fps
  const first = valueAt(c.speed, 0), last = valueAt(c.speed, c.length)
  // A frozen clip uses no more of the file however long it gets.
  const count = (left: number, speed: number) => (speed <= 0 ? Infinity : Math.floor(left / speed + 1e-6))
  return c.reverse ? { head: count(after, first), tail: count(before, last) } : { head: count(before, first), tail: count(after, last) }
}

// ------------------------------------------------------------------ changing one clip

const each = (record: Record<string, Anim>, by: Frames) => Object.fromEntries(Object.entries(record).map(([k, a]) => [k, shift(a, by)]))

/** Takes `n` frames off the front (or uncovers them, when negative) without moving the rest of the picture. */
export function cutHead(c: Clip, n: Frames, fps: number): Clip {
  if (!n) return c
  const used = played(c.speed, n) / fps
  return {
    ...c,
    start: c.start + n,
    length: c.length - n,
    from: c.reverse ? c.from : c.from + used,
    speed: shift(c.speed, -n),
    props: each(c.props, -n),
    effects: c.effects.map((e) => ({ ...e, props: each(e.props, -n) })),
    grade: c.grade && { ...c.grade, props: each(c.grade.props, -n) },
    mask: c.mask && { ...c.mask, props: each(c.mask.props, -n) as typeof c.mask.props },
    text: c.text?.times ? { ...c.text, times: c.text.times.map((t) => t - n) } : c.text,
  }
}

export function cutTail(c: Clip, length: Frames, fps: number): Clip {
  const lost = (played(c.speed, c.length) - played(c.speed, length)) / fps
  return { ...c, length, from: c.reverse ? c.from + lost : c.from }
}

const put = (p: Project, ...clips: Clip[]): Project => ({ ...p, clips: { ...p.clips, ...Object.fromEntries(clips.map((c) => [c.id, c])) } })
const drop = (p: Project, ids: Iterable<string>): Project => {
  const clips = { ...p.clips }
  for (const id of ids) delete clips[id]
  return { ...p, clips }
}

export const update = (p: Project, id: string, change: (c: Clip) => Clip): Project => (p.clips[id] ? put(p, change(p.clips[id])) : p)

export const locked = (p: Project, id: string) => !p.clips[id] || !!trackOf(p, p.clips[id])?.locked

/** The clips asked for and everything linked to them, leaving out locked tracks. */
export function withLinks(p: Project, ids: Iterable<string>): string[] {
  const chosen = new Set(ids), links = new Set([...chosen].map((id) => p.clips[id]?.link).filter(Boolean))
  return Object.values(p.clips).filter((c) => (chosen.has(c.id) || (c.link && links.has(c.link))) && !locked(p, c.id)).map((c) => c.id)
}

// ------------------------------------------------------------------ editing

/** Makes room on a track: whatever lies between `a` and `b` is cut away. */
export function clear(p: Project, track: string, a: Frames, b: Frames): Project {
  for (const c of clipsOn(p, track)) {
    if (end(c) <= a || c.start >= b) continue
    const left = c.start < a, right = end(c) > b
    p = drop(p, [c.id])
    if (left) p = put(p, { ...cutTail(c, a - c.start, p.fps), exit: undefined })
    if (right) p = put(p, { ...cutHead(c, b - c.start, p.fps), id: left ? newId('clip') : c.id, enter: undefined })
  }
  return p
}

/** Puts clips down, covering what was there. */
export function place(p: Project, clips: Clip[]): Project {
  const ids = new Set(clips.map((c) => c.id))
  p = drop(p, ids)
  // One at a time: linked clips can share a track, and must not end up on top of each other.
  for (const c of clips) p = put(clear(p, c.track, c.start, end(c)), c)
  return p
}

/** Opens a gap at `at` on every unlocked track, then puts the clips in it. */
export function insert(p: Project, clips: Clip[], at: Frames): Project {
  const size = Math.max(...clips.map(end)) - at
  p = split(p, at)
  return place(ripple(p, at, size), clips)
}

/**
 * Moves everything that starts at or after `at`, on all unlocked tracks by the same amount, so sound and picture stay together.
 * Moving left stops as soon as any track would run into a clip that stays.
 */
export function ripple(p: Project, at: Frames, by: Frames): Project {
  const free = p.tracks.filter((t) => !t.locked).map((t) => clipsOn(p, t.id)), moved = free.flat().filter((c) => c.start >= at)
  if (by < 0)
    for (const row of free) {
      const first = row.find((c) => c.start >= at)
      if (first) by = Math.max(by, Math.min(0, Math.max(0, ...row.filter((c) => c.start < at).map(end)) - first.start))
    }
  if (!by) return p
  return { ...put(p, ...moved.map((c) => ({ ...c, start: c.start + by }))), markers: p.markers.map((m) => (m.at >= at ? { ...m, at: m.at + by } : m)) }
}

export function split(p: Project, at: Frames, ids?: Iterable<string>): Project {
  const chosen = ids ? withLinks(p, ids) : Object.keys(p.clips).filter((id) => !locked(p, id))
  const links = new Map<string, string>()
  for (const id of chosen) {
    const c = p.clips[id], n = at - c.start
    if (n <= 0 || n >= c.length) continue
    if (c.link && !links.has(c.link)) links.set(c.link, newId('link'))
    p = put(p, { ...cutTail(c, n, p.fps), exit: undefined }, { ...cutHead(c, n, p.fps), id: newId('clip'), link: c.link && links.get(c.link), enter: undefined })
  }
  return p
}

export function remove(p: Project, ids: Iterable<string>, close = false): Project {
  const gone = withLinks(p, ids).map((id) => p.clips[id])
  p = drop(p, gone.map((c) => c.id))
  if (!close) return p
  // Close the gaps from the right, so earlier positions stay true.
  const gaps: [Frames, Frames][] = []
  for (const c of gone.sort((a, b) => a.start - b.start)) {
    const last = gaps.at(-1)
    if (last && c.start <= last[1]) last[1] = Math.max(last[1], end(c))
    else gaps.push([c.start, end(c)])
  }
  for (const [a, b] of gaps.reverse()) p = ripple(p, b, a - b)
  return p
}

/** Moves clips by frames and by tracks of the same kind. Stops at the start of the timeline and at the outer tracks. */
export function move(p: Project, ids: Iterable<string>, by: Frames, rows = 0): Project {
  const chosen = withLinks(p, ids).map((id) => p.clips[id])
  if (!chosen.length) return p
  by = Math.max(by, -Math.min(...chosen.map((c) => c.start)))
  const direct = new Set(ids), lanes = { video: p.tracks.filter((t) => t.kind === 'video'), audio: p.tracks.filter((t) => t.kind === 'audio') }
  const lane = (c: Clip) => lanes[c.kind === 'audio' ? 'audio' : 'video']
  // Linked partners stay on their own track: only the clips being dragged change rows.
  const riders = chosen.filter((c) => direct.has(c.id))
  for (const c of riders) {
    const at = lane(c).findIndex((t) => t.id === c.track)
    rows = Math.min(lane(c).length - 1 - at, Math.max(-at, rows))
  }
  if (riders.some((c) => lane(c)[lane(c).findIndex((t) => t.id === c.track) + rows].locked)) rows = 0
  return place(p, chosen.map((c) => ({ ...c, start: c.start + by, track: direct.has(c.id) ? lane(c)[lane(c).findIndex((t) => t.id === c.track) + rows].id : c.track })))
}

/**
 * Drags one edge of a clip, and of everything linked to it.
 * Normally the neighbour is covered; with `close`, everything after moves along instead.
 */
export function trim(p: Project, id: string, side: 'head' | 'tail', by: Frames, close = false): Project {
  const chosen = withLinks(p, [id]).map((i) => p.clips[i])
  if (!chosen.length) return p
  for (const c of chosen) {
    const { head, tail } = room(c, c.media ? p.media[c.media] : undefined, p.fps)
    if (side === 'head') by = Math.min(c.length - 1, Math.max(by, -head, close ? -Infinity : -c.start))
    else by = Math.max(1 - c.length, Math.min(by, tail))
  }
  if (!by) return p
  if (!close) return place(p, chosen.map((c) => (side === 'head' ? cutHead(c, by, p.fps) : cutTail(c, c.length + by, p.fps))))
  // The clip keeps its place; what follows slides by the change in length.
  const next = chosen.map((c) => (side === 'head' ? { ...cutHead(c, by, p.fps), start: c.start } : cutTail(c, c.length + by, p.fps)))
  return resize(p, next, end(p.clips[id]), side === 'head' ? -by : by)
}

/** Puts back clips whose length changed and slides what comes after `at`. */
function resize(p: Project, next: Clip[], at: Frames, change: Frames): Project {
  // Shrink before closing up, but make room before growing.
  return change < 0 ? ripple(put(p, ...next), at, change) : place(ripple(drop(p, next.map((c) => c.id)), at, change), next)
}

/** Moves the cut between two touching clips without changing anything else. */
export function roll(p: Project, left: string, by: Frames): Project {
  const a = p.clips[left], b = a && clipsOn(p, a.track).find((c) => c.start === end(a))
  if (!a || !b || locked(p, left)) return p
  const ra = room(a, a.media ? p.media[a.media] : undefined, p.fps), rb = room(b, b.media ? p.media[b.media] : undefined, p.fps)
  by = Math.max(1 - a.length, -rb.head, Math.min(by, b.length - 1, ra.tail))
  return by ? put(p, cutTail(a, a.length + by, p.fps), cutHead(b, by, p.fps)) : p
}

/** Changes which part of the file shows, while the clip stays where it is. */
export function slip(p: Project, id: string, by: Seconds): Project {
  const chosen = withLinks(p, [id]).map((i) => p.clips[i]).filter((c) => c.media && p.media[c.media].kind !== 'image')
  for (const c of chosen) by = Math.max(-c.from, Math.min(by, p.media[c.media!].duration - c.from - span(c, p.fps)))
  return by ? put(p, ...chosen.map((c) => ({ ...c, from: c.from + by }))) : p
}

/** Moves a clip between its neighbours: one gets longer, the other shorter. */
export function slide(p: Project, id: string, by: Frames): Project {
  const c = p.clips[id]
  if (!c || locked(p, id)) return p
  const row = clipsOn(p, c.track), before = row.find((o) => end(o) === c.start), after = row.find((o) => o.start === end(c))
  if (!before || !after) return p
  const rb = room(before, before.media ? p.media[before.media] : undefined, p.fps), ra = room(after, after.media ? p.media[after.media] : undefined, p.fps)
  by = Math.max(1 - before.length, -ra.head, Math.min(by, rb.tail, after.length - 1))
  return by ? put(p, cutTail(before, before.length + by, p.fps), { ...c, start: c.start + by }, cutHead(after, by, p.fps)) : p
}

/** Sets a steady speed. The clip gets shorter or longer so the same part of the file still plays. */
export function setSpeed(p: Project, id: string, speed: number, close = false): Project {
  speed = Math.min(16, Math.max(0.05, speed))
  const chosen = withLinks(p, [id]).map((i) => p.clips[i]).filter((c) => c.media)
  const before = p.clips[id] && end(p.clips[id])
  const next = chosen.map((c) => ({ ...c, speed: still(speed), length: Math.max(1, Math.round((span(c, p.fps) * p.fps) / speed)) }))
  if (!next.length) return p
  return close ? resize(p, next, before, next[0].length - chosen[0].length) : place(p, next)
}

/** Holds the frame under the playhead for a while, pushing the rest along. */
export function freeze(p: Project, id: string, at: Frames, length: Frames): Project {
  const c = p.clips[id]
  if (!c || c.kind !== 'video' || at <= c.start || at >= end(c) || locked(p, id)) return p
  const from = sourceAt(c, at - c.start, p.fps)
  p = ripple(split(p, at), at, length)
  return place(p, [{ ...cutHead(c, at - c.start, p.fps), id: newId('clip'), link: undefined, enter: undefined, exit: undefined, start: at, length, from, speed: still(0), reverse: false, name: `${c.name} (still)` }])
}

export function duplicate(p: Project, ids: Iterable<string>, at?: Frames): { project: Project; ids: string[] } {
  const chosen = withLinks(p, ids).map((id) => p.clips[id])
  if (!chosen.length) return { project: p, ids: [] }
  const first = Math.min(...chosen.map((c) => c.start)), to = at ?? Math.max(...chosen.map(end)), links = new Map<string, string>()
  const copies = chosen.map((c) => {
    if (c.link && !links.has(c.link)) links.set(c.link, newId('link'))
    return { ...c, id: newId('clip'), link: c.link && links.get(c.link), start: c.start - first + to }
  })
  return { project: place(p, copies), ids: copies.map((c) => c.id) }
}

// ------------------------------------------------------------------ what plays at a moment

export interface Layer {
  clip: Clip
  /** Frames into the clip. Runs past either end during a transition. */
  at: Frames
  /** `mix` runs from 0 (all `from`) to 1 (all this clip). */
  change?: { transition: Transition; from?: { clip: Clip; at: Frames }; mix: number; leaving: boolean }
}

/** The one thing a track shows at a moment, including both sides of a transition. */
export function layerAt(row: readonly Clip[], frame: Frames): Layer | undefined {
  for (let i = 0; i < row.length; i++) {
    const c = row[i], before = row[i - 1], joined = before && end(before) === c.start
    if (c.enter) {
      // Centred on the cut when two clips touch, otherwise it starts with the clip.
      const half = joined ? Math.floor(c.enter.length / 2) : 0, a = c.start - half
      if (frame >= a && frame < a + c.enter.length)
        return { clip: c, at: frame - c.start, change: { transition: c.enter, from: joined ? { clip: before, at: frame - before.start } : undefined, mix: (frame - a + 0.5) / c.enter.length, leaving: false } }
    }
    if (frame < c.start || frame >= end(c)) continue
    const after = row[i + 1], next = after && after.start === end(c)
    if (next && after.enter && frame >= after.start - Math.floor(after.enter.length / 2)) continue
    if (c.exit && !next && frame >= end(c) - c.exit.length) return { clip: c, at: frame - c.start, change: { transition: c.exit, mix: (end(c) - frame - 0.5) / c.exit.length, leaving: true } }
    return { clip: c, at: frame - c.start }
  }
}

/** Places worth stopping at while dragging, except the edges of the clips being dragged. */
export function snapPoints(p: Project, skip: ReadonlySet<string>, playhead: Frames): Frames[] {
  return [...new Set([0, playhead, ...p.markers.map((m) => m.at), ...Object.values(p.clips).filter((c) => !skip.has(c.id)).flatMap((c) => [c.start, end(c)])])].sort((a, b) => a - b)
}

/** The smallest nudge that puts one of `edges` on a snap point, or 0 when none is close enough. */
export function snap(edges: Frames[], points: readonly Frames[], reach: Frames): { by: Frames; at?: Frames } {
  let best: { by: Frames; at?: Frames } = { by: 0 }, least = reach + 1
  for (const e of edges) for (const at of points) if (Math.abs(at - e) < least) {
    least = Math.abs(at - e)
    best = { by: at - e, at }
  }
  return best
}

/** Changes the frame rate while keeping every cut at the same moment. */
export function setFps(p: Project, fps: number): Project {
  const k = fps / p.fps, at = (f: Frames) => Math.round(f * k)
  const anim = (a: Anim): Anim => (a.keys ? { v: a.v, keys: [...new Map(a.keys.map((key) => [at(key.t), { ...key, t: at(key.t) }])).values()] } : a)
  const all = (r: Record<string, Anim>) => Object.fromEntries(Object.entries(r).map(([n, a]) => [n, anim(a)]))
  const change = (t?: Transition) => t && { ...t, length: Math.max(1, at(t.length)) }
  const clips = Object.values(p.clips).map((c): Clip => ({
    ...c, start: at(c.start), length: Math.max(1, at(end(c)) - at(c.start)), speed: anim(c.speed), props: all(c.props), enter: change(c.enter), exit: change(c.exit),
    effects: c.effects.map((e) => ({ ...e, props: all(e.props) })), grade: c.grade && { ...c.grade, props: all(c.grade.props) }, mask: c.mask && { ...c.mask, props: all(c.mask.props) as typeof c.mask.props },
    text: c.text?.times ? { ...c.text, times: c.text.times.map(at) } : c.text,
  }))
  return { ...p, fps, clips: Object.fromEntries(clips.map((c) => [c.id, c])), markers: p.markers.map((m) => ({ ...m, at: at(m.at) })) }
}

/** Takes stretches out of a clip and whatever is linked to it, and closes the gaps. */
export function cutOut(p: Project, id: string, stretches: readonly (readonly [Frames, Frames])[]): Project {
  const { track } = p.clips[id]
  // From the last to the first, so earlier places stay where they are.
  for (const [a, b] of [...stretches].sort((x, y) => y[0] - x[0])) {
    for (const at of [a, b]) p = split(p, at, clipsOn(p, track).filter((c) => c.start < at && end(c) > at).map((c) => c.id))
    p = remove(p, clipsOn(p, track).filter((c) => c.start >= a && end(c) <= b).map((c) => c.id), true)
  }
  return p
}
