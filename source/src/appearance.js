// Set the initial palette and shell before the first stylesheet paints.
(() => {
  const root = document.documentElement;
  const android = /Android/i.test(navigator.userAgent);
  const native = Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);
  if (native) root.dataset.themePending = "";
  root.dataset.layout = android || (!native && matchMedia("(max-width: 850px)").matches) ? "mobile" : "desktop";
  if (android) {
    document.querySelector('meta[name="viewport"]').content =
      "width=device-width, initial-scale=1, viewport-fit=cover";
  }
  let prefs;
  try { prefs = JSON.parse(localStorage.getItem("saltlog-ui-v1") ?? localStorage.getItem("state-log-ui-v1")); } catch {}
  const theme = prefs?.theme;
  root.dataset.theme = (theme === "light" || theme === "dark" || theme === "business" || theme === "pinkblue")
    ? theme
    : (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const lang = (prefs?.lang === "en" || prefs?.lang === "ja") ? prefs.lang : "zh";
  root.lang = lang === "zh" ? "zh-CN" : lang;
  root.dataset.lang = lang;
})();
