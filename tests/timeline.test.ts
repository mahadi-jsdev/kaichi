import { describe, expect, it } from 'vitest'
import { bezier, dropKey, putKey, setAt, still, valueAt } from '@/core/anim'
import { clipsOn, cutOut, duplicate, duration, end, freeze, insert, layerAt, move, place, played, remove, roll, setFps, setSpeed, slide, slip, snap, sourceAt, span, split, trim } from '@/core/timeline'
import type { Clip, Project } from '@/core/types'

const clip = (id: string, track: string, start: number, length: number, more: Partial<Clip> = {}): Clip => ({
  id, track, start, length, kind: track.startsWith('a') ? 'audio' : 'video', name: id, media: 'm', from: 2, speed: still(1), reverse: false, props: { x: still(0) }, blend: 'normal', fit: 'contain', effects: [], ...more,
})
const project = (...clips: Clip[]): Project => ({
  version: 1, id: 'p', name: 'Test', width: 1920, height: 1080, fps: 30, background: '#000', markers: [], luts: {},
  media: { m: { id: 'm', kind: 'video', name: 'm', duration: 20, width: 1920, height: 1080, fps: 30, hasAudio: true, size: 1 } },
  tracks: ['v2', 'v1', 'a1', 'a2'].map((id) => ({ id, kind: id[0] === 'v' ? 'video' : 'audio', name: id, muted: false, solo: false, locked: false, hidden: false, volume: 1 })),
  clips: Object.fromEntries(clips.map((c) => [c.id, c])),
})
const row = (p: Project, t = 'v1') => clipsOn(p, t).map((c) => [c.start, c.length])

describe('numbers that move', () => {
  it('eases between keys and holds outside them', () => {
    const a = { v: 0, keys: [{ t: 10, v: 0, ease: 'linear' as const }, { t: 20, v: 100, ease: 'hold' as const }, { t: 30, v: 5, ease: 'linear' as const }] }
    expect([0, 10, 15, 20, 29, 30, 99].map((t) => valueAt(a, t))).toEqual([0, 0, 50, 100, 100, 5, 5])
  })
  it('follows CSS curves', () => {
    expect(bezier([0.42, 0, 0.58, 1], 0.5)).toBeCloseTo(0.5, 4)
    expect(bezier([0.25, 0.1, 0.25, 1], 0.5)).toBeCloseTo(0.8024, 3)
  })
  it('writes keys only on animated numbers, and keeps the value when the last key goes', () => {
    expect(setAt(still(1), 5, 3)).toEqual({ v: 3 })
    const one = putKey(still(1), { t: 5, v: 7, ease: 'linear' })
    expect(valueAt(setAt(one, 9, 2), 9)).toBe(2)
    expect(dropKey(one, 5)).toEqual({ v: 7 })
  })
})

