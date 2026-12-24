import type { Clip, Project, TextStyle } from '@/core/types'

const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const split = (s: string) => [...letters.segment(s)].map((x) => x.segment)
const smooth = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3
const spring = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.exp(-6 * t) * Math.cos(t * 9))

interface Word { text: string; x: number; y: number; w: number; index: number; first: number }
interface Layout { words: Word[]; lines: { x: number; y: number; w: number }[]; size: number; letters: number }

const fontOf = (s: TextStyle, size: number) => `${s.italic ? 'italic ' : ''}${s.weight} ${size}px "${s.font}", "Hind Siliguri", system-ui, sans-serif`

/** Breaks the text into lines that fit, keeping whole words so Bangla and Arabic letters stay joined. */
export function layout(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, s: TextStyle, w: number, h: number): Layout {
  const size = s.size * h
  ctx.font = fontOf(s, size)
  ctx.letterSpacing = `${s.tracking * size}px`
  const space = ctx.measureText(' ').width, widest = s.width * w
  const rows: Omit<Word, 'x' | 'y'>[][] = []
  let index = 0, first = 0
  for (const line of s.text.split('\n')) {
    let row: Omit<Word, 'x' | 'y'>[] = [], used = 0
    rows.push(row)
    for (const text of line.split(' ').filter(Boolean)) {
      const width = ctx.measureText(text).width
      if (row.length && used + width > widest) {
        rows.push((row = []))
        used = 0
      }
      row.push({ text, w: width, index: index++, first })
      first += split(text).length + 1
      used += width + space
    }
  }
  const step = size * s.leading, top = h / 2 - ((rows.length - 1) * step) / 2, words: Word[] = [], lines: Layout['lines'] = []
  rows.forEach((row, i) => {
    const total = row.reduce((n, x) => n + x.w, 0) + space * Math.max(0, row.length - 1)
    let x = s.align === 'left' ? (w - widest) / 2 : s.align === 'right' ? (w + widest) / 2 - total : (w - total) / 2
    lines.push({ x, y: top + i * step, w: total })
    for (const word of row) {
      words.push({ ...word, x, y: top + i * step })
      x += word.w + space
    }
  })
  return { words, lines, size, letters: first }
}

/** Where the entrance (0 to 1) and the exit (1 to 0) have got to. */
function moves(c: Clip, at: number, fps: number) {
  const s = c.text!, n = Math.max(1, Math.min(s.animTime * fps, c.length / 2))
  return { in: s.animIn === 'none' ? 1 : Math.min(1, (at + 0.5) / n), out: s.animOut === 'none' ? 1 : Math.min(1, (c.length - at - 0.5) / n) }
}

/** Two moments with the same key look the same, so the drawing can be kept. */
export function textKey(c: Clip, at: number, fps: number, w: number, h: number): string {
  const m = moves(c, at, fps), spoken = c.text!.times?.filter((t) => t <= at).length ?? 0
  return `${w}x${h} ${m.in} ${m.out} ${spoken} ${JSON.stringify(c.text)}`
}

export function drawText(ctx: OffscreenCanvasRenderingContext2D, c: Clip, at: number, fps: number) {
  const s = c.text!, { width: w, height: h } = ctx.canvas, m = moves(c, at, fps), l = layout(ctx, s, w, h), spoken = (s.times?.filter((t) => t <= at).length ?? 0) - 1
  ctx.clearRect(0, 0, w, h)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.lineJoin = 'round'
  if (s.box && s.text.trim()) {
    const pad = l.size * 0.35, x = Math.min(...l.lines.map((r) => r.x)), right = Math.max(...l.lines.map((r) => r.x + r.w)), top = l.lines[0].y - l.size * 0.62, bottom = l.lines[l.lines.length - 1].y + l.size * 0.62
    ctx.globalAlpha = smooth(m.in) * smooth(m.out)
    ctx.fillStyle = s.boxColour
    ctx.beginPath()
    ctx.roundRect(x - pad, top - pad * 0.3, right - x + pad * 2, bottom - top + pad * 0.6, l.size * 0.18)
    ctx.fill()
  }
  for (const word of l.words) {
    let text = word.text, alpha = 1, dx = 0, dy = 0, scale = 1, turn = 0, blur = 0
    for (const [kind, t, out] of [[s.animIn, m.in, false], [s.animOut, m.out, true]] as const) {
      if (t >= 1 || kind === 'none') continue
      // Words follow each other: each has its own part of the time.
      const late = out ? l.words.length - 1 - word.index : word.index, own = Math.min(1, Math.max(0, t * (1 + 0.6) - (l.words.length > 1 ? (late / (l.words.length - 1)) * 0.6 : 0))), e = smooth(own), sign = out ? -1 : 1
      switch (kind) {
        case 'fade':
          alpha *= smooth(t)
          break
        case 'rise':
        case 'drop':
          alpha *= e
          dy += (1 - e) * l.size * 0.8 * sign * (kind === 'rise' ? 1 : -1)
          break
        case 'slide':
          alpha *= smooth(t)
          dx -= (1 - smooth(t)) * w * 0.25 * sign
          break
        case 'type':
          text = split(text).slice(0, Math.max(0, Math.round(t * l.letters) - word.first)).join('')
          break
        case 'pop':
          alpha *= Math.min(1, own * 5)
          scale *= Math.max(0, out ? e : spring(own))
          break
        case 'words':
          alpha *= t * l.words.length > late ? 1 : 0
          break
        case 'blur':
          alpha *= e
          blur += (1 - e) * l.size * 0.4
          break
        case 'spin':
          alpha *= e
          turn -= (1 - e) * 1.2 * sign
          scale *= 0.4 + 0.6 * e
      }
    }
    if (!text || alpha <= 0 || scale <= 0) continue
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.translate(word.x + word.w / 2 + dx, word.y + dy)
    ctx.rotate(turn)
    ctx.scale(scale, scale)
    if (blur) ctx.filter = `blur(${blur}px)`
    const x = -word.w / 2
    if (s.shadow) {
      ctx.shadowColor = `rgb(0 0 0 / ${s.shadow})`
      ctx.shadowBlur = l.size * 0.18
      ctx.shadowOffsetY = l.size * 0.05
    }
    if (s.outline) {
      ctx.strokeStyle = s.outlineColour
      ctx.lineWidth = s.outline * l.size * 0.25
      ctx.strokeText(text, x, 0)
      ctx.shadowColor = 'transparent'
    }
    ctx.fillStyle = s.highlight && word.index === spoken ? s.highlight : s.colour
    ctx.fillText(text, x, 0)
    ctx.restore()
  }
}

const asked = new Map<string, Promise<unknown>>()
/** Canvas text doesn't make the browser fetch a font by itself, so every font a project uses is asked for first. */
export function fontsFor(p: Project): Promise<unknown> {
  return Promise.all(Object.values(p.clips).map(({ text: t }) => {
    if (!t) return
    const letters = [...new Set(t.text)].sort().join(''), key = `${t.italic ? 'italic ' : ''}${t.weight} 20px "${t.font}"`
    if (!asked.has(key + letters)) asked.set(key + letters, document.fonts.load(key, letters || 'A').catch(() => undefined))
    return asked.get(key + letters)
  }))
}
