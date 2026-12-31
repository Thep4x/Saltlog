import { addDays, dayKey, fmtNum, periodBuckets } from "../date.js";
import { fmtCount, fmtDays, fmtMetricChartAria, fmtVsPrev, t } from "../i18n.js";
import { summarizeStatus } from "../custom-status.js";
import { chartFrame, deltaStatHtml, esc, f, gapPathFrom, niceMax, pathFrom, tipAttrs } from "./frame.js";
import { monthChart, weekChart, yearChart, yearHeatmapChart, yearMetricPlot } from "./metrics.js";

const meanLevel = summary => !summary.total ? null
  : summary.counts.reduce((sum, n, i) => sum + n * (i + 1), 0) / summary.total;

export function customSeries(statuses, { records, prevRecords, period, view, today }) {
  return statuses.map(([id, status]) => {
    const summary = summarizeStatus(id, status, records);
    const previous = summarizeStatus(id, status, prevRecords);
    const indices = new Map(status.options.map((o, i) => [o.id, i]));
    const indexOf = row => indices.get(row.customAnswers[id]);
    const buckets = periodBuckets(view, period, summary.rows, today);
    for (const bucket of buckets) {
      bucket.counts = status.options.map(() => 0);
      for (const row of bucket.records) bucket.counts[indexOf(row)]++;
    }
    const mean = status.kind === "ordinal" ? meanLevel(summary) : null;
    return { id, status, ...summary, mean, previous, buckets, indexOf };
  });
}

function countsText(status, counts) {
  const unit = status.kind === "binary" ? fmtDays : fmtCount;
  return counts.map((n, i) => n ? `${status.options[i].label} ${unit(n)}` : "").filter(Boolean).join(" · ");
}

// Each day retains every category present. A split cell uses the same proportions as the stacked bars.
function calendarCell(series, key, rows, x, y, width, height) {
  const { status, id, indexOf, days } = series;
  const counts = status.options.map(() => 0);
  const ordinal = status.kind === "ordinal";
  const day = days.get(key);
  if (ordinal) counts[Math.round(day.value) - 1] = rows.length;
  else for (const row of rows) counts[indexOf(row)]++;
  const body = ordinal ? `${t("custom.dailyMean")} ${fmtNum(day.value)} · ${fmtCount(rows.length)}` : countsText(status, counts);
  let top = y;
  const bands = counts.map((n, i) => {
    if (!n) return "";
    const h = height * n / rows.length;
    const rect = `<rect data-custom-color="${status.options[i].color}" x="${f(x)}" y="${f(top)}" width="${f(width)}" height="${f(h)}"/>`;
    top += h;
    return rect;
  }).join("");
  return `<g class="custom-calendar-cell"${tipAttrs({ head: key, body, bucket: key, metric: id })}>${bands}</g>`;
}

function dailyRows(days) {
  const byDay = new Map();
  for (const [key, day] of days) byDay.set(key, day.records);
  return byDay;
}

function ordinalPlot(series, { view, period, chartW, today, chartType }) {
  const { status, id, indexOf, rows, previous, buckets, days } = series;
  const m = { key: id, label: status.title, levels: status.options.map(o => o.label), score: r => indexOf(r) + 1 };
  if (view === "year") return yearMetricPlot(m, buckets, chartW, chartType);
  const byDay = dailyRows(days);
  if (view === "week") return weekChart(m, period, byDay, chartW, today, chartType);
  for (let i = 1; i <= 6; i++) {
    const key = dayKey(addDays(period.start, -i));
    const day = previous.days.get(key);
    if (day) byDay.set(key, day.records);
  }
  return monthChart(m, rows, period, byDay, chartW, today, chartType);
}

