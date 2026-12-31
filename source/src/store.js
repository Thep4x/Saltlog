import { MAX_RECORD_TS, METRICS, LEGACY_STORAGE_KEY, STORAGE_KEY } from "./config.js";
import { t } from "./i18n.js";
import { newId, validId } from "./identity.js";
import { mergeStatuses, purgeDeletedAnswers, validateAnswers, validateStatuses } from "./custom-status.js";

const ARCHIVE_VERSION = 6;
const NEEDS_MIGRATION = Symbol("needs migration");
const ERASE = Symbol("erase archive");

export class UnsupportedArchiveVersion extends Error {
  constructor() { super(t("data.unsupportedVersion")); }
}

function archiveVersion(version = 2) {
  if (!Number.isSafeInteger(version) || version < 0 || version > ARCHIVE_VERSION) {
    throw new UnsupportedArchiveVersion();
  }
  return version;
}

export function normalizeRecord(r) {
  if (!r || !Number.isSafeInteger(r.ts) || r.ts < 0 || r.ts > MAX_RECORD_TS) return null;
  if (r.recordedAt !== undefined && (!Number.isSafeInteger(r.recordedAt) || r.recordedAt < 0 || r.recordedAt > MAX_RECORD_TS)) {
    return null;
  }
  if (r.dateRevision !== undefined && (!validId(r.dateRevision) || r.recordedAt === undefined)) return null;
  if (!METRICS.every(m => Number.isInteger(r[m.key]) && r[m.key] >= 1 && r[m.key] <= 5)) return null;
  if (r.id != null && typeof r.id !== "string" && !Number.isSafeInteger(r.id)) return null;
  if (typeof r.id === "string" && r.id !== "" && !r.id.trim()) return null;
  let id = String(r.id);
  if (r.id == null || r.id === "") {
    id = `${r.ts.toString(36)}-imp-${METRICS.map(m => r[m.key]).join("")}`;
    for (const key of Object.keys(r.customAnswers ?? {}).sort()) id += `-${key}-${r.customAnswers[key]}`;
  }
  return { ...r, id };
}

export function validateRecords(list, { legacy = false } = {}) {
  if (!Array.isArray(list)) throw new Error(t("store.invalidList"));
  const seen = new Set();
  const records = [];
  for (const raw of list) {
    const rec = legacy ? migrateRecord(raw) : normalizeRecord(raw);
    if (!rec || seen.has(rec.id)) {
      if (legacy) continue;
      throw new Error(t("store.invalidContent"));
    }
    seen.add(rec.id);
    records.push(rec);
  }
  return records;
}

function migrateRecord(raw) {
  // Generate missing IDs from the original scores so old imports and tombstones still match.
  const record = normalizeRecord(raw);
  if (record) record.anxiety = 6 - record.anxiety;
  return record;
}

export function readImport(data) {
  const legacy = archiveVersion(data?.version) < 3;
  const list = Array.isArray(data) ? data : data?.records;
  if (!Array.isArray(list)) throw new Error(t("data.importBadFormat"));
  return { records: list, legacy, customStatuses: validateStatuses(data?.customStatuses) };
}

function decodeArchive(raw) {
  if (raw == null) return { data: { version: ARCHIVE_VERSION, customStatuses: {}, records: [] }, migrated: false };
  const parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
  const data = Array.isArray(parsed) ? { records: parsed } : parsed;
  const version = archiveVersion(data?.version);
  const migrated = version < ARCHIVE_VERSION;
  const legacy = version < 3;
  const customStatuses = validateStatuses(data?.customStatuses);
  const deleted = data?.deleted === undefined ? {} : data.deleted;
  const validDeleted = deleted && typeof deleted === "object" && !Array.isArray(deleted) &&
    Object.values(deleted).every(ts => Number.isSafeInteger(ts) && ts >= 0);
  if (legacy && data && typeof data === "object" && (!Array.isArray(data.records) || !validDeleted)) {
    return { data: { version: ARCHIVE_VERSION, customStatuses: {}, records: [], deleted: validDeleted ? deleted : {} }, migrated, recovered: true };
  }
  if (!validDeleted) {
    throw new Error(t("store.invalidTombstones"));
  }
  const records = validateRecords(data?.records, { legacy });
  const recovered = records.length !== data.records.length;
  const hasDeletedStatus = Object.values(customStatuses).includes(null);
  // validateRecords owns this array. Compact it in place after validating each row.
  let kept = 0;
  for (const row of records) {
    validateAnswers(row, customStatuses);
    if (!Object.hasOwn(deleted, row.id)) records[kept++] = hasDeletedStatus ? purgeDeletedAnswers(row, customStatuses) : row;
  }
  records.length = kept;
  return { data: { ...data, version: ARCHIVE_VERSION, customStatuses, records }, migrated, recovered };
}

