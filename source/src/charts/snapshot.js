import { METRICS, compositeScore } from "../config.js";
import { addDays, avg, avgBy, dayKey, fmtDelta, fmtNum, startOfDay } from "../date.js";
import { fmt14dTrendAria, fmt7dAvg, fmt7dBaselineTitle, fmtDailyAvgTip, fmtHeroSub, mShort, t } from "../i18n.js";
import { deltaStatHtml, deltaTone, esc, f, gapPathFrom, pathFrom, tipAttrs } from "./frame.js";

function sparklineSvg(days, means, baseline, { w = 260, h = 24, metricKey = "", label = "", showMid = false } = {}) {
  const padX = 5;
  const padY = 4;
  const pw = w - padX * 2;
  const ph = h - padY * 2;
  const step = days.length > 1 ? pw / (days.length - 1) : 0;
  const x = i => padX + i * step;
  const y = v => padY + ((5 - v) / 4) * ph;

  const pts = means.map((v, i) => (v == null ? null : [x(i), y(v)]));
  const gap = gapPathFrom(pts);
  const line = pathFrom(pts);
  const mid = showMid
    ? `<line class="spark-mid" x1="${padX}" x2="${w - padX}" y1="${f(y(3))}" y2="${f(y(3))}"/>`
    : "";
  const ref = baseline != null
    ? `<line class="spark-ref" x1="${padX}" x2="${w - padX}" y1="${f(y(baseline))}" y2="${f(y(baseline))}"/>`
    : "";

  const dots = means.map((v, i) => {
    if (v == null) return "";
    const isToday = i === days.length - 1;
    const d = days[i];
    const attrs = tipAttrs({
      head: d.key,
      body: fmtDailyAvgTip(label, v.toFixed(2), d.records.length),
      bucket: d.key,
      metric: metricKey
    });
    const cx = f(x(i));
    const cy = f(y(v));
    return `<g class="pt-wrap"${attrs}><circle class="hit-target" cx="${cx}" cy="${cy}" r="10"/><circle class="spark-pt${isToday ? " is-today" : ""}" cx="${cx}" cy="${cy}" r="${isToday ? 2.7 : 1.8}"/></g>`;
  }).join("");

  const aria = fmt14dTrendAria(label);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(aria)}">` +
    mid +
    ref +
    (gap ? `<path class="spark-gap" d="${gap}"/>` : "") +
    (line ? `<path class="spark-line" d="${line}"/>` : "") +
    dots +
    `</svg>`;
}

export function renderSnapshot(host, byDay, today) {
  if (!byDay.size) {
    host.innerHTML = `<p class="empty snap-empty">${esc(t("snapshot.empty"))}</p>`;
    return { compToday: null, compDelta: null, compBase: null };
  }
  const todayDate = startOfDay(new Date(`${today}T00:00:00`));

  const days14 = Array.from({ length: 14 }, (_, i) => {
    const d = addDays(todayDate, i - 13);
    const key = dayKey(d);
    const rows = byDay.get(key) || [];
    return { key, records: rows };
  });

  // 7-day baseline: the 7 days prior to today (indices 6..12)
  const todayRecs = days14[13].records;

  const comp14 = days14.map(d => avgBy(d.records, compositeScore));
  const compToday = comp14[13];
  const compBaseVals = comp14.slice(6, 13).filter(v => v != null);
  const compBase = avg(compBaseVals);
  const compDelta = compToday != null && compBase != null ? compToday - compBase : null;

  const deltaWord = compDelta != null
    ? (compDelta > 0.005 ? t("delta.posUp") : compDelta < -0.005 ? t("delta.posDown") : t("delta.flat"))
    : "";
  const heroDeltaHtml = compDelta != null
    ? `<span class="snap-delta delta-${deltaTone(compDelta, "positive")}">${esc(deltaWord)} ${fmtDelta(compDelta)}</span>`
    : `<span class="snap-delta is-empty">${compBase != null ? esc(fmt7dAvg(fmtNum(compBase))) : esc(t("snapshot.no7d"))}</span>`;

  const heroSub = compToday != null
    ? fmtHeroSub(avgBy(todayRecs, r => r.mental).toFixed(1), avgBy(todayRecs, r => r.physical).toFixed(1), avgBy(todayRecs, r => r.anxiety).toFixed(1))
    : (compBase != null ? t("snapshot.noTodayPending") : t("snapshot.noToday"));

  const rowsHtml = METRICS.map(m => {
    const short = mShort(m);
    const means14 = days14.map(d => avgBy(d.records, r => r[m.key]));
    const baseVals = means14.slice(6, 13).filter(v => v != null);
    const base = avg(baseVals);
    const cur = means14[13];
    const delta = cur != null && base != null ? cur - base : null;
    const baseTitle = base != null ? fmt7dBaselineTitle(base.toFixed(2)) : t("snapshot.no7dRecords");
    const deltaCell = delta == null
      ? `<span class="is-empty" title="${esc(baseTitle)}">–</span>`
      : `<span title="${esc(baseTitle)}">${deltaStatHtml(delta, m.kind, { compact: true })}</span>`;
    return `<div class="snap-row">
      <span class="snap-name">${esc(short)}</span>
      <span class="snap-spark">${sparklineSvg(days14, means14, base, { w: 280, h: 24, metricKey: m.key, label: short })}</span>
      <span class="snap-val${cur == null ? " is-empty" : ""}">${fmtNum(cur)}</span>
      <span class="snap-chg">${deltaCell}</span>
    </div>`;
  }).join("");

  host.innerHTML = `
    <div class="snap-grid">
      <div class="snap-hero">
        <div class="snap-hero-label">${esc(t("snapshot.heroLabel"))} <span class="snap-formula">${esc(t("snapshot.today"))}</span></div>
        <div class="snap-hero-main">
          <span class="snap-score${compToday == null ? " is-empty" : ""}">${fmtNum(compToday)}</span>
          ${heroDeltaHtml}
        </div>
        <div class="snap-hero-spark">${sparklineSvg(days14, comp14, compBase, { w: 220, h: 46, label: t("snapshot.heroSparkAria"), showMid: true })}</div>
        <p class="snap-hero-sub">${esc(heroSub)}</p>
      </div>
      <div class="snap-table">
        <div class="snap-row snap-head">
          <span>${esc(t("snapshot.headMetric"))}</span><span>${esc(t("snapshot.head14d"))}</span><span>${esc(t("snapshot.headToday"))}</span><span>${esc(t("snapshot.headDelta"))}</span>
        </div>
        ${rowsHtml}
      </div>
    </div>`;

  return { compToday, compDelta, compBase };
}
