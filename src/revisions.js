import { validateProject } from './model.js';

const SETTINGS = ['title', 'bpm', 'swing', 'root', 'scale', 'master', 'delay', 'reverb', 'cutoff'];
const TRACK_FIELDS = ['volume', 'pan', 'mute', 'solo', 'tune', 'decay', 'tone', 'send'];

// Each v1 path has just one value shape: primitive, flat Step or null, or chain.
function same(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((value, i) => value === b[i]);
  return Object.keys(a).every(field => a[field] === b[field]);
}

// Only walk validated snapshots. Order is independent of input key order,
// with numeric indices so that step 10 follows step 9.
function changes(base, next) {
  const result = [];
  for (const field of SETTINGS) {
    const before = base[field], after = next[field];
    if (before !== after) result.push({ kind: 'setting', path: `/${field}`, field, before, after });
  }
  for (const [track, mix] of base.tracks.entries()) {
    for (const field of TRACK_FIELDS) {
      const before = mix[field], after = next.tracks[track][field];
      if (before !== after) {
        result.push({ kind: 'track', path: `/tracks/${track}/${field}`, track, field, before, after });
      }
    }
  }
  for (const [pattern, { lanes }] of base.patterns.entries()) {
    for (const [track, lane] of lanes.entries()) {
      const other = next.patterns[pattern].lanes[track];
      for (const [step, before] of lane.entries()) {
        const after = other[step];
        if (!same(before, after)) {
          result.push({
            kind: 'step', path: `/patterns/${pattern}/lanes/${track}/${step}`,
            pattern, track, step, before, after,
          });
        }
      }
    }
  }
  if (!same(base.chain, next.chain)) {
    result.push({ kind: 'chain', path: '/chain', before: base.chain, after: next.chain });
  }
  return result;
}

/** Return detached v1 changes in setting, track, step, chain order. */
export function compareProjects(base, next) {
  return changes(validateProject(base), validateProject(next));
}

// A caller's pointer only selects a known change. All write coordinates come
// from our own traversal, never from parsing an external string.
function write(project, { kind, field, track, pattern, step, after }) {
  switch (kind) {
    case 'setting': project[field] = after; break;
    case 'track': project.tracks[track][field] = after; break;
    case 'step': project.patterns[pattern].lanes[track][step] = after; break;
    case 'chain': project.chain = after; break;
  }
}

function byPath(diff) {
  return new Map(diff.map(change => [change.path, change]));
}

/** Apply an iterable of exact changed pointers, allowing repeated selections. */
export function applyChanges(base, next, paths) {
  const project = validateProject(base);
  const available = byPath(changes(project, validateProject(next)));
  if (typeof paths === 'string' || typeof paths?.[Symbol.iterator] !== 'function') {
    throw new TypeError('请提供可迭代的变更路径列表');
  }
  for (const path of paths) {
    if (typeof path !== 'string') throw new TypeError('变更路径必须是字符串');
    const change = available.get(path);
    if (!change) throw new RangeError(`该路径不在变更列表中：${JSON.stringify(path)}`);
    write(project, change);
  }
  return project;
}

/** Merge independent edits. A competing edit to any one cell or the entire
 * chain is a conflict, and no partial project is returned. */
export function mergeProjects(base, ours, theirs) {
  const original = validateProject(base);
  const project = validateProject(ours);
  const incoming = validateProject(theirs);
  const local = byPath(changes(original, project));
  const conflicts = [];
  for (const change of changes(original, incoming)) {
    const own = local.get(change.path);
    if (!own) {
      write(project, change);
    } else if (!same(own.after, change.after)) {
      conflicts.push({ ...change, ours: own.after, theirs: change.after });
    }
  }
  return { project: conflicts.length ? null : project, conflicts };
}
