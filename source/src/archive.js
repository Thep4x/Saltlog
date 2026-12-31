import { createPasswordDialog } from "./privacy.js";
import { LEGACY_STORAGE_KEY, STORAGE_CHANGE_KEY, STORAGE_KEY } from "./config.js";
import { dayKey } from "./date.js";
import { fmtBackupErrNote, fmtImportSummary, fmtOpFailed, fmtOpenDirPath, nativeMessage, t } from "./i18n.js";
import { readImport, UnsupportedArchiveVersion } from "./store.js";

export function createArchive({ el, state, store, setArchiveStatus, setFeedback, renderAll, sync, backstack, onErased }) {
  const ask = createPasswordDialog(backstack);
  const secureExport = document.getElementById("secureExportBtn");
  const lockButton = document.getElementById("startupLockBtn");
  const maxImport = 32 * 1024 * 1024;
  let startupLocked = false;

  function updateLock() {
    lockButton.textContent = t(startupLocked ? "privacy.disable" : "privacy.enable");
  }

  let noteMode = "browser";
  let backupErrText = "";
  let cachedDataDir = "";
  let revision;
  let foregroundTimer;

  function applySnapshot(snapshot) {
    state.records = snapshot.records;
    state.customStatuses = snapshot.customStatuses;
    revision = snapshot.revision;
  }

  function updateStorageNote() {
    if (noteMode === "native") el.storageNote.textContent = t("data.nativeNote");
    else if (noteMode === "backupErr") el.storageNote.textContent = fmtBackupErrNote(backupErrText);
    else if (noteMode === "readErr") el.storageNote.textContent = t("data.readErrNote");
    else el.storageNote.textContent = t("data.browserNote");
  }

  function updateOpenDirTitle() {
    if (store.isDesktop && cachedDataDir) {
      el.openDirBtn.title = fmtOpenDirPath(cachedDataDir);
    } else {
      el.openDirBtn.title = t("data.openDirTitle");
    }
  }

  function syncWriteControls() {
    const disabled = !state.ready || state.writing;
    el.entryForm.querySelector('[type="submit"]').disabled = disabled;
    el.importBtn.disabled = disabled;
    el.exportBtn.disabled = secureExport.disabled = lockButton.disabled = disabled;
    el.deleteAllBtn.disabled = disabled;
    for (const body of [el.logBody, el.periodLogBody]) {
      body.querySelectorAll(".act button").forEach(b => { b.disabled = disabled; });
    }
  }

  async function initStorage() {
    el.openDirBtn.hidden = true;
    if (el.syncSection) el.syncSection.hidden = !store.isNative;
    if (el.sidebarSyncSummary) el.sidebarSyncSummary.hidden = !store.isNative;
    noteMode = store.isNative ? "native" : "browser";
    updateStorageNote();
    try {
      let snap;
      try {
        snap = await store.load();
      } catch (e) {
        if (!store.isNative || String(e) !== "请先解锁应用") throw e;
        await ask("unlock", store.unlock);
        snap = await store.load();
      }
      startupLocked = Boolean(snap.startupLocked);
      if (snap.backupError) {
        noteMode = "backupErr";
        backupErrText = snap.backupError;
      }
      secureExport.hidden = lockButton.hidden = !store.isNative;
      updateLock();
      el.openDirBtn.hidden = !store.isDesktop;
      applySnapshot(snap);
      state.ready = true;
      if (store.isDesktop && snap.dataDir) {
        cachedDataDir = snap.dataDir;
        updateOpenDirTitle();
      }
    } catch (err) {
      noteMode = "readErr";
      updateStorageNote();
      setArchiveStatus(() => nativeMessage(err), true);
      setFeedback(() => t("data.readErrFeedback"), true);
    }
  }

  async function refreshFromStorage() {
    if (!state.ready) return;
    if (state.writing || state.refreshing) { state.refreshPending = true; return; }
    state.refreshPending = false;
    const epoch = state.writeEpoch;
    state.refreshing = true;
    try {
      const snap = await store.load(revision);
      if (!snap || !state.ready || state.writing || state.writeEpoch !== epoch) return;
      applySnapshot(snap);
      renderAll();
    } catch {
      /* 外部正在编辑或瞬态异常时保留内存视图，写入时再严格校验。 */
    } finally {
      state.refreshing = false;
      if (state.refreshPending && !state.writing) refreshFromStorage();
    }
  }

  async function runMutation(action, source = "archive") {
    if (!state.ready || state.writing) return null;
    state.writeEpoch++;
    state.writing = true;
    syncWriteControls();
    try {
      const res = await action(dayKey(new Date()));
      state.writeEpoch++;
      applySnapshot(res);
      if (store.isNative && res.changed) {
        if (res.backupError) {
          noteMode = "backupErr";
          backupErrText = res.backupError;
        } else {
          noteMode = "native";
        }
        updateStorageNote();
      }
      renderAll();
      if (res.changed && source !== "erase") sync.afterMutation();
      return res;
    } catch (err) {
      const msg = () => source === "erase" ? t("data.deleteFailed") + " " + nativeMessage(err) : fmtOpFailed("save", err);
      setArchiveStatus(msg, true);
      if (source === "entry") setFeedback(msg, true);
      return null;
    } finally {
      state.writing = false;
      syncWriteControls();
      if (state.refreshPending && !state.refreshing) refreshFromStorage();
    }
  }

  async function confirmDeletion(config) {
    const dialog = el.deleteAllDialog;
    if (!el.settingsDialog.open || dialog.open || state.writing) return false;
    const expected = revision;
    const input = dialog.querySelector("input");
    const prompt = dialog.querySelector("label");
    const next = dialog.querySelector("[data-continue]");
    const submit = dialog.querySelector('[value="erase"]');
    const destination = dialog.querySelector("strong");
    destination.hidden = !config;
    destination.textContent = config ? `${config.account} · ${config.server}/${config.folder}` : "";
    dialog.querySelector("p").textContent = t(config ? "data.deleteCloud" : "data.deleteLocal");
    input.value = "";
    prompt.hidden = submit.hidden = submit.disabled = true;
    next.hidden = false;
    dialog.querySelector('[value="cancel"]').onclick = () => dialog.close("cancel");
    next.onclick = () => {
      next.hidden = true;
      prompt.hidden = submit.hidden = false;
      input.focus();
    };
    input.oninput = () => { submit.disabled = input.value !== "delete"; };
    dialog.returnValue = "cancel";
    dialog.showModal();
    backstack.push(dialog.id, () => dialog.close("cancel"));
    await new Promise(resolve => dialog.addEventListener("close", resolve, { once: true }));
    backstack.remove(dialog.id);
    const confirmation = input.value;
    input.value = "";
    destination.textContent = "";
    if (dialog.returnValue !== "erase" || submit.hidden || confirmation !== "delete") return false;
    if (expected !== revision || state.writing) {
      setArchiveStatus(() => t("data.deleteChanged"), true);
      return false;
    }
    const caption = el.deleteAllBtn.querySelector("[data-i18n]");
    caption.textContent = t("data.deleting");
    try {
      const result = await runMutation(() => store.deleteAll(confirmation, expected, config?.deleteTarget ?? null), "erase");
      if (!result) {
        await refreshFromStorage();
        return null;
      }
      onErased();
      setFeedback("");
      setArchiveStatus(() => t(config ? "data.deletedCloud" : "data.deletedLocal"));
      return true;
    } finally {
      caption.textContent = t("data.deleteAll");
    }
  }

  async function openDataDir() {
    if (!store.isDesktop) return;
    try {
      await store.openDir();
      setArchiveStatus(() => t("data.openedDir"));
    } catch (err) {
      setArchiveStatus(() => fmtOpFailed("open", err), true);
    }
  }

  async function exportEncrypted() {
    const saved = await ask("export", passphrase => {
      const now = new Date();
      return store.exportJson("saltlog-" + dayKey(now) + ".encrypted.json", now.toISOString(), passphrase);
    });
    if (saved) setArchiveStatus(() => t("privacy.exported"));
  }

  async function exportData() {
    try {
      const now = new Date();
      const saved = await store.exportJson(`saltlog-${dayKey(now)}.json`, now.toISOString());
      if (saved) setArchiveStatus(() => t("data.exported"));
    } catch (err) {
      setArchiveStatus(() => fmtOpFailed("export", err), true);
    }
  }

  async function triggerImport() {
    if (store.isNative) {
      try {
        const text = await store.pickImportText();
        if (text != null) await mergeImportedJson(text);
      } catch (err) {
        setArchiveStatus(() => fmtOpFailed("import", err), true);
      }
      return;
    }
    el.importInput.click();
  }

  function handleBrowserImport(e) {
    const [file] = e.target.files;
    e.target.value = "";
    if (!file) return;
    if (file.size > maxImport) {
      setArchiveStatus(() => t("privacy.limit"), true);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => mergeImportedJson(reader.result);
    reader.onerror = () => setArchiveStatus(() => t("data.importUnreadable"), true);
    reader.readAsText(file);
  }

  async function mergeImportedJson(rawText) {
    let backup;
    try {
      let parsed = JSON.parse(String(rawText).replace(/^\uFEFF/, ""));
      if (parsed?.saltlogBackup || parsed?.saltlogLocal) {
        if (!store.isNative) { setArchiveStatus(() => t("privacy.nativeOnly"), true); return; }
        const decrypted = await ask("import", password => store.decrypt(rawText, password));
        if (!decrypted) return;
        parsed = JSON.parse(decrypted);
      }
      backup = readImport(parsed);
    } catch (error) {
      const key = error instanceof UnsupportedArchiveVersion ? "data.unsupportedVersion" : "data.importBadFormat";
      setArchiveStatus(() => t(key), true);
      return;
    }

    if (state.writing) { setArchiveStatus(() => t("data.importBusy"), true); return; }
    const res = await runMutation(day => store.merge(backup.records, day, backup.legacy, backup.customStatuses), "archive");
    if (res) {
      const skipped = res.skipped ?? (backup.records.length - res.count);
      const addedNew = res.count - (res.restored || 0);
      const restored = res.restored || 0;
      const updated = backup.records.length - res.count - skipped;
      const msg = () => [fmtImportSummary(addedNew, restored, skipped, updated), Object.keys(backup.customStatuses).length ? t("custom.imported") : ""].filter(Boolean).join(" · ");
      setArchiveStatus(msg);
    }
  }

  function refreshI18n() {
    updateLock();
    updateStorageNote();
    updateOpenDirTitle();
  }

  function refreshOnReturn() {
    clearTimeout(foregroundTimer);
    if (!document.hidden) foregroundTimer = setTimeout(refreshFromStorage, 24);
  }

  function bindEvents() {
    el.openDirBtn.addEventListener("click", openDataDir);
    el.exportBtn.addEventListener("click", exportData);
    secureExport.addEventListener("click", exportEncrypted);
    lockButton.addEventListener("click", async () => {
      const enable = !startupLocked;
      const success = await ask(enable ? "enable" : "disable", async password => {
        await store.changeLock(enable, password);
        return true;
      });
      if (success) { startupLocked = enable; updateLock(); }
    });
    el.importBtn.addEventListener("click", triggerImport);
    el.deleteAllBtn.hidden = false;
    el.deleteAllBtn.addEventListener("click", () => sync.withDeletion(confirmDeletion, setArchiveStatus));
    el.importInput.addEventListener("change", handleBrowserImport);

    window.addEventListener("storage", e => {
      if (!e.key || e.key === STORAGE_KEY || e.key === STORAGE_CHANGE_KEY ||
          e.key === LEGACY_STORAGE_KEY || e.key === LEGACY_STORAGE_KEY + "-changed") refreshFromStorage();
    });
    window.addEventListener("focus", refreshOnReturn);
    document.addEventListener("visibilitychange", refreshOnReturn);
  }

  return { bindEvents, initStorage, refreshI18n, syncWriteControls, runMutation, refreshFromStorage };
}
