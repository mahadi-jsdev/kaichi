import { EncodedPacketSink, ALL_FORMATS, BlobSource, Input, VideoSampleSink, type InputAudioTrack, type InputVideoTrack, type VideoSample } from 'mediabunny'
import type { Media, Seconds } from '@/core/types'
import { newId } from '@/core/timeline'
import type { Picture } from './compositor'

/*
 * Hardware video decoding crashes the graphics process on some Linux machines, so frames are decoded in software
 * and handed to WebGL as plain pixels.
 */
const DECODER = { hardwareAcceleration: 'prefer-software', optimizeForLatency: false } as const

export interface Opened {
  file: Blob
  video?: InputVideoTrack
  audio?: InputAudioTrack
  image?: ImageBitmap
}
const open = new Map<string, Promise<Opened>>()

async function read(file: Blob, kind?: Media['kind']): Promise<Opened> {
  if (kind === 'image' || (!kind && file.type.startsWith('image/'))) return { file, image: await createImageBitmap(file, { premultiplyAlpha: 'premultiply' }) }
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  return { file, video: (await input.getPrimaryVideoTrack()) ?? undefined, audio: (await input.getPrimaryAudioTrack()) ?? undefined }
}

/** Makes a file available to the player under its id. */
export function addFile(id: string, file: Blob, kind?: Media['kind']): Promise<Opened> {
  const o = read(file, kind)
  open.set(id, o)
  o.catch(() => open.delete(id))
  return o
}
export const opened = (id: string): Promise<Opened> => open.get(id) ?? Promise.reject(new Error('This file is missing.'))
export const hasFile = (id: string) => open.has(id)
export const forget = (id: string) => open.delete(id)

/** Looks at a file someone brought in. Throws a plain sentence when it can't be used. */
export async function inspect(file: File, id = newId('media')): Promise<Media> {
  const base = { id, name: file.name, size: file.size }
  let o: Opened
  try {
    o = await addFile(id, file)
  } catch {
    throw new Error(`${file.name} isn't a video, sound or picture this browser can open.`)
  }
  if (o.image) return { ...base, kind: 'image', duration: 0, width: o.image.width, height: o.image.height, fps: 0, hasAudio: false }
  const { video, audio } = o, canSee = video && (await video.canDecode()), canHear = audio && (await audio.canDecode())
  if (!canSee && !canHear) {
    forget(id)
    throw new Error(`${file.name} uses ${(await (video ?? audio)?.getCodec()) ?? 'a format'} that this browser can't decode.`)
  }
  if (!canHear) o.audio = undefined
  if (!canSee) {
    o.video = undefined
    return { ...base, kind: 'audio', duration: await audio!.computeDuration(), width: 0, height: 0, fps: 0, hasAudio: true }
  }
  const { averagePacketRate } = await video.computePacketStats(120)
  return { ...base, kind: 'video', duration: await video.computeDuration(), width: await video.getDisplayWidth(), height: await video.getDisplayHeight(), fps: averagePacketRate, hasAudio: !!canHear }
}

let stamps = 1

/**
 * Copies a decoded frame out of the decoder. Ordinary video keeps its own layout (brightness, then colour at half size),
 * which is a quarter of the work of converting it here; the graphics card turns it into RGB.
 */
async function toPixels(s: VideoSample, spare?: Uint8Array): Promise<Picture> {
  const frame = s.toVideoFrame(), rect = frame.visibleRect!, w = rect.width, h = rect.height
  // Display size can differ from the stored size when pixels aren't square; the shader stretches it back.
  const base = { stamp: stamps++, width: w, height: h, quarter: s.rotation / 90 }
  const room = (size: number) => (spare?.length === size ? spare : new Uint8Array(size))
  try {
    const { matrix, fullRange } = frame.colorSpace
    if ((frame.format === 'I420' || frame.format === 'NV12') && !matrix?.startsWith('bt2020')) {
      const pixels = room(frame.allocationSize({ rect }))
      await frame.copyTo(pixels, { rect })
      return { ...base, pixels, yuv: { paired: frame.format === 'NV12', hd: matrix ? matrix === 'bt709' : h > 576, full: !!fullRange } }
    }
    const pixels = room(w * h * 4)
    await frame.copyTo(pixels, { format: 'RGBX', colorSpace: 'srgb', rect })
    return { ...base, pixels }
  } catch {
    const c = new OffscreenCanvas(w, h).getContext('2d')!
    c.drawImage(frame, 0, 0, w, h)
    return { ...base, image: c.canvas }
  } finally {
    frame.close()
  }
}

/** Reads one clip's frames. Playing forward decodes each frame once; jumping starts again from the nearest key frame. */
export class FrameReader {
  private sink?: VideoSampleSink
  private packets?: EncodedPacketSink
  private flow?: AsyncGenerator<VideoSample, void, unknown>
  private now?: VideoSample
  private next?: VideoSample | null
  private picture?: Picture
  private shown?: VideoSample
  private back: VideoSample[] = []
  private queue: Promise<unknown> = Promise.resolve()
  private dead = false
  readonly media: string

