/** Things the editor can find by itself in sound levels (100 a second) and in small pictures. */

/** Stretches of quiet, in seconds. A little is left at both ends so words aren't clipped. */
export function silences(levels: Float32Array, { below = -38, atLeast = 0.5, keep = 0.12 } = {}): [number, number][] {
  const limit = 10 ** (below / 20), out: [number, number][] = []
  let start = -1
  for (let i = 0; i <= levels.length; i++) {
    const quiet = i < levels.length && levels[i] < limit
    if (quiet && start < 0) start = i
    if (!quiet && start >= 0) {
      const a = start === 0 ? 0 : start / 100 + keep, b = i === levels.length ? i / 100 : i / 100 - keep
      if (i / 100 - start / 100 >= atLeast && b > a) out.push([a, b])
      start = -1
    }
  }
  return out
}

/** The beats of a piece of music, in seconds: finds the tempo, then the beat positions that hit the most onsets. */
export function beats(levels: Float32Array): number[] {
  const rise = levels.map((v, i) => Math.max(0, v - (levels[i - 1] ?? 0))), n = rise.length
  if (n < 300) return []
  let best = 0, period = 50
  for (let p = 30; p <= 100; p++) {
    let sum = 0
    for (let i = p; i < n; i++) sum += Math.max(rise[i - 1], rise[i], rise[i + 1] ?? 0) * rise[i - p]
    // Prefer a tempo people would tap along to.
    const v = (sum / (n - p)) * Math.exp(-0.5 * (Math.log2(p / 50) / 0.8) ** 2)
    if (v > best) {
      best = v
      period = p
    }
  }
  if (!best) return []
  // Hundredths are too coarse over a whole song, so try fractions of one and every phase.
  let top = -1, step = period, phase = 0
  for (let p = period - 0.6; p <= period + 0.6; p += 0.02) for (let o = 0; o < p; o += 1) {
    let sum = 0
    for (let t = o; t < n; t += p) sum += Math.max(rise[Math.round(t)] ?? 0, rise[Math.round(t) + 1] ?? 0)
    if (sum > top) {
      top = sum
      step = p
      phase = o
    }
  }
  const out: number[] = []
  for (let t = phase; t < n; t += step) out.push(t / 100)
  return out
}

/** Where the picture changes suddenly. `frames` are small grey pictures in order. */
export function cuts(frames: { at: number; grey: Uint8Array }[]): number[] {
  const change = frames.map((f, i) => (i ? f.grey.reduce((n, v, k) => n + Math.abs(v - frames[i - 1].grey[k]), 0) / f.grey.length : 0))
  return frames.filter((_, i) => {
    const near = change.slice(Math.max(0, i - 6), i + 7).filter((_, k) => k !== Math.min(6, i)), usual = near.reduce((a, b) => a + b, 0) / Math.max(1, near.length)
    return i > 0 && change[i] > 18 && change[i] > usual * 3
  }).map((f) => f.at)
}
