import { valueAt } from '@/core/anim'
import { EFFECT, GRADE as GRADE_SETTINGS } from '@/core/catalog'
import { clipsOn, layerAt } from '@/core/timeline'
import { BLENDS, TRANSITIONS, type Anim, type Clip, type Curve, type Frames, type Grade, type Project } from '@/core/types'
import { curveTable } from '@/core/curve'
import { GL, type Target, type Value } from './gl'
import * as S from './shaders'
import { drawText, textKey } from './text'

/** One picture from a file, ready to become a texture. */
export interface Picture {
  /** Changes when the picture does. */
  stamp: number
  width: number
  height: number
  /** Quarter turns, clockwise, still to be applied. */
  quarter: number
  /** RGBA, or with `yuv`, a brightness plane followed by colour at half size. */
  pixels?: Uint8Array
  yuv?: { paired: boolean; hd: boolean; full: boolean }
  image?: TexImageSource
}

export interface Need {
  clip: Clip
  at: Frames
}

const degrees = Math.PI / 180

/** Which clips a moment needs, with their place in time. Bottom layer first. */
export function layersAt(p: Project, frame: Frames) {
  const video = p.tracks.filter((t) => t.kind === 'video'), solo = video.some((t) => t.solo)
  return video.filter((t) => !t.hidden && (!solo || t.solo)).reverse().flatMap((t) => layerAt(clipsOn(p, t.id).filter((c) => !c.off), frame) ?? [])
}
export const needs = (p: Project, frame: Frames): Need[] => layersAt(p, frame).flatMap((l) => [{ clip: l.clip, at: l.at }, ...(l.change?.from ? [l.change.from] : [])])

