/** The sound maths that needs no browser, so it can be tested on its own. */

/** In-place FFT; `re` and `im` are a power of two long. */
export function fft(re: Float32Array, im: Float32Array, inverse = false) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const a = ((inverse ? 2 : -2) * Math.PI) / size, wr = Math.cos(a), wi = Math.sin(a), half = size / 2
    for (let i = 0; i < n; i += size) {
      let r = 1, m = 0
      for (let k = i; k < i + half; k++) {
        const x = re[k + half] * r - im[k + half] * m, y = re[k + half] * m + im[k + half] * r
        re[k + half] = re[k] - x
        im[k + half] = im[k] - y
        re[k] += x
        im[k] += y
        const next = r * wr - m * wi
        m = r * wi + m * wr
        r = next
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) {
    re[i] /= n
    im[i] /= n
  }
}

/** Something that gives out samples of a source; positions may be negative or past the end, which is silence. */
export type Reader = (from: number, count: number) => Promise<Float32Array[]>

const hann = (n: number) => Float32Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n))

/**
 * Plays a source faster or slower without changing the pitch (WSOLA): it lays short pieces over each other,
 * and shifts each piece a little so its wave lines up with the one before.
 */
export class Stretch {
  static readonly GRAIN = 2048
  static readonly HOP = 1024
  private static readonly SEEK = 480
  private window = hann(Stretch.GRAIN)
  private tail: Float32Array[] = []
  private expected?: Float32Array
  private read: Reader
  private channels: number

  constructor(read: Reader, channels: number) {
    this.read = read
    this.channels = channels
    this.tail = Array.from({ length: channels }, () => new Float32Array(Stretch.GRAIN - Stretch.HOP))
  }

  /** The next HOP samples, starting at `position` in the source. */
  async next(position: number, backwards = false): Promise<Float32Array[]> {
    const { GRAIN, HOP, SEEK } = Stretch, start = Math.round(position), length = GRAIN + HOP + SEEK * 2
    const raw = await this.read(backwards ? start + SEEK + 1 - length : start - SEEK, length)
    if (backwards) raw.forEach((c) => c.reverse())
    let shift = SEEK
    if (this.expected) {
      let best = -Infinity
      const e = this.expected, x = raw[0]
      const score = (s: number, step: number) => {
        let sum = 0, power = 1e-9
        for (let i = 0; i < HOP; i += step) {
          sum += x[s + i] * e[i]
          power += x[s + i] ** 2
        }
        return sum / Math.sqrt(power)
      }
      // A rough look everywhere, then a careful one around the best place.
      for (let s = 0; s <= SEEK * 2; s += 8) {
        const v = score(s, 4)
        if (v > best) {
          best = v
          shift = s
        }
      }
      best = -Infinity
      for (let s = Math.max(0, shift - 8), end = Math.min(SEEK * 2, shift + 8); s <= end; s++) {
        const v = score(s, 2)
        if (v > best) {
          best = v
          shift = s
        }
      }
    }
    this.expected = raw[0].slice(shift + HOP, shift + HOP * 2)
    return Array.from({ length: this.channels }, (_, c) => {
      const out = new Float32Array(HOP), tail = this.tail[c]
      for (let i = 0; i < HOP; i++) {
        out[i] = tail[i] + raw[c][shift + i] * this.window[i]
        tail[i] = raw[c][shift + HOP + i] * this.window[HOP + i]
      }
      return out
    })
  }
}

/** Turns down whatever sounds like steady background noise. It learns the noise from the quietest moments it hears. */
export class Denoise {
  static readonly SIZE = 1024
  static readonly HOP = 256
  private window = hann(Denoise.SIZE).map(Math.sqrt)
  private input = new Float32Array(Denoise.SIZE)
  private output = new Float32Array(Denoise.SIZE)
  private noise = new Float32Array(Denoise.SIZE / 2 + 1).fill(-1)
  private smooth = new Float32Array(Denoise.SIZE / 2 + 1)
  private gain = new Float32Array(Denoise.SIZE / 2 + 1).fill(1)
  private waiting: number[] = []
  private ready: number[] = new Array(Denoise.SIZE - Denoise.HOP).fill(0)

