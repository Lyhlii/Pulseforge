import { validateProject } from './model.js';

// Keep the draft and each named project in distinct keys. A save is a single
// setItem, so a failed write cannot leave a separate index out of sync.
const PROJECT_PREFIX = 'pulseforge:v1:project:';
const DRAFT_KEY = 'pulseforge:v1:draft';
const VALID_ID = /^[a-zA-Z0-9_-]{1,96}$/;
export const MAX_PROJECT_BYTES = 1024 * 1024;

function readJSON(text) {
  if (typeof text !== 'string') throw new Error('请选择 JSON 格式的工程文件');
  // A UTF-16 code unit needs at most three bytes of UTF-8. Avoid allocating
  // an encoded copy of small documents or very large untrusted files.
  if (text.length > MAX_PROJECT_BYTES ||
      (text.length * 3 > MAX_PROJECT_BYTES && new TextEncoder().encode(text).length > MAX_PROJECT_BYTES)) {
    throw new Error('工程文件过大，请选择不超过 1 MiB 的 JSON 文件');
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (cause) {
    throw new Error('无法解析工程，请检查 JSON 文件是否完整', { cause });
  }
}

/** Project files contain only the versioned model, never browser metadata. */
export function parseProject(text) {
  return validateProject(readJSON(text));
}

export function serializeProject(project) {
  return JSON.stringify(validateProject(project), null, 2) + '\n';
}

function recordKey(id) {
  if (typeof id !== 'string' || !VALID_ID.test(id)) throw new Error('工程编号无效');
  return PROJECT_PREFIX + id;
}

function makeId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  // randomUUID needs a secure context, getRandomValues also works on HTTP.
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function readRecord(text) {
  const record = readJSON(text);
  if (!Number.isSafeInteger(record?.updated) || record.updated < 0 ||
      !Number.isFinite(new Date(record.updated).getTime())) {
    throw new Error('工程保存时间无效');
  }
  return { updated: record.updated, project: validateProject(record.project) };
}

export class Library {
  #storage;
  #skipped = 0;
  // undefined = no baseline yet, null = recover() saw an empty slot.
  #draft;

  constructor(storage) {
    // Even reading window.localStorage can throw in a sandbox or private tab.
    // Defer access so the editor and file import/export remain available.
    this.#storage = storage;
  }

  #access(operation) {
    try {
      const storage = this.#storage === undefined ? globalThis.localStorage : this.#storage;
      return operation(storage);
    } catch (cause) {
      if (cause?.name === 'QuotaExceededError' || cause?.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
        throw new Error('本地存储空间不足，请先导出 JSON 备份，再清理旧工程', { cause });
      }
      throw new Error('浏览器本地存储不可用，请导出 JSON 文件保存工程', { cause });
    }
  }

  /** Number of unreadable entries skipped by the last successful list(). */
  get skipped() {
    return this.#skipped;
  }

  list() {
    const records = this.#access(storage => {
      const found = new Map();
      for (let i = 0, n = storage.length; i < n; i++) {
        const key = storage.key(i);
        if (!key?.startsWith(PROJECT_PREFIX)) continue;
        const value = storage.getItem(key);
        if (value !== null) found.set(key.slice(PROJECT_PREFIX.length), value);
      }
      return found;
    });

    const result = [];
    for (const [id, text] of records) {
      if (!VALID_ID.test(id)) continue;
      try {
        const { project, updated } = readRecord(text);
        result.push({ id, title: project.title, updated, bpm: project.bpm });
      } catch {
        // A bad project must not block opening others. Never delete on read.
      }
    }
    this.#skipped = records.size - result.length;
    return result.sort((a, b) => b.updated - a.updated || a.id.localeCompare(b.id));
  }

  save(project, id = null) {
    const clean = validateProject(project);
    if (id === null) id = makeId();
    const key = recordKey(id);
    this.#access(storage => {
      let updated = Date.now();
      const previous = storage.getItem(key);
      if (previous !== null) {
        // The confirmation dialog uses updated as a revision tag. Two writes
        // may share the same millisecond, especially with a coarse timer.
        try {
          const last = readJSON(previous)?.updated;
          if (Number.isSafeInteger(last) && last >= updated &&
              Number.isFinite(new Date(last + 1).getTime())) updated = last + 1;
        } catch { /* An explicit save can replace an unreadable record. */ }
      }
      storage.setItem(key, JSON.stringify({ updated, project: clean }));
    });
    return id;
  }

  load(id) {
    const key = recordKey(id);
    const text = this.#access(storage => storage.getItem(key));
    if (text === null) throw new Error('找不到这个工程，可能已被删除');
    try {
      return readRecord(text).project;
    } catch (cause) {
      throw new Error('无法读取这个工程，请尝试导入 JSON 备份', { cause });
    }
  }

  remove(id) {
    const key = recordKey(id);
    this.#access(storage => storage.removeItem(key));
  }

  autosave(project) {
    const text = JSON.stringify(validateProject(project));
    // Detect ordinary stale-tab writes. localStorage has no transactional
    // compare-and-swap, so truly simultaneous edits still need separate saves.
    const saved = this.#access(storage => {
      const current = storage.getItem(DRAFT_KEY);
      if (current === text) return true;
      if (this.#draft !== undefined && current !== this.#draft) return false;
      storage.setItem(DRAFT_KEY, text);
      return true;
    });
    if (!saved) throw new Error('其他窗口已更改草稿，自动保存已暂停。请先另存为工程或导出 JSON');
    this.#draft = text;
  }

  recover() {
    const text = this.#access(storage => storage.getItem(DRAFT_KEY));
    if (text === null) {
      this.#draft = null;
      return null;
    }
    try {
      const project = parseProject(text);
      this.#draft = text;
      return project;
    } catch (cause) {
      throw new Error('自动保存的草稿无法恢复，请从工程库或 JSON 备份打开', { cause });
    }
  }
}
