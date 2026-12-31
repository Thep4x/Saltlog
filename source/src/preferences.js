const UI_PREFERENCES_KEY = "saltlog-ui-v1";

const isPreferences = value => value != null && typeof value === "object" && !Array.isArray(value);

export function readCachedPreferences() {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(UI_PREFERENCES_KEY) ?? globalThis.localStorage?.getItem("state-log-ui-v1"));
    if (isPreferences(saved)) return saved;
  } catch { /* The native store can still load when browser storage is unavailable. */ }
  return {};
}

function cachePreferences(preferences) {
  try {
    globalThis.localStorage.setItem(UI_PREFERENCES_KEY, JSON.stringify(preferences));
    return true;
  } catch { return false; }
}

export function createUiPreferences({ invoke, onError }) {
  const values = Object.assign(Object.create(null), readCachedPreferences());
  const dirty = new Map();
  let saveQueue = Promise.resolve();

  async function load() {
    if (!invoke) return;
    try {
      const loaded = await invoke("load_ui_preferences", { legacy: values });
      if (!isPreferences(loaded?.preferences)) return;
      for (const key of Object.keys(values)) delete values[key];
      Object.assign(values, loaded.preferences);
      cachePreferences(values);
    } catch { onError("settings.preferencesReadFailed"); }
  }

  function set(name, value) {
    if (Object.is(values[name], value)) {
      if (!dirty.has(name)) return;
    } else {
      values[name] = value;
      const cached = cachePreferences({ ...readCachedPreferences(), [name]: value });
      if (!invoke) {
        onError(cached ? "" : "settings.preferencesSaveFailed");
        return;
      }
      dirty.set(name, value);
    }
    saveQueue = saveQueue.then(async () => {
      if (!dirty.size) return;
      const changes = Object.fromEntries(dirty);
      await invoke("save_ui_preferences", { changes });
      for (const [key, saved] of Object.entries(changes)) {
        if (Object.is(dirty.get(key), saved)) dirty.delete(key);
      }
      onError("");
    }).catch(() => onError("settings.preferencesSaveFailed"));
  }

  return { values, load, set };
}
