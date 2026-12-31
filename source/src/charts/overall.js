import { addDays, avg, avgBy, dayKey, fmtNum, groupByDay } from "../date.js";
import { fmtCount, fmtVsPrev, t } from "../i18n.js";
import { areaFrom, chartFrame, deltaStatHtml, esc, f, gapPathFrom, pathFrom, tipAttrs } from "./frame.js";
import { yearChart, yearHeatmapChart } from "./metrics.js";

const VALID_METHODS = new Set(["equal", "wellbeing", "output", "rhythm", "baseline", "stability"]);
const LEGACY_METHOD_MAP = new Map([
  ["workStudy", "output"],
  ["focus", "output"],
  ["balance", "rhythm"],
  ["weakest", "wellbeing"]
]);

const BASELINE_WINDOW_DAYS = 28;
const BASELINE_MIN_DAYS = 7;
const STABILITY_WINDOW_DAYS = 7;
const STABILITY_SPAN_CALENDAR_DAYS = 14;
const STABILITY_MIN_DAYS = 3;

const clampScore = value => Math.min(5, Math.max(1, value));
const norm = value => (value - 1) / 4;

export function normalizeOverallMethod(method) {
  const mapped = LEGACY_METHOD_MAP.get(method) ?? method;
  return VALID_METHODS.has(mapped) ? mapped : "equal";
}

export function isHistoryOverallMethod(method) {
  const normalized = normalizeOverallMethod(method);
  return normalized === "baseline" || normalized === "stability";
}

function dayEpoch(key) {
  const [year, month, day] = key.split("-").map(Number);
  return Math.round(Date.UTC(year, month - 1, day) / 86_400_000);
}

function median(values) {
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

function populationStd(values) {
  const mean = avg(values);
  return Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length);
}

function recordPillars(record) {
  const { mental, physical, anxiety, work, study, free } = record;
  const wellbeing = 0.5 * ((mental + physical + anxiety) / 3) + 0.5 * Math.min(mental, physical, anxiety);
  const outputNorm = 1 - (1 - norm(work)) * (1 - norm(study));
  const output = 1 + 4 * outputNorm;
  const idealFree = Math.max(0.5, 1 - outputNorm);
  const diff = norm(free) - idealFree;
  const rhythm = clampScore(diff < 0 ? 5 + 4 * diff : 5 - 2 * diff);
  const equal = 0.4 * wellbeing + 0.3 * output + 0.3 * rhythm;
  return { equal, wellbeing, output, rhythm };
}

export function overallScore(record, method = "equal") {
  const normalized = normalizeOverallMethod(method);
  const pillars = recordPillars(record);
  return normalized in pillars ? pillars[normalized] : null;
}

/**
 * Compute daily scores across all recorded days in `byDay`.
 * - Single-day modes (`equal`, `wellbeing`, `output`, `rhythm`): mean of that day's record scores.
 * - `baseline`: compares each recorded day's composite (`equal`) against the median of up to 28 prior
 *   recorded days (strictly before the day, skipping unrecorded days; requires at least 7 prior recorded days).
 * - `stability`: 5 - 2σ of daily composite scores over up to 7 recent recorded days within 14 calendar days
 *   (inclusive of the day, skipping unrecorded days; requires at least 3 recorded days in that span).
 * Unrecorded days are never fabricated; days with insufficient history map to `null`.
 */
export function overallDayScores(byDay, method = "equal") {
  const normalized = normalizeOverallMethod(method);
  const scores = new Map();
  if (!byDay || !byDay.size) return scores;

  const history = isHistoryOverallMethod(normalized);
  const pillar = history ? "equal" : normalized;
  const score = record => recordPillars(record)[pillar];
  if (!history) {
    for (const [key, rows] of byDay) {
      if (rows?.length) scores.set(key, avgBy(rows, score));
    }
    return scores;
  }

  const days = [];
  for (const [key, rows] of byDay) {
    if (rows?.length) {
      days.push({
        key,
        epoch: dayEpoch(key),
        composite: avgBy(rows, score)
      });
    }
  }
  days.sort((a, b) => a.epoch - b.epoch);

  if (normalized === "baseline") {
    for (let i = 0; i < days.length; i++) {
      if (i < BASELINE_MIN_DAYS) {
        scores.set(days[i].key, null);
        continue;
      }
      const start = Math.max(0, i - BASELINE_WINDOW_DAYS);
      const prior = [];
      for (let j = start; j < i; j++) prior.push(days[j].composite);
      scores.set(days[i].key, clampScore(3 + 2 * (days[i].composite - median(prior))));
    }
    return scores;
  }

  for (let i = 0; i < days.length; i++) {
    const win = [];
    for (let j = i; j >= 0 && win.length < STABILITY_WINDOW_DAYS; j--) {
      if (days[i].epoch - days[j].epoch >= STABILITY_SPAN_CALENDAR_DAYS) break;
      win.push(days[j].composite);
    }
    scores.set(days[i].key, win.length >= STABILITY_MIN_DAYS ? clampScore(5 - 2 * populationStd(win)) : null);
  }
  return scores;
}

