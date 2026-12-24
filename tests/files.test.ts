import { describe, expect, it } from 'vitest'
import { clock, groupWords, readClock, readCube, readSubtitles, writeSubtitles } from '@/core/files'
import { beats, cuts, silences } from '@/core/find'

describe('subtitles', () => {
  it('reads SRT and WebVTT, and writes back what it read', () => {
    const srt = '\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>Hello</i>\r\nthere\r\n\r\n2\r\n01:02:03,004 --> 01:02:05,000\r\nআবার দেখা হবে\r\n'
    const cues = readSubtitles(srt)
    expect(cues).toEqual([{ from: 1.5, to: 3, text: 'Hello\nthere' }, { from: 3723.004, to: 3725, text: 'আবার দেখা হবে' }])
    expect(readSubtitles(writeSubtitles(cues, 'srt'))).toEqual(cues)
    expect(readSubtitles(writeSubtitles(cues, 'vtt'))).toEqual(cues)
    expect(readSubtitles('WEBVTT\n\nNOTE x\n\n00:01.000 --> 00:02.000 align:start\nShort form')).toEqual([{ from: 1, to: 2, text: 'Short form' }])
  })
  it('groups spoken words at pauses and sentence ends', () => {
    const w = (text: string, from: number) => ({ text, from, to: from + 0.3 })
    expect(groupWords([w(' Hi', 0), w(' there.', 0.4), w(' Next', 0.8), w(' one', 3)]).map((c) => c.text)).toEqual(['Hi there.', 'Next', 'one'])
  })
})
it('reads .cube tables and refuses broken ones', () => {
  const lines = Array.from({ length: 8 }, (_, i) => `${i & 1} ${(i >> 1) & 1} ${(i >> 2) & 1}`).join('\n')
  expect(readCube(`# note\nTITLE "x"\nLUT_3D_SIZE 2\n${lines}`, 'warm.cube')).toMatchObject({ name: 'warm', size: 2 })
  expect(() => readCube('LUT_3D_SIZE 3\n0 0 0', 'bad.cube')).toThrow('bad.cube')
})
it('reads and writes timecode', () => {
  expect(clock(30 * 61 + 7, 30)).toBe('00:01:01:07')
  expect(readClock('1:01:07', 30)).toBe(30 * 61 + 7)
  expect(readClock('+15', 30, 10)).toBe(25)
  expect(readClock('soon', 30)).toBeUndefined()
})
describe('finding things', () => {
  it('finds quiet parts', () => {
    const l = new Float32Array(500).fill(0.5).fill(0, 100, 250)
    expect(silences(l)).toEqual([[1.12, 2.38]])
  })
  it('finds a steady beat at 96 and 128 beats a minute', () => {
    for (const bpm of [96, 128]) {
      const gap = 60 / bpm, l = new Float32Array(3000)
      for (let t = 0.2; t < 30; t += gap) for (let k = 0; k < 12; k++) l[Math.round(t * 100) + k] = Math.exp(-k / 4)
      const found = beats(l)
      expect(found.length).toBeGreaterThan(30 / gap - 3)
      for (const b of found) expect(Math.abs((((b - 0.2) / gap) % 1) - Math.round(((b - 0.2) / gap) % 1)) * gap).toBeLessThan(0.05)
    }
  })
  it('finds a cut but not a slow change', () => {
    const f = Array.from({ length: 40 }, (_, i) => ({ at: i / 10, grey: new Uint8Array(64).fill(i < 20 ? 40 + i : 180 + i) }))
    expect(cuts(f)).toEqual([2])
  })
})
