import type { Anim, Ease, Frames, Key } from './types'

const PRESETS = { in: [0.42, 0, 1, 1], out: [0, 0, 0.58, 1], both: [0.42, 0, 0.58, 1] } as const

/** Height of a CSS-style cubic curve at `x`. */
export function bezier([x1, y1, x2, y2]: readonly [number, number, number, number], x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const at = (a: number, b: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3
  // Halving never overshoots, and 24 steps are finer than a frame can show.
  let low = 0, high = 1, t = x
  for (let i = 0; i < 24; i++) {
    if (at(x1, x2, t) < x) low = t
    else high = t
    t = (low + high) / 2
  }
  return at(y1, y2, t)
}

export function easeAt(ease: Ease, t: number): number {
  if (ease === 'linear') return t
  if (ease === 'hold') return t >= 1 ? 1 : 0
  return bezier(typeof ease === 'string' ? PRESETS[ease] : ease, t)
}

export function valueAt(a: Anim, t: Frames): number {
  const keys = a.keys
  if (!keys?.length) return a.v
  if (t <= keys[0].t) return keys[0].v
  const last = keys[keys.length - 1]
  if (t >= last.t) return last.v
  let low = 0, high = keys.length - 1
  while (high - low > 1) {
    const mid = (low + high) >> 1
    if (keys[mid].t <= t) low = mid
    else high = mid
  }
  const p = keys[low], q = keys[high]
  return p.v + (q.v - p.v) * easeAt(p.ease, (t - p.t) / (q.t - p.t))
}

/** Sets the value at a moment: on an animated number that writes a key, otherwise it changes the whole clip. */
export function setAt(a: Anim, t: Frames, v: number): Anim {
  return a.keys?.length ? putKey(a, { t, v, ease: keyAt(a, t)?.ease ?? 'both' }) : { v }
}

export const keyAt = (a: Anim, t: Frames) => a.keys?.find((k) => k.t === t)

export function putKey(a: Anim, key: Key): Anim {
  const keys = [...(a.keys ?? []).filter((k) => k.t !== key.t), key].sort((x, y) => x.t - y.t)
  return { v: a.v, keys }
}

/** Taking out the last key leaves its value behind, so the picture doesn't jump. */
export function dropKey(a: Anim, t: Frames): Anim {
  const gone = keyAt(a, t), keys = (a.keys ?? []).filter((k) => k.t !== t)
  return keys.length ? { v: a.v, keys } : { v: gone?.v ?? a.v }
}

export const shift = (a: Anim, by: Frames): Anim => (a.keys && by ? { v: a.v, keys: a.keys.map((k) => ({ ...k, t: k.t + by })) } : a)

export const still = (v: number): Anim => ({ v })
