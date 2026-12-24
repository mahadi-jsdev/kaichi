import { AudioBufferSink } from 'mediabunny'
import { valueAt } from '@/core/anim'
import { clipsOn, end, sourceAt } from '@/core/timeline'
import type { Clip, Project, Track } from '@/core/types'
import { between, Denoise, Stretch, type Reader } from './dsp'
import { opened } from './media'

export const RATE = 48000

// ------------------------------------------------------------------ samples of a file

/** Decoded sound of one file, a second at a time, with the last few seconds kept. */
class Pcm {
  private blocks = new Map<number, Promise<Float32Array[]>>()
  private sink?: Promise<AudioBufferSink>
  rate = RATE
  private media: string
  constructor(media: string) {
    this.media = media
  }
  async open() {
    this.sink ??= opened(this.media).then(async ({ audio }) => {
      this.rate = await audio!.getSampleRate()
      return new AudioBufferSink(audio!)
    })
    return this.sink
  }
  private async decode(second: number): Promise<Float32Array[]> {
    const sink = await this.open(), n = this.rate, out = [new Float32Array(n), new Float32Array(n)]
    for await (const { buffer, timestamp } of sink.buffers(second, second + 1)) {
      const at = Math.round((timestamp - second) * n), count = buffer.numberOfChannels, ch = Array.from({ length: count }, (_, c) => buffer.getChannelData(c))
      for (let i = Math.max(0, -at), last = Math.min(buffer.length, n - at); i < last; i++) {
        // Surround sound: the middle speaker goes to both sides.
        const middle = count > 2 ? ch[2][i] * 0.7 : 0
        out[0][at + i] = ch[0][i] + middle
        out[1][at + i] = (ch[1] ?? ch[0])[i] + middle
      }
    }
    return out
  }
  read: Reader = async (from, count) => {
    await this.open()
    const n = this.rate, out = [new Float32Array(count), new Float32Array(count)]
    for (let s = Math.max(0, Math.floor(from / n)); s * n < from + count; s++) {
      let block = this.blocks.get(s)
      if (!block) {
        this.blocks.set(s, (block = this.decode(s)))
        if (this.blocks.size > 24) this.blocks.delete(this.blocks.keys().next().value!)
      }
      const data = await block, a = Math.max(from, s * n), b = Math.min(from + count, (s + 1) * n)
      for (let c = 0; c < 2; c++) out[c].set(data[c].subarray(a - s * n, b - s * n), a - from)
    }
    return out
  }
}
const files = new Map<string, Pcm>()
export const pcm = (media: string) => {
  let p = files.get(media)
  if (!p) files.set(media, (p = new Pcm(media)))
  return p
}

// ------------------------------------------------------------------ one clip's sound, in timeline time

