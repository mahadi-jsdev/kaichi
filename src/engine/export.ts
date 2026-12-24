import { AudioBufferSource, BufferTarget, canEncodeAudio, canEncodeVideo, CanvasSource, MkvOutputFormat, MovOutputFormat, Mp4OutputFormat, Output, StreamTarget, WavOutputFormat, WebMOutputFormat, type AudioCodec, type VideoCodec } from 'mediabunny'
import { setFps } from '@/core/timeline'
import type { Frames, Project } from '@/core/types'
import { Compositor, needs } from './compositor'
import { loudness } from './dsp'
import { Pictures } from './player'
import { mixdown, RATE } from './sound'
import { fontsFor } from './text'

export const FORMATS = {
  mp4: { label: 'MP4', video: ['avc', 'hevc', 'av1'], audio: ['aac'] },
  webm: { label: 'WebM', video: ['vp9', 'av1', 'vp8'], audio: ['opus'] },
  mov: { label: 'MOV', video: ['avc', 'hevc'], audio: ['aac'] },
  mkv: { label: 'MKV', video: ['avc', 'hevc', 'vp9', 'av1'], audio: ['opus', 'aac'] },
  gif: { label: 'GIF', video: [], audio: [] },
  wav: { label: 'WAV, sound only', video: [], audio: ['pcm-s16'] },
} as const satisfies Record<string, { label: string; video: readonly VideoCodec[]; audio: readonly AudioCodec[] }>
export type Format = keyof typeof FORMATS
export const CODEC_NAMES: Partial<Record<VideoCodec, string>> = { avc: 'H.264', hevc: 'H.265', vp8: 'VP8', vp9: 'VP9', av1: 'AV1' }

export interface ExportSettings {
  format: Format
  codec?: VideoCodec
  width: number
  height: number
  fps: number
  /** Bits per second. */
  bitrate: number
  audioBitrate: number
  from: Frames
  to: Frames
  /** Brings the loudness to this level, in LUFS. */
  loudness?: number
}

export const usableCodecs = async (format: Format, width: number, height: number): Promise<VideoCodec[]> => {
  const all = [...FORMATS[format].video] as VideoCodec[], ok = await Promise.all(all.map((c) => canEncodeVideo(c, { width, height })))
  return all.filter((_, i) => ok[i])
}

/** A sensible bitrate: about a tenth of a bit for every pixel shown, less for newer codecs. */
export const suggestedBitrate = (w: number, h: number, fps: number, codec?: VideoCodec, quality = 1) => Math.round((w * h * Math.min(60, fps) * 0.1 * quality * (codec === 'av1' ? 0.55 : codec === 'hevc' || codec === 'vp9' ? 0.7 : 1)) / 1e5) * 1e5

export interface Progress {
  stage: 'sound' | 'picture' | 'finishing'
  done: number
  frame?: Frames
}

