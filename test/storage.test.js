import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject, createStep } from '../src/model.js';
import { Library, MAX_PROJECT_BYTES, parseProject, serializeProject } from '../src/storage.js';

class MemoryStorage {
  data = new Map();
  get length() { return this.data.size; }
  key(index) { return [...this.data.keys()][index] ?? null; }
  getItem(key) { return this.data.get(key) ?? null; }
  setItem(key, text) { this.data.set(key, String(text)); }
  removeItem(key) { this.data.delete(key); }
}

function song(title = '霓虹 💿') {
  const project = createProject();
  project.title = title;
  project.patterns[1].lanes[4][8] = createStep(4, { note: 49, velocity: 0.6, ratchet: 3 });
  project.chain = [0, 1, 0, 2];
  return project;
}

test('portable files round-trip Unicode, accept a BOM and strip non-model fields', () => {
  const project = song();
  const text = serializeProject({ ...project, ui: { playing: true }, updated: 100 });
  assert.deepEqual(JSON.parse(text), project);
  assert.deepEqual(parseProject('\uFEFF' + text), project);
  const fromDisk = parseProject(JSON.stringify({ ...project, ['__proto__']: { bad: true } }));
  assert.deepEqual(fromDisk, project);
  assert.equal(fromDisk.bad, undefined);
});

test('malformed, incomplete and unsupported files are rejected', () => {
  for (const text of [null, 42, '', '  ', 'not json', '{', '[]', '{}', 'null']) {
    assert.throws(() => parseProject(text));
  }
  const project = song();
  project.version = 999;
  assert.throws(() => serializeProject(project));
  assert.throws(() => parseProject(JSON.stringify(project)));
});

test('byte cap counts UTF-8 and fits even the densest supported project', () => {
  const project = song();
  for (const pattern of project.patterns) {
    pattern.lanes.forEach((lane, i) => lane.fill(createStep(i, {
      velocity: 0.12345678901234567, chance: 0.12345678901234567, length: 16, ratchet: 4,
    })));
  }
  assert.deepEqual(parseProject(serializeProject(project)), project);
  const json = serializeProject(song());
  const pad = MAX_PROJECT_BYTES - new TextEncoder().encode(json).length;
  assert.deepEqual(parseProject(' '.repeat(pad) + json), song());
  assert.throws(() => parseProject(' '.repeat(pad + 1) + json), /1 MiB/);
  assert.throws(() => parseProject('曲'.repeat(Math.ceil(MAX_PROJECT_BYTES / 3))), /1 MiB/);
  assert.throws(() => parseProject('x'.repeat(MAX_PROJECT_BYTES + 1)), /1 MiB/);
});

test('saved projects and draft are independent snapshots across library instances', () => {
  const storage = new MemoryStorage();
  const a = new Library(storage);
  const b = new Library(storage);
  assert.deepEqual(a.list(), []);
  assert.equal(a.recover(), null);
  const original = song();
  const id = a.save(original);
  assert.equal(typeof id, 'string');
  original.title = '草稿';
  b.autosave(original);
  original.patterns[1].lanes[4][8].note = 55;
  assert.deepEqual(a.recover(), song('草稿'));
  assert.deepEqual(b.load(id), song());
  b.load(id).title = '修改返回值';
  assert.deepEqual(a.load(id), song());
  assert.equal(b.list().length, 1);
  b.remove(id);
  assert.deepEqual(a.list(), []);
  assert.throws(() => b.load(id), /找不到/);
  assert.deepEqual(a.recover(), song('草稿'));
});

test('same titles coexist and overwriting a selected id updates sorted metadata', t => {
  const library = new Library(new MemoryStorage());
  let timestamp = 1700000000000;
  t.mock.method(Date, 'now', () => timestamp);
  const a = library.save(song());
  timestamp += 1000;
  const b = library.save(song());
  assert.notEqual(a, b);
  assert.deepEqual(library.list().map(row => row.id), [b, a]);
  const updated = song('新版');
  updated.bpm = 145;
  timestamp += 1000;
  assert.equal(library.save(updated, a), a);
  assert.deepEqual(library.list(), [
    { id: a, title: '新版', bpm: 145, updated: timestamp },
    { id: b, title: song().title, bpm: song().bpm, updated: timestamp - 1000 },
  ]);
  assert.deepEqual(library.load(a), updated);
  assert.deepEqual(library.load(b), song());
});

test('rapid overwrites still change the saved-project revision on a coarse clock', t => {
  const storage = new MemoryStorage();
  const first = new Library(storage);
  const second = new Library(storage);
  t.mock.method(Date, 'now', () => 1700000000000);
  const id = first.save(song());
  const initial = first.list()[0].updated;
  second.save(song('新版'), id);
  const updated = first.list()[0].updated;
  first.save(song('第三版'), id);
  assert.ok(updated > initial);
  assert.ok(second.list()[0].updated > updated);
});