  constructor(media: string) {
    this.media = media
  }

  /**
   * The picture at a moment. `backwards` keeps a short run of frames, since video can only be decoded forwards.
   * In a hurry, a picture from a little earlier is better than a late one.
   */
  at(t: Seconds, backwards = false, hurry = false): Promise<Picture | undefined> {
    const job = this.queue.then(() => (this.dead ? undefined : backwards ? this.reverse(t) : this.forward(t, hurry)))
    this.queue = job.catch(() => undefined)
    return job
  }

  private async open() {
    return (this.sink ??= new VideoSampleSink((await opened(this.media)).video!, DECODER))
  }
  private async jump(t: Seconds) {
    await this.flow?.return()
    this.now?.close()
    this.next?.close()
    const sink = await this.open()
    this.flow = sink.samples(Math.max(0, t))
    this.now = (await this.flow.next()).value ?? undefined
    // Past the last frame, or before the first: show the closest one.
    if (!this.now) {
      this.flow = sink.samples(Math.max(0, t - 1))
      for await (const s of this.flow) {
        this.now?.close()
        this.now = s
      }
      this.next = null
      return
    }
    this.next = (await this.flow.next()).value ?? null
  }
  /** Skipping ahead only pays when a key frame lies in between; otherwise the same frames would be decoded twice. */
  private async skips(t: Seconds) {
    if (!this.next || t < this.next.timestamp + 0.4) return false
    const { video } = await opened(this.media), key = await (this.packets ??= new EncodedPacketSink(video!)).getKeyPacket(t, { metadataOnly: true })
    return !!key && key.timestamp > this.next.timestamp
  }
  private async forward(t: Seconds, hurry: boolean) {
    const e = 1e-4, began = performance.now()
    if (!this.now || t < this.now.timestamp - e || (await this.skips(t))) await this.jump(t)
    while (this.next && this.next.timestamp <= t + e) {
      if (hurry && performance.now() - began > 50) break
      this.now?.close()
      this.now = this.next
      this.next = (await this.flow!.next()).value ?? null
    }
    return this.now && this.show(this.now)
  }
  private async reverse(t: Seconds) {
    if (!this.back.length || t < this.back[0].timestamp - 1e-4 || t > this.back[this.back.length - 1].timestamp + 0.2) {
      const sink = await this.open(), old = this.back
      this.back = []
      for await (const s of sink.samples(Math.max(0, t - 0.5), t + 1e-3)) this.back.push(s)
      old.forEach((s) => s.close())
    }
    const s = this.back.findLast((x) => x.timestamp <= t + 1e-4) ?? this.back[0]
    return s && this.show(s)
  }
  private async show(s: VideoSample) {
    if (this.shown === s && this.picture) return this.picture
    this.picture = await toPixels(s, this.picture?.pixels)
    this.shown = s
    return this.picture
  }
  close() {
    this.dead = true
    void this.queue.then(async () => {
      await this.flow?.return()
      this.now?.close()
      this.next?.close()
      this.back.forEach((s) => s.close())
      this.picture = undefined
    })
  }
}

const stills = new WeakMap<ImageBitmap, Picture>()
export async function still(id: string): Promise<Picture | undefined> {
  const { image } = await opened(id)
  if (!image) return
  let p = stills.get(image)
  if (!p) stills.set(image, (p = { stamp: stamps++, width: image.width, height: image.height, quarter: 0, image }))
  return p
}

/** Small pictures along a video, for the timeline and the media list. Hands them over as they are ready. */
export async function thumbnails(m: Media, count: number, height: number, got: (at: Seconds, image: ImageBitmap) => void, stop: AbortSignal) {
  const o = await opened(m.id)
  if (o.image) return got(0, await createImageBitmap(o.image, { resizeHeight: height, resizeWidth: Math.max(1, Math.round((o.image.width / o.image.height) * height)), resizeQuality: 'medium' }))
  if (!o.video) return
  const w = Math.max(1, Math.round((m.width / m.height) * height)), c = new OffscreenCanvas(w, height).getContext('2d', { willReadFrequently: true })!, sink = new VideoSampleSink(o.video, DECODER)
  const times = Array.from({ length: count }, (_, i) => ((i + 0.5) / count) * m.duration)
  let i = 0
  for await (const s of sink.samplesAtTimestamps(times)) {
    const at = times[i++]
    if (!s) continue
    s.draw(c, 0, 0, w, height)
    s.close()
    // Made from plain pixels, so they outlive a restart of the graphics driver.
    got(at, await createImageBitmap(c.getImageData(0, 0, w, height)))
    if (stop.aborted) return
  }
}
