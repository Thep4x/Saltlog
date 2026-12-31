import { dayKey } from "./date.js";
import { fmtLastSynced, fmtSyncConfirmDelete, fmtSyncPausedDelete, localeTag, nativeMessage, t } from "./i18n.js";

const AUTO_SYNC_DELAY = 350;

export function createSync({ store, refresh, backstack, playSound }) {
  const byId = id => document.getElementById(id);
  const form = byId("syncForm"), decision = byId("syncDecision");
  const message = byId("syncMessage");
  const fields = form.elements;
  const invoke = (name, args) => window.__TAURI__.core.invoke(name, args);
  let config = {}, busy = false, pending = false, timer, retry = 0, retryAt = 0, ready = false, blocked;
  let refreshPending = false;
  let lastSay = null;
  let deviceRows = [];
  let configRevision = 0;

  function updateRevealButton(button, name, visible) {
    button.textContent = visible ? t("sync.hide") : t("sync.show");
    button.setAttribute("aria-pressed", String(visible));
    const ariaKey = name === "password"
      ? (visible ? "sync.hidePassword" : "sync.showPassword")
      : (visible ? "sync.hidePassphrase" : "sync.showPassphrase");
    button.setAttribute("aria-label", t(ariaKey));
  }

  function say(text, error = false, render = null) {
    lastSay = render ? { render, error } : null;
    byId("sidebarSyncBtn").title = text;
    message.textContent = text;
    message.classList.toggle("is-error", error);
    message.classList.toggle("needs-attention", error || blocked != null);
  }
  function sayKey(key, error = false) {
    say(t(key), error, () => t(key));
  }
  function sayFmt(fn, error = false) {
    say(fn(), error, fn);
  }

  function hideSecrets() {
    for (const name of ["password", "passphrase"]) {
      fields[name].value = "";
      fields[name].type = "password";
      const button = form.querySelector('[data-reveal="' + name + '"]');
      if (button) updateRevealButton(button, name, false);
    }
  }

  function refreshCredentials() {
    const saved = config.configured && ["server", "account", "folder"].every(name =>
      fields[name].value.trim() === config[name]);
    for (const name of ["password", "passphrase"]) {
      fields[name].placeholder = saved ? t("sync.savedPlaceholder") : "";
      fields[name].required = !saved;
    }
  }

  function paint(c, fill) {
    const { password, passphrase, ...publicConfig } = c;
    config = publicConfig;
    byId("syncStateLabel").textContent = byId("sidebarSyncText").textContent = c.configured ? t("sync.configured") : t("sync.unconfigured");
    byId("sidebarSyncBtn").disabled = !ready || !c.configured || busy;
    byId("syncNow").hidden = byId("syncDevices").hidden = byId("rotateKey").hidden = !c.configured;
    byId("syncManage").hidden = !c.configured && !c.configInvalid;
    byId("lastSync").textContent = c.syncedAt ? fmtLastSynced(c.syncedAt) : "";
    for (const name of ["password", "passphrase"]) {
      if (fill) {
        fields[name].type = "password";
        fields[name].value = "";
      }
      const button = form.querySelector('[data-reveal="' + name + '"]');
      updateRevealButton(button, name, fields[name].type !== "password");
    }
    if (fill) {
      fields.server.value = c.server || "https://dav.jianguoyun.com/dav/";
      fields.folder.value = c.folder || "Saltlog";
      fields.account.value = c.account || "";
      fields.auto.checked = c.auto !== false;
      deviceRows = [];
      byId("deviceList").replaceChildren();
    }
    refreshCredentials();
  }

  async function reload() {
    if (!store.isNative || busy) return;
    const revision = ++configRevision;
    try {
      const loaded = await invoke("get_sync_config");
      if (revision !== configRevision) return;
      if (["configured", "configInvalid", "server", "folder", "account", "auto"].some(key => config[key] !== loaded[key])) resetSchedule();
      if (loaded.needsCredentials) sayFmt(() => nativeMessage("请重新输入同步凭据"), true);
      else if (loaded.configInvalid) sayKey("sync.invalidConfig", true);
      else if (config.configInvalid) say("");
      paint(loaded, true);
    } catch (e) {
      if (revision === configRevision) sayFmt(() => nativeMessage(e), true);
    }
  }

  function ask(title, text, password = false) {
    if (decision.open) return Promise.resolve(null);
    byId("syncDecisionTitle").textContent = title;
    byId("syncDecisionText").textContent = text;
    const input = byId("newPassphrase");
    input.hidden = !password; input.value = "";
    decision.returnValue = "cancel";
    decision.showModal();
    backstack.push("syncDecision", () => decision.close("cancel"));
    return new Promise(resolve => decision.addEventListener("close", () => {
      backstack.remove("syncDecision");
      const value = decision.returnValue === "accept" ? (password ? input.value : true) : null;
      input.value = ""; resolve(value);
    }, { once: true }));
  }

  function cancelTimer() {
    clearTimeout(timer);
    timer = undefined;
  }

  function resetSchedule() {
    cancelTimer();
    blocked = null;
    pending = false;
    resetRetry();
  }

  function resetRetry() {
    retry = 0;
    retryAt = 0;
  }

  function schedule(delay) {
    cancelTimer();
    if (ready && config.configured && config.auto && !blocked) {
      timer = setTimeout(() => { timer = undefined; run(false); }, Math.max(delay, retryAt - Date.now()));
    }
  }

  async function exclusive(action) {
    if (busy) return;
    configRevision++;
    busy = true; paint(config, false);
    for (const button of document.querySelectorAll("#syncContent button")) button.disabled = true;
    try { return await action(); }
    catch (e) {
      const text = String(e); sayFmt(() => nativeMessage(e), true);
      if (/\b(?:408|429|502|503|504)\b|超时|无法连接|云端文件已变化/.test(text)) {
        retry = Math.min(300000, retry ? retry * 2 : 15000);
        retryAt = Date.now() + retry;
        schedule(retry);
      }
    } finally {
      busy = false; paint(config, false);
      for (const button of document.querySelectorAll("#syncContent button")) button.disabled = false;
      if (pending) { pending = false; schedule(AUTO_SYNC_DELAY); }
    }
  }

  async function doSync(manual, audible = false) {
    sayKey("sync.syncing");
    const args = { day: dayKey(new Date()) };
    let res = await requestSync(args);
    if (res.needsConfirm) {
      blocked = res.token;
      const count = res.count;
      if (!manual) {
        sayFmt(() => fmtSyncPausedDelete(count));
        return;
      }
      if (audible) playSound("syncAttention");
      if (!await ask(t("sync.confirmDeleteTitle"), fmtSyncConfirmDelete(res.count))) {
        sayKey("sync.paused");
        return null;
      }
      res = await requestSync({ ...args, confirmation: res.token });
      if (res.needsConfirm) {
        blocked = res.token;
        sayKey("sync.changedRetry");
        return "syncAttention";
      }
    }
    blocked = null;
    if (res.skipped) {
      refreshPending = true;
      sayKey("sync.otherWindow");
      schedule(2500);
      return "syncAttention";
    }
    if (refreshPending || res.recordsChanged !== false) {
      await refresh();
      refreshPending = false;
    }
    config.syncedAt = res.syncedAt;
    if (res.backupError) sayFmt(() => nativeMessage(res.backupError), true);
    else sayKey("sync.synced");
    resetRetry();
    return res.backupError ? "syncAttention" : "syncComplete";
  }

  async function requestSync(args) {
    try { return await invoke("sync_now", args); }
    catch (error) {
      refreshPending = true;
      throw error;
    }
  }

  async function run(manual = true) {
    if (!ready || !config.configured || (!manual && (!config.auto || blocked || !navigator.onLine))) return;
    if (busy) { pending = true; return; }
    cancelTimer();
    const outcome = await exclusive(() => {
      if (manual) playSound("syncStart");
      return doSync(manual, manual);
    });
    if (manual && outcome !== null) playSound(outcome ?? "syncFailed");
  }

  async function listDevices() {
    deviceRows = await invoke("list_sync_devices");
    renderDevices();
  }

  function renderDevices() {
    const list = byId("deviceList"); list.replaceChildren();
    for (const row of deviceRows) {
      const li = document.createElement("li"), label = document.createElement("span");
      label.textContent = (row.own ? t("sync.ownDevice") : "") + row.id + " · " +
        (row.updatedAt == null ? t("sync.undecryptable") : new Date(row.updatedAt).toLocaleString(localeTag()));
      li.append(label);
      if (!row.own) {
        const btn = document.createElement("button"); btn.type = "button"; btn.textContent = t("sync.remove");
        btn.onclick = () => exclusive(async () => {
          const discard = row.updatedAt == null;
          if (!await ask(t("sync.removeDeviceTitle"), discard ? t("sync.removeUndecryptable") : t("sync.removeSnapshot"))) return;
          await invoke("remove_sync_device", { id: row.id, generation: row.generation, fingerprint: row.fingerprint, discard });
          await listDevices();
        });
        li.append(btn);
      }
      list.append(li);
    }
  }

  async function init(storageReady) {
    if (!store.isNative) return;
    if (!storageReady) { form.inert = true; sayKey("sync.localBroken", true); return; }
    ready = true;
    for (const name of ["server", "account", "folder"]) {
      fields[name].addEventListener("input", () => {
        hideSecrets();
        refreshCredentials();
      });
    }
    form.addEventListener("submit", e => {
      e.preventDefault();
      exclusive(async () => {
        const input = Object.fromEntries(new FormData(form)); input.auto = fields.auto.checked;
        let c = await invoke("save_sync_config", { input, create: false });
        if (c.needsCreate) {
          const title = c.rotation ? t("sync.recoverKeyTitle") : c.recovery ? t("sync.recoverSpaceTitle") : t("sync.createSpaceTitle");
          const message = c.rotation ? t("sync.recoverKeyMsg") :
            c.recovery ? t("sync.recoverSpaceMsg") : t("sync.createSpaceMsg");
          if (!await ask(title, message)) return;
          c = await invoke("save_sync_config", { input, create: true, recovery: c.rotation || null });
          if (c.needsCreate) throw new Error(t("sync.spaceChangedRetry"));
        }
        resetSchedule();
        paint(c, true);
        await doSync(true);
      });
    });
    for (const b of form.querySelectorAll("[data-reveal]")) b.onclick = () => {
      const field = fields[b.dataset.reveal], visible = field.type === "password";
      field.type = visible ? "text" : "password";
      updateRevealButton(b, b.dataset.reveal, visible);
    };
    byId("syncNow").onclick = byId("sidebarSyncBtn").onclick = () => run();
    byId("syncDevices").onclick = () => exclusive(listDevices);
    byId("disconnectSync").onclick = () => exclusive(async () => {
      if (!await ask(t("sync.disconnectTitle"), t("sync.disconnectMsg"))) return;
      await invoke("clear_sync_config");
      resetConnection();
    });
    byId("settingsDialog")?.addEventListener("close", hideSecrets);
    byId("rotateKey").onclick = () => exclusive(async () => {
      const passphrase = await ask(t("sync.rotateTitle"), t("sync.rotateMsg"), true);
      if (!passphrase) return;
      await invoke("change_sync_passphrase", { passphrase, day: dayKey(new Date()) });
      resetSchedule();
      await refresh();
      paint(await invoke("get_sync_config"), true);
      await doSync(true);
    });
    window.addEventListener("online", () => {
      resetRetry();
      schedule(500);
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) hideSecrets();
      if (!document.hidden && Date.now() - (config.syncedAt || 0) >= 60000) schedule(500);
    });
    await reload();
    await run(false);
  }

  function refreshI18n() {
    if (!store.isNative) return;
    paint(config, false);
    if (lastSay) say(lastSay.render(), lastSay.error, lastSay.render);
    renderDevices();
  }

  function afterMutation() {
    if (busy) pending = true;
    else schedule(AUTO_SYNC_DELAY);
  }

  function resetConnection() {
    resetSchedule();
    paint({ configured: false, auto: true }, true);
    say("");
  }

  async function withDeletion(action, setStatus) {
    if (!store.isNative) return action(null);
    if (busy) { setStatus(() => t("data.deleteBusy"), true); return; }
    await exclusive(async () => {
      let saved;
      try { saved = await invoke("get_sync_config"); }
      catch (error) { setStatus(() => nativeMessage(error), true); return; }
      if (saved.configInvalid || (saved.configured && !saved.deleteTarget)) {
        setStatus(() => t("sync.invalidConfig"), true);
        return;
      }
      const deleted = await action(saved.configured ? saved : null);
      if (deleted) {
        refreshPending = false;
        resetConnection();
      }
      // Local backup cleanup can fail after the remote space was already removed.
      if (deleted === null && saved.configured && !(await invoke("get_sync_config")).configured) resetConnection();
    });
  }

  return { get busy() { return busy || pending; }, init, reload, hideSecrets, refreshI18n, afterMutation, withDeletion };
}
