import type { AudioEngine, ScheduledFrame } from '../audio/types'
import { MidiTake } from './midiTake'

export type RecordingState = 'idle' | 'armed' | 'recording'

export interface Take {
  id: number
  name: string
  startedAt: number
  durationMs: number
  /** Null when the browser cannot record audio. */
  audio: Blob | null
  midi: Uint8Array<ArrayBuffer>
}

export interface TakeRecorderOptions {
  engine: Pick<AudioEngine, 'canRecord' | 'startRecording' | 'stopRecording'>
  onState: (state: RecordingState, startedAt: number | null) => void
  now?: () => number
}

/** Records audio and MIDI together, starting on a bar line so both line up in a DAW. */
export class TakeRecorder {
  private readonly options: TakeRecorderOptions
  private readonly now: () => number
  private current: RecordingState = 'idle'
  private midi: MidiTake | null = null
  private startedAt = 0
  /** Resolves to true once audio is being captured. */
  private audioStart: Promise<boolean> = Promise.resolve(false)
  private nextId = 1

  constructor(options: TakeRecorderOptions) {
    this.options = options
    this.now = options.now ?? Date.now
  }

  get state(): RecordingState {
    return this.current
  }

  /** Waits for the next downbeat, then starts recording. */
  arm(): void {
    if (this.current === 'idle') this.setState('armed')
  }

  handleFrame(scheduled: ScheduledFrame): void {
    if (this.current === 'armed' && scheduled.frame.step === 0) {
      this.midi = new MidiTake()
      this.startedAt = this.now()
      this.audioStart = this.options.engine.canRecord
        ? this.options.engine.startRecording().then(
            () => true,
            () => false,
          )
        : Promise.resolve(false)
      this.setState('recording')
    }
    if (this.current === 'recording') this.midi?.add(scheduled)
  }

  /** Ends the take. Returns null when recording had only been armed. */
  async finish(): Promise<Take | null> {
    const { midi, startedAt } = this
    const wasRecording = this.current === 'recording'
    this.midi = null
    this.setState('idle')
    if (!wasRecording || !midi) return null
    const durationMs = this.now() - startedAt
    const audio = (await this.audioStart) ? await this.options.engine.stopRecording() : null
    const name = `crypto-fm-${fileStamp(startedAt)}`
    return { id: this.nextId++, name, startedAt, durationMs, audio, midi: midi.encode(name) }
  }

  private setState(state: RecordingState): void {
    this.current = state
    this.options.onState(state, state === 'recording' ? this.startedAt : null)
  }
}

/** Local time as YYYYMMDD-HHMMSS. */
function fileStamp(time: number): string {
  const d = new Date(time)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

/** File extension for the container the browser recorded into. */
export function audioExtension(mimeType: string): string {
  if (mimeType.includes('mp4')) return 'm4a'
  if (mimeType.includes('ogg')) return 'ogg'
  return 'webm'
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  // Give the browser time to start the download before releasing the data.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
