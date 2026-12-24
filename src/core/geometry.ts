import { valueAt } from './anim'
import type { Clip, Frames, Project } from './types'

/** Where a clip sits on the picture, in the project's pixels, measured from the middle. */
export interface Place { x: number; y: number; w: number; h: number; sx: number; sy: number; turn: number }

/** Size of a clip before its own scale: fitted inside the picture, or covering it. */
export function fitted(p: Project, c: Clip): { w: number; h: number } {
  const m = c.media ? p.media[c.media] : undefined
  if (!m?.width || c.fit === 'stretch') return { w: p.width, h: p.height }
  const k = c.fit === 'cover' ? Math.max(p.width / m.width, p.height / m.height) : Math.min(p.width / m.width, p.height / m.height)
  return { w: m.width * k, h: m.height * k }
}
export function placeOf(p: Project, c: Clip, at: Frames): Place {
  const v = (k: string, d = 0) => (c.props[k] ? valueAt(c.props[k], at) : d), { w, h } = fitted(p, c), s = v('scale', 1)
  return { x: v('x') * p.width, y: v('y') * p.height, w, h, sx: s * v('stretch', 1), sy: s, turn: (v('rotate') * Math.PI) / 180 }
}
/** From a point on the picture (0 to 1) to a point on the clip (0 to 1), and back. */
export function toClip(p: Project, g: Place, x: number, y: number): [number, number] {
  const dx = (x - 0.5) * p.width - g.x, dy = (y - 0.5) * p.height - g.y, c = Math.cos(-g.turn), s = Math.sin(-g.turn)
  return [(dx * c - dy * s) / g.sx / g.w + 0.5, (dx * s + dy * c) / g.sy / g.h + 0.5]
}
export function toPicture(p: Project, g: Place, x: number, y: number): [number, number] {
  const dx = (x - 0.5) * g.w * g.sx, dy = (y - 0.5) * g.h * g.sy, c = Math.cos(g.turn), s = Math.sin(g.turn)
  return [(dx * c - dy * s + g.x) / p.width + 0.5, (dx * s + dy * c + g.y) / p.height + 0.5]
}