export function parseArchive(raw) {
  return decodeArchive(raw).data;
}

function sameAnswersAndMetrics(a, b) {
  if (!METRICS.every(m => a[m.key] === b[m.key])) return false;
  const left = a.customAnswers, right = b.customAnswers;
  if (!left || !right) return left === right;
  return Object.keys(left).length === Object.keys(right).length &&
    Object.entries(left).every(([id, answer]) => right[id] === answer);
}

export function mergeRecords(existing, list, deleted = {}, legacy = false, statuses = {}) {
  if (!list.length) return { records: existing, added: 0, restored: 0, updated: 0, skipped: 0 };
  const known = new Map();
  for (const row of existing) known.set(row.id, row);
  // Only restores need a second index. A timestamp can contain several distinct entries.
  let byTime;
  function indexRow(row) {
    const bucket = byTime.get(row.ts);
    if (bucket) bucket.add(row);
    else byTime.set(row.ts, new Set([row]));
  }
  function alreadyRestored(rec) {
    if (!byTime) {
      byTime = new Map();
      for (const row of known.values()) indexRow(row);
    }
    for (const row of byTime.get(rec.ts) ?? []) {
      if (sameAnswersAndMetrics(row, rec)) return true;
    }
    return false;
  }
  let restored = 0, updated = 0;
  for (const raw of list) {
    const rec = purgeDeletedAnswers(legacy ? migrateRecord(raw) : normalizeRecord(raw), statuses);
    if (!rec) continue;
    const old = known.get(rec.id);
    if (old) {
      if ((rec.dateRevision ?? "") > (old.dateRevision ?? "") && rec.recordedAt === (old.recordedAt ?? old.ts) &&
          sameAnswersAndMetrics(old, rec)) {
        const moved = { ...old, ts: rec.ts, recordedAt: rec.recordedAt, dateRevision: rec.dateRevision };
        known.set(rec.id, moved);
        if (byTime) {
          byTime.get(old.ts).delete(old);
          indexRow(moved);
        }
        updated++;
      }
      continue;
    }
    if (raw.id == null || raw.id === "") {
      const older = known.get(`${rec.ts.toString(36)}-imp`);
      if (older && sameAnswersAndMetrics(older, rec)) continue;
    }
    if (Object.hasOwn(deleted, rec.id)) {
      if (alreadyRestored(rec)) continue;
      const original = rec.id;
      do { rec.id = original + "-r" + Array.from(crypto.getRandomValues(new Uint32Array(2)), n => n.toString(36)).join(""); }
      while (known.has(rec.id) || Object.hasOwn(deleted, rec.id));
      restored++;
    }
    known.set(rec.id, rec);
    if (byTime) indexRow(rec);
  }
  const added = known.size - existing.length;
  return { records: [...known.values()], added, restored, updated, skipped: list.length - added - updated };
}

function withArchiveTransaction(dbFactory, key, mode, access) {
  return new Promise((resolve, reject) => {
    const open = dbFactory.open(key, 1);
    open.onupgradeneeded = () => open.result.createObjectStore("archives");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction("archives", mode);
        let result, failure;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(failure || tx.error || new Error(t("store.txAborted")));
        const archives = tx.objectStore("archives");
        const previous = archives.get(key);
        previous.onsuccess = () => {
          try { result = access(previous.result, archives); }
          catch (err) { failure = err; tx.abort(); }
        };
      } catch (err) {
        reject(err);
      } finally {
        db.close(); // 已开始的事务会在连接关闭前执行完毕。
      }
    };
  });
}

