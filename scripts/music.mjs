// Writes the sample project's music: eight bars at 100 beats a minute, made from plain waves. Usage: node scripts/music.mjs out.wav
import { writeFileSync } from 'node:fs'

const RATE = 48000, BEAT = 60 / 100, LENGTH = BEAT * 32 + 1.6, n = Math.round(LENGTH * RATE), left = new Float32Array(n), right = new Float32Array(n)
const hz = (note) => 440 * 2 ** ((note - 69) / 12)
let seed = 7
const noise = () => ((seed = (seed * 16807) % 2147483647) / 1073741823.5) - 1

function play(at, length, level, pan, sound) {
  const start = Math.round(at * RATE), count = Math.round(length * RATE), l = level * Math.cos(((pan + 1) * Math.PI) / 4), r = level * Math.sin(((pan + 1) * Math.PI) / 4)
  for (let i = 0; i < count && start + i < n; i++) {
    const v = sound(i / RATE) * Math.min(1, (count - i) / 400)
    left[start + i] += v * l
    right[start + i] += v * r
  }
}
const kick = (at) => play(at, 0.32, 0.85, 0, (t) => Math.sin(2 * Math.PI * (48 * t + 9 * (1 - Math.exp(-t * 28)))) * Math.exp(-t * 11))
const clap = (at) => play(at, 0.22, 0.26, 0.1, (t) => noise() * Math.exp(-t * 26) * (t < 0.024 ? 0.6 + 0.4 * Math.sign(Math.sin(t * 700)) : 1))
let last = 0
const hat = (at, level) => play(at, 0.06, level, -0.25, (t) => { const v = noise(), h = v - last; last = v; return h * Math.exp(-t * 85) })
const pluck = (at, note, level, pan) => { const f = hz(note); play(at, 0.9, level, pan, (t) => (Math.sin(2 * Math.PI * f * t) + 0.45 * Math.sin(4 * Math.PI * f * t) * Math.exp(-t * 9) + 0.2 * Math.sin(8 * Math.PI * f * t) * Math.exp(-t * 20)) * Math.exp(-t * 5.5) * Math.min(1, t * 400)) }
const bass = (at, note, length) => { const f = hz(note); play(at, length, 0.34, 0, (t) => Math.tanh(1.8 * Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t)) * Math.min(1, t * 200) * Math.exp(-t * 1.6)) }
const pad = (at, note, pan) => { const f = hz(note); play(at, BEAT * 4 + 0.5, 0.045, pan, (t) => (Math.sin(2 * Math.PI * f * t) + Math.sin(2 * Math.PI * f * 1.004 * t) + 0.4 * Math.sin(4 * Math.PI * f * 0.998 * t)) * Math.min(1, t * 2.5) * Math.min(1, Math.max(0, BEAT * 4 + 0.5 - t) * 2)) }

const chords = [[57, 60, 64, 67], [53, 57, 60, 64], [48, 55, 60, 64], [55, 59, 62, 67]], tune = [0, 2, 3, 1, 2, 3, 1, 2]
for (let bar = 0; bar < 8; bar++) {
  const t = bar * BEAT * 4, c = chords[bar % 4], full = bar >= 2
  c.forEach((note, i) => pad(t, note, i / 2 - 0.75))
  tune.forEach((k, i) => pluck(t + (i * BEAT) / 2, c[k] + 12 + (bar % 2 && i === 5 ? 12 : 0), 0.17, i % 2 ? 0.4 : -0.4))
  for (const b of [0, 1.5, 2, 3.5]) bass(t + b * BEAT, c[0] - 12 - (c[0] > 55 ? 12 : 0), BEAT * (b % 1 ? 0.45 : 0.95))
  for (let b = 0; b < 4; b++) {
    if (full || b === 0) kick(t + b * BEAT)
    if (full && b % 2) clap(t + b * BEAT)
    if (bar >= 1) for (const h of [0, 0.5]) hat(t + (b + h) * BEAT, h ? 0.16 : 0.08)
  }
}

for (const [i, note] of [57, 64, 69, 72].entries()) pluck(BEAT * 32, note, 0.2, i / 2 - 0.75); kick(BEAT * 32)

const top = left.reduce((m, v, i) => Math.max(m, Math.abs(v), Math.abs(right[i])), 0), out = Buffer.alloc(44 + n * 4)
out.write('RIFF', 0); out.writeUInt32LE(36 + n * 4, 4); out.write('WAVEfmt ', 8); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22); out.writeUInt32LE(RATE, 24); out.writeUInt32LE(RATE * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(n * 4, 40)
for (let i = 0; i < n; i++) { out.writeInt16LE(Math.round((left[i] / top) * 27000), 44 + i * 4); out.writeInt16LE(Math.round((right[i] / top) * 27000), 46 + i * 4) }
writeFileSync(process.argv[2], out)
