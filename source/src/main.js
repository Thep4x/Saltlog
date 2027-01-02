import { dayKey, fmtTime, getPeriod, groupByDay } from "./date.js";
import { applyStaticI18n, fmtDateline, setLang, t, trendViewTitle } from "./i18n.js";
import { createStore } from "./store.js";
import { createUiPreferences } from "./preferences.js";
import { createBackStack } from "./backstack.js";
import { createStatusMessenger, createTooltip } from "./ui.js";
import { createArchive } from "./archive.js";
import { createCustomStatuses } from "./custom-ui.js";
import { closeMenu, menuOpen } from "./menu-picker.js";
import { createEntry } from "./entry.js";
import { createPeriod } from "./period.js";

import { bindViewSwipe } from "./swipe.js";
import { createDrawer } from "./drawer.js";
import { createUpdates } from "./updates.js";
import { createSync } from "./sync.js";
import { createInteractionSound } from "./sound.js";
import { createTrendModuleSettings } from "./trend-module-settings.js";
import { createOverallRecordScorer } from "./charts/overall.js";

const EXPLICIT_THEMES = new Set(["dark", "light", "business", "pinkblue"]);
const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
const invoke = window.__TAURI__?.core?.invoke;

const el = {
  main: document.querySelector("main"),
  ...Object.fromEntries([
    "dateline", "settingsDate", "sidebarClock", "clock", "entrySection", "entryPanel", "entryLastRecord",
    "entryDayBar", "entryDayOptions", "entryDayMoreBtn", "entryDayMoreText", "entryDayMenu", "todayPanel", "trendSection", "trendTitle", "entryForm",
    "scales", "feedback", "todayCount", "logTable", "logHead",
    "logBody", "logEmpty", "snapshotPanel", "prevBtn", "nextBtn",
    "currentBtn", "periodLabel", "periodPicker", "periodMenu", "periodCount", "copyTrendBtn", "trendModules", "compositePlot",
    "compositeStats", "coverage", "frequency", "distribution", "distMode", "distMetric", "ratingDialog", "compareControls", "trendChartType", "compareCorr", "comparisonPlot", "charts",
    "overallFigure", "overallGuideToggle", "overallGuide", "overallScoring", "overallStats", "overallPlot",
    "periodRecords", "periodRecordsTitle", "periodRecordsMeta", "periodLogHead", "periodLogBody", "statToday", "statComposite",
    "statTotal", "statDays", "statSince", "statLatest", "openDirBtn", "exportBtn", "importBtn",
    "importInput", "deleteAllBtn", "deleteAllDialog", "archiveStatus", "storageNote", "tabs", "mobileSettingsBtn", "swipeToggle",
    "sidebarSyncSummary", "syncSection", "syncFoldBtn", "syncContent", "settingsDialog", "settingsBtn",
    "soundToggle", "trendModulesBtn", "trendModulesDialog",
    "settingsCloseBtn", "preferencesStatus", "windowSettings", "resetWindowBtn", "windowStatus",
    "tooltip", "deleteDialog", "deleteMessage", "recordDateDialog", "recordDateForm", "recordDate",
    "recordDateError", "recordDateCancel", "recordDateSave", "recordSubmitted", "recordNotice"
  ].map(id => [id, document.getElementById(id)]))
};

const state = {
  records: [],
  customStatuses: {},
  selection: {},
  view: "week",
  activeNav: "entry",
  ready: false,
  writing: false,
  refreshing: false,
  refreshPending: false,
  writeEpoch: 0,
  lastTrendWidth: 0,
  anchor: new Date(),
  today: dayKey(new Date()),
  recordsByDay: new Map(),
  tooltipBuckets: new Map()
};