describe('editing', () => {
  it('splits a picture and its sound at once, and gives the right half its own link', () => {
    const p = split(project(clip('a', 'v1', 0, 100, { link: 'l' }), clip('b', 'a1', 0, 100, { link: 'l' })), 40, ['a'])
    expect(row(p)).toEqual([[0, 40], [40, 60]])
    expect(row(p, 'a1')).toEqual([[0, 40], [40, 60]])
    const [left, right] = clipsOn(p, 'v1')
    expect(right.from).toBeCloseTo(2 + 40 / 30)
    expect(right.link).not.toBe(left.link)
    expect(clipsOn(p, 'a1')[1].link).toBe(right.link)
  })
  it('shows the same frames after a split: forwards, backwards and with a speed ramp', () => {
    const ramp = { v: 1, keys: [{ t: 0, v: 0.5, ease: 'both' as const }, { t: 60, v: 3, ease: 'linear' as const }, { t: 90, v: 1, ease: 'linear' as const }] }
    for (const more of [{}, { reverse: true }, { speed: ramp }, { speed: ramp, reverse: true }]) {
      const c = clip('a', 'v1', 10, 100, more), [l, r] = clipsOn(split(project(c), 57), 'v1')
      for (let f = 0; f < 100; f++) {
        const part = f < 47 ? l : r
        expect(sourceAt(part, f + 10 - part.start, 30)).toBeCloseTo(sourceAt(c, f, 30), 6)
      }
    }
  })
  it('covers what it lands on', () => {
    const p = place(project(clip('a', 'v1', 0, 100)), [clip('b', 'v1', 30, 20)])
    expect(row(p)).toEqual([[0, 30], [30, 20], [50, 50]])
    expect(clipsOn(p, 'v1')[2].from).toBeCloseTo(2 + 50 / 30)
  })
  it('inserts by pushing everything along', () => expect(row(insert(project(clip('a', 'v1', 0, 100)), [clip('b', 'v1', 30, 20)], 30))).toEqual([[0, 30], [30, 20], [50, 70]]))
  it('closes the gap when asked', () => {
    const p = project(clip('a', 'v1', 0, 30), clip('b', 'v1', 30, 30), clip('c', 'v1', 60, 30))
    expect(row(remove(p, ['b']))).toEqual([[0, 30], [60, 30]])
    expect(row(remove(p, ['b'], true))).toEqual([[0, 30], [30, 30]])
    expect(row(remove(p, ['a', 'c'], true))).toEqual([[0, 30]])
  })
  it('does not close a gap over another track', () => {
    const p = remove(project(clip('a', 'v1', 0, 30), clip('b', 'v1', 30, 30), clip('t', 'v2', 10, 80)), ['a'], true)
    expect(row(p)).toEqual([[0, 30]])
    expect(row(p, 'v2')).toEqual([[10, 80]])
  })
  it('cannot trim past the file or down to nothing', () => {
    const p = project(clip('a', 'v1', 100, 90))
    expect(row(trim(p, 'a', 'head', -500))).toEqual([[40, 150]])
    expect(row(trim(p, 'a', 'tail', 9999))).toEqual([[100, 540]])
    expect(row(trim(p, 'a', 'tail', -9999))).toEqual([[100, 1]])
    expect(row(trim(p, 'a', 'head', 9999))).toEqual([[189, 1]])
  })
  it('ripples a trim', () => {
    const p = project(clip('a', 'v1', 0, 60), clip('b', 'v1', 60, 30))
    expect(row(trim(p, 'a', 'tail', -20, true))).toEqual([[0, 40], [40, 30]])
    expect(row(trim(p, 'a', 'head', 20, true))).toEqual([[0, 40], [40, 30]])
    expect(row(trim(p, 'a', 'tail', 20, true))).toEqual([[0, 80], [80, 30]])
  })
  it('rolls, slips and slides', () => {
    const p = project(clip('a', 'v1', 0, 60), clip('b', 'v1', 60, 60), clip('c', 'v1', 120, 60))
    expect(row(roll(p, 'a', 10))).toEqual([[0, 70], [70, 50], [120, 60]])
    expect(row(slide(p, 'b', -15))).toEqual([[0, 45], [45, 60], [105, 75]])
    expect(slip(p, 'b', 1).clips.b.from).toBe(3)
    expect(slip(p, 'b', -99).clips.b.from).toBe(0)
  })
  it('moves linked sound along but only drags the chosen clip to another row', () => {
    const p = move(project(clip('a', 'v1', 10, 20, { link: 'l' }), clip('b', 'a1', 10, 20, { link: 'l' })), ['a'], -50, -1)
    expect(row(p, 'v2')).toEqual([[0, 20]])
    expect(row(p, 'a1')).toEqual([[0, 20]])
  })
  it('leaves locked tracks alone', () => {
    const p = project(clip('a', 'v1', 0, 30))
    p.tracks[1].locked = true
    for (const q of [split(p, 10), remove(p, ['a']), move(p, ['a'], 9), trim(p, 'a', 'tail', -5)]) expect(q.clips).toEqual(p.clips)
  })
  it('changes speed without changing what plays', () => {
    const c = setSpeed(project(clip('a', 'v1', 0, 90)), 'a', 2).clips.a
    expect(c.length).toBe(45)
    expect(span(c, 30)).toBeCloseTo(3)
  })
  it('freezes a frame', () => {
    const p = freeze(project(clip('a', 'v1', 0, 60)), 'a', 30, 45), still2 = clipsOn(p, 'v1')[1]
    expect(row(p)).toEqual([[0, 30], [30, 45], [75, 30]])
    expect(sourceAt(still2, 0, 30)).toBe(sourceAt(still2, 44, 30))
    expect(sourceAt(still2, 0, 30)).toBeCloseTo(3)
  })
  it('keeps cuts at the same moment when the frame rate changes', () => {
    const p = setFps(project(clip('a', 'v1', 0, 31), clip('b', 'v1', 31, 29)), 24)
    expect(row(p)).toEqual([[0, 25], [25, 23]])
  })
})