// Each archive refresh replaces the day map. Keep just the active method per snapshot
// so plots, tooltips and exports can share it without keeping old archives alive.
const snapshotScores = new WeakMap();
function scoresForSnapshot(byDay, method) {
  if (!byDay?.size) return new Map();
  const cached = snapshotScores.get(byDay);
  if (cached?.method === method) return cached.scores;
  const scores = overallDayScores(byDay, method);
  snapshotScores.set(byDay, { method, scores });
  return scores;
}

export function createOverallRecordScorer(method = "equal", byDay = null) {
  const normalized = normalizeOverallMethod(method);
  if (!isHistoryOverallMethod(normalized)) {
    return record => recordPillars(record)[normalized];
  }
  const dayScores = scoresForSnapshot(byDay, normalized);
  return record => dayScores.get(dayKey(new Date(record.ts))) ?? null;
}

function scoresForDays(byDay, dayScores) {
  const out = [];
  for (const [key, rows] of byDay) {
    if (!rows?.length) continue;
    const score = dayScores.get(key);
    if (score != null) out.push(score);
  }
  return out;
}

function scoresForRecords(records, dayScores) {
  const seen = new Set();
  const out = [];
  for (const row of records) {
    const key = dayKey(new Date(row.ts));
    if (seen.has(key)) continue;
    seen.add(key);
    const score = dayScores.get(key);
    if (score != null) out.push(score);
  }
  return out;
}

// Equal weight per recorded local day with a valid score, including when a chart bucket spans a month.
export function overallDayMeans(byDay, method = "equal", historyByDay = byDay) {
  const normalized = normalizeOverallMethod(method);
  if (!byDay || !byDay.size) return [];
  if (!isHistoryOverallMethod(normalized)) {
    const out = [];
    const score = record => recordPillars(record)[normalized];
    for (const rows of byDay.values()) {
      if (rows?.length) out.push(avgBy(rows, score));
    }
    return out;
  }
  return scoresForDays(byDay, scoresForSnapshot(historyByDay || byDay, normalized));
}

export function renderOverallYearSvg({ method, yearMode, period, byDay, chartW, today }) {
  const normalized = normalizeOverallMethod(method);
  const dayScores = scoresForSnapshot(byDay, normalized);
  const descriptor = {
    key: "overall",
    label: t("trend.overallTitle"),
    dayScore: key => dayScores.get(key) ?? null
  };
  return yearMode === "heatmap"
    ? yearHeatmapChart(descriptor, period, byDay, chartW, today)
    : yearChart(descriptor, period, byDay, chartW, today, true);
}