  /** Same length in as out, late by SIZE - HOP samples. */
  run(x: Float32Array, amount: number): Float32Array {
    const { SIZE, HOP } = Denoise, half = SIZE / 2
    for (const v of x) this.waiting.push(v)
    while (this.waiting.length >= HOP) {
      this.input.copyWithin(0, HOP)
      this.input.set(this.waiting.splice(0, HOP), SIZE - HOP)
      const re = this.input.map((v, i) => v * this.window[i]), im = new Float32Array(SIZE)
      fft(re, im)
      for (let k = 0; k <= half; k++) {
        const power = Math.hypot(re[k], im[k])
        this.smooth[k] = this.noise[k] < 0 ? power : this.smooth[k] * 0.8 + power * 0.2
        // Follow quiet moments down quickly, creep up slowly when the noise itself gets louder.
        this.noise[k] = this.noise[k] < 0 ? power : this.smooth[k] < this.noise[k] ? this.noise[k] * 0.9 + this.smooth[k] * 0.1 : this.noise[k] * 1.002
        const wanted = Math.max(1 - amount * 0.97, Math.min(1, 1 - (this.noise[k] * (1 + amount * 2)) / Math.max(power, 1e-9)))
        this.gain[k] += (wanted - this.gain[k]) * (wanted > this.gain[k] ? 0.7 : 0.25)
      }
      for (let k = 0; k < SIZE; k++) {
        const g = this.gain[k <= half ? k : SIZE - k]
        re[k] *= g
        im[k] *= g
      }
      fft(re, im, true)
      for (let i = 0; i < SIZE; i++) this.output[i] += (re[i] * this.window[i]) / 2
      for (let i = 0; i < HOP; i++) this.ready.push(this.output[i])
      this.output.copyWithin(0, HOP)
      this.output.fill(0, SIZE - HOP)
    }
    return Float32Array.from(this.ready.splice(0, x.length))
  }
}

/** Reads between samples, so sound can be resampled to any speed. */
export function between(x: Float32Array, at: number): number {
  const i = Math.floor(at), t = at - i, a = x[i - 1] ?? 0, b = x[i] ?? 0, c = x[i + 1] ?? 0, d = x[i + 2] ?? 0
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
}

/** Loudness of a whole piece in LUFS, the way broadcasters measure it (ITU-R BS.1770, at 48 kHz). */
export function loudness(channels: Float32Array[]): number {
  const block = 19200, step = 4800, n = channels[0].length, count = Math.max(1, Math.floor((n - block) / step) + 1), power = new Float64Array(count)
  for (const x of channels) {
    const steps = new Float64Array(Math.ceil(n / step))
    // Two filters stand in for how the head and the ear colour a sound.
    let a1 = 0, a2 = 0, b1 = 0, b2 = 0
    for (let i = 0; i < n; i++) {
      const u = x[i] + 1.69065929318241 * a1 - 0.73248077421585 * a2, y = 1.53512485958697 * u - 2.69169618940638 * a1 + 1.19839281085285 * a2
      a2 = a1
      a1 = u
      const v = y + 1.99004745483398 * b1 - 0.99007225036621 * b2, z = v - 2 * b1 + b2
      b2 = b1
      b1 = v
      steps[Math.floor(i / step)] += z * z
    }
    for (let b = 0; b < count; b++) for (let k = 0; k < 4; k++) power[b] += (steps[b + k] ?? 0) / Math.min(block, n)
  }
  const lufs = (v: number) => -0.691 + 10 * Math.log10(v), mean = (l: number[]) => l.reduce((s, v) => s + v, 0) / l.length
  // Silence and very quiet parts don't count.
  const loud = [...power].filter((v) => lufs(v) > -70)
  if (!loud.length) return -Infinity
  const gate = lufs(mean(loud)) - 10
  return lufs(mean(loud.filter((v) => lufs(v) > gate)))
}
