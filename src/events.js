import { SCALES, isAudible } from './model.js';

/**
 * Seconds since beat zero. Swing moves the midpoint of each pair of 16ths,
 * keeping every eighth-note boundary and the overall tempo fixed.
 */
export function stepTime(index, bpm, swing = 0) {
  const delayed = index % 2 === 1 ? swing / 100 : 0;
  return ((index + delayed) * 15) / bpm;
}

export function patternSeconds(project) {
  return 240 / project.bpm;
}

export function arrangement(project, patternIndex, mode) {
  return mode === 'song' ? [...project.chain] : [patternIndex];
}

// For a diatonic root these options give the usual stacked thirds, including
// diminished triads. Pentatonic and chromatic roots can use a suspension or
// sixth when the scale has no suitable third or fifth. Keep the written bass
// note exactly as entered, even if it lies outside the project's key.
const THIRDS = [3, 4, 5, 2];
const FIFTHS = [7, 6, 8, 9];

export function chordNotes(project, note) {
  const scale = SCALES[project.scale];
  const root = (note - project.root + 12) % 12;
  const inScale = (interval) => scale.includes((root + interval) % 12);
  return [note, note + THIRDS.find(inScale), note + FIFTHS.find(inScale)];
}

// Stateless 32-bit mixer. The same bar and grid address always resolve to the
// same random draw, regardless of render order, seek position or muted lanes.
function mixSeed(value) {
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  return (value ^ (value >>> 16)) >>> 0;
}

/**
 * Expand one grid column for live playback, WAV rendering and MIDI export.
 * barIndex counts bars since playback began, including repeated patterns.
 * Offsets are relative to the swung onset returned by stepTime. All times are
 * seconds. Pitch and velocity stay raw so the receiver can apply track tuning
 * and gain exactly once.
 */
export function eventsForStep(project, patternIndex, stepIndex, barIndex = 0) {
  const { bpm, swing } = project;
  const { lanes } = project.patterns[patternIndex];
  const onset = stepTime(stepIndex, bpm, swing);
  const span = stepTime(stepIndex + 1, bpm, swing) - onset;
  const barSeed = Math.imul(barIndex + 1, 0x9e3779b9);
  const events = [];

  for (let track = 0; track < lanes.length; track++) {
    const step = lanes[track][stepIndex];
    if (!step || !isAudible(project, track)) continue;

    // Reserve separate slots for the probability draw and each attack's
    // sound seed. One draw admits or rejects the entire group of repeats.
    const address = (patternIndex * 8 + track) * 16 + stepIndex;
    const key = barSeed + address * 8;
    if (mixSeed(key) / 0x100000000 >= step.chance) continue;

    const subdivision = span / step.ratchet;
    const duration = stepTime(stepIndex + step.length, bpm, swing) - onset;
    for (let hit = 0; hit < step.ratchet; hit++) {
      const offset = hit * subdivision;
      // Only the final attack carries a sustained note into subsequent steps.
      const length = hit === step.ratchet - 1 ? duration - offset : subdivision;
      events.push({
        track,
        note: step.note,
        velocity: step.velocity,
        length,
        offset,
        seed: mixSeed(key + hit + 1),
      });
    }
  }
  return events.sort((a, b) => a.offset - b.offset || a.track - b.track);
}
