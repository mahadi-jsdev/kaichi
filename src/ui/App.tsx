import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { FolderOpen, Keyboard, Moon, PanelLeft, PanelRight, Redo2, Scissors, Settings2, Sun, Undo2 } from 'lucide-react'
import { pressed, run } from '@/store/commands'
import { openDialog, useDialogs } from '@/store/dialogs'
import { addToTimeline, edit, get, say, set, useEditor } from '@/store/editor'
import { bringIn, newProject, start } from '@/store/session'
import { Do } from './bits'
import { Dialogs } from './Dialogs'
import { Inspector } from './Inspector'
import { Library, pickFiles } from './Library'
import { Timeline } from './Timeline'
import { useView } from './view'
import { Viewer } from './Viewer'

export function App() {
  const [welcome, setWelcome] = useState(false), [over, setOver] = useState(false), dim = useView((s) => s.dim), side = useView((s) => s.side), depth = useRef(0)
  useEffect(() => {
    void start().then((opened) => setWelcome(!opened))
  }, [])
  useEffect(() => {
    document.documentElement.classList.toggle('dim', dim)
    localStorage.setItem('kaichi-dim', dim ? '1' : '')
  }, [dim])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement, typing = el.matches('input:not([type=range],[type=checkbox],[type=color]),textarea,select,[contenteditable]')
      if (useDialogs.getState().open || typing) return
      const c = pressed(e)
      if (!c) return
      // Arrows belong to a focused slider or tab, and Enter or Space to a focused button.
      if (/^Arrow/.test(e.key) && el.matches('input,[role=tab],[role=slider]')) return
      if (e.key === ' ' && el.matches('button,summary,input[type=checkbox]') && !el.matches('.play')) return
      e.preventDefault()
      void c.run()
    }
    const paste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])]
      if (files.length) void bringIn(files).then((ids) => addToTimeline(ids))
    }
    const stop = (e: Event) => e.preventDefault()
    addEventListener('keydown', key)
    addEventListener('paste', paste)
    addEventListener('gesturestart', stop)
    return () => {
      removeEventListener('keydown', key)
      removeEventListener('paste', paste)
      removeEventListener('gesturestart', stop)
    }
  }, [])

  return (
    <div className={`app side-${side}`} onDragEnter={(e) => { if (e.dataTransfer.types.includes('Files')) { depth.current++; setOver(true) } }} onDragLeave={() => { if (over && --depth.current <= 0) { depth.current = 0; setOver(false) } }} onDragOver={(e) => e.preventDefault()} onDropCapture={() => { depth.current = 0; setOver(false) }} onDrop={(e) => {
      if (e.defaultPrevented || !e.dataTransfer.files.length) return e.preventDefault()
      e.preventDefault()
      setWelcome(false)
      const empty = !Object.keys(get().project.clips).length
      void bringIn([...e.dataTransfer.files]).then((ids) => empty && ids.length && addToTimeline(ids, 0))
    }}>
      <Top />
      <Library />
      <Viewer />
      <Inspector />
      <Timeline />
      {over && <div className="dropping">Drop to add your files</div>}
      {welcome && <Welcome onDone={() => setWelcome(false)} />}
      <Dialogs />
      <Notice />
    </div>
  )
}

function Top() {
  const { name, saving, ready, past, future } = useEditor(useShallow((s) => ({ name: s.project.name, saving: s.saving, ready: s.ready, past: s.past.at(-1)?.label, future: s.future[0]?.label }))), { dim, side } = useView(useShallow((s) => ({ dim: s.dim, side: s.side })))
  const show = (which: 'library' | 'inspector') => useView.setState({ side: side === which ? 'none' : which })
  return (
    <header className="topbar">
      <h1><Scissors aria-hidden />Kaichi</h1>
      <button type="button" className="icon narrow" aria-label="Library" aria-pressed={side === 'library'} onClick={() => show('library')}><PanelLeft /></button>
      <button type="button" className="icon narrow" aria-label="Clip settings" aria-pressed={side === 'inspector'} onClick={() => show('inspector')}><PanelRight /></button>
      <Do id="projects" icon={<FolderOpen />} />
      <input className="title" value={name} aria-label="Project name" onChange={(e) => edit('Rename project', (p) => ({ ...p, name: e.target.value }))} />
      <span className="saved" role="status">{!ready ? 'Opening…' : saving === 'saving' ? 'Saving…' : saving === 'failed' ? 'Not saved: this browser has no room left' : 'Saved on this computer'}</span>
      <div className="group end">
        <button type="button" className="icon" disabled={!past} aria-label={`Undo ${past ?? ''}`} title={past ? `Undo ${past.toLowerCase()} (Ctrl Z)` : 'Nothing to undo'} onClick={() => run('undo')}><Undo2 /></button>
        <button type="button" className="icon" disabled={!future} aria-label={`Redo ${future ?? ''}`} title={future ? `Redo ${future.toLowerCase()} (Ctrl Shift Z)` : 'Nothing to redo'} onClick={() => run('redo')}><Redo2 /></button>
        <button type="button" className="icon" aria-label="Project settings" title="Project settings" onClick={() => openDialog('settings')}><Settings2 /></button>
        <Do id="shortcuts" icon={<Keyboard />} />
        <button type="button" className="icon" aria-label={dim ? 'Light room' : 'Dark room'} title={dim ? 'Light room' : 'Dark room'} onClick={() => useView.setState({ dim: !dim })}>{dim ? <Sun /> : <Moon />}</button>
        <Do id="export" label="Export" />
      </div>
    </header>
  )
}

function Welcome({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false), able = 'VideoDecoder' in window && 'AudioDecoder' in window
  return (
    <div className="welcome" role="dialog" aria-label="Welcome">
      <div className="pattern">
        <h2>Cut something.</h2>
        <p>Kaichi is a video editor that runs in this tab. Your files stay on your computer: nothing is uploaded, and there is no account.</p>
        {able ? <div className="row-actions">
          <button type="button" className="main" disabled={busy} autoFocus onClick={() => {
            setBusy(true)
            void import('@/store/sample').then((m) => m.openSample()).then(onDone, () => { setBusy(false); say('The sample could not be loaded. Check your connection, or open your own video.', 'problem') })
          }}>{busy ? 'Opening the sample…' : 'Try it with a sample'}</button>
          <button type="button" onClick={() => pickFiles('video/*,audio/*,image/*,.mkv,.mov', (f) => { onDone(); void newProject().then(() => bringIn(f)).then((ids) => addToTimeline(ids, 0)) })}>Open my own video</button>
          <button type="button" className="quiet" onClick={() => { onDone(); void newProject() }}>Start empty</button>
        </div> : <p><strong>This browser can't open video for editing. Try the newest version of Chrome or Edge on a computer.</strong></p>}
      </div>
    </div>
  )
}

function Notice() {
  const notice = useEditor((s) => s.notice)
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => set({ notice: undefined }), notice.kind === 'problem' ? 9000 : 4000)
    return () => clearTimeout(id)
  }, [notice])
  return <div className="notices" role="status" aria-live="polite">{notice && <p key={notice.id} className={notice.kind}>{notice.text}<button type="button" className="quiet" onClick={() => set({ notice: undefined })}>Close</button></p>}</div>
}
