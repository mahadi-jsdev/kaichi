import { duration, end, sourceAt } from '@/core/timeline'
import type { Clip, Frames, Project } from '@/core/types'
import { Compositor, layersAt, needs, type Need, type Picture } from './compositor'
import { FrameReader, still } from './media'
import { Mixer, RATE } from './sound'

/** Fetches the pictures a moment needs. Shared by the preview and the export. */
export class Pictures {
  private readers = new Map<string, { reader: FrameReader; used: number }>()
  private turn = 0

  private reader(c: Clip) {
    let r = this.readers.get(c.id)
    if (r && r.reader.media !== c.media) {
      r.reader.close()
      r = undefined
    }
    if (!r) this.readers.set(c.id, (r = { reader: new FrameReader(c.media!), used: 0 }))
    r.used = this.turn
    return r.reader
  }
  async get(p: Project, wanted: Need[], hurry = false): Promise<Map<string, Picture>> {
    this.turn++
    const got = await Promise.all(wanted.filter(({ clip }) => clip.media).map(async ({ clip, at }) => {
      const m = p.media[clip.media!]
      try {
        const picture = m?.kind === 'image' ? await still(m.id) : await this.reader(clip).at(Math.min(Math.max(0, m.duration - 1e-3), Math.max(0, sourceAt(clip, at + 0.5, p.fps))), clip.reverse, hurry)
        return picture && ([clip.id, picture] as const)
      } catch {
        return undefined // A missing file leaves a hole; the rest of the picture still shows.
      }
    }))
    for (const [id, r] of this.readers) if (this.readers.size > 8 && r.used < this.turn - 60) this.drop(id)
    return new Map(got.filter((x) => !!x))
  }
  /** Opens a clip a little before it plays, so the cut doesn't wait. */
  warm(p: Project, c: Clip, at: Frames) {
    if (c.media && p.media[c.media]?.kind === 'video' && !this.readers.has(c.id)) void this.reader(c).at(Math.max(0, sourceAt(c, at, p.fps)), c.reverse).catch(() => undefined)
  }
  private drop(id: string) {
    this.readers.get(id)?.reader.close()
    this.readers.delete(id)
  }
  close() {
    for (const id of [...this.readers.keys()]) this.drop(id)
  }
}

export interface PlayerState {
  frame: Frames
  playing: boolean
  /** 1 is normal; negative plays backwards. Sound plays only at 1. */
  rate: number
}

export class Player {
  private compositor: Compositor
  private pictures = new Pictures()
  private project: () => Project
  private changed: (s: PlayerState) => void
  private state: PlayerState = { frame: 0, playing: false, rate: 1 }
  private busy = false
  private again = false
  private audio?: AudioContext
  private meter?: AnalyserNode[]
  private mixer?: Mixer
  private run = 0
  private clock: () => Frames = () => 0
  loop?: { from: Frames; to: Frames }
  range: { from?: Frames; to?: Frames } = {}
  looping = false
  volume = 1
  /** Called after every picture, for the scopes. */
  drawn?: () => void
  stats = { drawn: 0, late: 0 }

  constructor(canvas: HTMLCanvasElement, project: () => Project, changed: (s: PlayerState) => void) {
    this.compositor = new Compositor(canvas)
    this.project = project
    this.changed = changed
    const steps = this.compositor.warm(), step = () => void (steps.next().done || setTimeout(step, 4))
    setTimeout(step, 600)
  }
  get playing() {
    return this.state.playing
  }
  get frame() {
    return this.state.frame
  }
  private set(s: Partial<PlayerState>) {
    this.state = { ...this.state, ...s }
    this.changed(this.state)
  }

  /** Draws the current moment. If a drawing is under way, the newest one waits its turn and the rest are skipped. */
  draw = async (): Promise<void> => {
    if (this.busy) return void (this.again = true)
    this.busy = true
    try {
      do {
        this.again = false
        const p = this.project(), { frame } = this.state, pictures = await this.pictures.get(p, needs(p, frame), this.playing)
        this.compositor.render(p, frame, pictures)
        this.stats.drawn++
        this.drawn?.()
      } while (this.again)
    } finally {
      this.busy = false
    }
  }

  seek(frame: Frames) {
    frame = Math.max(0, Math.round(frame))
    if (frame === this.state.frame && !this.playing) return
    this.set({ frame })
    if (this.playing) void this.start()
    void this.draw()
  }

