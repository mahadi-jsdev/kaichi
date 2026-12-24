import { create } from 'zustand'

export type Quality = 'auto' | 'full' | 'half' | 'quarter'
/** How the picture is being looked at; none of this is part of the project. */
export const useView = create<{
  quality: Quality
  guides: boolean
  zoom: number
  /** What a press on the picture does. */
  mode: 'move' | 'mask' | 'draw' | 'pick'
  picked?: (rgb: [number, number, number]) => void
  /** The effect that is left out while its colour is being picked. */
  without?: string
  dim: boolean
  scope: 'none' | 'histogram' | 'waveform' | 'parade' | 'vector'
  side: 'none' | 'library' | 'inspector'
}>(() => ({ quality: 'auto', guides: false, zoom: 1, mode: 'move', dim: localStorage.getItem('kaichi-dim') === '1', scope: 'none', side: 'none' }))

/** Goes up when the graphics driver restarts and canvases come back empty, so drawings know to repaint. */
export const useRepaint = create(() => 0)
document.addEventListener('contextrestored', () => useRepaint.setState((n) => n + 1, true), true)