// Binary series use the first answer's share of answered days. Unordered options use actual counts.
function optionPlot({ id, status, buckets }, { view, chartW, chartType }) {
  const binary = status.kind === "binary";
  const monthly = view === "year";
  const bars = chartType === "bar";
  const ceiling = binary ? 100 : niceMax(Math.max(1, ...buckets.map(b => b.records.length)));
  const fr = chartFrame({ w: chartW, h: 156, m: { l: binary ? 42 : 32, r: 10, t: 12, b: view === "week" ? 34 : 26 }, n: buckets.length });
  const base = fr.m.t + fr.ph;
  const y = v => base - v * fr.ph / ceiling;
  const value = (b, i) => binary ? b.counts[i] * 100 / b.records.length : b.counts[i];
  const aria = fmtMetricChartAria(status.title, view, chartType);
  const ticks = [0, ...(ceiling % 2 === 0 ? [ceiling / 2] : []), ceiling];
  let svg = `<svg class="plot option-plot" data-type="${chartType}" viewBox="0 0 ${chartW} ${fr.h}" role="img" aria-label="${esc(aria)}">`;
  svg += fr.todayBand(buckets, true) + ticks.map(n =>
    `<line class="hgrid" x1="${fr.m.l}" x2="${chartW - fr.m.r}" y1="${f(y(n))}" y2="${f(y(n))}"/>` +
    `<text x="${fr.m.l - 6}" y="${f(y(n) + 4)}" text-anchor="end">${n}${binary ? "%" : ""}</text>`).join("");
  svg += fr.xAxis(buckets, monthly, fr.h - (view === "week" ? 18 : 8));
  if (view === "week") svg += buckets.map((b, i) =>
    `<text class="sub-lbl" x="${f(fr.cx(i))}" y="${fr.h - 5}" text-anchor="middle">${b.subLabel}</text>`).join("");

  if (bars) {
    const width = Math.max(4, Math.min(26, fr.col * 0.54));
    buckets.forEach((b, i) => {
      let sum = 0;
      b.counts.forEach((n, j) => {
        if (!n) return;
        const prior = y(sum);
        sum += value(b, j);
        svg += `<rect class="custom-stack" data-custom-color="${status.options[j].color}" x="${f(fr.cx(i) - width / 2)}" y="${f(y(sum))}" width="${f(width)}" height="${f(prior - y(sum))}"/>`;
      });
    });
  } else {
    const options = binary ? status.options.slice(0, 1) : status.options;
    options.forEach((option, j) => {
      const points = buckets.map((b, i) => b.records.length ? [fr.cx(i), y(value(b, j))] : null);
      const marks = points.map(p => p ? `<circle class="series-pt" cx="${f(p[0])}" cy="${f(p[1])}" r="2.8"/>` : "").join("");
      svg += `<g class="series" data-custom-color="${option.color}"><path class="gap-link" d="${gapPathFrom(points)}"/><path class="series-line" d="${pathFrom(points)}"/>${marks}</g>`;
    });
  }
  return svg + buckets.map((b, i) => {
    const body = b.records.length ? countsText(status, b.counts) + (binary ? ` · ${Math.round(value(b, 0))}% ${status.options[0].label}` : "")
      : t(b.future ? "trend.upcoming" : "custom.noAnswer");
    const attrs = tipAttrs({ head: b.date, body, bucket: b.date, metric: id });
    return `<rect class="hit-target" x="${f(fr.xBand(i))}" y="${fr.m.t - 4}" width="${f(fr.col)}" height="${fr.ph + 8}"${attrs}/>`;
  }).join("") + "</svg>";
}

function chartStats(series, period) {
  const { status, mean, total, counts, previous } = series;
  const binary = status.kind === "binary";
  const ordinal = status.kind === "ordinal";
  const label = ordinal ? t("trend.mean") : binary ? status.options[0].label : t("custom.answers");
  const value = ordinal ? fmtNum(mean) : binary ? Math.round(counts[0] * 100 / total) + "%" : fmtCount(total);
  let change = deltaStatHtml(null);
  if (previous.total) {
    if (binary) {
      const delta = 100 * (counts[0] / total - previous.counts[0] / previous.total);
      change = `<dd>${delta > 0 ? "+" : ""}${+delta.toFixed(1)} ${t("custom.points")}</dd>`;
    } else if (ordinal) change = deltaStatHtml(mean - meanLevel(previous), "neutral");
    else change = `<dd>${total > previous.total ? "+" : ""}${fmtCount(total - previous.total)}</dd>`;
  }
  return `<dl class="chart-stats"><div><dt>${esc(label)}</dt><dd>${value}</dd></div>
    <div><dt>${esc(fmtVsPrev(period.prev))}</dt>${change}</div></dl>`;
}

export function customMetricChart(series, data) {
  const { id, status, days, total } = series;
  const { view, period, today, chartType, chartW } = data;
  const calendar = view === "year" && ["stripe", "heatmap"].includes(chartType);
  if (!total && (status.archived || !data.records.length)) return "";
  const ordinal = status.kind === "ordinal";
  let plot;
  if (!total) plot = `<p class="empty">${t("custom.emptyPeriod")}</p>`;
  else if (calendar) {
    const m = { key: id, label: status.title, dayCell: (...args) => calendarCell(series, ...args) };
    const byDay = dailyRows(days);
    plot = chartType === "heatmap" ? yearHeatmapChart(m, period, byDay, chartW, today)
      : yearChart(m, period, byDay, chartW, today);
  } else plot = ordinal ? ordinalPlot(series, data) : optionPlot(series, data);
  const legend = status.options.map((o, i) =>
    `<span data-custom-color="${o.color}"><i class="custom-dot"></i>${ordinal ? (i + 1) + " · " : ""}${esc(o.label)}</span>`).join("");
  return `<section class="chart custom-chart" data-question-id="${id}" data-kind="${status.kind}">
    <header class="chart-head"><h4><button type="button" data-show-custom="${id}" aria-controls="customTrend" title="${t("custom.distribution")}">${esc(status.title)}${status.archived ? " · " + t("custom.archived") : ""}</button></h4>
      ${total ? chartStats(series, period) : ""}</header>
    ${plot}${total ? `<div class="custom-key">${legend}</div>` : ""}
  </section>`;
}