const store = createStore();
const backstack = createBackStack({ shouldBind: () => store.isAndroid });
const setFeedback = createStatusMessenger(el.feedback, 4000, false);
const setArchiveStatus = createStatusMessenger(el.archiveStatus, 4500, true);
const setPreferencesStatus = createStatusMessenger(el.preferencesStatus, 4000, true);
const setWindowStatus = createStatusMessenger(el.windowStatus);
const { values: preferences, load: loadPreferences, set: setPreference } = createUiPreferences({
  invoke,
  onError: key => setPreferencesStatus(key ? () => t(key) : "", Boolean(key))
});
const { play: playSound, bind: bindSound } = createInteractionSound(() => preferences.soundEnabled !== false);
const tooltip = createTooltip(el.tooltip, key => state.recordsByDay.get(key) ?? state.tooltipBuckets.get(key), {
  backstack,
  getCustomStatus: key => state.customStatuses[key],
  getOverallScorer: () => createOverallRecordScorer(el.overallScoring.dataset.value, state.recordsByDay)
});
const sync = createSync({ store, refresh: () => archive.refreshFromStorage(), backstack, playSound });
const updates = createUpdates({ store, preferences, setPreference,
  canInstall: () => state.ready && !state.writing && !state.refreshing && !sync.busy
});
const archive = createArchive({
  el, state, store, setArchiveStatus, setFeedback, renderAll, sync, backstack,
  onErased: () => { entry.clearSelection(); arrangeHome(); }
});
const custom = createCustomStatuses({ state, store, preferences, setPreference, runMutation: archive.runMutation, renderAll, tooltip, backstack, playSound });
const entry = createEntry({
  el, state, store, tooltip, backstack, custom, preferences, setPreference, setFeedback, setArchiveStatus, runMutation: archive.runMutation, playSound
});
const period = createPeriod({
  el, state, tooltip, backstack, syncNav, preferences, setPreference, playSound, renderPeriodRecords: entry.renderPeriodRecords, custom
});
const openModuleSettings = createTrendModuleSettings({
  preferences, setPreference, onChange: period.applyModuleOrder, backstack, playSound
});

let indexedRecords, indexedZone;
function renderAll() {
  tooltip.reset();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (indexedRecords !== state.records || indexedZone !== zone) {
    state.recordsByDay = groupByDay(state.records);
    indexedRecords = state.records;
    indexedZone = zone;
  }
  custom.renderEntry();
  entry.renderLog();
  period.renderTodaySummary();
  if (!el.trendSection.hidden) period.renderCharts();
}

const mobile = () => document.documentElement.dataset.layout === "mobile";
const periodNav = el.prevBtn.parentElement;
const periodTail = el.currentBtn.parentElement;
const drawer = createDrawer(el.settingsDialog, mobile, backstack, {
  onOpen: () => { tooltip.hide(); closeMenu(); entry.closeDayMenu(); sync.reload(); },
  onClose: sync.hideSecrets,
  onToggle: () => playSound("settings")
});

let layoutApplied = false;
function updateLayout(force = false) {
  const root = document.documentElement;
  const nextLayout = store.isNative && state.ready ? (store.isAndroid ? "mobile" : "desktop") :
    (/Android/i.test(navigator.userAgent) || matchMedia("(max-width: 850px)").matches ? "mobile" : "desktop");
  if (layoutApplied && !force && root.dataset.layout === nextLayout) return;
  layoutApplied = true;
  root.dataset.layout = nextLayout;
  // The return button enters from the left of the mobile controls, keeping the other hit targets fixed.
  const currentParent = mobile() ? periodNav : periodTail;
  if (el.currentBtn.parentElement !== currentParent) currentParent.prepend(el.currentBtn);
  el.entrySection.hidden = mobile() && state.activeNav !== "entry";
  el.trendSection.hidden = mobile() && state.activeNav === "entry";
  el.trendTitle.textContent = trendViewTitle(state.view, mobile());
  renderAll();
}