/** Gives a clip's samples in order: at the right speed and direction, and with the noise taken out. */
class Voice {
  private clip: Clip
  private fps: number
  private stretch?: Stretch
  private left: Float32Array[] = [new Float32Array(0), new Float32Array(0)]
  private at = NaN
  private clean?: Denoise[]
  constructor(clip: Clip, fps: number) {
    this.clip = clip
    this.fps = fps
  }
  /** `from` counts samples from the start of the clip and can be negative during a crossfade. */
  async read(from: number, count: number): Promise<Float32Array[]> {
    const { clip, fps } = this, file = pcm(clip.media!), clean = valueAt(clip.props.clean, 0)
    await file.open()
    const second = (n: number) => sourceAt(clip, (n / RATE) * fps, fps) * file.rate
    let out: Float32Array[]
    const steady = !clip.speed.keys?.length, plain = steady && clip.speed.v === 1 && !clip.reverse
    if (steady && clip.speed.v <= 0) return [new Float32Array(count), new Float32Array(count)]
    if (plain || clip.loosePitch) {
      const a = second(from), b = second(from + count), low = Math.floor(Math.min(a, b)) - 2, data = await file.read(low, Math.ceil(Math.abs(b - a)) + 6)
      if (plain && file.rate === RATE) out = data.map((x) => x.slice(Math.round(a) - low, Math.round(a) - low + count))
      else {
        const step = steady ? (b - a) / count : 0
        out = data.map((x) => Float32Array.from({ length: count }, (_, i) => between(x, (step ? a + i * step : second(from + i)) - low)))
      }
    } else {
      if (!this.stretch || this.at !== from) {
        this.stretch = new Stretch(file.read, 2)
        this.left = [new Float32Array(0), new Float32Array(0)]
        this.at = from
      }
      const parts = [this.left], have = () => parts.reduce((n, p) => n + p[0].length, 0), ratio = file.rate / RATE
      while (have() < count) {
        const piece = await this.stretch.next(second(from + have()), clip.reverse)
        // Files at another sample rate are brought to ours after stretching.
        const n = Math.round(Stretch.HOP / ratio)
        parts.push(ratio === 1 ? piece : piece.map((x) => Float32Array.from({ length: n }, (_, i) => between(x, i * ratio))))
      }
      const all = [0, 1].map((c) => {
        const joined = new Float32Array(have())
        parts.reduce((n, p) => (joined.set(p[c], n), n + p[c].length), 0)
        return joined
      })
      out = all.map((x) => x.slice(0, count))
      this.left = all.map((x) => x.slice(count))
      this.at = from + count
    }
    if (clean > 0) {
      this.clean ??= [new Denoise(), new Denoise()]
      out = out.map((x, c) => this.clean![c].run(x, clean))
    }
    return out
  }
}

// ------------------------------------------------------------------ mixing

interface Heard {
  clip: Clip
  /** Frames on the timeline, with the overlap of a crossfade. */
  from: number
  to: number
  fadeIn: number
  fadeOut: number
}

/** Every clip on a track with the stretch of time it can be heard. */
export function heardOn(p: Project, track: string): Heard[] {
  const row = clipsOn(p, track).filter((c) => !c.off && c.media)
  return row.map((clip, i) => {
    const before = row[i - 1], after = row[i + 1], joined = before && end(before) === clip.start, next = after?.start === end(clip) ? after : undefined
    const half = (n?: number) => Math.floor((n ?? 0) / 2)
    const a = joined ? half(clip.enter?.length) : 0, b = next?.enter ? next.enter.length - half(next.enter.length) : 0
    return { clip, from: clip.start - a, to: end(clip) + b, fadeIn: clip.enter?.length ?? 0, fadeOut: next ? (next.enter?.length ?? 0) : (clip.exit?.length ?? 0) }
  })
}

/** How loud a clip is at a frame: its volume, its fades and any crossfade. */
export function gainAt(h: Heard, frame: number, fps: number): number {
  const { clip } = h, at = frame - clip.start, v = (k: string) => valueAt(clip.props[k], at)
  const ramp = (x: number) => Math.sin((Math.min(1, Math.max(0, x)) * Math.PI) / 2)
  let g = v('volume')
  if (h.fadeIn) g *= ramp((frame - h.from) / h.fadeIn)
  if (h.fadeOut) g *= ramp((h.to - frame) / h.fadeOut)
  const fi = clip.props.fadeIn.v * fps, fo = clip.props.fadeOut.v * fps
  if (fi) g *= ramp(at / fi)
  if (fo) g *= ramp((clip.length - at) / fo)
  return g
}

export const audible = (p: Project): Track[] => {
  const audio = p.tracks.filter((t) => t.kind === 'audio'), solo = audio.some((t) => t.solo)
  return audio.filter((t) => !t.muted && (!solo || t.solo))
}

const decibels = (db: number) => 10 ** (db / 20)
let hall: AudioBuffer | undefined

