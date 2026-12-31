import { METRICS, compositeScore } from "./config.js";
import { addDays, avgBy, dayKey, fmtNum, getPeriod, periodBuckets } from "./date.js";
import { esc, showBucketLabel, tipAttrs } from "./charts/frame.js";
import { ringSectors } from "./charts/distribution.js";
import { frequencyChart } from "./charts/overview.js";
import { fmtCount, fmtDays, fmtVsPrev, mShort, t } from "./i18n.js";
import { summarizeStatus } from "./custom-status.js";

// Option groups smaller than this are drawn hollow: their averages are easy to over-read.
const FEW_ANSWERS = 3;
const scalePos = v => (25 * (v - 1)).toFixed(2);

function fmtPct(count, total) {
  if (!total) return "0%";
  let pct = +(count * 100 / total).toFixed(1) + "%";
  if (count && pct === "0%") pct = "<0.1%";
  if (count < total && pct === "100%") pct = ">99.9%";
  return pct;
}

export function overlapCount(source, target) {
  let n = 0;
  for (const row of source.answers) if (target.indexOf(row) != null) n++;
  return n;
}

// Cross-tab of two custom states: for each option of A, show how B's answers distribute on overlapping entries.
export function customCrossHtml(source, target) {
  const bOpts = target.status.options;
  const bOrdinal = target.status.kind === "ordinal";
  const bBinary = target.status.kind === "binary";
  const groups = source.status.options.map(optA => ({ optA, countsB: bOpts.map(() => 0), total: 0 }));
  for (const row of source.answers) {
    const j = target.indexOf(row);
    if (j == null) continue;
    const group = groups[source.indexOf(row)];
    group.countsB[j]++;
    group.total++;
  }
  const rows = groups.filter(r => r.total > 0);
  if (rows.length < 2) return `<p class="meta">${t("custom.crossCustomEmpty")}</p>`;
  const statTitle = bOrdinal ? t("trend.mean") : bBinary ? bOpts[0].label : "";
  const body = rows.map(({ optA, countsB, total }) => {
    const segments = countsB.map((n, j) => {
      if (!n) return "";
      const optB = bOpts[j];
      const attrs = tipAttrs({ head: `${optA.label} → ${optB.label}`, body: `${fmtCount(n)} · ${fmtPct(n, total)}` });
      return `<span data-custom-color="${optB.color}" style="flex:${n}"${attrs}></span>`;
    }).join("");
    const primary = bOrdinal
      ? `<strong>${fmtNum(countsB.reduce((s, n, j) => s + n * (j + 1), 0) / total)}</strong>`
      : bBinary ? `<strong>${Math.round(100 * countsB[0] / total)}%</strong>` : "";
    const aria = `${optA.label}: ${countsB.map((n, j) => n ? `${bOpts[j].label} ${fmtPct(n, total)}` : "").filter(Boolean).join(" · ")}`;
    return `<div class="cross-pair-row">
      <span class="cross-pair-name" data-custom-color="${optA.color}"><i class="custom-dot"></i><span>${esc(optA.label)}</span></span>
      <div class="dist-track cross-pair-track" role="img" aria-label="${esc(aria)}">${segments}</div>
      <span class="cross-pair-stat"${statTitle ? ` title="${esc(statTitle)}"` : ""}>${primary}<small>${fmtCount(total)}</small></span></div>`;
  }).join("");
  const legend = bOpts.map((o, j) =>
    `<span data-custom-color="${o.color}"><i class="custom-dot"></i>${bOrdinal ? (j + 1) + " · " : ""}${esc(o.label)}</span>`).join("");
  return `<div class="cross-pair-list">${body}</div>
    <div class="custom-key cross-key">${legend}</div>
    <p class="meta cross-note">${t("custom.crossCustomNote")}</p>`;
}

