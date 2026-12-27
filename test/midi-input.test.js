import assert from 'node:assert/strict';
import test from 'node:test';
import { connectMidi, midiAvailable } from '../src/midi-input.js';

// All requests are intercepted by this per-test browser stand-in.
function install(t, request, active = true) {
  for (const [key, value] of Object.entries({
    navigator: { requestMIDIAccess: request, userActivation: { isActive: active } },
    isSecureContext: true,
  })) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    t.after(() => {
      if (saved) Object.defineProperty(globalThis, key, saved);
      else delete globalThis[key];
    });
  }
}

class Input extends EventTarget {
  state = 'connected';
  opens = 0;
  closes = 0;
  async open() { this.opens++; }
  async close() { this.closes++; }
  send(...bytes) {
    this.dispatchEvent(Object.assign(new Event('midimessage'), { data: Uint8Array.from(bytes) }));
  }
}

function setup(t, ...initial) {
  const access = new EventTarget();
  access.inputs = new Map(initial.map((port, i) => [i, port]));
  Object.defineProperty(access, 'outputs', { get() { assert.fail('must not enumerate outputs'); } });
  const requests = [];
  install(t, async options => {
    requests.push(options);
    return access;
  });
  const notes = [];
  const statuses = [];
  const callbacks = { onNote: n => notes.push(n), onStatus: s => statuses.push(s) };
  return {
    access, notes, statuses, requests,
    start: () => connectMidi(callbacks),
    change: () => access.dispatchEvent(new Event('statechange')),
  };
}

test('capability detection and unavailable contexts are permissionless', async t => {
  const { requests, start } = setup(t);
  assert.equal(midiAvailable(), true);
  assert.deepEqual(requests, []);
  globalThis.isSecureContext = false;
  assert.equal(midiAvailable(), false);
  await assert.rejects(start(), /HTTPS/);
  globalThis.isSecureContext = true;
  globalThis.navigator.userActivation.isActive = false;
  await assert.rejects(start(), /点击/);
  delete globalThis.navigator.requestMIDIAccess;
  assert.equal(midiAvailable(), false);
  await assert.rejects(start(), /不支持/);
  assert.deepEqual(requests, []);
});

test('explicit opt-in only requests basic MIDI, never reads outputs, and decodes all channels', async t => {
  const input = new Input();
  const { start, requests, notes, statuses } = setup(t, input);
  const session = await start();
  assert.deepEqual(requests, [{ sysex: false }]);
  assert.equal(input.opens, 1);
  assert.match(statuses.at(-1), /已连接 1/);
  for (const msg of [
    [0x80, 60, 127], [0x90, 60, 0], [0x90, 130, 80], [0x90, 60, 128], [0x90, 60],
    [0x90, 60, 40, 20], [0xb0, 7, 127], [0xe0, 0, 64], [0xf8], [0xf0, 0, 0xf7],
  ]) input.send(...msg);
  assert.equal(notes.length, 0);
  input.send(0x90, 0, 1);
  input.send(0x99, 36, 64);
  input.send(0x9f, 127, 127);
  assert.deepEqual(notes, [
    { note: 0, velocity: 1 / 127, channel: 1 },
    { note: 36, velocity: 64 / 127, channel: 10 },
    { note: 127, velocity: 1, channel: 16 },
  ]);
  session.disconnect();
  session.disconnect();
  input.send(0x90, 60, 127);
  assert.equal(input.closes, 1);
  assert.equal(notes.length, 3);
});

test('hotplug, replacement under the same ID and redundant events cannot duplicate notes', async t => {
  const { access, start, statuses, notes, change } = setup(t);
  const session = await start();
  assert.match(statuses.at(-1), /等待/);
  const first = new Input();
  const second = new Input();
  access.inputs.set(1, first);
  access.inputs.set(2, second);
  change();
  change();
  await Promise.resolve();
  assert.match(statuses.at(-1), /已连接 2/);
  const length = statuses.length;
  change();
  assert.equal(statuses.length, length);
  assert.equal(first.opens, 1);
  first.send(0x90, 60, 64);
  first.state = 'disconnected';
  change();
  first.send(0x90, 60, 64);
  assert.match(statuses.at(-1), /已连接 1/);
  assert.equal(first.closes, 1);
  const replacement = new Input();
  access.inputs.set(2, replacement);
  change();
  await Promise.resolve();
  second.send(0x90, 62, 64);
  replacement.send(0x90, 64, 64);
  assert.deepEqual(notes.map(n => n.note), [60, 64]);
  assert.equal(second.closes, 1);
  session.disconnect();
  const late = new Input();
  access.inputs.set(3, late);
  change();
  assert.equal(late.opens, 0);
  assert.equal(replacement.closes, 1);
});

test('denied, blocked or failing permission requests give actionable errors without retry', async t => {
  let reason;
  let count = 0;
  install(t, async () => {
    count++;
    throw new DOMException('private reason', reason);
  });
  for (const name of ['NotAllowedError', 'SecurityError', 'InvalidStateError']) {
    reason = name;
    await assert.rejects(connectMidi({ onNote() {} }), name === 'InvalidStateError' ? /设备/ : /未授权/);
  }
  assert.equal(count, 3);
});

test('a busy input does not interrupt other instruments or cause retry storms', async t => {
  const ok = new Input();
  const busy = new Input();
  busy.open = async () => { busy.opens++; throw new Error('in use'); };
  busy.close = async () => { throw new Error('gone'); };
  const { start, statuses, change, notes } = setup(t, busy, ok);
  const session = await start();
  change();
  change();
  assert.equal(busy.opens, 1);
  assert.match(statuses.at(-1), /已连接 1.*1 个输入不可用/);
  busy.send(0x90, 60, 127);
  ok.send(0x90, 61, 127);
  assert.deepEqual(notes.map(n => n.note), [61]);
  session.disconnect();
});

test('a delayed open cannot reactivate a closed keyboard', async t => {
  const slow = new Input();
  const gate = Promise.withResolvers();
  slow.open = () => gate.promise;
  const { start, statuses, notes } = setup(t, slow);
  const session = await start();
  session.disconnect();
  const count = statuses.length;
  gate.resolve();
  await Promise.resolve();
  slow.send(0x90, 67, 117);
  assert.equal(statuses.length, count);
  assert.equal(notes.length, 0);
  assert.equal(slow.closes, 1);
});