/** The effects one clip's sound goes through. */
function strip(ctx: BaseAudioContext, clip: Clip, out: AudioNode) {
  const set: Record<string, { param: AudioParam; to?: (v: number) => number }> = {}, uses = (k: string, off = 0) => clip.props[k] && (clip.props[k].keys?.length || clip.props[k].v !== off)
  const input = ctx.createGain()
  let last: AudioNode = input
  const add = <T extends AudioNode>(n: T) => {
    last.connect(n)
    last = n
    return n
  }
  const filter = (type: BiquadFilterType, hz: number, param: 'gain' | 'frequency', name: string, q = 0.7) => {
    const f = add(ctx.createBiquadFilter())
    f.type = type
    f.frequency.value = hz
    f.Q.value = q
    set[name] = { param: f[param] }
  }
  if (uses('lowCut')) filter('highpass', 20, 'frequency', 'lowCut')
  if (uses('highCut', 20000)) filter('lowpass', 20000, 'frequency', 'highCut')
  if (uses('low')) filter('lowshelf', 200, 'gain', 'low')
  if (uses('mid')) filter('peaking', 1200, 'gain', 'mid')
  if (uses('high')) filter('highshelf', 5000, 'gain', 'high')
  if (uses('compress')) {
    const c = add(ctx.createDynamicsCompressor()), amount = clip.props.compress.v
    c.threshold.value = -12 - amount * 28
    c.ratio.value = 1.5 + amount * 6.5
    c.attack.value = 0.005
    c.release.value = 0.2
  }
  const volume = add(ctx.createGain())
  set.volume = { param: volume.gain }
  const pan = add(ctx.createStereoPanner())
  set.pan = { param: pan.pan }
  last.connect(out)
  if (uses('echo')) {
    const delay = ctx.createDelay(1), again = ctx.createGain(), wet = ctx.createGain()
    delay.delayTime.value = 0.28
    again.gain.value = 0.42
    last.connect(delay).connect(again).connect(delay)
    delay.connect(wet).connect(out)
    set.echo = { param: wet.gain, to: (v) => v * 0.8 }
  }
  if (uses('room')) {
    if (!hall) {
      hall = new AudioBuffer({ numberOfChannels: 2, length: RATE * 1.8, sampleRate: RATE })
      for (let c = 0; c < 2; c++) {
        const d = hall.getChannelData(c)
        for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp((-i / RATE) * 4.2)
      }
    }
    const room = ctx.createConvolver(), wet = ctx.createGain()
    room.buffer = hall
    last.connect(room).connect(wet).connect(out)
    set.room = { param: wet.gain }
  }
  return { input, set }
}

/** Plays a project's sound into any audio graph: the speakers, or an export. */
export class Mixer {
  private ctx: BaseAudioContext
  private p: Project
  private tracks: { track: Track; heard: Heard[]; out: GainNode; duck: GainNode }[]
  private voices = new Map<string, Voice>()
  private strips = new Map<string, ReturnType<typeof strip>>()
  private playing = new Set<AudioBufferSourceNode>()
  readonly out: GainNode

  constructor(ctx: BaseAudioContext, p: Project) {
    this.ctx = ctx
    this.p = p
    this.out = ctx.createGain()
    this.tracks = audible(p).map((track) => {
      const out = ctx.createGain(), duck = ctx.createGain()
      out.gain.value = track.volume
      out.connect(duck).connect(this.out)
      return { track, heard: heardOn(p, track.id), out, duck }
    })
  }

