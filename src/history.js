import { validateProject } from './model.js';

const LIMIT = 100;

// Only called on fresh, validated trees. All records of a given kind have the
// same keys. Frozen, unchanged branches can be shared across history entries.
function snapshot(value, previous) {
  if (value === null || typeof value !== 'object') return value;
  let unchanged = previous != null && (!Array.isArray(value) || previous.length === value.length);
  for (const key of Object.keys(value)) {
    value[key] = snapshot(value[key], previous?.[key]);
    if (value[key] !== previous?.[key]) unchanged = false;
  }
  return unchanged ? previous : Object.freeze(value);
}

function equal(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) && a.length !== b.length) return false;
  return Object.keys(a).every(key => equal(a[key], b[key]));
}

/**
 * Synchronous edits are atomic, including when a callback or validation throws.
 * Pass a fresh group key for each continuous gesture (e.g. one slider drag).
 * A snapshot exposed via .project stays safe to use during an async export.
 */
export class History {
  #past = [];
  #future = [];
  #current;
  #group = null;

  constructor(project) {
    this.reset(project);
  }

  get project() { return this.#current; }
  get canUndo() { return this.#past.length > 0; }
  get canRedo() { return this.#future.length > 0; }

  reset(project) {
    this.#current = snapshot(validateProject(project));
    this.#past.length = 0;
    this.#future.length = 0;
    this.#group = null;
  }

  edit(fn, group = null) {
    const draft = validateProject(this.#current);
    fn(draft);
    // Validate again because fn may have inserted objects owned by the caller.
    const next = snapshot(validateProject(draft), this.#current);
    if (next === this.#current) return false;

    this.#future.length = 0;
    if (group === null || group !== this.#group) {
      this.#past.push(this.#current);
      if (this.#past.length > LIMIT) this.#past.shift();
    } else if (equal(next, this.#past.at(-1))) {
      // Dragging back to the original value should leave no empty undo step.
      this.#current = this.#past.pop();
      this.#group = null;
      return true;
    }
    this.#current = next;
    this.#group = group;
    return true;
  }

  undo() {
    if (!this.canUndo) return false;
    this.#future.push(this.#current);
    this.#current = this.#past.pop();
    this.#group = null;
    return true;
  }

  redo() {
    if (!this.canRedo) return false;
    this.#past.push(this.#current);
    this.#current = this.#future.pop();
    this.#group = null;
    return true;
  }
}
