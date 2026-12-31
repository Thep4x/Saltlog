import { METRICS, METRIC_MAP } from "../config.js";
import { addDays, dayKey, fmtDateTime, fmtNum, getPeriod, isBackfillRecord } from "../date.js";
import { fmtCount, fmtDays, fmtDistAria, fmtDistTipHead, getLang, mLabel, mLevels, mShort, t } from "../i18n.js";
import { esc } from "./frame.js";
import { ratingDistribution } from "./overview.js";

const PAGE_SIZE = 20;
const LEVELS = [1, 2, 3, 4, 5];

function countRatings(records, key, counts = [0, 0, 0, 0, 0]) {
  for (const record of records) counts[record[key] - 1]++;
  return counts;
}

// Two arcs also cover a full circle when every entry has the same rating.
function sectorPath(start, end) {
  const point = fraction => {
    const angle = (fraction - 0.25) * 2 * Math.PI;
    return [(60 + 48 * Math.cos(angle)).toFixed(4), (60 + 48 * Math.sin(angle)).toFixed(4)].join(" ");
  };
  return `M${point(start)} A48 48 0 0 1 ${point((start + end) / 2)} A48 48 0 0 1 ${point(end)}`;
}

export function ringSectors(counts, total, options) {
  let running = 0;
  return counts.map((count, i) => {
    if (!count) return "";
    const start = running / total;
    running += count;
    const gap = count === total ? 0 : Math.min(0.004, count / total / 8);
    const color = options ? `data-custom-color="${options[i].color}" stroke="var(--choice)"` : `stroke="var(--h${i + 1})"`;
    return `<path data-level="${i + 1}" ${color} d="${sectorPath(start + gap, running / total - gap)}"/>`;
  }).join("");
}

function recordHtml(record, metric, statuses) {
  const fields = METRICS.map(m => {
    const score = record[m.key];
    return `<div data-palette="${m.palette}"${m === metric ? ' class="is-selected"' : ""}>
      <dt>${esc(mShort(m))}</dt><dd><i class="shade-${score}" aria-hidden="true"></i>${esc(mLevels(m)[score - 1])}</dd>
    </div>`;
  }).join("");
  const answers = Object.entries(record.customAnswers ?? {}).map(([id, choice]) => {
    const status = statuses?.[id];
    const option = status?.options.find(o => o.id === choice);
    return option ? `<div class="rating-custom${metric === id ? " is-selected" : ""}">
      <dt>${esc(status.title)}</dt><dd><i data-custom-color="${option.color}"></i>${esc(option.label)}</dd></div>` : "";
  }).join("");
  const timeClass = isBackfillRecord(record) ? ' class="is-backfill"' : "";
  return `<li><time datetime="${new Date(record.ts).toISOString()}"${timeClass}>${fmtDateTime(record.ts)}</time><dl>${fields}${answers}</dl></li>`;
}

