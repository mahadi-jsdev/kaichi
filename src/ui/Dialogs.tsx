import { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Camera, FolderOpen, Mic, MonitorUp, Plus, Trash2 } from 'lucide-react'
import type { VideoCodec } from 'mediabunny'
import { clock, groupWords } from '@/core/files'
import { duration } from '@/core/timeline'
import { CODEC_NAMES, exportProject, FORMATS, suggestedBitrate, usableCodecs, type Format, type Progress } from '@/engine/export'
import { record, type Source } from '@/engine/record'
import { mixdown } from '@/engine/sound'
import { addCues, captionsOf } from '@/store/captions'
import { COMMANDS, keyLabel } from '@/store/commands'
import { useDialogs, openDialog } from '@/store/dialogs'
import * as disk from '@/store/disk'
import { addToTimeline, get, range, say, useEditor } from '@/store/editor'
import { bringIn, download, newProject, openProject, player } from '@/store/session'
import { Choice, Modal, Slider, Tick } from './bits'
import { ProjectPanel } from './Inspector'
import { pickFiles } from './Library'

export function Dialogs() {
  const open = useDialogs((s) => s.open), close = () => openDialog()
  if (open === 'export') return <ExportDialog onClose={close} />
  if (open === 'projects') return <Projects onClose={close} />
  if (open === 'keys') return <Keys onClose={close} />
  if (open === 'record') return <Recorder onClose={close} />
  if (open === 'transcribe') return <Transcribe onClose={close} />
  if (open === 'settings') return <Modal title="Project settings" onClose={close}><ProjectPanel /></Modal>
  return null
}

const megabytes = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(n > 1e7 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`)
const time = (s: number) => (s < 60 ? `${Math.max(1, Math.round(s))} seconds` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`)

