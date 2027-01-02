import { METRICS, normalizeTrendModuleOrder } from "./config.js";
import { addDays, avgBy, dayKey, fmtDateTime, fmtNum, formatEntryLastRecord, formatLatestRecord, formatPeriodRecordsTitle, getPeriod, periodBuckets, splitPeriodRecords } from "./date.js";
import { currentPeriodName, fmtCount, fmtDays, fmtPickPeriodAria, fmtTotalCount, fmtVsPrev, mLabel, t } from "./i18n.js";
import { deltaStatHtml, deltaTone, esc } from "./charts/frame.js";
import { renderSnapshot } from "./charts/snapshot.js";
import { createRatingDistribution } from "./charts/distribution.js";
import { buildCompareControls, renderComparison, renderOverview } from "./charts/overview.js";
import { monthChart, weekChart, yearChart, yearHeatmapChart, yearMetricPlot } from "./charts/metrics.js";
import { customSeries, customMetricChart } from "./charts/custom-metrics.js";
import { normalizeOverallMethod, renderOverallTrend, renderOverallYearSvg } from "./charts/overall.js";
import { copyTextToClipboard, formatPeriodReport } from "./export-text.js";

const WEEK_MONTH_TYPES = new Set(["line", "bar"]);
const YEAR_TYPES = new Set(["stripe", "heatmap", "line", "bar"]);