function applyTheme(value) {
  const theme = EXPLICIT_THEMES.has(value) ? value : "system";
  const effectiveTheme = theme === "system" ? (systemTheme.matches ? "dark" : "light") : theme;
  document.documentElement.dataset.theme = effectiveTheme;
  document.querySelectorAll("[data-theme-choice]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.themeChoice === theme)));
  if (window.SaltlogAppearance) {
    window.SaltlogAppearance.setTheme(theme);
  } else if (store.isDesktop && /Windows/i.test(navigator.userAgent)) {
    invoke("set_window_title_theme", { theme: effectiveTheme, followSystem: theme === "system" }).catch(() => {});
  }
}

function applyLanguage(value, rerender = true) {
  const lang = setLang(value);
  document.querySelectorAll("[data-lang-choice]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.langChoice === lang)));
  applyStaticI18n();
  setPreferencesStatus.refresh();
  setWindowStatus.refresh();
  if (!rerender) return;
  tooltip.reset();
  entry.refreshI18n();
  period.refreshI18n();
  archive.refreshI18n();
  setArchiveStatus.refresh();
  setFeedback.refresh();
  sync.refreshI18n();
  updates.refreshI18n();
  tick();
  el.trendTitle.textContent = trendViewTitle(state.view, mobile());
  renderAll();
}

function syncNav() {
  document.querySelectorAll("[data-nav]").forEach(btn => {
    const active = btn.dataset.nav === state.activeNav;
    btn.classList.toggle("is-on", active);
    if (active) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
}

let viewSlideAnim = null;
let languageAnim = null;

function navigateTo(target, { swipeDir = 0 } = {}) {
  if (mobile() && target === state.activeNav) return;
  if (target !== state.activeNav) playSound("navigation");
  viewSlideAnim?.cancel();
  viewSlideAnim = null;
  const home = target === "entry";
  tooltip.hide();
  closeMenu();
  entry.closeDayMenu();
  el.periodPicker.open = false;
  state.activeNav = target;
  el.entrySection.hidden = mobile() && !home;
  el.trendSection.hidden = mobile() && home;
  if (!home) {
    state.view = target;
    el.trendTitle.textContent = trendViewTitle(target, mobile());
    period.renderCharts();
  }
  syncNav();
  if (mobile()) {
    el.main.scrollTop = 0;
    if (swipeDir && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const targetSection = home ? el.entrySection : el.trendSection;
      viewSlideAnim = targetSection.animate(
        [
          { transform: `translateX(${swipeDir * 36}px)`, opacity: 0.45 },
          { transform: "translateX(0px)", opacity: 1 }
        ],
        { duration: 200, easing: "cubic-bezier(.2, .8, .2, 1)" }
      );
    }
  } else {
    (home ? el.entrySection : el.trendSection).scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
}

function arrangeHome() {
  if (state.recordsByDay.has(state.today)) el.entryPanel.before(el.todayPanel);
  else el.todayPanel.before(el.entryPanel);
}

function tick() {
  const now = new Date();
  const timeStr = fmtTime(now);
  el.clock.textContent = timeStr;
  el.sidebarClock.textContent = timeStr;
  el.dateline.textContent = el.settingsDate.textContent = fmtDateline(now);
  const key = dayKey(now);
  if (key !== state.today) {
    const p = getPeriod(state.view, state.anchor);
    if (dayKey(p.start) <= state.today && state.today < dayKey(p.end)) state.anchor = now;
    state.today = key;
    entry.syncDayPicker();
    renderAll();
    arrangeHome();
  }
}

const isSwipeEnabled = () => preferences.swipeEnabled !== false;

let clockTimer;
function scheduleClock() {
  clearTimeout(clockTimer);
  if (document.hidden) return;
  tick();
  clockTimer = setTimeout(scheduleClock, 60000 - Date.now() % 60000);
}

function applySyncFold() {
  const collapsed = preferences.syncCollapsed === true;
  el.syncFoldBtn.setAttribute("aria-expanded", String(!collapsed));
  el.syncContent.hidden = collapsed;
}

async function resetWindowSize() {
  if (!store.isDesktop) return;
  el.resetWindowBtn.disabled = true;
  try {
    await invoke("reset_window_size");
    setWindowStatus(() => t("settings.windowReset"));
  } catch {
    setWindowStatus(() => t("settings.windowResetFailed"), true);
  } finally {
    el.resetWindowBtn.disabled = false;
  }
}

function bindEvents() {
  el.settingsBtn.addEventListener("click", drawer.open);
  el.mobileSettingsBtn.addEventListener("click", drawer.open);
  el.settingsCloseBtn.addEventListener("click", drawer.close);
  el.resetWindowBtn.addEventListener("click", resetWindowSize);
  el.settingsDialog.addEventListener("click", e => {
    const control = e.target.closest("button, input[type=checkbox]:not(#soundToggle)");
    if (control && !control.matches("#settingsCloseBtn, #syncNow, :is([data-theme-choice], [data-lang-choice])[aria-pressed=true]")) {
      playSound("settings");
    }
  }, { capture: true });
  el.soundToggle.addEventListener("change", () => {
    setPreference("soundEnabled", el.soundToggle.checked);
    playSound("settings");
  });
  el.syncFoldBtn.addEventListener("click", () => {
    setPreference("syncCollapsed", preferences.syncCollapsed !== true);
    applySyncFold();
    if (el.syncContent.hidden) sync.hideSecrets();
  });
  el.trendModulesBtn.addEventListener("click", openModuleSettings);
  drawer.bind();
  bindViewSwipe(el, mobile, () => state.activeNav, navigateTo, isSwipeEnabled);
  window.matchMedia("(max-width: 850px)").addEventListener?.("change", () => updateLayout());
  el.entryPanel.querySelector(":scope > summary").addEventListener("click", e => {
    if (e.detail !== 0 && !e.target.closest("#entryFoldTrigger")) e.preventDefault();
  });
  el.entryPanel.addEventListener("toggle", () => {
    setPreference("entryCollapsed", !el.entryPanel.open);
    if (!el.entryPanel.open) entry.closeDayMenu();
  });
  el.swipeToggle?.addEventListener("change", () => setPreference("swipeEnabled", el.swipeToggle.checked));
  document.querySelectorAll("[data-theme-choice]").forEach(button => button.addEventListener("click", () => {
    setPreference("theme", button.dataset.themeChoice);
    applyTheme(preferences.theme);
  }));
  document.querySelectorAll("[data-lang-choice]").forEach(button => button.addEventListener("click", () => {
    const lang = button.dataset.langChoice;
    if (document.documentElement.dataset.lang === lang) return;
    setPreference("lang", lang);
    applyLanguage(preferences.lang, true);
    languageAnim?.cancel();
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      languageAnim = el.settingsDialog.querySelector(".settings-body").animate(
        [{ opacity: 0.65 }, { opacity: 1 }],
        { duration: 160, easing: "ease-out" }
      );
    }
  }));
  systemTheme.addEventListener?.("change", () => applyTheme(preferences.theme));

  document.querySelectorAll("[data-nav]").forEach(btn => {
    btn.addEventListener("click", () => navigateTo(btn.dataset.nav));
  });

  custom.bind();
  entry.bindEvents();
  period.bindEvents();

  document.addEventListener("keydown", e => {
    if (document.querySelector("dialog[open]") || menuOpen() || e.isComposing || e.defaultPrevented) return;
    if (!el.entryDayMenu.hidden) {
      entry.handleDayMenuKeydown(e);
      return;
    }
    if (el.periodPicker.open) {
      period.handlePickerKeydown(e);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      if ((!mobile() || state.activeNav === "entry") && el.entryPanel.open && state.ready && !state.writing && !e.repeat) {
        el.entryForm.requestSubmit();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.target.matches("input, textarea, select")) return;
    const k = e.key.toLowerCase();
    if (k === "arrowleft" || k === "arrowright") {
      if (mobile() && state.activeNav === "entry") return;
      const scroller = e.target.closest?.(".table-wrap, #charts[data-view='year']");
      if (scroller && scroller.scrollWidth > scroller.clientWidth) return;
      if (k === "arrowleft") { e.preventDefault(); period.shiftPeriod(-1); }
      else if (!el.nextBtn.disabled) { e.preventDefault(); period.shiftPeriod(1); }
    } else if (k === "n") navigateTo("entry");
    else if (k === "w") navigateTo("week");
    else if (k === "m") navigateTo("month");
    else if (k === "y") navigateTo("year");
    else if (k === "t" && (!mobile() || state.activeNav !== "entry")) period.goToCurrentPeriod();
  });

  archive.bindEvents();
  tooltip.bind(el.main);
  window.addEventListener("focus", scheduleClock);
  document.addEventListener("visibilitychange", scheduleClock);
}

async function init() {
  await Promise.all([loadPreferences().then(bindSound), archive.initStorage()]);
  applyTheme(preferences.theme);
  applyLanguage(preferences.lang, false);
  archive.refreshI18n();
  setArchiveStatus.refresh();
  setFeedback.refresh();
  el.entryPanel.open = preferences.entryCollapsed !== true;
  if (el.swipeToggle) el.swipeToggle.checked = isSwipeEnabled();
  el.soundToggle.checked = preferences.soundEnabled !== false;
  applySyncFold();
  entry.init();
  period.init();
  archive.syncWriteControls();
  bindEvents();
  scheduleClock();
  el.windowSettings.hidden = !store.isDesktop;
  if (store.isNative) document.documentElement.dataset.platform = store.isAndroid ? "android" : "desktop";
  updateLayout(true);
  arrangeHome();
  archive.syncWriteControls();
  syncNav();
  document.documentElement.classList.add("ready");
  delete document.documentElement.dataset.themePending;
  sync.init(state.ready);
  updates.init(state.ready);
  period.observeTrendResize();
}

init();