function ExportDialog({ onClose }: { onClose: () => void }) {
  const p = useEditor((s) => s.project), { inPoint, outPoint } = useEditor(useShallow((s) => ({ inPoint: s.inPoint, outPoint: s.outPoint }))), marked = inPoint !== undefined || outPoint !== undefined
  const [format, setFormat] = useState<Format>('mp4'), [height, setHeight] = useState(0), [fps, setFps] = useState(p.fps), [quality, setQuality] = useState(1), [only, setOnly] = useState(marked), [level, setLevel] = useState('')
  const [codecs, setCodecs] = useState<VideoCodec[]>([]), [codec, setCodec] = useState<VideoCodec>(), [job, setJob] = useState<{ stop: AbortController; progress: Progress; began: number; now: number }>(), [result, setResult] = useState<{ blob?: Blob; name: string; took: number }>(), [problem, setProblem] = useState<string>()
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2), k = height ? height / Math.min(p.width, p.height) : format === 'gif' ? Math.min(1, 480 / p.width) : 1, w = even(p.width * k), h = even(p.height * k), rate = format === 'gif' ? Math.min(fps, 15) : fps
  const part = only && marked ? range() : { from: 0, to: duration(p) }, seconds = (part.to - part.from) / p.fps, bitrate = suggestedBitrate(w, h, rate, codec, quality)
  useEffect(() => {
    let live = true
    void usableCodecs(format, w, h).then((list) => {
      if (!live) return
      setCodecs(list)
      setCodec((c) => (c && list.includes(c) ? c : list[0]))
    })
    return () => void (live = false)
  }, [format, w, h])

  const start = async () => {
    const stop = new AbortController(), began = performance.now(), name = `${p.name.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'Video'}.${format}`
    let sink: FileSystemWritableFileStream | undefined
    // Long videos go straight to disk where the browser allows it, so they never have to fit in memory.
    if ('showSaveFilePicker' in window && format !== 'gif' && (seconds * bitrate) / 8 > 200e6) {
      try {
        sink = await (await (window as unknown as { showSaveFilePicker: (o: object) => Promise<FileSystemFileHandle> }).showSaveFilePicker({ suggestedName: name })).createWritable()
      } catch {
        return
      }
    }
    player?.pause()
    setProblem(undefined)
    setJob({ stop, progress: { stage: 'sound', done: 0 }, began, now: began })
    try {
      const blob = await exportProject(p, { format, codec, width: w, height: h, fps: rate, bitrate, audioBitrate: 192000, ...part, loudness: level ? +level : undefined }, stop.signal, (progress) => setJob((j) => j && { ...j, progress, now: performance.now() }), sink)
      setResult({ blob, name, took: (performance.now() - began) / 1000 })
      if (blob) download(blob, name)
    } catch (e) {
      if (!stop.signal.aborted) setProblem(e instanceof Error ? e.message : 'The export stopped.')
    }
    setJob(undefined)
  }
  const url = useMemo(() => (result?.blob && format === 'gif' ? URL.createObjectURL(result.blob) : undefined), [result, format])

  if (job) {
    const { stage, done } = job.progress, left = done > 0.03 && stage === 'picture' ? ((job.now - job.began) / 1000 / done) * (1 - done) : 0
    return (
      <Modal title="Exporting" onClose={() => { job.stop.abort(); onClose() }}>
        <p>{stage === 'sound' ? 'Mixing the sound' : stage === 'picture' ? `Drawing frame ${job.progress.frame} of ${Math.round(seconds * rate)}` : 'Finishing the file'}</p>
        <progress max={1} value={stage === 'sound' ? done * 0.05 : 0.05 + done * 0.95} aria-label="Export progress" />
        <p className="note" role="status">{left ? `About ${time(left)} left. ` : ''}Keep this tab open.</p>
        <footer><button type="button" onClick={() => job.stop.abort()}>Stop</button></footer>
      </Modal>
    )
  }
  if (result) return (
    <Modal title="Exported" onClose={onClose}>
      {url && <img className="result" src={url} alt="The exported GIF" />}
      <p>{result.name}{result.blob ? `, ${megabytes(result.blob.size)}` : ''}. It took {time(result.took)} for {time(seconds)} of video.</p>
      <footer><button type="button" onClick={() => setResult(undefined)}>Export again</button>{result.blob && <button type="button" className="main" onClick={() => download(result.blob!, result.name)}>Save again</button>}</footer>
    </Modal>
  )
  const short = Math.min(p.width, p.height), sizes = [2160, 1440, 1080, 720, 480, 360].filter((n) => n !== short && n <= Math.max(1080, short * 2))
  return (
    <Modal title="Export" onClose={onClose}>
      <Choice label="File" value={format} options={(Object.keys(FORMATS) as Format[]).map((f) => [f, FORMATS[f].label] as const)} onChange={setFormat} />
      {format !== 'wav' && (
        <>
          {format !== 'gif' && codec && <Choice label="Codec" value={codec} options={codecs.map((c) => [c, CODEC_NAMES[c] ?? c] as const)} onChange={setCodec} />}
          <Choice label="Size" value={String(height)} options={[['0', format === 'gif' ? `Small, ${w}×${h}` : `Same as project, ${p.width}×${p.height}`], ...sizes.map((n) => [String(n), `${n}p`] as const)]} onChange={(v) => setHeight(+v)} />
          <Choice label="Frames a second" value={String(fps)} options={[24, 25, 30, 50, 60].map((n) => [String(n), String(n)] as const)} onChange={(v) => setFps(+v)} />
          {format !== 'gif' && <Slider s={{ name: 'q', label: 'Quality', min: 0.3, max: 3, start: 1, step: 0.1, unit: '×' }} value={quality} onChange={setQuality} onDone={() => undefined} />}
        </>
      )}
      {format !== 'gif' && <Choice label="Loudness" value={level} options={[['', 'As mixed'], ['-14', 'YouTube and Spotify, −14 LUFS'], ['-16', 'Podcasts, −16 LUFS'], ['-23', 'European TV, −23 LUFS']]} onChange={setLevel} />}
      {marked && <Tick label="Only the marked part" on={only} onChange={setOnly} />}
      {problem && <p className="problem" role="alert">{problem}</p>}
      {format !== 'gif' && format !== 'wav' && !codecs.length && <p className="problem">This browser can't write {FORMATS[format].label} at {w}×{h}. Try WebM or a smaller size.</p>}
      <p className="note">{seconds > 0 ? `${clock(part.to - part.from, p.fps)} long${format === 'gif' || format === 'wav' ? '' : `, about ${megabytes((seconds * (bitrate + 192000)) / 8)}`}. Made on this computer.` : 'Put something on the timeline first.'}</p>
      <footer><button type="button" className="main" disabled={seconds <= 0 || (!['gif', 'wav'].includes(format) && !codec)} onClick={() => void start()}>Export {FORMATS[format].label.split(',')[0]}</button></footer>
    </Modal>
  )
}

