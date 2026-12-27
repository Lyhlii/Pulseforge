// Public, synchronous ESM surface. Keep this graph free of UI, audio devices,
// build-time substitutions and third-party dependencies.
export {
  ROOTS, SCALES, TRACKS,
  createProject, createStep, isAudible, noteName, validateProject,
} from './model.js';
export { arrangement, chordNotes, eventsForStep, patternSeconds, stepTime } from './events.js';
export { generatePattern, STYLES } from './generate.js';
export { EXAMPLE_SCORE, formatScore, parseScore } from './score.js';
export { decodeMidi, decodeMidiWithInfo, encodeMidi } from './midi.js';
export { PRESETS } from './presets.js';
