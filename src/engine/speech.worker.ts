import { pipeline, type AutomaticSpeechRecognitionPipeline, type ProgressInfo } from '@huggingface/transformers'

/** Turns speech into words on this computer. Only the model is downloaded; the sound never leaves. */
let ready: { model: string; run: Promise<AutomaticSpeechRecognitionPipeline> } | undefined

self.onmessage = async ({ data }: MessageEvent<{ sound: Float32Array; model: string; language?: string; translate: boolean }>) => {
  try {
    if (ready?.model !== data.model) {
      const sizes = new Map<string, [number, number]>()
      ready = {
        model: data.model,
        run: pipeline('automatic-speech-recognition', data.model, {
          dtype: 'q8',
          device: 'wasm',
          progress_callback: (p: ProgressInfo) => {
            if (p.status !== 'progress') return
            sizes.set(p.file, [p.loaded, p.total])
            const [a, b] = [...sizes.values()].reduce(([x, y], [l, t]) => [x + l, y + t], [0, 0])
            postMessage({ kind: 'model', done: a / b, bytes: b })
          },
        }),
      }
    }
    const run = await ready.run, WINDOW = 30 * 16000, STEP = 26 * 16000, words: { text: string; from: number; to: number }[] = []
    // Half-minute pieces that overlap a little; words from the overlap are kept once.
    for (let at = 0; at < data.sound.length; at += STEP) {
      const piece = data.sound.subarray(at, at + WINDOW), base = at / 16000
      if (piece.length < 4000) break
      if (piece.some((v) => Math.abs(v) > 0.01)) {
        const out = await run(piece, { return_timestamps: 'word', language: data.language, task: data.translate ? 'translate' : 'transcribe' })
        const last = words.at(-1)?.to ?? -1
        for (const c of (Array.isArray(out) ? out[0] : out).chunks ?? []) {
          const from = base + c.timestamp[0], to = base + (c.timestamp[1] ?? c.timestamp[0] + 0.3)
          if (from >= last - 0.05 && !/^\s*[[(♪].*[\])♪]\s*$/.test(c.text)) words.push({ text: c.text, from, to: Math.max(to, from + 0.05) })
        }
      }
      postMessage({ kind: 'words', done: Math.min(1, (at + STEP) / data.sound.length) })
    }
    postMessage({ kind: 'done', words })
  } catch (e) {
    ready = undefined
    postMessage({ kind: 'failed', text: e instanceof Error ? e.message : String(e) })
  }
}