function Projects({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<disk.Saved[]>(), [sure, setSure] = useState<string>(), here = useEditor((s) => s.project.id), [space, setSpace] = useState<string>()
  const read = () => void disk.saved().then(setList, () => setList([]))
  useEffect(() => {
    read()
    void navigator.storage?.estimate?.().then((e) => e.usage && setSpace(megabytes(e.usage)))
  }, [])
  const go = (job: Promise<unknown>) => void job.then(onClose, (e) => say(e instanceof Error ? e.message : 'That did not work.', 'problem'))
  return (
    <Modal title="Projects" onClose={onClose} wide>
      <div className="row-actions">
        <button type="button" className="main" onClick={() => go(newProject())}><Plus />New project</button>
        <button type="button" onClick={() => go(import('@/store/sample').then((m) => m.openSample()))}>Open the sample</button>
        <button type="button" onClick={() => pickFiles('.kaichi', ([f]) => go(disk.unpack(f).then(openProject)), false)}><FolderOpen />Open a project file</button>
        <button type="button" onClick={() => void disk.pack(get().project).then((b) => download(b, `${get().project.name}.kaichi`))}>Save a copy as a file</button>
      </div>
      <ul className="projects">
        {list?.map((s) => (
          <li key={s.project.id} className={s.project.id === here ? 'now' : ''}>
            <button type="button" onClick={() => go(openProject(s.project))}>
              <Cover blob={s.cover} />
              <strong>{s.project.name}</strong>
              <span>{clock(duration(s.project), s.project.fps).slice(3, 8)}, {new Date(s.at).toLocaleDateString([], { day: 'numeric', month: 'short' })}</span>
            </button>
            {s.project.id !== here && (sure === s.project.id
              ? <button type="button" className="danger" onClick={() => void disk.eraseProject(s.project.id, get().project).then(read)}>Delete for good</button>
              : <button type="button" className="icon" aria-label={`Delete ${s.project.name}`} onClick={() => setSure(s.project.id)}><Trash2 /></button>)}
          </li>
        ))}
      </ul>
      {list && !list.length && <p className="note">Nothing saved yet. Projects save themselves as you work.</p>}
      <p className="note">Projects and their files are kept in this browser on this computer{space ? `, using ${space}` : ''}. Clearing the site's data removes them, so save a copy of anything important.</p>
    </Modal>
  )
}
function Cover({ blob }: { blob?: Blob }) {
  const url = useMemo(() => (blob ? URL.createObjectURL(blob) : undefined), [blob])
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])
  return url ? <img src={url} alt="" /> : <span className="blank" />
}

function Keys({ onClose }: { onClose: () => void }) {
  const [find, setFind] = useState(''), groups = Map.groupBy(COMMANDS.filter((c) => `${c.label} ${c.keys?.join(' ')}`.toLowerCase().includes(find.toLowerCase())), (c) => c.group)
  return (
    <Modal title="Everything you can do" onClose={onClose} wide>
      <input type="search" autoFocus placeholder="Find a command" aria-label="Find a command" value={find} onChange={(e) => setFind(e.target.value)} />
      <div className="keys-list">
        {[...groups].map(([name, list]) => (
          <section key={name}>
            <h3>{name}</h3>
            {list.map((c) => (
              <button key={c.id} type="button" onClick={() => { onClose(); setTimeout(() => c.run()) }}>
                {c.label}
                <span>{c.keys?.map((k) => <kbd key={k}>{keyLabel(k)}</kbd>)}</span>
              </button>
            ))}
          </section>
        ))}
      </div>
      <p className="note">On the timeline: hold Ctrl or ⌘ and scroll to zoom, hold Alt while dragging a clip to copy it, and hold Alt on a cut to roll it.</p>
    </Modal>
  )
}