export function renderOverallTrend(
  { overallScoring, overallStats, overallPlot },
  { view, chartType = "line", period, buckets, prevRecords = [], byDay = null, today = "", linkedYear = false, overallWidth }
) {
  const method = normalizeOverallMethod(overallScoring.dataset.value);
  const type = chartType === "bar" ? "bar" : "line";
  const allByDay = byDay ?? groupByDay([...prevRecords, ...buckets.flatMap(bucket => bucket.records)]);
  const dayScores = scoresForSnapshot(allByDay, method);
  const monthly = view === "year";
  const scores = buckets.map(bucket => {
    if (monthly) return scoresForRecords(bucket.records, dayScores);
    const score = dayScores.get(bucket.date);
    return bucket.records.length && score != null ? [score] : [];
  });
  const hasPeriodRecords = buckets.some(bucket => bucket.records.length > 0);
  const mean = avg(scores.flat());
  const prevMean = prevRecords.length ? avg(scoresForRecords(prevRecords, dayScores)) : null;
  const delta = mean != null && prevMean != null ? mean - prevMean : null;

  const showStats = mean != null || linkedYear;
  overallStats.hidden = !showStats;
  overallStats.innerHTML = !showStats ? "" :
    `<div><dt>${esc(t("trend.mean"))}</dt><dd${mean == null ? ' class="is-empty"' : ""}>${fmtNum(mean)}</dd></div>` +
    (period ? `<div><dt>${esc(fmtVsPrev(period.prev))}</dt>${deltaStatHtml(delta, "positive")}</div>` : "");

  if (linkedYear) {
    overallPlot.hidden = true;
    overallPlot.innerHTML = "";
    return;
  }
  overallPlot.hidden = false;

  if (mean == null) {
    const emptyKey = !hasPeriodRecords
      ? "trend.emptyPeriod"
      : method === "baseline"
        ? "trend.overallNeedBaseline"
        : "trend.overallNeedStability";
    overallPlot.innerHTML = `<p class="empty comparison-empty">${esc(t(emptyKey))}</p>`;
    return;
  }

  const w = Math.max(300, overallWidth || 960);
  const fr = chartFrame({ w, h: 146, m: { l: 28, r: 12, t: 14, b: 26 }, n: buckets.length });
  const baseY = fr.yScore(1);
  const means = scores.map(avg);
  const points = means.map((value, i) => value == null ? null : [fr.cx(i), fr.yScore(value)]);
  const refLine = `<line class="ref-line" x1="${fr.m.l}" x2="${f(fr.m.l + fr.pw)}" y1="${f(fr.yScore(mean))}" y2="${f(fr.yScore(mean))}"/>`;
  const barWidth = Math.max(4, Math.min(22, fr.col * 0.54));

  const marks = points.map((point, i) => {
    if (!point) return "";
    const [x, y] = point;
    const bucket = buckets[i];
    const attrs = tipAttrs({
      head: bucket.date,
      body: `${t("trend.mean")} ${fmtNum(means[i])} · ${fmtCount(bucket.records.length)}`,
      bucket: bucket.date,
      metric: "overall"
    });
    if (type === "bar") return fr.scoreBar(i, y, barWidth, bucket.current, attrs);
    return `<g class="pt-wrap"${attrs}>
      <rect class="hit-target" x="${f(fr.xBand(i))}" y="${fr.m.t - 4}" width="${f(fr.col)}" height="${fr.ph + 10}"/>
      <circle class="pt" cx="${f(x)}" cy="${f(y)}" r="3.4"/>
    </g>`;
  }).join("");

  const area = type === "line" ? areaFrom(points, baseY) : "";
  const gap = type === "line" ? gapPathFrom(points) : "";
  const line = type === "line" ? pathFrom(points) : "";
  const baseline = type === "bar"
    ? `<line class="baseline" x1="${fr.m.l}" x2="${f(fr.m.l + fr.pw)}" y1="${f(baseY)}" y2="${f(baseY)}"/>`
    : "";

  let maPath = "";
  if (type === "bar" && view === "month" && period && byDay) {
    const ma = buckets.map((bucket, i) => {
      const d = addDays(period.start, i);
      const key = bucket.date;
      if (!byDay.get(key) && today && key > today) return null;
      const win = [];
      for (let k = 0; k < 7; k++) {
        const score = dayScores.get(dayKey(addDays(d, -k)));
        if (score != null) win.push(score);
      }
      return win.length >= 3 ? [fr.cx(i), fr.yScore(avg(win))] : null;
    });
    maPath = pathFrom(ma);
  }

  overallPlot.innerHTML = `<svg class="plot overall-plot" data-type="${type}" viewBox="0 0 ${w} ${fr.h}" role="img" aria-label="${esc(t("trend.overallAria"))}">
    ${!monthly ? fr.todayBand(buckets, true) : ""}
    ${fr.yGrid([1, 3, 5], [2, 4])}
    ${baseline}
    ${refLine}
    ${fr.xAxis(buckets, monthly)}
    ${area ? `<path class="comp-area" d="${area}"/>` : ""}
    ${gap ? `<path class="gap-link" d="${gap}"/>` : ""}
    ${line ? `<path class="line" d="${line}"/>` : ""}
    ${marks}
    ${maPath ? `<path class="ma" d="${maPath}"/>` : ""}
  </svg>`;
}