/** Writes the project to a file. With `sink` it streams to disk; otherwise the file is returned. */
export async function exportProject(original: Project, s: ExportSettings, stop: AbortSignal, progress: (p: Progress) => void, sink?: FileSystemWritableFileStream): Promise<Blob | undefined> {
  const k = s.fps / original.fps, p = s.fps === original.fps ? original : setFps(original, s.fps), from = Math.round(s.from * k), count = Math.max(1, Math.round((s.to - s.from) * k))
  const format = FORMATS[s.format], quit = () => {
    if (stop.aborted) throw new DOMException('Stopped', 'AbortError')
  }
  progress({ stage: 'sound', done: 0 })
  await fontsFor(p)
  const sound = format.audio.length ? await mixdown(p, from, count, stop, (n) => progress({ stage: 'sound', done: n })) : undefined
  quit()
  if (sound) level(sound, s.loudness)
  if (s.format === 'wav' && !sound) throw new Error('There is no sound to export.')
  if (s.format === 'gif') return gif(p, s, from, count, stop, progress)

  const target = sink ? new StreamTarget(sink as unknown as WritableStream, { chunked: true }) : new BufferTarget()
  const output = new Output({ target, format: s.format === 'mp4' ? new Mp4OutputFormat({ fastStart: sink ? false : 'in-memory' }) : s.format === 'mov' ? new MovOutputFormat() : s.format === 'mkv' ? new MkvOutputFormat() : s.format === 'wav' ? new WavOutputFormat() : new WebMOutputFormat() })
  let compositor: Compositor | undefined
  const pictures = new Pictures()
  try {
    let video: CanvasSource | undefined, audio: AudioBufferSource | undefined
    if (s.format !== 'wav') {
      const canvas = new OffscreenCanvas(s.width, s.height)
      compositor = new Compositor(canvas)
      video = new CanvasSource(canvas, { codec: s.codec!, bitrate: s.bitrate, keyFrameInterval: 2, latencyMode: 'quality' })
      output.addVideoTrack(video, { frameRate: s.fps })
    }
    if (sound) {
      const wanted = format.audio as readonly AudioCodec[]
      let codec: AudioCodec | undefined
      for (const c of wanted) codec ??= (await canEncodeAudio(c, { numberOfChannels: 2, sampleRate: RATE, bitrate: s.audioBitrate })) ? c : undefined
      if (!codec && wanted.includes('aac')) {
        ;(await import('@mediabunny/aac-encoder')).registerAacEncoder()
        codec = 'aac'
      }
      if (!codec) throw new Error('This browser cannot write sound in this format.')
      audio = new AudioBufferSource({ codec, bitrate: s.audioBitrate })
      output.addAudioTrack(audio)
    }
    output.setMetadataTags({ title: p.name })
    await output.start()
    // Sound and picture go in side by side, a second at a time, so the file never has to be rearranged.
    let heard = 0
    const hear = async (until: number) => {
      while (audio && sound && heard < Math.min(until, sound.length)) {
        const n = Math.min(RATE, sound.length - heard), part = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: RATE })
        for (let c = 0; c < 2; c++) part.copyToChannel(sound.getChannelData(c).subarray(heard, heard + n), c)
        await audio.add(part)
        heard += n
      }
    }
    if (video && compositor) for (let i = 0; i < count; i++) {
      quit()
      const frame = from + i
      compositor.render(p, frame, await pictures.get(p, needs(p, frame)))
      if (compositor.lost) throw new Error('The graphics card stopped answering. Close other heavy tabs and export again.')
      await video.add(i / s.fps, 1 / s.fps)
      await hear(((i + 1) / s.fps) * RATE)
      if (i % 5 === 0) progress({ stage: 'picture', done: i / count, frame: i })
    }
    await hear(Infinity)
    progress({ stage: 'finishing', done: 1 })
    await output.finalize()
    return target instanceof BufferTarget ? new Blob([target.buffer!], { type: await output.getMimeType() }) : undefined
  } catch (e) {
    if (output.state !== 'finalized') await output.cancel().catch(() => undefined)
    throw e
  } finally {
    pictures.close()
    compositor?.stop()
  }
}

/** Brings the sound to the wanted loudness, but never lets a peak go over the top. */
function level(b: AudioBuffer, wanted?: number) {
  const ch = [b.getChannelData(0), b.getChannelData(1)], now = wanted === undefined ? 0 : loudness(ch)
  const peak = ch.reduce((n, x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), n), 0)
  let g = wanted === undefined || !Number.isFinite(now) ? 1 : 10 ** ((wanted - now) / 20)
  if (peak * g > 0.98) g = 0.98 / peak
  if (g !== 1) for (const x of ch) for (let i = 0; i < x.length; i++) x[i] *= g
}

async function gif(p: Project, s: ExportSettings, from: Frames, count: Frames, stop: AbortSignal, progress: (p: Progress) => void): Promise<Blob> {
  const { GIFEncoder, quantize, applyPalette } = await import('gifenc'), compositor = new Compositor(new OffscreenCanvas(s.width, s.height)), pictures = new Pictures(), out = GIFEncoder()
  try {
    let shown = 0
    for (let i = 0; i < count; i++) {
      if (stop.aborted) throw new DOMException('Stopped', 'AbortError')
      compositor.render(p, from + i, await pictures.get(p, needs(p, from + i)))
      const pixels = compositor.read(s.width, s.height)!
      // Grain gives a frame thousands of nearly equal shades. Grouping them coarsely first looks the same and is up to 40 times faster.
      const palette = quantize(pixels, 256, { format: 'rgb444' })
      // GIF counts in hundredths of a second, so the rounding is spread over the frames.
      const next = Math.round(((i + 1) / s.fps) * 100)
      out.writeFrame(applyPalette(pixels, palette), s.width, s.height, { palette, delay: (next - shown) * 10 })
      shown = next
      progress({ stage: 'picture', done: i / count, frame: i })
      await new Promise((r) => setTimeout(r))
    }
    out.finish()
    return new Blob([out.bytes() as Uint8Array<ArrayBuffer>], { type: 'image/gif' })
  } finally {
    pictures.close()
    compositor.stop()
  }
}

/** One frame as a picture. */
export async function stillImage(p: Project, frame: Frames, type: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png'): Promise<Blob> {
  const canvas = new OffscreenCanvas(p.width, p.height), compositor = new Compositor(canvas), pictures = new Pictures()
  try {
    await fontsFor(p)
    compositor.render(p, frame, await pictures.get(p, needs(p, frame)))
    return await canvas.convertToBlob({ type, quality: 0.95 })
  } finally {
    pictures.close()
    compositor.stop()
  }
}
