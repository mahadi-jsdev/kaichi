/** Positions and lengths on the timeline are whole frames. Positions inside a media file are seconds. */
export type Frames = number
export type Seconds = number

export type Ease = 'linear' | 'hold' | 'in' | 'out' | 'both' | readonly [number, number, number, number]

export interface Key {
  /** Frames from the start of the clip. A key can lie outside the clip after a trim, so its curve keeps its shape. */
  t: Frames
  v: number
  /** How the value travels from this key to the next. */
  ease: Ease
}

/** A number that can change over time. */
export interface Anim {
  v: number
  keys?: Key[]
}

export interface Media {
  id: string
  kind: 'video' | 'audio' | 'image'
  name: string
  duration: Seconds
  width: number
  height: number
  fps: number
  hasAudio: boolean
  size: number
}

export const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'hard-light', 'add', 'subtract', 'difference', 'darken', 'lighten', 'dodge', 'burn', 'colour', 'luminosity'] as const
export type Blend = (typeof BLENDS)[number]

export const TRANSITIONS = ['dissolve', 'dip-black', 'dip-white', 'wipe', 'slide', 'push', 'zoom', 'spin', 'iris', 'blur', 'glitch', 'luma'] as const
export type TransitionType = (typeof TRANSITIONS)[number]

export interface Transition {
  type: TransitionType
  length: Frames
  /** Direction in degrees, for the kinds that travel. */
  angle: number
}

export interface Effect {
  id: string
  type: string
  on: boolean
  props: Record<string, Anim>
}

export interface Mask {
  shape: 'rect' | 'ellipse' | 'path'
  invert: boolean
  props: Record<'x' | 'y' | 'w' | 'h' | 'rotate' | 'round' | 'feather', Anim>
  /** For a drawn path: points from 0 to 1 across the picture. */
  points?: [number, number][]
}

export type Curve = [number, number][]

export interface Grade {
  on: boolean
  props: Record<string, Anim>
  curves: Record<'rgb' | 'r' | 'g' | 'b', Curve>
  /** A look-up table from the project's list, by id. */
  lut?: string
}

export interface TextStyle {
  text: string
  font: string
  weight: number
  italic: boolean
  size: number
  colour: string
  align: 'left' | 'center' | 'right'
  tracking: number
  leading: number
  outline: number
  outlineColour: string
  shadow: number
  box: boolean
  boxColour: string
  /** Widest a line may get, as a share of the picture. */
  width: number
  animIn: string
  animOut: string
  /** How long each of those takes, in seconds. */
  animTime: number
  /** Captions made from speech: the frame each word starts on, so the spoken word can light up. */
  times?: number[]
  highlight?: string
}

export type ClipKind = 'video' | 'audio' | 'image' | 'text' | 'solid' | 'adjust'

export interface Clip {
  id: string
  kind: ClipKind
  track: string
  name: string
  start: Frames
  length: Frames
  media?: string
  /** The earliest second of the file this clip uses, whichever way it plays. */
  from: Seconds
  speed: Anim
  reverse: boolean
  /** Lets the voice go higher or lower with the speed instead of keeping its pitch. */
  loosePitch?: boolean
  /** Clips with the same link move, trim and split together, like a picture and its sound. */
  link?: string
  off?: boolean
  props: Record<string, Anim>
  blend: Blend
  fit: 'contain' | 'cover' | 'stretch'
  flipX?: boolean
  flipY?: boolean
  effects: Effect[]
  grade?: Grade
  mask?: Mask
  text?: TextStyle
  colour?: string
  /** Runs across the cut with the clip before, or fades in from nothing when there is none. */
  enter?: Transition
  /** Only used when no clip follows directly. */
  exit?: Transition
}

export interface Track {
  id: string
  kind: 'video' | 'audio'
  name: string
  muted: boolean
  solo: boolean
  locked: boolean
  hidden: boolean
  volume: number
  /** Lower this track when another one speaks: that track's id. */
  duck?: string
  /** Holds subtitles, so they can be edited as a list and saved as SRT. */
  captions?: boolean
}

export interface Marker {
  id: string
  at: Frames
  name: string
}

export interface Lut {
  id: string
  name: string
  size: number
  /** Red changes fastest, as in a .cube file. */
  data: number[]
}

export interface Project {
  version: 1
  id: string
  name: string
  width: number
  height: number
  fps: number
  background: string
  media: Record<string, Media>
  /** From the top layer down; audio tracks come last. */
  tracks: Track[]
  clips: Record<string, Clip>
  markers: Marker[]
  luts: Record<string, Lut>
}