// For each option, the average of the built-in ratings on entries that chose it, against the period average.
function crossMetrics({ status, answers, indexOf }, records) {
  const groups = status.options.map(() => []);
  for (const row of answers) groups[indexOf(row)].push(row);
  const used = groups.filter(g => g.length).length;
  const head = `<div class="figure-head"><h4>${t("custom.cross")}</h4></div>`;
  if (used < 2) return `<section class="custom-cross">${head}<p class="meta">${t("custom.crossEmpty")}</p></section>`;
  const rows = [{ key: "composite", label: t("trend.compositeTitle"), score: compositeScore },
    ...METRICS.map(m => ({ key: m.key, label: mShort(m), score: r => r[m.key] }))];
  const lanes = status.options.length - 1;
  const lines = rows.map(row => {
    const base = avgBy(records, row.score);
    const means = groups.map(g => avgBy(g, row.score));
    const present = means.filter(v => v != null);
    const lo = Math.min(...present), hi = Math.max(...present);
    const dots = means.map((v, i) => {
      if (v == null) return "";
      const option = status.options[i];
      const attrs = tipAttrs({ head: `${option.label} · ${row.label}`, body: `${t("trend.mean")} ${fmtNum(v)} · ${fmtCount(groups[i].length)}` });
      return `<i class="cross-dot${groups[i].length < FEW_ANSWERS ? " is-few" : ""}" data-custom-color="${option.color}"
        style="left:${scalePos(v)}%;--lane:${i - lanes / 2}"${attrs}></i>`;
    }).join("");
    const summary = [...means.map((v, i) => v != null ? `${status.options[i].label} ${fmtNum(v)}` : "").filter(Boolean),
      `${t("custom.crossBase")} ${fmtNum(base)}`].join(" · ");
    const trackAttrs = tipAttrs({ head: row.label, body: summary });
    return { gap: hi - lo, html: gapClass => `<div class="cross-row${gapClass}" data-key="${row.key}">
      <span class="cross-name">${esc(row.label)}</span>
      <div class="cross-track"${trackAttrs}><i class="cross-range" style="left:${scalePos(lo)}%;width:${(25 * (hi - lo)).toFixed(2)}%"></i>
        <i class="cross-base" style="left:${scalePos(base)}%"></i>${dots}</div>
      <span class="cross-gap">${(hi - lo).toFixed(2)}</span></div>` };
  });
  const widest = Math.max(...lines.map(l => l.gap));
  const axis = `<div class="cross-row cross-axis" aria-hidden="true"><span></span>
    <div class="cross-scale">${[1, 2, 3, 4, 5].map(n => `<span style="left:${scalePos(n)}%">${n}</span>`).join("")}</div>
    <span class="cross-gap" title="${esc(t("custom.crossGap"))}">Δ</span></div>`;
  const legend = status.options.map((o, i) => groups[i].length
    ? `<span data-custom-color="${o.color}"${groups[i].length < FEW_ANSWERS ? ' class="is-few"' : ""}><i class="custom-dot"></i>${esc(o.label)} · ${fmtCount(groups[i].length)}</span>` : "").join("");
  return `<section class="custom-cross">${head}
    <div class="cross-plot" role="group" aria-label="${esc(t("custom.cross"))}">
      ${lines.map(l => l.html(widest > 0.005 && Math.abs(l.gap - widest) < 1e-9 ? " is-widest" : "")).join("")}${axis}</div>
    <div class="custom-key cross-key">${legend}<span class="cross-key-base"><i></i>${t("custom.crossBase")}</span></div>
    <p class="meta cross-note">${t("custom.crossNote")}</p></section>`;
}

function distributionRow(status, label, counts, countText, summary) {
  const text = counts.map((n, i) => `${status.options[i].label} ${countText(n)}`).join(" · ");
  const parts = counts.map((n, i) => n ? `<span data-custom-color="${status.options[i].color}" style="flex:${n}"></span>` : "").join("");
  return `<div class="dist-week"><span>${esc(label)}</span>
    <div class="dist-week-track" role="img" aria-label="${esc(text)}"${tipAttrs({ head: label, body: text })}>${parts}</div>
    <span>${summary}</span></div>`;
}

