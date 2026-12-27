/** Pulseforge v1. Indices start at zero. Times are seconds unless stated otherwise. */
export type Scale = 'minor' | 'major' | 'pentatonic' | 'dorian';
export type TrackId = 'kick' | 'snare' | 'hat' | 'perc' | 'bass' | 'chord' | 'lead' | 'bell';
export type Style = 'electro' | 'house' | 'hiphop' | 'breaks' | 'trap' | 'ambient';
export type PlaybackMode = 'pattern' | 'song';

type Eight<T> = [T, T, T, T, T, T, T, T];

export interface TrackInfo {
  readonly id: TrackId;
  readonly name: string;
  readonly zh: string;
  readonly color: string;
  /** Default MIDI pitch, also the MIDI export pitch for drum tracks. */
  readonly base: number;
}

export const TRACKS: Readonly<Eight<TrackInfo>>;
export const ROOTS: readonly ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const SCALES: Readonly<Record<Scale, readonly number[]>>;

export interface Track {
  /** 0–1 */
  volume: number;
  /** -1 (left) to 1 (right) */
  pan: number;
  mute: boolean;
  solo: boolean;
  /** Whole semitones, -12 to 12 */
  tune: number;
  /** 0–1 */
  decay: number;
  /** 0–1 */
  tone: number;
  /** 0–1 */
  send: number;
}

export interface Step {
  /** MIDI pitch, integer 12–108 */
  note: number;
  /** 0.01–1 */
  velocity: number;
  /** Integer count of sixteenth notes, 1–16 */
  length: number;
  /** Trigger probability for the entire step, 0–1 */
  chance: number;
  /** Attacks inside this step, integer 1–4 */
  ratchet: number;
}

/** Sixteen cells. A rest is explicitly null. */
export type Lane = [...Eight<Step | null>, ...Eight<Step | null>];

export interface Pattern {
  lanes: Eight<Lane>;
}

export interface Project {
  version: 1;
  /** Nonblank, 1–48 Unicode code points */
  title: string;
  /** Integer 40–240 */
  bpm: number;
  /** Delay of each odd step in percent of one step, integer 0–70 */
  swing: number;
  /** Index into ROOTS, integer 0–11 */
  root: number;
  scale: Scale;
  /** 0–1 */
  master: number;
  /** 0–1 */
  delay: number;
  /** 0–1 */
  reverb: number;
  /** 0–1 */
  cutoff: number;
  tracks: Eight<Track>;
  patterns: Eight<Pattern>;
  /** 1–64 pattern indices, each 0–7 */
  chain: number[];
}

export function createProject(): Project;
/** Applies defaults. Use validateProject to check numeric ranges after editing. */
export function createStep(trackIndex: number, overrides?: Partial<Step>): Step;
/** Returns a clean copy containing only v1 fields. Throws on invalid input. */
export function validateProject(raw: unknown): Project;
export function isAudible(project: Project, trackIndex: number): boolean;
export function noteName(note: number): string;

export interface StepEvent {
  /** Zero-based track index */
  track: number;
  /** Untransposed MIDI note. Chords are represented by their root. */
  note: number;
  /** Velocity before applying track gain */
  velocity: number;
  /** Seconds, including swing and ratchet subdivision */
  length: number;
  /** Seconds relative to the swung start of this step */
  offset: number;
  /** Deterministic unsigned 32-bit synthesis seed */
  seed: number;
}

/** Absolute step onset in seconds. Swing defaults to zero. */
export function stepTime(index: number, bpm: number, swing?: number): number;
export function patternSeconds(project: Project): number;
/** Returns a new array with a single pattern or the entire chain. */
export function arrangement(project: Project, patternIndex: number, mode: PlaybackMode): number[];
export function chordNotes(project: Project, note: number): [number, number, number];
/** barIndex counts played bars, including repeats. Defaults to zero. */
export function eventsForStep(
  project: Project, patternIndex: number, stepIndex: number, barIndex?: number,
): StepEvent[];

export const STYLES: readonly { readonly id: Style; readonly name: string }[];

export interface GenerateOptions {
  /** Safe integer or nonempty string of up to 128 UTF-16 code units. Default 1. */
  seed?: number | string;
  /** Default electro */
  style?: Style;
  /** 0–1, default 0.5 */
  density?: number;
  /** 0–1, default 0 */
  variation?: number;
  /** Track indices to rewrite. Defaults to all eight. Other lanes are copied. */
  tracks?: readonly number[];
}

/** Returns a new pattern without modifying the project. */
export function generatePattern(project: Project, patternIndex: number, options?: GenerateOptions): Pattern;

export const EXAMPLE_SCORE: string;
/** Reads one pattern. Omitted lanes are filled with rests. */
export function parseScore(text: string): Pattern;
export function formatScore(pattern: Pattern): string;

export interface MidiOptions {
  /** Integer 1–8, default 1 */
  loops?: number;
}

export interface MidiImport {
  project: Project;
  warnings: string[];
}

/** Standard MIDI File format 1 in a fresh, non-shared buffer suitable for Blob.
 * The pattern index is ignored in song mode. */
export function encodeMidi(
  project: Project, patternIndex: number, mode: PlaybackMode, options?: MidiOptions,
): Uint8Array & { readonly buffer: ArrayBuffer };
/** Reads SMF format 0 or 1, up to 4 MiB. */
export function decodeMidi(bytes: Uint8Array): Project;
/** Also reports any detected truncation or simplification. */
export function decodeMidiWithInfo(bytes: Uint8Array): MidiImport;

export interface Preset {
  readonly id: string;
  readonly title: string;
  readonly genre: string;
  readonly description: string;
  readonly bpm: number;
  /** Each call creates an independent mutable project. */
  create(): Project;
}

export const PRESETS: readonly Preset[];
