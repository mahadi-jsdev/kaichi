import { describe, expect, it } from 'vitest'
import { curveTable } from '@/core/curve'
import { between, Denoise, fft, loudness, Stretch } from '@/engine/dsp'

const sine = (hz: number, n: number, k = 1) => Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * hz * i) / 48000) * k)
const pitch = (x: Float32Array) => {
  let up = 0
  for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 && x[i] >= 0) up++
  return (up * 48000) / x.length
}
const loud = (x: Float32Array) => Math.sqrt(x.reduce((n, v) => n + v * v, 0) / x.length)

it('goes to frequencies and back', () => {
  const x = sine(1500, 1024), re = x.slice(), im = new Float32Array(1024)
  fft(re, im)
  expect(re.map((v, i) => Math.hypot(v, im[i])).slice(0, 512).reduce((b, v, i, a) => (v > a[b] ? i : b), 0)).toBe(32)
  fft(re, im, true)
  expect(Math.max(...re.map((v, i) => Math.abs(v - x[i])))).toBeLessThan(1e-4)
})

describe('stretch', () => {
  for (const speed of [0.5, 1.5, 2]) it(`keeps the pitch and loudness at ${speed}×`, async () => {
    const source = sine(440, 48000 * 6), read = async (from: number, n: number) => [Float32Array.from({ length: n }, (_, i) => source[from + i] ?? 0)]
    const s = new Stretch(read, 1), out: number[] = []
    for (let i = 0; i < 90; i++) out.push(...(await s.next(20000 + i * Stretch.HOP * speed))[0])
    const steady = Float32Array.from(out.slice(4096))
    expect(pitch(steady)).toBeGreaterThan(433)
    expect(pitch(steady)).toBeLessThan(447)
    expect(loud(steady)).toBeCloseTo(Math.SQRT1_2, 1)
  })
})

it('takes noise away and leaves a voice-like sound', () => {
  let seed = 1
  const noise = Float32Array.from({ length: 48000 * 3 }, () => ((seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5) * 0.1), tone = sine(440, 48000, 0.5), mix = noise.slice()
  tone.forEach((v, i) => (mix[96000 + i] += v))
  const d = new Denoise(), out = d.run(mix, 1)
  expect(out.length).toBe(mix.length)
  expect(loud(out.slice(60000, 90000))).toBeLessThan(loud(noise) * 0.35)
  expect(loud(out.slice(110000, 140000))).toBeGreaterThan(loud(tone) * 0.85)
  expect(loud(new Denoise().run(tone, 0).slice(4000))).toBeCloseTo(loud(tone), 1)
})

it('reads between samples', () => expect(between(Float32Array.from([0, 1, 2, 3, 4]), 2.25)).toBeCloseTo(2.25))

it('draws curves that go through every point and never overshoot', () => {
  const t = curveTable([[0, 0], [0.25, 0.1], [0.5, 0.9], [1, 1]])
  expect(t[Math.round(0.5 * 255)]).toBeCloseTo(0.9, 1)
  for (let i = 1; i < 256; i++) expect(t[i]).toBeGreaterThanOrEqual(t[i - 1] - 1e-6)
  expect([...curveTable([[0, 0], [1, 1]])].every((v, i) => Math.abs(v - i / 255) < 1e-5)).toBe(true)
})

it('measures loudness like a broadcast meter', () => {
  // The standard's own check: a 997 Hz tone at full scale in one channel reads -3.01 LUFS.
  expect(loudness([sine(997, 48000 * 3), new Float32Array(48000 * 3)])).toBeCloseTo(-3.01, 1)
  expect(loudness([sine(997, 48000 * 3, 0.1), sine(997, 48000 * 3, 0.1)])).toBeCloseTo(-20, 1)
  expect(loudness([new Float32Array(48000)])).toBe(-Infinity)
})