  /** Prepares `count` samples from `from`, then starts them at the time `when` gives once they are ready. */
  async fill(from: number, count: number, when: () => number) {
    const { fps } = this.p, frame = (n: number) => (n / RATE) * fps, sample = (f: number) => Math.round((f / fps) * RATE)
    const jobs = this.tracks.flatMap((t) => t.heard.filter((h) => sample(h.from) < from + count && sample(h.to) > from).map(async (h) => {
      const a = Math.max(from, sample(h.from)), b = Math.min(from + count, sample(h.to)), start = sample(h.clip.start)
      let voice = this.voices.get(h.clip.id)
      if (!voice) this.voices.set(h.clip.id, (voice = new Voice(h.clip, fps)))
      return { t, h, a, data: await voice.read(a - start, b - a) }
    }))
    const ready = await Promise.all(jobs), zero = when()
    const STEP = 480 // Moving values are set a hundred times a second.
    for (const { t, h, a, data } of ready) {
      if (!data[0].length) continue
      const at = zero + (a - from) / RATE, buffer = new AudioBuffer({ numberOfChannels: 2, length: data[0].length, sampleRate: RATE }), node = this.ctx.createBufferSource()
      data.forEach((x, c) => buffer.copyToChannel(x as Float32Array<ArrayBuffer>, c))
      node.buffer = buffer
      let s = this.strips.get(h.clip.id)
      if (!s) this.strips.set(h.clip.id, (s = strip(this.ctx, h.clip, t.out)))
      node.connect(s.input)
      node.start(at)
      this.playing.add(node)
      node.onended = () => this.playing.delete(node)
      for (const [name, { param, to }] of Object.entries(s.set)) {
        const anim = h.clip.props[name], moving = name === 'volume' || !!anim.keys?.length
        const value = (f: number) => (name === 'volume' ? gainAt(h, f, fps) : to ? to(valueAt(anim, f - h.clip.start)) : valueAt(anim, f - h.clip.start))
        param.setValueAtTime(value(frame(a)), at)
        if (moving) for (let i = STEP; i <= data[0].length; i += STEP) param.linearRampToValueAtTime(value(frame(a + i)), at + i / RATE)
      }
    }
    // Ducking: listen to the other track's coming half second and lower this one while it speaks.
    for (const t of this.tracks) {
      if (!t.track.duck) continue
      const key = ready.filter((r) => r.t.track.id === t.track.duck), size = RATE / 20
      for (let i = 0; i < count; i += size) {
        let power = 0
        for (const { h, a, data } of key) {
          const g = gainAt(h, frame(from + i), fps)
          for (let k = Math.max(0, from + i - a), last = Math.min(data[0].length, from + i + size - a); k < last; k += 4) power += (data[0][k] * g) ** 2
        }
        const loud = Math.sqrt((power * 4) / size) > decibels(-38)
        t.duck.gain.setTargetAtTime(loud ? 0.22 : 1, zero + i / RATE, loud ? 0.06 : 0.35)
      }
    }
  }
  stop() {
    for (const n of this.playing) n.stop()
    this.playing.clear()
    this.out.disconnect()
  }
}

/** The whole project's sound, or a part of it. */
export async function mixdown(p: Project, from: number, frames: number, stop: AbortSignal, progress: (n: number) => void): Promise<AudioBuffer | undefined> {
  if (!audible(p).some((t) => heardOn(p, t.id).some((h) => h.from < from + frames && h.to > from))) return
  const total = Math.ceil((frames / p.fps) * RATE), ctx = new OfflineAudioContext(2, total, RATE), mixer = new Mixer(ctx, p), start = Math.round((from / p.fps) * RATE), CHUNK = RATE * 4
  mixer.out.connect(ctx.destination)
  const fill = async (n: number) => {
    if (n < total && !stop.aborted) await mixer.fill(start + n, Math.min(CHUNK, total - n), () => n / RATE)
    progress(Math.min(1, n / total))
  }
  await fill(0)
  // Where the browser can pause the render, sound is brought in a few seconds at a time instead of all at once.
  if ('suspend' in ctx) for (let n = CHUNK; n < total; n += CHUNK) void ctx.suspend((n - RATE / 2) / RATE).then(async () => {
    await fill(n)
    await ctx.resume()
  })
  else for (let n = CHUNK; n < total; n += CHUNK) await fill(n)
  const out = await ctx.startRendering()
  return stop.aborted ? undefined : out
}

/** The loudest and quietest point of every hundredth of a second, for drawing a waveform. */
export async function peaks(media: string, duration: number, stop: AbortSignal): Promise<Float32Array> {
  const file = pcm(media), out = new Float32Array(Math.ceil(duration * 100))
  await file.open()
  const { audio } = await opened(media)
  for await (const { buffer, timestamp } of new AudioBufferSink(audio!).buffers()) {
    if (stop.aborted) break
    const x = buffer.getChannelData(0), step = 100 / buffer.sampleRate
    for (let i = 0; i < x.length; i += 2) {
      const k = Math.floor(timestamp * 100 + i * step), v = Math.abs(x[i])
      if (k >= 0 && k < out.length && v > out[k]) out[k] = v
    }
  }
  return out
}
