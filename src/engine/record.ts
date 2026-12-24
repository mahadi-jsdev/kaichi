export type Source = 'voice' | 'camera' | 'screen'

/** Records the microphone, the camera, or the screen with the microphone, and gives back a file. */
export async function record(source: Source, onEnd: (file: File) => void, onProblem: (text: string) => void) {
  const mic = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
  const streams: MediaStream[] = []
  if (source === 'screen') {
    streams.push(await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true }))
    // The screen alone is still worth recording if the microphone is refused.
    await navigator.mediaDevices.getUserMedia({ audio: mic }).then((s) => streams.push(s), () => undefined)
  } else streams.push(await navigator.mediaDevices.getUserMedia({ audio: mic, video: source === 'camera' ? { width: { ideal: 1920 }, height: { ideal: 1080 } } : false }))

  const ctx = new AudioContext(), meter = ctx.createAnalyser(), mix = ctx.createMediaStreamDestination()
  for (const s of streams) if (s.getAudioTracks().length) {
    const node = ctx.createMediaStreamSource(s)
    node.connect(mix)
    node.connect(meter)
  }
  const stream = new MediaStream([...streams.flatMap((s) => s.getVideoTracks()), ...mix.stream.getAudioTracks()])
  const type = (source === 'voice' ? ['audio/webm;codecs=opus', 'audio/mp4'] : ['video/webm;codecs=vp9,opus', 'video/webm', 'video/mp4']).find((t) => MediaRecorder.isTypeSupported(t))
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 12e6, audioBitsPerSecond: 160e3 }), parts: Blob[] = []
  const close = () => {
    streams.forEach((s) => s.getTracks().forEach((t) => t.stop()))
    if (ctx.state !== 'closed') void ctx.close()
  }
  let wanted = true
  recorder.ondataavailable = (e) => void (e.data.size && parts.push(e.data))
  recorder.onerror = () => onProblem('The recording stopped because of a problem with the device.')
  recorder.onstop = () => {
    close()
    const kind = type?.split(';')[0] ?? 'video/webm', name = { voice: 'Voice', camera: 'Camera', screen: 'Screen' }[source]
    if (wanted) onEnd(new File(parts, `${name} ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.${kind.includes('mp4') ? 'mp4' : 'webm'}`, { type: kind }))
  }
  // "Stop sharing" in the browser's own bar ends the recording too.
  stream.getVideoTracks()[0]?.addEventListener('ended', () => recorder.state !== 'inactive' && recorder.stop())
  recorder.start(1000)
  const x = new Float32Array(1024)
  return {
    stream,
    level: () => {
      meter.getFloatTimeDomainData(x)
      return x.reduce((n, v) => Math.max(n, Math.abs(v)), 0)
    },
    stop: () => recorder.state !== 'inactive' && recorder.stop(),
    cancel: () => {
      wanted = false
      if (recorder.state !== 'inactive') recorder.stop()
      else close()
    },
  }
}