// Two stacked bars: this period and the previous one, so a shift in answers is visible without switching periods.
function periodCompare({ status, counts, total, previous }, period, countText) {
  if (!previous.total) return "";
  const value = (c, n) => status.kind === "ordinal" ? fmtNum(c.reduce((sum, k, i) => sum + k * (i + 1), 0) / n)
    : status.kind === "binary" ? `${Math.round(100 * c[0] / n)}%` : countText(n);
  const row = (label, c, n) => distributionRow(status, label, c, countText, value(c, n));
  return `<div class="custom-vs"><p class="meta">${esc(fmtVsPrev(period.prev))}</p><div class="dist-weeks">
    ${row(t("custom.thisPeriod"), counts, total)}${row(period.prev, previous.counts, previous.total)}</div></div>`;
}

function dayStrip(status, days, start, end, year) {
  const cells = [];
  const dailyBars = status.kind === "ordinal" && !year;
  const shortPeriod = end <= addDays(start, 7);
  for (let date = start; date < end; date = addDays(date, 1)) {
    const key = dayKey(date);
    const day = days.get(key);
    const option = day && status.options[Math.round(day.value) - 1];
    const value = day && status.kind === "ordinal" ? fmtNum(day.value) : option?.label;
    const label = value ?? t("custom.noAnswer");
    const number = date.getDate();
    const tick = shortPeriod || number === 1 || number % 5 === 0;
    const height = dailyBars && day ? `style="--bar-height:${100 * day.value / status.options.length}%"` : "";
    cells.push(`<span class="custom-day" aria-label="${esc(key + " · " + label)}" role="img"${tipAttrs({ head: key, body: label })}>
      <i ${height} ${option ? `data-custom-color="${option.color}"` : ""}></i>
      ${year ? "" : `<small>${tick ? number : ""}</small>`}
    </span>`);
  }
  const columns = year ? 31 : cells.length;
  return `<div class="custom-strip-row">${year ? `<span>${dayKey(start).slice(5, 7)}</span>` : ""}
    <div class="custom-strip${dailyBars ? " custom-daily-bars" : ""}" style="--columns:${columns}">${cells.join("")}</div></div>`;
}

function categoryMatrix({ status, buckets }) {
  const peak = Math.max(...buckets.flatMap(b => b.counts), 1);
  const rows = status.options.map((option, i) => {
    const cells = buckets.map(b => {
      const n = b.counts[i];
      const body = b.records.length ? fmtCount(n) : t(b.future ? "trend.upcoming" : "custom.noAnswer");
      const attrs = tipAttrs({ head: b.date, body: `${option.label} · ${body}` });
      const showCount = buckets.length <= 12 && n && n < 1000;
      const strength = n ? 15 + (showCount ? 30 : 85) * n / peak : 0;
      return `<span${attrs} style="--strength:${strength}%" class="${b.current ? "is-current" : ""}">${showCount ? n : ""}</span>`;
    }).join("");
    return `<div data-custom-color="${option.color}"><div class="matrix-label"><i class="custom-dot"></i>${esc(option.label)}</div>
      <div class="matrix-row">${cells}</div></div>`;
  }).join("");
  const ticks = buckets.map((b, i) => `<span>${showBucketLabel(i, buckets.length) ? b.shortLabel : ""}</span>`).join("");
  return `<div class="custom-matrix" style="--columns:${buckets.length}"><p class="meta">${t("custom.matrix")}</p>
    ${rows}<div class="matrix-row matrix-axis">${ticks}</div></div>`;
}

function recentWeeks({ id, status }, { period, byDay }) {
  const countText = status.kind === "binary" ? fmtDays : fmtCount;
  const rows = [-3, -2, -1, 0].map(offset => {
    const week = getPeriod("week", addDays(period.start, offset * 7));
    const records = Array.from({ length: 7 }, (_, i) => byDay.get(dayKey(addDays(week.start, i))) ?? []).flat();
    const { counts, total } = summarizeStatus(id, status, records);
    return distributionRow(status, week.label, counts, countText, countText(total));
  }).join("");
  return `<details class="dist-fold dist-history"><summary>${t("trend.distWeeks")}</summary><div class="dist-weeks">${rows}</div></details>`;
}