describe('what plays', () => {
  const joined = [clip('a', 'v1', 0, 60), clip('b', 'v1', 60, 60, { enter: { type: 'dissolve', length: 20, angle: 0 } })]
  it('centres a transition on the cut', () => {
    expect(layerAt(joined, 49)?.clip.id).toBe('a')
    const mid = layerAt(joined, 50)!
    expect([mid.clip.id, mid.at, mid.change?.from?.clip.id, mid.change?.from?.at]).toEqual(['b', -10, 'a', 50])
    expect(layerAt(joined, 69)?.change?.mix).toBeCloseTo(0.975)
    expect(layerAt(joined, 70)?.change).toBeUndefined()
  })
  it('fades out only at a loose end', () => {
    const c = clip('a', 'v1', 0, 60, { exit: { type: 'dissolve', length: 10, angle: 0 } })
    expect(layerAt([c], 59)?.change?.mix).toBeCloseTo(0.05)
    expect(layerAt([c, clip('b', 'v1', 60, 10)], 59)?.change).toBeUndefined()
  })
  it('snaps to the nearest point in reach', () => {
    expect(snap([98, 150], [0, 100, 153], 5)).toEqual({ by: 2, at: 100 })
    expect(snap([50], [0, 100], 5)).toEqual({ by: 0 })
  })
})

it('survives 6,000 random edits: nothing overlaps, runs off the file or goes missing', () => {
  let seed = 7
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  for (let run = 0; run < 60; run++) {
    let p = project(clip('a', 'v1', 0, 200, { link: 'l' }), clip('b', 'a1', 0, 200, { link: 'l' }), clip('c', 'v2', 50, 90, { reverse: true }), clip('d', 'v1', 200, 120, { speed: { v: 1, keys: [{ t: 0, v: 1, ease: 'both' }, { t: 50, v: 2, ease: 'linear' }] } }))
    for (let i = 0; i < 100; i++) {
      const ids = Object.keys(p.clips), id = ids[rnd(ids.length)] ?? '', by = rnd(121) - 60, close = !rnd(2)
      p = [
        () => split(p, rnd(duration(p) + 1)), () => move(p, [id], by, rnd(3) - 1), () => trim(p, id, 'head', by, close), () => trim(p, id, 'tail', by, close),
        () => (ids.length > 3 ? remove(p, [id], close) : p), () => roll(p, id, by), () => slide(p, id, by), () => slip(p, id, by / 30),
        () => duplicate(p, [id]).project, () => setSpeed(p, id, [0.5, 1, 2][rnd(3)], close), () => freeze(p, id, (p.clips[id]?.start ?? 0) + rnd(60), 10),
      ][rnd(11)]()
      for (const t of p.tracks) {
        const cs = clipsOn(p, t.id)
        cs.forEach((c, k) => {
          expect(Number.isInteger(c.start) && Number.isInteger(c.length) && c.length > 0 && c.start >= 0, `whole frames in run ${run}, step ${i}`).toBe(true)
          if (k) expect(end(cs[k - 1]), `overlap in run ${run}, step ${i}`).toBeLessThanOrEqual(c.start)
          // Rounding a new speed to whole frames can ask for up to one extra frame.
          expect(c.from).toBeGreaterThan(-1e-6)
          expect(c.from + span(c, 30), `past the file in run ${run}, step ${i}`).toBeLessThan(20 + 0.1)
        })
      }
    }
  }
  expect(played(still(2), 10)).toBe(20)
})

describe('cutting stretches out', () => {
  it('takes them from a clip and its linked picture, and closes the gaps', () => {
    const p = cutOut(project(clip('s', 'a1', 0, 180, { link: 'l' }), clip('v', 'v1', 0, 180, { link: 'l' }), clip('next', 'a1', 180, 30)), 's', [[20, 40], [60, 120]])
    expect(row(p, 'v1')).toEqual([[0, 20], [20, 20], [40, 60]])
    expect(row(p, 'a1')).toEqual([[0, 20], [20, 20], [40, 60], [100, 30]])
    // The last piece starts four seconds into the clip, at the sound after the second gap.
    expect(clipsOn(p, 'a1')[2].from).toBeCloseTo(2 + 120 / 30)
  })
  it('copes with a stretch at either end', () => {
    expect(row(cutOut(project(clip('s', 'a1', 10, 100)), 's', [[10, 30], [90, 110]]), 'a1')).toEqual([[10, 60]])
  })
})