export class Compositor {
  private gl: GL
  private sources = new Map<string, { tex: WebGLTexture; stamp: number | string; w: number; h: number; mips: boolean; used: number }>()
  private curves = new WeakMap<Grade['curves'], WebGLTexture>()
  private luts = new Map<string, WebGLTexture>()
  private pen?: OffscreenCanvasRenderingContext2D
  private turn = 0
  private last?: Target
  private planes: { tex: WebGLTexture; key: string }[] = []
  private fbo?: WebGLFramebuffer

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    this.gl = new GL(canvas)
  }
  get lost() {
    return this.gl.gl.isContextLost()
  }
  /** Builds every shader before it is needed, so the first use of an effect doesn't stutter. */
  *warm() {
    const t = this.gl.borrow(4, 4)
    for (const code of S.allShaders()) yield this.gl.draw(code, t, {})
    this.gl.giveBack(t)
  }

  /** Draws one moment. `pictures` holds what the files show, by clip id. */
  render(p: Project, frame: Frames, pictures: ReadonlyMap<string, Picture>) {
    const { canvas } = this.gl, w = canvas.width, h = canvas.height
    this.turn++
    let base = this.gl.borrow(w, h)
    this.gl.draw(S.FLAT, base, { colour: rgba(p.background) })
    const paint = (clip: Clip, at: Frames, under: Target) => this.layer(p, clip, at, frame, pictures, under)
    for (const l of layersAt(p, frame)) {
      let layer = paint(l.clip, l.at, base)
      if (!layer) continue
      const c = l.change
      if (c) {
        const other = c.from && paint(c.from.clip, c.from.at, base), empty = other ?? this.gl.borrow(w, h), out = this.gl.borrow(w, h)
        if (!other) this.gl.empty(empty)
        const [from, to, mix] = c.leaving ? [layer, empty, 1 - c.mix] : [empty, layer, c.mix]
        this.gl.draw(S.TRANSITION, out, { res: [w, h], from, to, p: mix, kind: TRANSITIONS.indexOf(c.transition.type), angle: c.transition.angle * degrees, time: frame / p.fps })
        this.gl.giveBack(layer, empty)
        layer = out
      }
      const next = this.gl.borrow(w, h)
      // Opacity is already in the layers, so both sides of a transition keep their own.
      this.gl.draw(S.BLEND, next, { res: [w, h], under: base, over: layer, mode: BLENDS.indexOf(l.clip.blend), opacity: 1 })
      this.gl.giveBack(base, layer)
      base = next
    }
    this.gl.draw(S.SHOW, null, { a: base })
    if (this.last) this.gl.giveBack(this.last)
    this.last = base
    for (const [id, s] of this.sources) if (this.turn - s.used > 90) {
      this.gl.gl.deleteTexture(s.tex)
      this.sources.delete(id)
    }
  }

  private layer(p: Project, c: Clip, at: Frames, frame: Frames, pictures: ReadonlyMap<string, Picture>, under: Target): Target | undefined {
    const { gl } = this, { width: w, height: h } = gl.canvas, num = (a: Anim | undefined, fallback = 0) => (a ? valueAt(a, at) : fallback)
    const opacity = num(c.props.opacity, 1)
    if (c.kind === 'adjust') {
      const shape = this.place(p, c, at, { tex: null, w, h, quarter: 0 }, true), copy = gl.borrow(w, h), out = gl.borrow(w, h)
      gl.draw(S.COPY, copy, { a: under })
      const changed = this.change(p, c, at, frame, copy)
      gl.draw(S.ADJUST, out, { under, over: changed, shape, opacity })
      gl.giveBack(shape, changed)
      return out
    }
    let source: { tex: WebGLTexture | null; w: number; h: number; quarter: number }
    if (c.kind === 'text') source = { ...this.text(c, at, p.fps, w, h), quarter: 0 }
    else if (c.kind === 'solid') source = { ...this.solid(c.colour ?? '#808080'), w, h, quarter: 0 }
    else {
      const picture = pictures.get(c.id)
      if (!picture) return
      source = { ...this.upload(c.id, picture), quarter: picture.quarter }
    }
    let layer = this.change(p, c, at, frame, this.place(p, c, at, source))
    if (opacity < 1) {
      const out = gl.borrow(w, h), none = gl.borrow(w, h)
      gl.empty(none)
      gl.draw(S.BLEND, out, { res: [w, h], under: none, over: layer, mode: 0, opacity: Math.max(0, opacity) })
      gl.giveBack(layer, none)
      layer = out
    }
    return layer
  }

  private place(_: Project, c: Clip, at: Frames, s: { tex: WebGLTexture | null; w: number; h: number; quarter: number }, alphaOnly = false): Target {
    const { gl } = this, { width: w, height: h } = gl.canvas, out = gl.borrow(w, h), v = (k: string, d = 0) => (c.props[k] ? valueAt(c.props[k], at) : d), m = c.mask, mv = (k: 'x' | 'y' | 'w' | 'h' | 'rotate' | 'round' | 'feather') => (m ? valueAt(m.props[k], at) : 0)
    const [sw, sh] = s.quarter % 2 ? [s.h, s.w] : [s.w, s.h], k = c.fit === 'cover' ? Math.max(w / sw, h / sh) : Math.min(w / sw, h / sh)
    const points = new Float32Array(64)
    m?.points?.slice(0, 32).forEach(([x, y], i) => points.set([x - 0.5, y - 0.5], i * 2))
    gl.draw(S.PLACE, out, {
      res: [w, h], source: { tex: s.tex }, fit: c.fit === 'stretch' ? [w, h] : [sw * k, sh * k], pos: [v('x'), v('y')], scale: [v('scale', 1) * v('stretch', 1), v('scale', 1)], turn: v('rotate') * degrees,
      crop: [v('left'), v('right'), v('top'), v('bottom')], corner: v('round'), flip: [c.flipX ? -1 : 1, c.flipY ? -1 : 1], quarter: s.quarter, alphaOnly: alphaOnly ? 1 : 0,
      mask: m ? { rect: 1, ellipse: 2, path: 3 }[m.shape] : 0, invert: m?.invert ? 1 : 0, box: [mv('x'), mv('y'), mv('w'), mv('h')], maskTurn: mv('rotate') * degrees, maskRound: mv('round'), feather: mv('feather'), points: points as unknown as number[], count: Math.min(32, m?.points?.length ?? 0),
    })
    return out
  }

  /** Colour first, then effects from top to bottom. */
  private change(p: Project, c: Clip, at: Frames, frame: Frames, layer: Target): Target {
    const { gl } = this, { w, h } = layer, run = (code: string, values: Record<string, Value>) => {
      const out = gl.borrow(w, h)
      gl.draw(code, out, { res: [w, h], a: layer, ...values })
      gl.giveBack(layer)
      layer = out
    }
    const g = c.grade
    if (g?.on) {
      const v = (k: string) => (g.props[k] ? valueAt(g.props[k], at) : 0), lut = g.lut ? p.luts[g.lut] : undefined
      const wheel = (k: string, reach: number) => {
        const x = v(k + 'X'), y = v(k + 'Y'), l = v(k + 'L')
        // Red at 0°, green at 120°, blue at 240°, as on a vectorscope wheel.
        return [0, 120, 240].map((a) => (Math.cos(a * degrees) * x + Math.sin(a * degrees) * y) * reach + l * reach)
      }
      run(S.GRADE, { ...Object.fromEntries(GRADE_SETTINGS.map((s) => [s.name, g.props[s.name] ? v(s.name) : s.start])), lift: wheel('lift', 0.35), gamma: wheel('gamma', 0.6), gain: wheel('gain', 0.6), curves: { tex: this.curve(g.curves) }, lut: { tex: this.lut(lut), three: true }, lutSize: lut?.size ?? 0 })
    }
    for (const e of c.effects) {
      const type = EFFECT[e.type]
      if (!e.on || !type) continue
      const values = Object.fromEntries(type.settings.map((s) => [s.name, e.props[s.name] ? valueAt(e.props[s.name], at) : s.start]))
      for (let pass = 0; pass < (type.passes ?? 1); pass++) run(S.effectShader(type), { ...values, pass, t: frame / p.fps })
    }
    return layer
  }

  private keep(id: string) {
    let s = this.sources.get(id)
    if (!s) this.sources.set(id, (s = { tex: this.gl.texture(), stamp: NaN, w: 0, h: 0, mips: false, used: 0 }))
    s.used = this.turn
    return s
  }
  private upload(id: string, p: Picture) {
    const s = this.keep(id), { gl } = this.gl
    if (s.stamp === p.stamp && s.w === p.width && s.h === p.height) return s
    gl.bindTexture(gl.TEXTURE_2D, s.tex)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    const same = s.w === p.width && s.h === p.height
    if (p.pixels && p.yuv) this.convert(s.tex, p, same)
    else if (p.pixels) {
      if (same) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, p.width, p.height, gl.RGBA, gl.UNSIGNED_BYTE, p.pixels)
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, p.width, p.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, p.pixels)
    } else if (p.image) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, p.image)
    // Shrinking a big picture needs smaller copies, or fine detail shimmers.
    gl.bindTexture(gl.TEXTURE_2D, s.tex)
    const mips = p.width > this.gl.canvas.width * 1.4 || p.height > this.gl.canvas.height * 1.4
    if (mips) gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
    return Object.assign(s, { stamp: p.stamp, w: p.width, h: p.height, mips })
  }
  /** Turns a video frame's own layout into RGB on the graphics card. */
  private convert(tex: WebGLTexture, p: Picture, same: boolean) {
    const { gl } = this.gl, { width: w, height: h } = p, cw = (w + 1) >> 1, ch = (h + 1) >> 1, { paired, hd, full } = p.yuv!
    if (!same) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    const plane = (i: number, pw: number, ph: number, from: number, two = false) => {
      const t = (this.planes[i] ??= { tex: this.gl.texture(), key: '' }), key = `${pw} ${ph} ${two}`, format = two ? gl.RG : gl.RED
      gl.bindTexture(gl.TEXTURE_2D, t.tex)
      if (t.key === key) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, pw, ph, format, gl.UNSIGNED_BYTE, p.pixels!, from)
      else gl.texImage2D(gl.TEXTURE_2D, 0, two ? gl.RG8 : gl.R8, pw, ph, 0, format, gl.UNSIGNED_BYTE, p.pixels!, from)
      t.key = key
      return { tex: t.tex }
    }
    const y = plane(0, w, h, 0), u = plane(1, cw, ch, w * h, paired), v = paired ? u : plane(2, cw, ch, w * h + cw * ch)
    const fbo = (this.fbo ??= gl.createFramebuffer())
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    // How much red and blue weigh in brightness, for HD and for older video.
    this.gl.draw(S.YUV, { tex, fbo, w, h }, { bright: y, u, v, paired: paired ? 1 : 0, weights: hd ? [0.2126, 0.0722] : [0.299, 0.114], full: full ? 1 : 0, shift: 0.25 / cw })
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }
  private text(c: Clip, at: Frames, fps: number, w: number, h: number) {
    const s = this.keep(c.id), key = `${textKey(c, at, fps, w, h)} ${fontsReady}`
    if (s.stamp === key) return s
    if (!this.pen || this.pen.canvas.width !== w || this.pen.canvas.height !== h) this.pen = new OffscreenCanvas(w, h).getContext('2d')!
    drawText(this.pen, c, at, fps)
    const { gl } = this.gl
    gl.bindTexture(gl.TEXTURE_2D, s.tex)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, this.pen.canvas)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    return Object.assign(s, { stamp: key, w, h })
  }
  private solid(colour: string) {
    const s = this.keep(`colour ${colour}`)
    if (s.w) return s
    const { gl } = this.gl, [r, g, b, a] = rgba(colour)
    gl.bindTexture(gl.TEXTURE_2D, s.tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([r * a * 255, g * a * 255, b * a * 255, a * 255].map(Math.round)))
    return Object.assign(s, { w: 1, h: 1 })
  }
  private curve(c: Record<'rgb' | 'r' | 'g' | 'b', Curve>): WebGLTexture {
    let tex = this.curves.get(c)
    if (tex) return tex
    const { gl } = this.gl, all = curveTable(c.rgb), rows = [c.r, c.g, c.b].map((x) => curveTable(x)), data = new Uint8Array(1024)
    for (let i = 0; i < 256; i++) data.set([...rows.map((row) => Math.round(all[Math.round(row[i] * 255)] * 255)), 255], i * 4)
    tex = this.gl.texture()
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
    this.curves.set(c, tex)
    return tex
  }
  private lut(l?: Project['luts'][string]): WebGLTexture {
    const id = l?.id ?? 'none', { gl } = this.gl
    let tex = this.luts.get(id)
    if (tex) return tex
    const size = l?.size ?? 1, data = new Uint8Array(size ** 3 * 4).fill(255)
    if (l) for (let i = 0; i < size ** 3; i++) for (let k = 0; k < 3; k++) data[i * 4 + k] = Math.round(Math.min(1, Math.max(0, l.data[i * 3 + k])) * 255)
    tex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_3D, tex)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_3D, k, v)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, size, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
    this.luts.set(id, tex)
    return tex
  }

  /** The last picture, made small, for the scopes and for stills. First row at the top. */
  read(w: number, h: number): Uint8ClampedArray<ArrayBuffer> | undefined {
    if (!this.last) return
    const { gl } = this.gl, small = this.gl.borrow(w, h), data = new Uint8ClampedArray(w * h * 4)
    this.gl.draw(S.COPY, small, { a: this.last })
    if (gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE) === gl.UNSIGNED_BYTE) gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data)
    else {
      const f = new Float32Array(w * h * 4)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, f)
      for (let i = 0; i < f.length; i++) data[i] = f[i] * 255
    }
    this.gl.giveBack(small)
    return data
  }
  stop() {
    this.gl.stop()
  }
}

let fontsReady = 0
/** Call when a font has loaded: titles drawn before it must be drawn again. */
export const fontsChanged = () => void fontsReady++

export function rgba(hex: string): [number, number, number, number] {
  const n = hex.replace('#', '').padEnd(8, 'f')
  return [0, 2, 4, 6].map((i) => parseInt(n.slice(i, i + 2), 16) / 255) as [number, number, number, number]
}