export function customOverviewHtml(items) {
  return items.map(({ id, status, counts, total, mean }) => {
    const unit = status.kind === "binary" ? fmtDays : fmtCount;
    const segments = counts.map((n, i) => {
      if (!n) return "";
      const option = status.options[i];
      const attrs = tipAttrs({ head: option.label, body: `${unit(n)} · ${fmtPct(n, total)}` });
      return `<span data-custom-color="${option.color}" style="flex:${n}"${attrs}></span>`;
    }).join("");
    const summary = status.kind === "ordinal" ? fmtNum(mean) : unit(total);
    return `<div class="dist-row">
      <button type="button" class="dist-name" data-show-custom="${id}">${esc(status.title)}${status.archived ? " · " + t("custom.archived") : ""}</button>
      <div class="dist-track">${segments}</div><span class="dist-mean">${summary}</span></div>`;
  }).join("");
}

export function customTrendHtml(series, data, width) {
  const { id, status, days, counts, total, answers, mean } = series;
  const { view, period, today, records } = data;
  const history = view === "week" ? recentWeeks(series, data) : "";
  if (!total) return `<p class="meta">${t("custom.emptyPeriod")}</p>` + history;
  const binary = status.kind === "binary";
  const countText = binary ? fmtDays : fmtCount;
  const distribution = status.options.map((o, i) => {
    const percent = +(counts[i] * 100 / total).toFixed(1);
    return `<li data-custom-color="${o.color}"><button type="button" data-level="${i + 1}" aria-haspopup="dialog" aria-controls="ratingDialog"${counts[i] ? "" : " disabled"}>
      <span class="custom-dot"></span><span>${status.kind === "ordinal" ? (i + 1) + " · " : ""}${esc(o.label)}</span>
      <span>${countText(counts[i])} · ${fmtPct(counts[i], total)}</span>
      <i class="custom-bar" style="--percent:${percent}%"></i></button></li>`;
  }).join("");
  let chart = "";
  if (status.kind !== "category") {
    const strips = [];
    if (view === "year") {
      for (let month = 0; month < 12; month++) {
        const start = new Date(period.start.getFullYear(), month, 1);
        strips.push(dayStrip(status, days, start, new Date(start.getFullYear(), month + 1, 1), true));
      }
    } else {
      strips.push(dayStrip(status, days, period.start, period.end, false));
    }
    chart = `<div class="custom-timeline"><p class="meta">${t(binary ? "custom.dailyLast" : "custom.dailyMean")}</p>${strips.join("")}</div>`;
  }
  const ordinal = status.kind === "ordinal";
  const center = ordinal ? fmtNum(mean) : total;
  const unit = t(ordinal ? "trend.mean" : binary ? "custom.days" : "custom.answers");
  // Binary charts use the last answer per day, but frequency counts all submissions.
  const buckets = binary ? periodBuckets(view, period, answers, today) : series.buckets;
  const frequency = frequencyChart(width > 650 ? (width - 48) / 2 : width, view, buckets, id);
  return `${chart || categoryMatrix(series)}
    <div class="custom-breakdown">
      <div><div class="figure-head"><h4>${t("custom.frequency")}</h4><span>${fmtDays(days.size)} · ${fmtCount(answers.length)}</span></div>
        ${frequency}</div>
      <div><div class="figure-head"><h4>${t("custom.distribution")}</h4><span>${countText(total)}</span></div>
        <div class="dist-reading">
          <div class="dist-dial"><svg viewBox="0 0 120 120" aria-hidden="true">
            <circle class="dist-base" cx="60" cy="60" r="48"/>
            <g class="dist-sectors">${ringSectors(counts, total, status.options)}</g></svg>
            <div class="dist-center"><strong>${center}</strong><span class="dist-center-sub">${unit}</span></div>
          </div>
          <ul class="custom-distribution">${distribution}</ul>
        </div>${periodCompare(series, period, countText)}${history}
      </div>
    </div>
    ${crossMetrics(series, records)}`;
}