test('a stale window cannot replace another draft after both recovered the same slot', () => {
  const storage = new MemoryStorage();
  const a = new Library(storage);
  const b = new Library(storage);
  assert.equal(a.recover(), null);
  assert.equal(b.recover(), null);
  a.autosave(song('第一版'));
  assert.throws(() => b.autosave(song('第二版')), /其他窗口/);
  assert.throws(() => b.autosave(song('再次尝试')), /另存/);
  const id = b.save(song('第二版'));
  assert.deepEqual(a.load(id), song('第二版'));
  assert.deepEqual(b.recover(), song('第一版'));
  b.autosave(song('第三版'));
  assert.throws(() => a.autosave(song('第一版')), /其他窗口/);
  assert.deepEqual(b.recover(), song('第三版'));
  // Both tabs can converge without an unnecessary conflict or duplicate write.
  a.autosave(song('第三版'));
  a.autosave(song('第四版'));
  assert.deepEqual(b.recover(), song('第四版'));
});

test('clearing storage in a second window does not resurrect an old draft', () => {
  const storage = new MemoryStorage();
  const library = new Library(storage);
  library.autosave(song());
  storage.data.clear();
  assert.throws(() => library.autosave(song()), /其他窗口/);
  assert.equal(storage.length, 0);
  assert.equal(library.recover(), null);
  library.autosave(song('新工程'));
  assert.deepEqual(library.recover(), song('新工程'));
});

test('unreadable projects and drafts are isolated, counted and left untouched', () => {
  const storage = new MemoryStorage();
  const library = new Library(storage);
  library.autosave(song());
  const draftKey = storage.key(0);
  const bad = library.save(song());
  const corruptKey = storage.key(1);
  const good = library.save(song('完整工程'));
  storage.setItem('another-app', 'unrelated');
  for (const invalid of ['{', 'null', '{"updated": 42}', '{"project":{}}']) {
    storage.setItem(draftKey, invalid);
    storage.setItem(corruptKey, invalid);
    assert.deepEqual(library.list().map(row => row.id), [good]);
    assert.equal(library.skipped, 1);
    assert.throws(() => library.recover(), /草稿/);
    assert.throws(() => library.load(bad), /备份/);
    assert.equal(storage.getItem(draftKey), invalid);
    assert.equal(storage.getItem(corruptKey), invalid);
  }
  library.remove(bad);
  library.list();
  assert.equal(library.skipped, 0);
  assert.equal(storage.getItem('another-app'), 'unrelated');
  assert.deepEqual(library.load(good), song('完整工程'));
});

test('invalid input and a full quota never erase an earlier saved copy', () => {
  const storage = new MemoryStorage();
  const library = new Library(storage);
  const id = library.save(song());
  library.autosave(song());
  const invalid = { ...song(), bpm: 0 };
  assert.throws(() => library.save(invalid, id));
  assert.throws(() => library.autosave(invalid));
  storage.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  assert.throws(() => library.save(song('另一版'), id), /空间不足/);
  assert.throws(() => library.autosave(song('另一版')), /空间不足/);
  assert.deepEqual(library.load(id), song());
  assert.deepEqual(library.recover(), song());
  assert.equal(storage.length, 2);
});

test('invalid ids cannot be used to manipulate other storage keys', () => {
  const storage = new MemoryStorage();
  const library = new Library(storage);
  library.autosave(song());
  for (const id of ['', 5, {}, 'a:b', '../draft', 'a'.repeat(97)]) {
    assert.throws(() => library.save(song(), id), /编号/);
    assert.throws(() => library.load(id), /编号/);
    assert.throws(() => library.remove(id), /编号/);
  }
  assert.equal(storage.length, 1);
  assert.deepEqual(library.recover(), song());
});

test('blocked storage reports a localized error while file export remains usable', () => {
  const denied = new Proxy({}, {
    get() { throw new DOMException('Disabled', 'SecurityError'); },
  });
  const library = new Library(denied);
  for (const action of [
    () => library.list(), () => library.save(song()), () => library.load('song'),
    () => library.remove('song'), () => library.autosave(song()), () => library.recover(),
  ]) {
    assert.throws(action, /本地存储不可用/);
  }
  assert.deepEqual(parseProject(serializeProject(song())), song());
});

test('a throwing localStorage getter does not break startup or future retries', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new DOMException('Origin blocked', 'SecurityError'); },
    });
    const library = new Library();
    assert.throws(() => library.recover(), /本地存储不可用/);
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true, value: new MemoryStorage(),
    });
    library.autosave(song());
    assert.deepEqual(library.recover(), song());
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  }
});
