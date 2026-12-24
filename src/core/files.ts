import type { Lut } from './types'
import { newId } from './timeline'

export interface Cue {
  from: number
  to: number
  text: string
  /** Seconds at which each word starts, when speech recognition gave them. */
  words?: number[]
}

const seconds = (s: string) => {
  const [h, m, r] = s.replace(',', '.').split(':').length === 3 ? s.replace(',', '.').split(':') : ['0', ...s.replace(',', '.').split(':')]
  return +h * 3600 + +m * 60 + +r
}
const stamp = (t: number, comma: boolean) => {
  const ms = Math.round(t * 1000), two = (n: number) => String(n).padStart(2, '0')
  return `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)}${comma ? ',' : '.'}${String(ms % 1000).padStart(3, '0')}`
}

/** Reads SRT or WebVTT subtitles. */
export function readSubtitles(text: string): Cue[] {
  const cues: Cue[] = []
  for (const block of text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const lines = block.split('\n'), at = lines.findIndex((l) => l.includes('-->'))
    const m = lines[at]?.match(/((?:\d+:)?\d+:\d+[.,]\d+)\s*-->\s*((?:\d+:)?\d+:\d+[.,]\d+)/)
    if (!m) continue
    const words = lines.slice(at + 1).join('\n').replace(/<[^>]+>|\{\\[^}]*\}/g, '').trim(), from = seconds(m[1]), to = seconds(m[2])
    if (words && to > from) cues.push({ from, to, text: words })
  }
  return cues.sort((a, b) => a.from - b.from)
}

export function writeSubtitles(cues: Cue[], kind: 'srt' | 'vtt'): string {
  const body = cues.map((c, i) => `${kind === 'srt' ? `${i + 1}\n` : ''}${stamp(c.from, kind === 'srt')} --> ${stamp(c.to, kind === 'srt')}\n${c.text.trim()}`).join('\n\n')
  return (kind === 'vtt' ? 'WEBVTT\n\n' : '') + body + '\n'
}

/** Groups recognised words into short captions: breaks at pauses, at the end of a sentence, and when a line gets long. */
export function groupWords(words: { text: string; from: number; to: number }[], longest = 38): Cue[] {
  const cues: Cue[] = []
  let now: typeof words = []
  const flush = () => {
    if (now.length) cues.push({ from: now[0].from, to: now[now.length - 1].to, text: now.map((w) => w.text.trim()).join(' '), words: now.map((w) => w.from) })
    now = []
  }
  for (const w of words) {
    if (!w.text.trim()) continue
    const last = now[now.length - 1], length = now.reduce((n, x) => n + x.text.trim().length + 1, 0)
    if (last && (w.from - last.to > 0.7 || /[.!?।]$/.test(last.text.trim()) || length + w.text.trim().length > longest)) flush()
    now.push(w)
  }
  flush()
  // Hold each caption a moment longer when there is room, so it can be read.
  return cues.map((c, i) => ({ ...c, to: Math.min(c.to + 0.4, cues[i + 1]?.from ?? Infinity) }))
}

/** Reads a colour look-up table in the .cube format. */
export function readCube(text: string, name: string): Lut {
  let size = 0
  const data: number[] = [], low = [0, 0, 0], high = [1, 1, 1]
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim(), [word, ...rest] = line.split(/\s+/)
    if (!line || word.startsWith('#') || word === 'TITLE') continue
    if (word === 'LUT_3D_SIZE') size = +rest[0]
    else if (word === 'LUT_1D_SIZE') throw new Error(`${name} is a 1D LUT. Only 3D .cube files work here.`)
    else if (word === 'DOMAIN_MIN') rest.forEach((v, i) => (low[i] = +v))
    else if (word === 'DOMAIN_MAX') rest.forEach((v, i) => (high[i] = +v))
    else if (/^[-+.\d]/.test(word)) data.push(+word, +rest[0], +rest[1])
  }
  if (size < 2 || size > 129 || data.length !== size ** 3 * 3 || data.some((v) => !Number.isFinite(v))) throw new Error(`${name} isn't a complete .cube file.`)
  if (low.some((v) => v !== 0) || high.some((v) => v !== 1)) throw new Error(`${name} uses an unusual input range, which isn't supported.`)
  return { id: newId('lut'), name: name.replace(/\.cube$/i, ''), size, data }
}

export const clock = (frame: number, fps: number) => {
  const f = Math.max(0, Math.round(frame)), rate = Math.round(fps), s = Math.floor(f / rate), two = (n: number) => String(n).padStart(2, '0')
  return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}:${two(f % rate)}`
}
/** "1:20:05", "90" (frames) or "+15" become a frame number. */
export function readClock(text: string, fps: number, now = 0): number | undefined {
  const t = text.trim()
  if (/^[+-]\d+$/.test(t)) return now + +t
  if (!/^\d+(:\d+){0,3}$/.test(t)) return
  const parts = t.split(':').map(Number).reverse(), rate = Math.round(fps)
  return parts.length === 1 ? parts[0] : parts[0] + (parts[1] ?? 0) * rate + (parts[2] ?? 0) * rate * 60 + (parts[3] ?? 0) * rate * 3600
}