export function createPeriod({ el, state, tooltip, backstack, syncNav, renderPeriodRecords, custom, preferences, setPreference, playSound }) {
  const distribution = createRatingDistribution(el, { tooltip, backstack, playSound });
  let compareCtrl = null;
  let setChartTypeUI = null;
  let copyTimer = 0;
  let copyToken = 0;
  let latestRecordTime = -Infinity;
  let cachedDays;
  const periods = new Map();

  function periodStats(p, pp) {
    if (cachedDays !== state.recordsByDay) {
      cachedDays = state.recordsByDay;
      periods.clear();
    }
    const key = [state.view, +p.start, +p.end, state.today, document.documentElement.lang].join(":");
    if (periods.has(key)) return periods.get(key);
    const { records, prevRecords } = splitPeriodRecords(state.records, p, pp);
    const buckets = periodBuckets(state.view, p, records, state.today);
    const means = METRICS.map(m => {
      const score = r => r[m.key];
      return [avgBy(records, score), avgBy(prevRecords, score)];
    });
    if (periods.size >= 4) periods.delete(periods.keys().next().value);
    const result = { records, prevRecords, buckets, means };
    periods.set(key, result);
    return result;
  }
  let overallData = { period: null, buckets: [], records: [], prevRecords: [], byDay: new Map(), chartW: 960, chartType: "line" };
  const modules = new Map([...el.trendModules.children].map(node => [node.dataset.trendModule, node]));
  const currentLabel = el.currentBtn.querySelector(".current-label");
  const countFull = el.periodCount.querySelector(".period-count-full");
  const countShort = el.periodCount.querySelector(".period-count-short");

  function applyModuleOrder() {
    normalizeTrendModuleOrder(preferences.trendModuleOrder).forEach((id, index) => {
      const node = modules.get(id);
      const current = el.trendModules.children[index];
      if (node !== current) el.trendModules.insertBefore(node, current);
    });
  }

  function activeChartType(view) {
    if (view === "year") {
      if (YEAR_TYPES.has(preferences.trendYearChartType)) return preferences.trendYearChartType;
      if (preferences.overallYearChartType === "line" || preferences.overallYearChartType === "bar") {
        return preferences.overallYearChartType;
      }
      return preferences.yearChartMode === "heatmap" ? "heatmap" : "stripe";
    }
    if (WEEK_MONTH_TYPES.has(preferences.trendChartType)) return preferences.trendChartType;
    return WEEK_MONTH_TYPES.has(preferences.overallChartType) ? preferences.overallChartType : "line";
  }

  function syncChartTypeOpts() {
    const isYear = state.view === "year";
    for (const val of ["stripe", "heatmap"]) {
      const opt = el.trendChartType.querySelector(`[data-value="${val}"]`);
      if (opt) opt.hidden = !isYear;
    }
  }

  function resetCopyFeedback() {
    copyToken++;
    clearTimeout(copyTimer);
    copyTimer = 0;
    const label = t("trend.copy");
    el.copyTrendBtn.classList.remove("is-copied", "is-error");
    el.copyTrendBtn.title = label;
    el.copyTrendBtn.setAttribute("aria-label", label);
  }

  async function handleCopyPeriod() {
    if (!overallData.period || !overallData.records.length) return;
    const token = ++copyToken;
    const text = formatPeriodReport({
      view: state.view,
      period: overallData.period,
      records: overallData.records,
      prevRecords: overallData.prevRecords,
      byDay: overallData.byDay,
      scoringMethod: el.overallScoring.dataset.value || "equal"
    });
    const ok = await copyTextToClipboard(text);
    if (token !== copyToken) return;
    clearTimeout(copyTimer);
    const label = t(ok ? "trend.copied" : "trend.copyFailed");
    el.copyTrendBtn.classList.toggle("is-copied", ok);
    el.copyTrendBtn.classList.toggle("is-error", !ok);
    el.copyTrendBtn.title = label;
    el.copyTrendBtn.setAttribute("aria-label", label);
    copyTimer = setTimeout(() => {
      if (token === copyToken) resetCopyFeedback();
    }, 1800);
  }

  function renderStats(snapSummary) {
    const recs = state.records;
    const todayRecs = state.recordsByDay.get(state.today)?.length ?? 0;
    const days = state.recordsByDay.size;
    const todayText = fmtCount(todayRecs);
    const totalText = fmtCount(recs.length);
    const daysText = fmtDays(days);
    let first = Infinity;
    latestRecordTime = -Infinity;
    for (const { ts } of recs) {
      if (ts < first) first = ts;
      if (ts > latestRecordTime) latestRecordTime = ts;
    }
    const archiveEmpty = !recs.length;
    const sinceText = archiveEmpty ? "–" : dayKey(new Date(first));
    const latestText = formatLatestRecord(archiveEmpty ? null : latestRecordTime);
    const entryLastText = formatEntryLastRecord(archiveEmpty ? null : latestRecordTime);

    let compHtml = "–";
    let compEmpty = true;
    if (snapSummary?.compToday != null) {
      const tone = snapSummary.compDelta != null ? deltaTone(snapSummary.compDelta, "positive") : "";
      const arrow = snapSummary.compDelta == null || Math.abs(snapSummary.compDelta) < 0.005
        ? ""
        : snapSummary.compDelta > 0 ? " ▲" : " ▼";
      compHtml = `${fmtNum(snapSummary.compToday)}${arrow ? `<span class="delta-${tone}">${arrow}</span>` : ""}`;
      compEmpty = false;
    }

    el.statToday.textContent = todayText;
    el.statTotal.textContent = totalText;
    el.statDays.textContent = daysText;
    el.statSince.textContent = sinceText;
    el.statSince.classList.toggle("is-empty", archiveEmpty);
    el.statLatest.textContent = latestText;
    el.statLatest.classList.toggle("is-empty", archiveEmpty);
    if (el.entryLastRecord) {
      el.entryLastRecord.textContent = entryLastText;
      el.entryLastRecord.hidden = !entryLastText;
      if (entryLastText) el.entryLastRecord.title = fmtDateTime(latestRecordTime);
      else el.entryLastRecord.removeAttribute("title");
    }
    if (compEmpty) el.statComposite.textContent = "–";
    else el.statComposite.innerHTML = compHtml;
    el.statComposite.classList.toggle("is-empty", compEmpty);

    if (el.settingsDialog) {
      const mirror = {
        today: { text: todayText, empty: false },
        composite: { html: compHtml, empty: compEmpty },
        total: { text: totalText, empty: false },
        days: { text: daysText, empty: false },
        since: { text: sinceText, empty: archiveEmpty },
        latest: { text: latestText, empty: archiveEmpty }
      };
      el.settingsDialog.querySelectorAll("[data-stat]").forEach(node => {
        const entry = mirror[node.dataset.stat];
        if (!entry) return;
        if ("html" in entry && !entry.empty) node.innerHTML = entry.html;
        else node.textContent = entry.text ?? "–";
        node.classList.toggle("is-empty", entry.empty);
      });
    }
  }

  function setPeriodAnchor(targetDate) {
    const now = new Date();
    const p = getPeriod(state.view, targetDate);
    state.anchor = (now >= p.start && now < p.end) ? now : targetDate;
  }

  function shiftPeriod(dir) {
    const a = new Date(state.anchor);
    if (state.view === "week") a.setDate(a.getDate() + 7 * dir);
    else if (state.view === "month") { a.setDate(1); a.setMonth(a.getMonth() + dir); }
    else a.setFullYear(a.getFullYear() + dir, 0, 1);
    setPeriodAnchor(a);
    playSound?.("navigation");
    renderCharts();
  }

  function renderHistoryMenu() {
    const view = state.view;
    const curName = currentPeriodName(view);
    const current = getPeriod(view, new Date());
    const selected = getPeriod(view, state.anchor);
    const periods = new Map([[+current.start, current], [+selected.start, selected]]);
    const seen = view === "week" ? null : new Set();
    for (const [key, day] of state.recordsByDay) {
      if (seen) {
        const bucket = view === "year" ? key.slice(0, 4) : key.slice(0, 7);
        if (seen.has(bucket)) continue;
        seen.add(bucket);
      }
      const period = getPeriod(view, new Date(day[0].ts));
      periods.set(+period.start, period);
    }
    el.periodMenu.innerHTML = [...periods.values()].sort((a, b) => b.start - a.start).map(p =>
      `<button type="button" data-start="${+p.start}"${+p.start === +selected.start ? ' aria-current="date"' : ""}>
        <span>${esc(p.label)}</span><small>${esc([p.sub, +p.start === +current.start ? curName : ""].filter(Boolean).join(" · "))}</small>
      </button>`).join("");
  }

  function getChartWidth(view, chartType) {
    const total = Math.round(el.charts.clientWidth) || 960;
    if (view === "year" && (chartType === "stripe" || chartType === "heatmap")) return Math.max(640, total);
    const style = getComputedStyle(el.charts);
    const cols = style.gridTemplateColumns.split(" ").filter(Boolean).length;
    if (cols >= 2) {
      const gap = parseFloat(style.columnGap) || 32;
      return Math.max(280, Math.round((total - gap * (cols - 1)) / cols));
    }
    return Math.max(280, total);
  }

  function renderTodaySummary() {
    const snapSummary = renderSnapshot(el.snapshotPanel, state.recordsByDay, state.today);
    renderStats(snapSummary);
  }

  function renderCharts() {
    tooltip.reset();
    resetCopyFeedback();
    el.tabs.querySelectorAll(".tab").forEach(b => {
      const active = b.dataset.view === state.view;
      b.classList.toggle("is-on", active);
      b.setAttribute("aria-pressed", String(active));
    });

    const now = Date.now();
    const maxTime = Math.max(now, latestRecordTime);
    const p = getPeriod(state.view, state.anchor);
    const pp = getPeriod(state.view, addDays(p.start, -1));
    const { records: recs, prevRecords: prevRecs, buckets, means } = periodStats(p, pp);

    el.periodLabel.innerHTML = `<span>${esc(p.label)}</span>${p.sub ? `<span class="sub">${esc(p.sub)}</span>` : ""}`;
    el.periodLabel.setAttribute("aria-label", fmtPickPeriodAria(p));
    if (el.periodPicker.open) renderHistoryMenu();
    el.nextBtn.disabled = p.end > maxTime;
    el.currentBtn.hidden = now >= p.start && now < p.end;
    currentLabel.textContent = currentPeriodName(state.view);
    countFull.textContent = fmtTotalCount(recs.length);
    countShort.textContent = recs.length;
    el.copyTrendBtn.disabled = !recs.length;

    syncChartTypeOpts();
    state.tooltipBuckets = new Map(buckets.map(b => [b.date, b.records]));
    overallData = { view: state.view, today: state.today, period: p, buckets, means, records: recs, prevRecords: prevRecs, byDay: state.recordsByDay };
    overallData.custom = customSeries(custom.definitions(), overallData);
    compareCtrl.setCustom(overallData.custom);
    distribution.update({ ...overallData, statuses: preferences.customEnabled !== false ? state.customStatuses : null });
    el.periodRecords.hidden = !recs.length;
    el.periodRecordsTitle.textContent = formatPeriodRecordsTitle(state.view, p);
    el.periodRecordsMeta.textContent = fmtCount(recs.length);
    if (!recs.length) { el.periodLogBody.replaceChildren(); document.getElementById("periodPages").hidden = true; }
    else if (el.periodRecords.open) renderPeriodRecords(recs, state.view, p);
    renderPlots({ includeOverview: true });
  }

  function renderPlots({ includeOverview = false } = {}) {
    const { period: p, buckets, means, records: recs, byDay } = overallData;
    const curChartType = activeChartType(state.view);
    setChartTypeUI?.(curChartType);
    const isYearVisual = state.view === "year" && (curChartType === "stripe" || curChartType === "heatmap");
    el.charts.dataset.view = state.view;
    el.charts.dataset.chartType = curChartType;
    el.charts.dataset.yearScroll = String(isYearVisual);

    const linkOverallYear = isYearVisual && (recs.length > 0 || curChartType === "heatmap");
    const hideMetricGrid = !recs.length && !(state.view === "year" && curChartType === "heatmap");

    // Batch layout reads before mutating DOM to avoid forced synchronous reflows.
    const trendWidth = el.trendSection.clientWidth;
    const chartW = getChartWidth(state.view, curChartType);
    const overallWidth = el.overallPlot.clientWidth || el.overallFigure.clientWidth;
    const frequencyWidth = includeOverview ? el.frequency.clientWidth : 0;
    const compositeWidth = includeOverview ? el.compositePlot.clientWidth : 0;
    const comparisonWidth = includeOverview ? el.comparisonPlot.clientWidth : 0;

    el.overallFigure.classList.toggle("is-year-linked", linkOverallYear);
    el.overallFigure.classList.toggle("is-alone", hideMetricGrid);
    el.overallPlot.hidden = linkOverallYear;

    if (includeOverview) state.lastTrendWidth = trendWidth;
    Object.assign(overallData, { chartW, chartType: curChartType, linkedYear: linkOverallYear, overallWidth, trendWidth });
    if (includeOverview) {
      renderOverview(el, { ...overallData, selectedKeys: compareCtrl.keys(), frequencyWidth, compositeWidth, comparisonWidth });
      custom.renderTrend(overallData, distribution.openLevel);
    }
    renderOverallTrend(el, { ...overallData, view: state.view, today: state.today });

    if (hideMetricGrid) {
      el.charts.innerHTML = "";
      return;
    }

    const overallYearHtml = linkOverallYear
      ? `<div class="overall-year-chart" data-palette="state">${renderOverallYearSvg({
          method: el.overallScoring.dataset.value || "equal",
          yearMode: curChartType,
          period: p,
          byDay,
          chartW,
          today: state.today
        })}</div>`
      : "";
    el.charts.innerHTML = overallYearHtml + METRICS.map((m, idx) => {
      const [mean, prevMean] = means[idx];
      const delta = mean != null && prevMean != null ? mean - prevMean : null;
      let svg;
      if (state.view === "week") {
        svg = weekChart(m, p, byDay, chartW, state.today, curChartType);
      } else if (state.view === "month") {
        svg = monthChart(m, recs, p, byDay, chartW, state.today, curChartType);
      } else if (curChartType === "heatmap") {
        svg = yearHeatmapChart(m, p, byDay, chartW, state.today);
      } else if (curChartType === "stripe") {
        svg = yearChart(m, p, byDay, chartW, state.today, !linkOverallYear && idx === 0);
      } else {
        svg = yearMetricPlot(m, buckets, chartW, curChartType);
      }
      return `
        <section class="chart" data-kind="${m.kind}" data-palette="${m.palette}" data-key="${m.key}">
          <header class="chart-head">
              <h4>${esc(mLabel(m))}</h4>
            <dl class="chart-stats">
              <div><dt>${esc(t("trend.mean"))}</dt><dd>${fmtNum(mean)}</dd></div>
              <div><dt>${esc(fmtVsPrev(p.prev))}</dt>${deltaStatHtml(delta, m.kind)}</div>
            </dl>
          </header>
          ${svg}
        </section>`;
    }).join("") + overallData.custom.map(s => customMetricChart(s, overallData)).join("");
  }

  function goToCurrentPeriod() {
    if (!el.currentBtn.hidden) playSound?.("navigation");
    state.anchor = new Date();
    renderCharts();
  }

  function handlePickerKeydown(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      el.periodPicker.open = false;
      el.periodLabel.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const items = [...el.periodMenu.querySelectorAll("button[data-start]")];
      if (items.length) {
        e.preventDefault();
        const cur = items.indexOf(document.activeElement);
        const step = e.key === "ArrowDown" ? 1 : -1;
        const idx = cur === -1 ? (step > 0 ? 0 : items.length - 1) : (cur + step + items.length) % items.length;
        items[idx].focus();
      }
    }
  }

  function bindEvents() {
    el.periodRecords.addEventListener("toggle", () => {
      setPreference("periodRecordsExpanded", el.periodRecords.open);
      if (el.periodRecords.open && overallData.period) renderPeriodRecords(overallData.records, state.view, overallData.period);
      else el.periodLogBody.replaceChildren();
    });

    el.tabs.addEventListener("click", e => {
      const btn = e.target.closest(".tab");
      if (!btn) return;
      if (state.activeNav !== btn.dataset.view) playSound?.("navigation");
      state.view = btn.dataset.view;
      state.activeNav = state.view;
      syncNav();
      renderCharts();
    });

    el.overallGuideToggle.addEventListener("click", () => {
      const show = el.overallGuide.hidden;
      el.overallGuide.hidden = !show;
      el.overallGuideToggle.setAttribute("aria-expanded", String(show));
    });

    el.copyTrendBtn.addEventListener("click", handleCopyPeriod);

    el.prevBtn.addEventListener("click", () => shiftPeriod(-1));
    el.nextBtn.addEventListener("click", () => shiftPeriod(1));
    el.currentBtn.addEventListener("click", goToCurrentPeriod);

    el.periodPicker.addEventListener("toggle", () => {
      if (el.periodPicker.open) {
        tooltip.hide();
        renderHistoryMenu();
        const active = el.periodMenu.querySelector('[aria-current="date"]');
        if (active) el.periodMenu.scrollTop = active.offsetTop - el.periodMenu.clientHeight / 2;
        backstack?.push("periodPicker", () => { el.periodPicker.open = false; });
      } else {
        backstack?.remove("periodPicker");
      }
    });

    el.periodMenu.addEventListener("click", e => {
      const button = e.target.closest("[data-start]");
      if (!button) return;
      if (!button.hasAttribute("aria-current")) playSound?.("navigation");
      setPeriodAnchor(new Date(Number(button.dataset.start)));
      el.periodPicker.open = false;
      el.periodLabel.focus();
      renderCharts();
    });

    document.addEventListener("pointerdown", e => {
      if (el.periodPicker.open && !el.periodPicker.contains(e.target)) el.periodPicker.open = false;
    });

    el.periodPicker.addEventListener("focusout", e => {
      if (e.relatedTarget && !el.periodPicker.contains(e.relatedTarget)) el.periodPicker.open = false;
    });
  }

  function observeTrendResize() {
    if (typeof ResizeObserver === "undefined") return;
    let resizeTimer = 0;
    const ro = new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      const width = el.trendSection.clientWidth;
      if (!width || width === state.lastTrendWidth) return;
      // SVGs scale with CSS during a window drag. Rebuild their axes at the settled width.
      resizeTimer = setTimeout(() => {
        if (!el.trendSection.hidden && overallData.period && el.trendSection.clientWidth !== state.lastTrendWidth) {
          tooltip.reset();
          renderPlots({ includeOverview: true });
        }
      }, 100);
    });
    ro.observe(el.trendSection);
  }

  function refreshI18n() {
    compareCtrl?.refreshLabels();
    resetCopyFeedback();
  }

  function init() {
    applyModuleOrder();
    el.periodRecords.open = preferences.periodRecordsExpanded === true;
    syncChartTypeOpts();
    compareCtrl = buildCompareControls(el.compareControls, preferences.compareMetrics, keys => {
      playSound?.("navigation");
      setPreference("compareMetrics", keys.map(key => key.key ?? key));
      tooltip.reset();
      renderComparison(el, state.view, overallData.buckets, overallData.records.length, keys);
    }, backstack);
    for (const group of [el.overallScoring, el.trendChartType]) {
      const buttons = [...group.querySelectorAll(".overall-opt")];
      const setActive = value => {
        const visible = buttons.filter(b => !b.hidden);
        const match = visible.find(b => b.dataset.value === value) || visible[0] || buttons[0];
        if (!match) return;
        group.dataset.value = match.dataset.value;
        for (const b of buttons) {
          const active = b === match;
          b.setAttribute("aria-pressed", String(active));
          b.tabIndex = active ? 0 : -1;
        }
      };
      if (group === el.trendChartType) setChartTypeUI = setActive;
      const choose = value => {
        const choosingChart = group === el.trendChartType;
        const preference = choosingChart
          ? (state.view === "year" ? "trendYearChartType" : "trendChartType")
          : "overallScoring";
        const changed = value !== group.dataset.value;
        if (changed) setActive(value);
        setPreference(preference, group.dataset.value);
        if (!changed) return;
        playSound?.("navigation");
        if (choosingChart) {
          tooltip.reset();
          renderPlots();
          return;
        }
        tooltip.reset();
        resetCopyFeedback();
        renderOverallTrend(el, { ...overallData, view: state.view, today: state.today });
        const yearHost = overallData.linkedYear ? el.charts.querySelector(".overall-year-chart") : null;
        if (yearHost && overallData.period) {
          yearHost.innerHTML = renderOverallYearSvg({
            method: group.dataset.value,
            yearMode: overallData.chartType,
            period: overallData.period,
            byDay: overallData.byDay,
            chartW: overallData.chartW,
            today: state.today
          });
        }
      };
      setActive(group === el.trendChartType ? activeChartType(state.view) : normalizeOverallMethod(preferences[group.id]));
      group.addEventListener("click", e => {
        const btn = e.target.closest(".overall-opt");
        if (btn && !btn.hidden) choose(btn.dataset.value);
      });
      group.addEventListener("keydown", e => {
        const btn = e.target.closest(".overall-opt");
        if (!btn || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
        const delta = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
        if (!delta) return;
        const visible = buttons.filter(b => !b.hidden);
        if (!visible.length) return;
        e.preventDefault();
        e.stopPropagation();
        const next = visible[(visible.indexOf(btn) + delta + visible.length) % visible.length];
        next.focus();
        choose(next.dataset.value);
      });
    }
  }

  return { applyModuleOrder, bindEvents, init, refreshI18n, goToCurrentPeriod, handlePickerKeydown, observeTrendResize, renderCharts, renderTodaySummary, shiftPeriod };
}