export function createStore({
  invoke = globalThis.window?.__TAURI__?.core?.invoke,
  storage,
  locks
} = {}) {
  const isNative = Boolean(invoke);
  let platform = isNative ? (/Android/i.test(globalThis.navigator?.userAgent ?? "") ? "android" : "desktop") : "browser";
  const useProvidedStorage = Boolean(storage && locks);

  let archiveKey;
  async function accessBrowser(op, knownRevision) {
    const local = storage ?? globalThis.localStorage;
    const database = useProvidedStorage ? null : globalThis.indexedDB;
    if (!archiveKey) {
      // Reuse the existing database and its transaction lock across old and new tabs.
      // Browsers without enumeration also use the historical database name.
      const databases = await database?.databases?.();
      const hasLegacyOnly = databases?.some(db => db.name === LEGACY_STORAGE_KEY) &&
        !databases.some(db => db.name === STORAGE_KEY);
      archiveKey = database && (!databases || hasLegacyOnly)
        ? LEGACY_STORAGE_KEY : STORAGE_KEY;
    }
    function access(raw, archives, readOnly = false) {
      // 首次修改从旧存档开始，后续读取和修改都使用同一事务中的快照。
      const previous = raw ?? local.getItem(archiveKey) ??
        (!useProvidedStorage && archiveKey !== LEGACY_STORAGE_KEY ? local.getItem(LEGACY_STORAGE_KEY) : null);
      if (!op && previous === knownRevision) return null;
      if (op === ERASE) {
        if (previous !== knownRevision) throw new Error(t("data.deleteChanged"));
        const empty = { version: ARCHIVE_VERSION, records: [], customStatuses: {}, deleted: {} };
        const revision = JSON.stringify(empty);
        if (archives) {
          archives.put(revision, archiveKey);
          archives.delete(archiveKey + "-before-v3");
        } else local.setItem(archiveKey, revision);
        return { ...empty, revision, changed: true };
      }
      let revision = previous;
      const { data, migrated, recovered } = decodeArchive(previous);
      function persist(doc) {
        if (recovered) {
          const backupKey = archiveKey + "-before-v3";
          if (archives) archives.put(previous, backupKey);
          else local.setItem(backupKey, previous);
        }
        const content = JSON.stringify(doc);
        if (archives) archives.put(content, archiveKey);
        else local.setItem(archiveKey, content);
        revision = content;
      }
      if (!op) {
        if (migrated && readOnly) return NEEDS_MIGRATION;
        if (migrated && (archives || useProvidedStorage)) persist(data);
        return { version: data.version, records: data.records, customStatuses: data.customStatuses, dataDir: "", revision };
      }
      const deleted = Object.assign(Object.create(null), data.deleted);
      const { records, count, restored = 0, skipped = 0, customStatuses = data.customStatuses,
        definitionsChanged = false, updated = 0 } = op(data.records, deleted, data.customStatuses);
      const changed = count !== 0 || updated > 0 || definitionsChanged;
      if (changed || migrated) persist({ ...data, customStatuses, records, deleted });
      return { records, customStatuses, count, restored, skipped, changed, backupError: null, revision };
    }
    if (useProvidedStorage) return locks.request(STORAGE_KEY, () => access());
    if (database) {
      if (!op) {
        return withArchiveTransaction(database, archiveKey, "readonly", raw => access(raw, null, true)).then(result =>
          result === NEEDS_MIGRATION ? withArchiveTransaction(database, archiveKey, "readwrite", access) : result);
      }
      return withArchiveTransaction(database, archiveKey, "readwrite", access);
    }
    if (!op && !local.getItem(STORAGE_KEY + "-changed") && !local.getItem(LEGACY_STORAGE_KEY + "-changed")) return access();
    throw new Error(t("store.needIndexedDb"));
  }

  async function mutateLocal(op, knownRevision) {
    const result = await accessBrowser(op, knownRevision);
    if (result.changed && !useProvidedStorage) {
      // 事务已提交。通知其他标签重新读档，焦点刷新也会读取同一份存档。
      try { (storage ?? globalThis.localStorage).setItem(archiveKey + "-changed", String(Math.random())); }
      catch { /* 通知失败不影响已提交的存档。 */ }
    }
    return result;
  }

  async function load(knownRevision) {
    if (isNative) {
      const snap = await invoke("load_records", knownRevision === undefined ? undefined : { knownRevision });
      if (snap === null && knownRevision !== undefined) return null;
      const records = validateRecords(snap?.records);
      platform = snap?.platform || platform;
      return { version: snap.version, records, customStatuses: validateStatuses(snap.customStatuses), dataDir: snap.dataDir || "", revision: snap.revision, startupLocked: snap.startupLocked, backupError: snap.backupError };
    }
    return accessBrowser(null, knownRevision);
  }

  async function desktopMutation(command, args, day) {
    const res = await invoke(command, day ? { ...args, day } : args);
    return { ...res, records: validateRecords(res.records), customStatuses: validateStatuses(res.customStatuses) };
  }

  async function add(record, day) {
    if (isNative) return desktopMutation("add_record", { record }, day);
    return mutateLocal((records, deleted, statuses) => {
      validateAnswers(record, statuses);
      const norm = normalizeRecord(record);
      if (!norm) throw new Error(t("store.invalidContent"));
      if (Object.hasOwn(deleted, norm.id) || records.some(r => r.id === norm.id)) throw new Error(t("store.duplicateId"));
      return { records: records.concat(purgeDeletedAnswers(norm, statuses)), count: 1 };
    });
  }

  async function remove(id, day) {
    if (isNative) return desktopMutation("delete_record", { id }, day);
    return mutateLocal((records, deleted) => {
      const next = records.filter(r => r.id !== id);
      if (next.length < records.length) deleted[id] = Date.now();
      return { records: next, count: next.length - records.length };
    });
  }

  async function deleteAll(confirmation, knownRevision, target) {
    if (confirmation !== "delete") throw new Error(t("data.deletePrompt"));
    if (isNative) return desktopMutation("delete_all_data", { confirmation, knownRevision, target });
    const result = await mutateLocal(ERASE, knownRevision);
    const local = storage ?? globalThis.localStorage;
    for (const key of [STORAGE_KEY, LEGACY_STORAGE_KEY]) {
      if (!useProvidedStorage || key !== archiveKey) local.removeItem?.(key);
      local.removeItem?.(key + "-before-v3");
    }
    return result;
  }

  async function move(record, ts, day) {
    const { id, dateRevision: previousRevision = "" } = record;
    const revision = newId(previousRevision);
    if (isNative) return desktopMutation("move_record", { id, ts, previousRevision, revision }, day);
    return mutateLocal(records => {
      const current = records.find(r => r.id === id);
      if (!current || (current.dateRevision ?? "") !== previousRevision || current.ts === ts) {
        return { records, count: 0 };
      }
      const next = normalizeRecord({ ...current, ts, recordedAt: current.recordedAt ?? current.ts, dateRevision: revision });
      if (!next) throw new Error(t("store.invalidContent"));
      return { records: records.map(r => r === current ? next : r), count: 1 };
    });
  }

  async function merge(list, day, legacy = false, customStatuses = {}) {
    if (isNative) return desktopMutation("merge_records", { records: list, legacy, customStatuses }, day);
    return mutateLocal((records, deleted, existing) => {
      const merged = mergeStatuses(existing, customStatuses);
      for (const row of list) validateAnswers(row, merged.statuses);
      const retained = merged.changed && Object.values(customStatuses).includes(null)
        ? records.map(row => purgeDeletedAnswers(row, merged.statuses)) : records;
      const result = mergeRecords(retained, list, deleted, legacy, merged.statuses);
      return { ...result, customStatuses: merged.statuses, definitionsChanged: merged.changed, count: result.added };
    });
  }

  async function openDir() {
    if (!isNative || platform === "android") return "";
    return invoke("open_data_dir");
  }

  async function exportJson(defaultName, exportedAt = new Date().toISOString(), passphrase) {
    if (isNative) {
      return invoke("export_records", { defaultName, exportedAt, ...(passphrase !== undefined ? { passphrase } : {}), title: t("data.exportPicker") });
    }
    const { records, customStatuses } = await load();
    const content = JSON.stringify({ version: ARCHIVE_VERSION, exportedAt, records, customStatuses }, null, 2);
    const blob = new Blob([content], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = defaultName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return defaultName;
  }

  async function pickImportText() {
    if (!isNative) return null;
    return invoke("import_records", { title: t("data.importPicker") });
  }

  return { isNative, get isDesktop() { return isNative && platform !== "android"; },
    get isAndroid() { return isNative && platform === "android"; },
    checkUpdate: () => invoke("check_update"),
    openReleases: () => invoke("open_releases"),
    downloadUpdate: version => invoke(platform === "android" ? "download_apk" : "download_update", { version }),
    installUpdate: version => invoke("install_update", { version }),
    unlock: password => invoke("unlock_startup", { password }),
    changeLock: (enable, password) => invoke("set_startup_password", { enable, password }),
    decrypt: (text, password) => invoke("decrypt_backup", { text, password }),
    load, add, remove, deleteAll, move, merge, openDir, exportJson, pickImportText };
}