export function createRatingDistribution({ distribution: host, distMode: modeGroup, distMetric: metricGroup, ratingDialog: dialog }, { tooltip, backstack, playSound }) {
  const reading = host.querySelector(".dist-reading");
  const sectors = host.querySelector(".dist-sectors");
  const score = host.querySelector(".dist-center strong");
  const legend = host.querySelector(".dist-legend");
  const overview = host.querySelector(".dist-overview");
  const history = host.querySelector(".dist-history");
  const weeks = host.querySelector(".dist-weeks");
  const entries = dialog.querySelector(".rating-entries");
  const pages = dialog.querySelector(".rating-pages");
  const close = dialog.querySelector(".settings-close");
  const modeButtons = [...modeGroup.querySelectorAll(".overall-opt")];
  let mode = "ring";
  let metricKey = METRICS[0].key;
  let data;
  let language;
  let level = 0;
  let matches = [];
  let page = 0;
  let customKey = "";

  metricGroup.innerHTML = METRICS.map((m, i) =>
    `<button type="button" class="overall-opt" data-value="${m.key}" aria-pressed="${i === 0}" tabindex="${i === 0 ? 0 : -1}"></button>`
  ).join("");
  const metricButtons = [...metricGroup.children];

  legend.innerHTML = LEVELS.map(value => `<button type="button" data-level="${value}" aria-haspopup="dialog" aria-controls="ratingDialog">
    <i class="shade-${value}" aria-hidden="true"></i><span class="dist-level"></span><span class="dist-count"></span><span class="dist-percent"></span>
  </button>`).join("");
  const buttons = [...legend.children];

  function syncGroup(group, groupButtons, value) {
    group.dataset.value = value;
    for (const btn of groupButtons) {
      const active = btn.dataset.value === value;
      btn.setAttribute("aria-pressed", String(active));
      btn.tabIndex = active ? 0 : -1;
    }
  }

  function refreshMetricLabels() {
    for (const btn of metricButtons) {
      const metric = METRIC_MAP.get(btn.dataset.value);
      const full = mLabel(metric);
      btn.textContent = mShort(metric);
      btn.title = full;
      btn.setAttribute("aria-label", full);
    }
  }

  function animatePanel(node) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    node.getAnimations().forEach(animation => animation.cancel());
    node.animate([{ opacity: 0.6 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
  }

  function renderWeeks() {
    if (!data || !history.open || history.hidden) return;
    const metric = METRIC_MAP.get(metricKey);
    const levels = mLevels(metric);
    weeks.innerHTML = [-3, -2, -1, 0].map(offset => {
      const week = getPeriod("week", addDays(data.period.start, offset * 7));
      const counts = [0, 0, 0, 0, 0];
      let total = 0;
      for (let d = week.start; d < week.end; d = addDays(d, 1)) {
        const records = data.byDay.get(dayKey(d));
        if (records) {
          countRatings(records, metric.key, counts);
          total += records.length;
        }
      }
      const segments = counts.map((count, i) => count
        ? `<span class="shade-${i + 1}" style="flex:${count}"></span>` : "").join("");
      return `<div class="dist-week"><span>${esc(week.label)}</span>
        <div class="dist-week-track" role="img" aria-label="${esc(fmtDistAria(metric, counts, levels))}">${segments}</div>
        <span>${esc(fmtCount(total))}</span></div>`;
    }).join("");
  }

  function renderChart(animate) {
    const isRing = mode === "ring";
    metricGroup.hidden = !isRing;
    reading.hidden = !isRing;
    overview.hidden = isRing;
    history.hidden = !isRing || data.view !== "week";
    if (!isRing) {
      overview.innerHTML = ratingDistribution(data.records);
      if (animate) animatePanel(overview);
      return;
    }
    const metric = METRIC_MAP.get(metricKey);
    host.dataset.palette = metric.palette;
    const n = data.records.length;
    const counts = countRatings(data.records, metric.key);
    const labels = mLevels(metric);
    const sum = counts.reduce((acc, count, i) => acc + count * (i + 1), 0);
    const mean = n ? sum / n : null;
    score.textContent = fmtNum(mean);
    score.classList.toggle("is-empty", mean == null);
    sectors.innerHTML = ringSectors(counts, n);
    counts.forEach((count, i) => {
      const fraction = n ? count / n : 0;
      let pct = Number((fraction * 100).toFixed(1)) + "%";
      if (count && pct === "0%") pct = "<0.1%";
      if (count < n && pct === "100%") pct = ">99.9%";
      const btn = buttons[i];
      btn.disabled = !count;
      btn.querySelector(".dist-level").textContent = `${i + 1} · ${labels[i]}`;
      btn.querySelector(".dist-count").textContent = fmtCount(count);
      btn.querySelector(".dist-percent").textContent = pct;
      btn.setAttribute("aria-label", `${fmtDistTipHead(mLabel(metric), i + 1, labels[i])}, ${fmtCount(count)}, ${pct}`);
    });
    renderWeeks();
    if (animate) animatePanel(reading);
  }

  function selectMode(nextMode) {
    if ((nextMode !== "ring" && nextMode !== "all") || nextMode === mode) return;
    mode = nextMode;
    syncGroup(modeGroup, modeButtons, mode);
    playSound?.("navigation");
    tooltip.hide();
    if (data) renderChart(true);
  }

  function selectMetric(nextKey) {
    if (!METRIC_MAP.has(nextKey)) return;
    const changed = mode !== "ring" || nextKey !== metricKey;
    mode = "ring";
    metricKey = nextKey;
    syncGroup(modeGroup, modeButtons, mode);
    syncGroup(metricGroup, metricButtons, metricKey);
    if (!changed) return;
    playSound?.("navigation");
    tooltip.hide();
    if (data) renderChart(true);
  }

  function bindSegmented(group, groupButtons, choose) {
    group.addEventListener("click", event => {
      const btn = event.target.closest(".overall-opt");
      if (btn && !btn.hidden) choose(btn.dataset.value);
    });
    group.addEventListener("keydown", event => {
      const btn = event.target.closest(".overall-opt");
      if (!btn || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const delta = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
      if (!delta) return;
      event.preventDefault();
      event.stopPropagation();
      const next = groupButtons[(groupButtons.indexOf(btn) + delta + groupButtons.length) % groupButtons.length];
      next.focus();
      choose(next.dataset.value);
    });
  }

  function renderPage() {
    const metric = customKey || METRIC_MAP.get(metricKey);
    const pageCount = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
    page = Math.min(page, pageCount - 1);
    const start = page * PAGE_SIZE;
    entries.innerHTML = matches.length
      ? matches.slice(start, start + PAGE_SIZE).map(r => recordHtml(r, metric, data.statuses)).join("")
      : `<li class="empty">${esc(t("trend.emptyShort"))}</li>`;
    pages.hidden = pageCount === 1;
    pages.firstElementChild.disabled = page === 0;
    pages.lastElementChild.disabled = page === pageCount - 1;
    pages.querySelector("span").textContent = `${page + 1} / ${pageCount}`;
  }

  function refreshMatches() {
    const metric = METRIC_MAP.get(metricKey);
    const series = data.custom?.find(s => s.id === customKey);
    if (customKey && !series) { dialog.close(); return; }
    const option = series?.status.options[level - 1];
    matches = series
      ? series.rows.filter(r => r.customAnswers[customKey] === option.id)
      : data.records.filter(r => r[metric.key] === level);
    matches.sort((a, b) => b.ts - a.ts || (b.recordedAt ?? b.ts) - (a.recordedAt ?? a.ts));
    dialog.querySelector("#ratingTitle").textContent = series
      ? `${series.status.title} · ${option.label}` : fmtDistTipHead(mLabel(metric), level, mLevels(metric)[level - 1]);
    const count = series?.status.kind === "binary" ? fmtDays : fmtCount;
    dialog.querySelector("#ratingMeta").textContent = `${data.period.label} · ${count(matches.length)}`;
    renderPage();
  }

  function openLevel(value, id = "") {
    level = value;
    customKey = id;
    page = 0;
    refreshMatches();
    tooltip.hide();
    playSound?.("navigation");
    if (!customKey) buttons[level - 1].focus({ preventScroll: true });
    dialog.showModal();
    entries.scrollTop = 0;
    backstack.push(dialog.id, () => dialog.close());
  }
  reading.addEventListener("click", event => {
    const target = event.target.closest("[data-level]");
    if (target) openLevel(Number(target.dataset.level));
  });
  overview.addEventListener("click", event => {
    const btn = event.target.closest(".dist-name[data-metric]");
    if (!btn) return;
    selectMetric(btn.dataset.metric);
    metricButtons.find(b => b.dataset.value === metricKey)?.focus({ preventScroll: true });
  });
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    backstack.remove(dialog.id);
    matches = [];
    if (customKey) { customKey = ""; return; }
    if (buttons[level - 1]?.disabled) {
      const fallback = mode === "ring"
        ? metricButtons.find(b => b.dataset.value === metricKey)
        : modeButtons.find(b => b.dataset.value === mode);
      fallback?.focus({ preventScroll: true });
    }
  });
  pages.addEventListener("click", event => {
    const button = event.target.closest("button[data-step]");
    if (!button) return;
    page += Number(button.dataset.step);
    renderPage();
    entries.scrollTop = 0;
    if (button.disabled) pages.querySelector("button:enabled")?.focus();
  });
  bindSegmented(modeGroup, modeButtons, selectMode);
  bindSegmented(metricGroup, metricButtons, selectMetric);
  history.addEventListener("toggle", renderWeeks);

  syncGroup(modeGroup, modeButtons, mode);
  syncGroup(metricGroup, metricButtons, metricKey);

  function update(next) {
    const changedPeriod = data && (data.view !== next.view || +data.period.start !== +next.period.start);
    data = next;
    if (language !== getLang()) {
      refreshMetricLabels();
      language = getLang();
    }
    renderChart(changedPeriod);
    if (dialog.open) {
      if (changedPeriod) dialog.close();
      else refreshMatches();
    }
  }
  return { update, openLevel };
}
