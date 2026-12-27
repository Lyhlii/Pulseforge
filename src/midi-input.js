// Capability detection only. Never request device access while mounting UI.
export function midiAvailable() {
  return globalThis.isSecureContext !== false
    && typeof globalThis.navigator?.requestMIDIAccess === 'function';
}

function readNote(data) {
  if (data?.length !== 3) return;
  const [status, note, velocity] = data;
  if (!Number.isInteger(status) || status < 0x90 || status > 0x9f) return;
  if (!Number.isInteger(note) || note < 0 || note > 127) return;
  if (!Number.isInteger(velocity) || velocity < 1 || velocity > 127) return;
  return { note, velocity: velocity / 127, channel: (status & 15) + 1 };
}

// Invoke directly from a user click. The caller owns the session and closes
// it when leaving the keyboard, including after a delayed permission prompt.
export async function connectMidi({ onNote, onStatus = () => {} }) {
  if (typeof onNote !== 'function' || typeof onStatus !== 'function') {
    throw new TypeError('请提供有效的 MIDI 回调');
  }
  if (!midiAvailable()) throw new Error('此页面不支持 Web MIDI，请尝试 HTTPS 或 localhost。');
  if (navigator.userActivation?.isActive === false) throw new Error('请点击“连接 MIDI”授权。');

  let access;
  try {
    access = await navigator.requestMIDIAccess({ sysex: false });
  } catch (error) {
    if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
      throw new Error('MIDI 未授权，请检查浏览器的网站权限。');
    }
    throw new Error('无法启动 MIDI，请检查设备后重试。');
  }

  const ports = new Map();
  let active = true;
  let previousStatus;

  function report() {
    if (!active) return;
    let ready = 0;
    let failed = 0;
    for (const entry of ports.values()) {
      if (entry.state === 'ready') ready++;
      if (entry.state === 'failed') failed++;
    }
    let message = '等待 MIDI 设备接入';
    if (ready) message = '已连接 ' + ready + ' 个 MIDI 输入';
    else if (ports.size > failed) message = '正在连接 MIDI…';
    if (failed) message = (ready ? message + '，' : '') + failed + ' 个输入不可用';
    if (message === previousStatus) return;
    previousStatus = message;
    onStatus(message);
  }

  function detach(port) {
    const entry = ports.get(port);
    ports.delete(port);
    port.removeEventListener('midimessage', entry.listen);
    // Hot-unplugged ports may already have been reclaimed by the OS.
    try { port.close?.()?.catch(() => {}); } catch { /* already closed */ }
  }

  async function attach(port) {
    const entry = {
      state: 'opening',
      listen(event) {
        if (!active || ports.get(port) !== entry || port.state === 'disconnected') return;
        const note = readNote(event.data);
        if (note) onNote(note);
      },
    };
    // Reserve the port before open(), which can itself fire statechange.
    ports.set(port, entry);
    try {
      if (port.open) await port.open();
      if (!active || ports.get(port) !== entry || port.state === 'disconnected') return;
      port.addEventListener('midimessage', entry.listen);
      entry.state = 'ready';
    } catch {
      if (!active || ports.get(port) !== entry) return;
      entry.state = 'failed';
    }
    report();
  }

  function refresh() {
    if (!active) return;
    const connected = new Set();
    for (const port of access.inputs.values()) {
      if (port.state !== 'disconnected') connected.add(port);
    }
    for (const port of ports.keys()) if (!connected.has(port)) detach(port);
    for (const port of connected) if (!ports.has(port)) void attach(port);
    report();
  }

  function disconnect() {
    if (!active) return;
    active = false;
    access.removeEventListener('statechange', refresh);
    for (const port of ports.keys()) detach(port);
  }

  try {
    access.addEventListener('statechange', refresh);
    refresh();
  } catch {
    disconnect();
    throw new Error('无法读取 MIDI 输入，请断开后重试。');
  }
  return { disconnect };
}