  play(rate = 1) {
    const p = this.project(), last = this.range.to ?? duration(p)
    if (!duration(p)) return
    if (rate > 0 && this.state.frame >= last - 1) this.set({ frame: this.range.from ?? 0 })
    this.set({ playing: true, rate })
    void this.start()
  }
  pause() {
    this.run++
    this.hush()
    this.set({ playing: false, rate: 1 })
    // While playing, a slow picture may lag behind; standing still, it is always the exact one.
    void this.draw()
  }
  /** After an edit while playing: pick up the new sound from where we are. */
  refresh(sound: boolean) {
    if (this.playing && sound) void this.start()
    else if (!this.playing) void this.draw()
  }

  private hush() {
    this.mixer?.stop()
    this.mixer = undefined
  }

  private async start() {
    const run = ++this.run, p = this.project(), first = this.state.frame, { rate } = this.state
    this.hush()
    if (rate === 1) {
      if (!this.audio) {
        this.audio = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' })
        const split = this.audio.createChannelSplitter(2)
        this.meter = [0, 1].map((c) => {
          const m = this.audio!.createAnalyser()
          m.fftSize = 2048
          split.connect(m, c)
          return m
        })
        this.master = this.audio.createGain()
        this.master.connect(split)
        this.master.connect(this.audio.destination)
      }
      const ctx = this.audio, mixer = new Mixer(ctx, p)
      this.master!.gain.value = this.volume
      await ctx.resume()
      this.mixer = mixer
      mixer.out.connect(this.master!)
      const from = Math.round((first / p.fps) * RATE), CHUNK = RATE / 2
      let zero = 0
      await mixer.fill(from, CHUNK, () => (zero = ctx.currentTime + 0.06))
      if (run !== this.run) return mixer.stop()
      // What we hear is slightly behind the audio clock; the picture waits for it.
      const late = ctx.outputLatency || ctx.baseLatency || 0
      this.clock = () => first + Math.max(0, ctx.currentTime - zero - late) * p.fps
      void (async () => {
        for (let n = CHUNK; run === this.run; n += CHUNK) {
          await mixer.fill(from + n, CHUNK, () => zero + n / RATE)
          while (run === this.run && zero + (n + CHUNK) / RATE - ctx.currentTime > 1.2) await new Promise((r) => setTimeout(r, 60))
        }
      })()
    } else {
      const zero = performance.now()
      this.clock = () => first + ((performance.now() - zero) / 1000) * p.fps * rate
    }
    const tick = () => {
      if (run !== this.run) return
      const now = this.project(), from = this.range.from ?? 0, to = this.range.to ?? duration(now), frame = Math.floor(this.clock() + 1e-6)
      if (rate > 0 ? frame >= to : frame <= from) {
        if (this.looping) {
          this.set({ frame: rate > 0 ? from : to - 1 })
          return void this.start()
        }
        this.set({ frame: rate > 0 ? Math.max(0, to - 1) : from })
        return this.pause()
      }
      if (frame !== this.state.frame) {
        this.stats.late += Math.max(0, Math.abs(frame - this.state.frame) - Math.max(1, Math.abs(rate)))
        this.set({ frame })
        void this.draw()
        const soon = frame + p.fps
        for (const c of Object.values(now.clips)) if (c.kind === 'video' && c.start > frame && c.start - (c.enter?.length ?? 0) <= soon && end(c) > frame) this.pictures.warm(now, c, -Math.floor((c.enter?.length ?? 0) / 2))
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }
  private master?: GainNode
  setVolume(v: number) {
    this.volume = v
    if (this.master) this.master.gain.value = v
  }
  /** Highest level just now, left and right, from 0 to 1 and beyond when it clips. */
  levels(): [number, number] {
    if (!this.playing || !this.meter) return [0, 0]
    const x = new Float32Array(2048)
    return this.meter.map((m) => {
      m.getFloatTimeDomainData(x)
      let top = 0
      for (const v of x) top = Math.max(top, Math.abs(v))
      return top
    }) as [number, number]
  }
  read = (w: number, h: number) => this.compositor.read(w, h)
  layers = () => layersAt(this.project(), this.state.frame)
  get lost() {
    return this.compositor.lost
  }
  stop() {
    this.run++
    this.hush()
    this.pictures.close()
    this.compositor.stop()
    void this.audio?.close()
  }
}
