import { t } from "./i18n.js";

export function createUpdates({ store, preferences, setPreference, canInstall }) {
  const get = id => document.getElementById(id);
  const auto = get("updateAuto"), check = get("updateCheck"), action = get("updateAction");
  const heading = get("updateHeading"), status = get("updateStatus");
  let version = "", message = "", verified = false, busy = false;

  function errorMessageKey(error) {
    const raw = typeof error === "string" ? error : error?.message;
    return raw === "mismatch" ? "packageMismatch" : "failed";
  }

  function refreshI18n() {
    if (!store.isNative) return;
    document.documentElement.toggleAttribute("data-update", Boolean(version));
    heading.dataset.version = version ? "v" + version : "";
    check.disabled = busy;
    status.hidden = !message;
    status.textContent = message ? t("update." + message) : "";
    action.hidden = !version;
    action.disabled = busy;
    const labelKey = verified
      ? (store.isAndroid ? "installAndroid" : "install")
      : "download";
    action.textContent = t("update." + labelKey);
  }

  async function query(silent = false) {
    if (busy) return;
    busy = true;
    verified = false;
    version = "";
    message = silent ? "" : "checking";
    refreshI18n();
    try {
      const result = await store.checkUpdate();
      version = result || "";
      message = version ? "available" : silent ? "" : "latest";
      try { localStorage.setItem("saltlog-update-check", String(Date.now())); } catch { /* optional */ }
    } catch {
      message = silent ? "" : "failed";
    } finally {
      busy = false;
      refreshI18n();
    }
  }

  async function apply() {
    if (busy || !version) return;
    if (verified && !canInstall()) {
      message = "busy";
      refreshI18n();
      return;
    }
    busy = true;
    message = verified
      ? (store.isAndroid ? "verifiedAndroid" : "verified")
      : "downloading";
    refreshI18n();
    try {
      if (verified) {
        const outcome = await store.installUpdate(version);
        if (store.isAndroid) {
          message = outcome === "permission" ? "needPermission" : "installingAndroid";
        }
      } else {
        await store.downloadUpdate(version);
        verified = true;
        message = store.isAndroid ? "verifiedAndroid" : "verified";
      }
    } catch (error) {
      verified = false;
      message = errorMessageKey(error);
    } finally {
      busy = false;
      refreshI18n();
    }
  }

  function handleAndroidUpdateEvent(event) {
    if (!store.isAndroid || !version) return;
    const detail = event?.detail;
    if (detail === "cancelled") {
      message = "cancelled";
    } else if (detail === "storage") {
      message = "storage";
    } else if (detail === "conflict") {
      verified = false;
      message = "packageMismatch";
    } else if (detail === "failed") {
      verified = false;
      message = "failed";
    } else {
      return;
    }
    busy = false;
    refreshI18n();
  }

  function init(ready) {
    if (!store.isNative) return;
    get("updateSection").hidden = false;
    auto.checked = preferences.autoUpdateCheck === true;
    auto.onchange = () => {
      setPreference("autoUpdateCheck", auto.checked);
      if (auto.checked && !version) query();
    };
    check.onclick = () => query();
    action.onclick = apply;
    get("updateReleases").onclick = async () => {
      try { await store.openReleases(); }
      catch { message = "openFailed"; refreshI18n(); }
    };
    window.addEventListener("saltlog-android-update", handleAndroidUpdateEvent);
    if (!ready || !auto.checked) return;
    let elapsed = Infinity;
    try { elapsed = Date.now() - Number(localStorage.getItem("saltlog-update-check")); } catch { /* optional */ }
    if (elapsed < 0 || elapsed >= 86400000) query(true);
  }

  return { init, refreshI18n };
}