function Recorder({ onClose }: { onClose: () => void }) {
  const [live, setLive] = useState<Awaited<ReturnType<typeof record>>>(), [problem, setProblem] = useState<string>(), [seconds, setSeconds] = useState(0), bar = useRef<HTMLElement>(null), video = useRef<HTMLVideoElement>(null), [along, setAlong] = useState(false)
  useEffect(() => {
    if (!live) return
    if (video.current) video.current.srcObject = live.stream
    const began = performance.now()
    let id = 0
    const tick = () => {
      setSeconds(Math.floor((performance.now() - began) / 1000))
      if (bar.current) bar.current.style.transform = `scaleX(${Math.min(1, Math.sqrt(live.level()))})`
      id = requestAnimationFrame(tick)
    }
    tick()
    return () => {
      cancelAnimationFrame(id)
      live.cancel()
    }
  }, [live])
  const begin = async (source: Source) => {
    setProblem(undefined)
    const at = get().frame
    try {
      const r = await record(source, (file) => void bringIn([file]).then((ids) => { addToTimeline(ids, at); player?.pause(); onClose() }), setProblem)
      setLive(r)
      if (along && source === 'voice') player?.play()
    } catch (e) {
      setProblem(e instanceof DOMException && e.name === 'NotAllowedError' ? 'The browser was not allowed to record. Allow it in the address bar and try again.' : e instanceof DOMException && e.name === 'NotFoundError' ? 'No microphone or camera was found.' : 'Recording could not start.')
    }
  }
  return (
    <Modal title="Record" onClose={onClose}>
      {live ? (
        <>
          {live.stream.getVideoTracks().length > 0 && <video ref={video} className="result" muted autoPlay playsInline />}
          <p className="recording" role="status">Recording, {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</p>
          <div className="level"><i ref={bar} /></div>
          <footer><button type="button" onClick={onClose}>Throw away</button><button type="button" className="main" onClick={live.stop}>Stop and add</button></footer>
        </>
      ) : (
        <>
          <div className="sources">
            <button type="button" onClick={() => void begin('voice')}><Mic />Voice</button>
            <button type="button" onClick={() => void begin('camera')}><Camera />Camera</button>
            <button type="button" onClick={() => void begin('screen')}><MonitorUp />Screen</button>
          </div>
          <Tick label="Play the video while I record my voice" on={along} onChange={setAlong} />
          <p className="note">The recording goes on the timeline at the playhead. It stays on this computer. Wear headphones if you play the video.</p>
        </>
      )}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </Modal>
  )
}

const LANGUAGES = [['', 'Work it out'], ['english', 'English'], ['bengali', 'Bangla'], ['hindi', 'Hindi'], ['arabic', 'Arabic'], ['spanish', 'Spanish'], ['french', 'French'], ['german', 'German'], ['portuguese', 'Portuguese'], ['japanese', 'Japanese'], ['chinese', 'Chinese']] as const
const MODELS = [['onnx-community/whisper-tiny_timestamped', 'Quick, about 45 MB'], ['onnx-community/whisper-base_timestamped', 'Better, about 80 MB'], ['onnx-community/whisper-small_timestamped', 'Best, about 250 MB']] as const
let listener: Worker | undefined
function Transcribe({ onClose }: { onClose: () => void }) {
  const [model, setModel] = useState<string>(MODELS[0][0]), [language, setLanguage] = useState<string>(''), [translate, setTranslate] = useState(false), [stage, setStage] = useState<{ text: string; done: number }>(), [problem, setProblem] = useState<string>(), stop = useRef(new AbortController()), had = useEditor((s) => captionsOf(s.project).length > 0)
  useEffect(() => () => {
    stop.current.abort()
    // Closing the dialog drops the work, and the worker with it.
    listener?.terminate()
    listener = undefined
  }, [])
  const begin = async () => {
    setProblem(undefined)
    stop.current = new AbortController()
    const p = get().project, music = p.tracks.filter((t) => t.kind === 'audio')
    setStage({ text: 'Listening to the sound', done: 0 })
    const mix = await mixdown({ ...p, tracks: music.map((t) => ({ ...t, duck: undefined })) }, 0, duration(p), stop.current.signal, () => undefined).catch(() => undefined)
    if (stop.current.signal.aborted) return
    if (!mix) {
      setStage(undefined)
      return setProblem('There is no sound on the timeline. Tracks that are muted are left out.')
    }
    // Speech recognition wants one channel at 16 kHz.
    const down = new OfflineAudioContext(1, Math.ceil(mix.duration * 16000), 16000), node = down.createBufferSource()
    node.buffer = mix
    node.connect(down.destination)
    node.start()
    const sound = (await down.startRendering()).getChannelData(0)
    if (stop.current.signal.aborted) return
    listener ??= new Worker(new URL('../engine/speech.worker.ts', import.meta.url), { type: 'module' })
    listener.onerror = () => { setStage(undefined); setProblem('Speech recognition could not start in this browser.') }
    listener.onmessage = ({ data }) => {
      if (data.kind === 'model') setStage({ text: `Getting the speech model, ${megabytes(data.bytes)}`, done: data.done })
      else if (data.kind === 'words') setStage({ text: 'Writing down the words', done: data.done })
      else if (data.kind === 'failed') {
        setStage(undefined)
        setProblem(navigator.onLine ? `Speech recognition stopped: ${data.text}` : 'The speech model has to be downloaded once. Connect to the internet and try again.')
      } else if (!data.words.length) {
        setStage(undefined)
        setProblem('No speech was heard. Muting the music track can help.')
      } else {
        addCues(groupWords(data.words), true)
        onClose()
      }
    }
    setStage({ text: 'Starting', done: 0 })
    listener.postMessage({ sound, model, language: language || undefined, translate }, [sound.buffer])
  }
  return (
    <Modal title="Captions from speech" onClose={onClose}>
      {stage ? (
        <>
          <p role="status">{stage.text}</p>
          <progress max={1} value={stage.done} aria-label={stage.text} />
          <footer><button type="button" onClick={onClose}>Stop</button></footer>
        </>
      ) : (
        <>
          <Choice label="Language" value={language} options={LANGUAGES} onChange={setLanguage} />
          <Choice label="Model" value={model} options={MODELS} onChange={setModel} />
          <Tick label="Translate to English" on={translate} onChange={setTranslate} />
          <p className="note">The model is downloaded once and then runs on this computer, so your sound isn't sent anywhere. Mute the music track first for better results.{had ? ' This replaces the captions you have now.' : ''} Check the words afterwards: it makes mistakes, more so in Bangla.</p>
          <footer><button type="button" className="main" onClick={() => void begin()}>Make captions</button></footer>
        </>
      )}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </Modal>
  )
}
