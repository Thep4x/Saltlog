import { DAY_MS } from "../config.js";
import { addDays, avgBy, dayKey, fmtDateTime, pad, startOfDay } from "../date.js";
import { fmtAvgCountTip, fmtCount, fmtDayWeekdayHead, fmtLevelScore, fmtMetricChartAria, fmtMonth, fmtWeekDayTip, fmtWeekday, mLabel, mLevels, t } from "../i18n.js";
import { areaFrom, bucketMeans, chartFrame, esc, f, gapPathFrom, pathFrom, showBucketLabel, tipAttrs } from "./frame.js";

const metricScore = m => m.score ?? (row => row[m.key]);

/** 周视图：折线模式（每日 min–max 区间竖线 + 日均值折线）或柱状模式（日均值柱状图） */
export function weekChart(m, period, byDay, chartW, today, chartType = "line") {
  const levels = mLevels(m) ?? m.levels;
  const scoreOf = metricScore(m);
  const fr = chartFrame({ w: chartW, h: 156, m: { l: 26, r: 10, t: 12, b: 34 }, n: 7, maxScore: levels.length });
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = addDays(period.start, i);
    const key = dayKey(d);
    return { i, d, key, isToday: key === today, rows: byDay.get(key) || [] };
  });

  const aria = fmtMetricChartAria(mLabel(m) ?? m.label, "week", chartType);
  let s = `<svg class="plot" data-type="${chartType}" viewBox="0 0 ${chartW} ${fr.h}" role="img" aria-label="${esc(aria)}">`;

  for (const day of days) {
    const x0 = fr.xBand(day.i);
    const cx = fr.cx(day.i);
    if (day.isToday) {
      s += `<rect class="band" x="${f(x0)}" y="${fr.m.t}" width="${f(fr.col)}" height="${fr.ph}"/>`;
      s += `<rect class="band-cap" x="${f(x0)}" y="${fr.m.t}" width="${f(fr.col)}" height="2"/>`;
    }
    if (day.i > 0) {
      s += `<line class="vgrid" x1="${f(x0)}" x2="${f(x0)}" y1="${fr.m.t}" y2="${fr.m.t + fr.ph}"/>`;
    }
    s += `<text x="${f(cx)}" y="${fr.h - 18}" text-anchor="middle"${day.isToday ? ' class="strong"' : ""}>` +
      `${fmtWeekday(day.d.getDay())}<tspan x="${f(cx)}" dy="13" class="sub-lbl">${day.d.getMonth() + 1}/${day.d.getDate()}</tspan></text>`;
  }

  s += fr.yGrid();
  const bars = chartType === "bar";
  const barW = Math.max(8, Math.min(26, fr.col * 0.48));
  if (bars) {
    const baseY = f(fr.yScore(1));
    s += `<line class="baseline" x1="${fr.m.l}" x2="${f(fr.m.l + fr.pw)}" y1="${baseY}" y2="${baseY}"/>`;
  }

  let marks = "";
  const meanPts = Array(7).fill(null);
  for (const day of days) {
    if (!day.rows.length) continue;
    const cx = fr.cx(day.i);
    const values = new Set();
    let sum = 0;
    for (const row of day.rows) {
      const value = scoreOf(row);
      values.add(value);
      sum += value;
    }
    const min = Math.min(...values);
    const max = Math.max(...values);
    const mean = sum / day.rows.length;
    const yMean = fr.yScore(mean);
    const attrs = tipAttrs({
      head: fmtDayWeekdayHead(day.key, fmtWeekday(day.d.getDay())),
      body: fmtWeekDayTip(levels, day.rows, min, max, mean),
      bucket: day.key,
      metric: m.key
    });
    if (bars) {
      marks += fr.scoreBar(day.i, yMean, barW, day.isToday, attrs);
      continue;
    }

    meanPts[day.i] = [cx, yMean];
    marks += `<g class="day-range"${attrs}>`;
    marks += `<rect fill="transparent" x="${f(fr.xBand(day.i))}" y="${fr.m.t}" width="${f(fr.col)}" height="${fr.ph}"/>`;
    if (max > min) {
      const yMax = fr.yScore(max);
      const yMin = fr.yScore(min);
      marks += `<line class="range-stem" x1="${f(cx)}" x2="${f(cx)}" y1="${f(yMax)}" y2="${f(yMin)}"/>`;
      marks += `<line class="range-cap" x1="${f(cx - 3.5)}" x2="${f(cx + 3.5)}" y1="${f(yMax)}" y2="${f(yMax)}"/>`;
      marks += `<line class="range-cap" x1="${f(cx - 3.5)}" x2="${f(cx + 3.5)}" y1="${f(yMin)}" y2="${f(yMin)}"/>`;
      for (const v of values) {
        if (Math.abs(v - mean) < 0.08) continue;
        marks += `<circle class="raw-tick" cx="${f(cx)}" cy="${f(fr.yScore(v))}" r="1.9"/>`;
      }
    }
    marks += `<circle class="pt" cx="${f(cx)}" cy="${f(yMean)}" r="3.6"/>`;
    marks += `</g>`;
  }

  if (!bars) {
    const gap = gapPathFrom(meanPts);
    const line = pathFrom(meanPts);
    if (gap) s += `<path class="gap-link" d="${gap}"/>`;
    if (line) s += `<path class="line" d="${line}"/>`;
  }
  return s + marks + "</svg>";
}

/** 月视图：日均折线与单次散点，或日均柱状；两种模式均显示 7 日移动均值。 */
export function monthChart(m, recs, period, byDay, chartW, today, chartType = "line") {
  const levels = mLevels(m) ?? m.levels;
  const nDays = Math.round((period.end - period.start) / DAY_MS);
  const fr = chartFrame({ w: chartW, h: 152, m: { l: 26, r: 10, t: 12, b: 26 }, n: nDays, maxScore: levels.length });

  const aria = fmtMetricChartAria(mLabel(m) ?? m.label, "month", chartType);
  let s = `<svg class="plot" data-type="${chartType}" viewBox="0 0 ${chartW} ${fr.h}" role="img" aria-label="${esc(aria)}">`;
  const ma = [];
  const means = [];
  const scoreOf = metricScore(m);
  const daily = [];

  // Include the previous six local dates. Each daily mean is computed just once.
  for (let i = -6; i < nDays; i++) {
    const d = addDays(period.start, i);
    const key = dayKey(d);
    const rows = byDay.get(key);
    const value = rows ? avgBy(rows, scoreOf) : null;
    daily.push(value);
    if (i < 0) continue;
    const isToday = key === today;
    const x0 = fr.xBand(i);
    if (isToday) {
      s += `<rect class="band" x="${f(x0)}" y="${fr.m.t}" width="${f(fr.col)}" height="${fr.ph}"/>`;
      s += `<rect class="band-cap" x="${f(x0)}" y="${fr.m.t}" width="${f(fr.col)}" height="2"/>`;
    }
    if (d.getDay() === 1 && i > 0) {
      s += `<line class="vgrid" x1="${f(x0)}" x2="${f(x0)}" y1="${fr.m.t}" y2="${fr.m.t + fr.ph}"/>`;
    }
    if (showBucketLabel(i, nDays)) {
      s += `<text x="${f(fr.cx(i))}" y="${fr.h - 8}" text-anchor="middle"${isToday ? ' class="strong"' : ""}>${d.getDate()}</text>`;
    }

    if (value != null) {
      const attrs = tipAttrs({ head: key, body: fmtAvgCountTip(value.toFixed(2), rows.length), bucket: key, metric: m.key });
      means.push({ i, key, y: fr.yScore(value), attrs });
    }
    if (!rows && key > today) { ma.push(null); continue; }
    let sum = 0, count = 0;
    for (let j = daily.length - 1; j >= i; j--) {
      if (daily[j] == null) continue;
      sum += daily[j];
      count++;
    }
    ma.push(count >= 3 ? [fr.cx(i), fr.yScore(sum / count)] : null);
  }
  s += fr.yGrid();
  const maPath = pathFrom(ma);

  if (chartType === "bar") {
    const baseY = fr.yScore(1);
    const barW = Math.max(4, Math.min(18, fr.col * 0.56));
    s += `<line class="baseline" x1="${fr.m.l}" x2="${f(fr.m.l + fr.pw)}" y1="${f(baseY)}" y2="${f(baseY)}"/>`;
    for (const { i, y, key, attrs } of means) s += fr.scoreBar(i, y, barW, key === today, attrs);
    if (maPath) s += `<path class="ma" d="${maPath}"/>`;
    return s + "</svg>";
  }

  const meanPoints = Array(nDays).fill(null);
  for (const { i, y } of means) meanPoints[i] = [fr.cx(i), y];
  const gap = gapPathFrom(meanPoints);
  const line = pathFrom(meanPoints);
  if (gap) s += `<path class="gap-link" d="${gap}"/>`;
  if (line) s += `<path class="line" d="${line}"/>`;

  for (const r of recs) {
    const d = new Date(r.ts);
    const start = startOfDay(d);
    const frac = (r.ts - start) / (addDays(start, 1) - start);
    const xx = fr.m.l + (d.getDate() - 1 + frac) * fr.col;
    const value = scoreOf(r);
    const attrs = tipAttrs({
      head: fmtDateTime(d),
      body: fmtLevelScore(levels[value - 1], value)
    });
    s += `<circle class="raw" cx="${f(xx)}" cy="${f(fr.yScore(value))}" r="2.1"${attrs}/>`;
  }
  if (maPath) s += `<path class="ma" d="${maPath}"/>`;
  for (const { i, y, attrs } of means) {
    const cx = f(fr.cx(i));
    const cy = f(y);
    s += `<g class="pt-wrap"${attrs}><circle class="hit-target" cx="${cx}" cy="${cy}" r="11"/><circle class="mean" cx="${cx}" cy="${cy}" r="2.9"/></g>`;
  }
  return s + "</svg>";
}

/** 年视图：按 12 个月聚合的折线或柱状分指标图 */
export function yearMetricPlot(m, buckets, chartW, chartType = "line") {
  const fr = chartFrame({ w: chartW, h: 148, m: { l: 26, r: 10, t: 12, b: 26 }, n: buckets.length, maxScore: m.levels.length });
  const baseY = fr.yScore(1);
  const { means, periodMean } = bucketMeans(buckets, metricScore(m));
  const points = means.map((v, i) => (v == null ? null : [fr.cx(i), fr.yScore(v)]));
  const refLine = periodMean != null
    ? `<line class="ref-line" x1="${fr.m.l}" x2="${f(fr.m.l + fr.pw)}" y1="${f(fr.yScore(periodMean))}" y2="${f(fr.yScore(periodMean))}"/>`
    : "";
  const barW = Math.max(6, Math.min(22, fr.col * 0.54));

  const marks = points.map((point, i) => {
    if (!point) return "";
    const [x, y] = point;
    const bucket = buckets[i];
    const attrs = tipAttrs({
      head: bucket.date,
      body: `${t("trend.mean")} ${means[i].toFixed(2)} · ${fmtCount(bucket.records.length)}`,
      bucket: bucket.date,
      metric: m.key
    });
    if (chartType === "bar") return fr.scoreBar(i, y, barW, bucket.current, attrs);
    return `<g class="pt-wrap"${attrs}>` +
      `<rect class="hit-target" x="${f(fr.xBand(i))}" y="${fr.m.t - 4}" width="${f(fr.col)}" height="${fr.ph + 10}"/>` +
      `<circle class="pt" cx="${f(x)}" cy="${f(y)}" r="3.4"/>` +
      `</g>`;
  }).join("");

  const area = chartType === "line" ? areaFrom(points, baseY) : "";
  const gap = chartType === "line" ? gapPathFrom(points) : "";
  const line = chartType === "line" ? pathFrom(points) : "";
  const baseline = chartType === "bar"
    ? `<line class="baseline" x1="${fr.m.l}" x2="${f(fr.m.l + fr.pw)}" y1="${f(baseY)}" y2="${f(baseY)}"/>`
    : "";
  const aria = fmtMetricChartAria(mLabel(m) ?? m.label, "year", chartType);

  return `<svg class="plot" data-type="${chartType}" viewBox="0 0 ${chartW} ${fr.h}" role="img" aria-label="${esc(aria)}">` +
    fr.yGrid([1, 3, 5], [2, 4]) +
    baseline +
    refLine +
    fr.xAxis(buckets, true) +
    (area ? `<path class="comp-area" d="${area}"/>` : "") +
    (gap ? `<path class="gap-link" d="${gap}"/>` : "") +
    (line ? `<path class="line" d="${line}"/>` : "") +
    marks +
    `</svg>`;
}

/** 年视图：紧凑学术条纹图（Warming Stripes），空白即无记录 */
export function yearChart(m, period, byDay, chartW, today, showMonthAxis = false) {
  const scoreOf = metricScore(m);
  const title = m.labelEn ? mLabel(m) : m.label;
  const viewW = Math.max(640, chartW);
  const year = period.start.getFullYear();
  const nDays = Math.round((period.end - period.start) / DAY_MS);
  const top = showMonthAxis ? 22 : 4;
  const barH = 26;
  const bottom = 6;
  const H = top + barH + bottom;
  const left = 2;
  const right = 2;
  const pw = viewW - left - right;
  const dayW = pw / nDays;
  const todayMonth = today.slice(0, 7);

  const aria = fmtMetricChartAria(title, "year");
  let s = `<svg class="plot stripe-plot" viewBox="0 0 ${viewW} ${H}" role="img" aria-label="${esc(aria)}">`;
  s += `<rect class="stripe-frame" x="${left}" y="${top}" width="${f(pw)}" height="${barH}"/>`;

  for (let mo = 0; mo < 12; mo++) {
    const firstOfMonth = new Date(year, mo, 1);
    const offset = Math.round((firstOfMonth - period.start) / DAY_MS);
    const mx = left + offset * dayW;
    if (mo > 0) {
      s += `<line class="month-sep" x1="${f(mx)}" x2="${f(mx)}" y1="${top}" y2="${top + barH}"/>`;
    }
    if (showMonthAxis) {
      const nextMonth = new Date(year, mo + 1, 1);
      const midOffset = offset + Math.round((nextMonth - firstOfMonth) / DAY_MS) / 2;
      const isCur = `${year}-${pad(mo + 1)}` === todayMonth;
      s += `<text x="${f(left + midOffset * dayW)}" y="${top - 6}" text-anchor="middle"${isCur ? ' class="strong"' : ""}>${fmtMonth(mo + 1)}</text>`;
    }
  }

  let todayX = null;
  for (let i = 0; i < nDays; i++) {
    const d = addDays(period.start, i);
    const key = dayKey(d);
    const x0 = left + i * dayW;
    const rectW = Math.max(1.2, dayW - 0.3);
    const rs = byDay.get(key);
    if (key === today) todayX = x0 + rectW / 2;

    if (rs && m.dayCell) {
      s += m.dayCell(key, rs, x0 + 0.15, top + 0.5, rectW, barH - 1);
      continue;
    }
    if (!rs && key > today) {
      const attrs = tipAttrs({ head: key, body: t("trend.upcoming") });
      s += `<rect class="h-empty" x="${f(x0)}" y="${top}" width="${f(dayW)}" height="${barH}"${attrs}/>`;
      s += `<rect class="future-tick" x="${f(x0 + dayW * 0.3)}" y="${top + barH - 2}" width="${f(Math.max(0.8, dayW * 0.4))}" height="2"/>`;
      continue;
    }

    if (!rs) {
      const attrs = tipAttrs({ head: key, body: t(m.dayCell ? "custom.noAnswer" : "trend.noRecord"), bucket: key, metric: m.key });
      s += `<rect class="h-empty" x="${f(x0)}" y="${top}" width="${f(dayW)}" height="${barH}"${attrs}/>`;
      continue;
    }

    const v = m.dayScore ? m.dayScore(key, rs) : avgBy(rs, scoreOf);
    if (v == null) {
      const attrs = tipAttrs({
        head: key,
        body: `${t("trend.insufficientData")} · ${fmtCount(rs.length)}`,
        bucket: key,
        metric: m.key
      });
      s += `<rect class="h-empty" x="${f(x0)}" y="${top}" width="${f(dayW)}" height="${barH}"${attrs}/>`;
      continue;
    }
    const lvl = Math.min(5, Math.max(1, Math.round(v)));
    const attrs = tipAttrs({
      head: key,
      body: fmtAvgCountTip(v.toFixed(2), rs.length),
      bucket: key,
      metric: m.key
    });
    s += `<rect class="h${lvl}" x="${f(x0 + 0.15)}" y="${top + 0.5}" width="${f(rectW)}" height="${barH - 1}"${attrs}/>`;
  }

  if (todayX != null) {
    s += `<line class="stripe-today" x1="${f(todayX)}" x2="${f(todayX)}" y1="${top - 2}" y2="${top + barH + 2}"/>`;
  }

  return s + "</svg>";
}

export function yearHeatmapChart(m, period, byDay, chartW, today) {
  const scoreOf = metricScore(m);
  const title = m.labelEn ? mLabel(m) : m.label;
  const days = Math.round((period.end - period.start) / DAY_MS);
  const offset = (period.start.getDay() + 6) % 7;
  const weeks = Math.ceil((days + offset) / 7);
  const left = 34, top = 22;
  const step = (chartW - left - 4) / weeks;
  const size = Math.min(18, step - 2);
  const rowHeight = size + 2;
  const labels = [];
  const cells = [];
  for (const row of [0, 2, 4]) {
    labels.push(`<text x="${left - 5}" y="${f(top + row * rowHeight + size / 2)}" dominant-baseline="central" text-anchor="end">${fmtWeekday(row + 1)}</text>`);
  }
  for (let i = 0; i < days; i++) {
    const date = addDays(period.start, i);
    const key = dayKey(date);
    const index = i + offset;
    const x = left + Math.floor(index / 7) * step;
    const y = top + (index % 7) * rowHeight;
    if (date.getDate() === 1) labels.push(`<text x="${f(x)}" y="14">${fmtMonth(date.getMonth() + 1)}</text>`);
    const rows = byDay.get(key);
    if (rows && m.dayCell) {
      cells.push(m.dayCell(key, rows, x, y, size, size));
      if (key === today) cells.push(`<rect class="heatmap-today" fill="none" pointer-events="none" x="${f(x)}" y="${f(y)}" width="${f(size)}" height="${f(size)}"/>`);
      continue;
    }
    const mean = rows?.length ? (m.dayScore ? m.dayScore(key, rows) : avgBy(rows, scoreOf)) : null;
    const shade = mean != null ? `h${Math.min(5, Math.max(1, Math.round(mean)))}` : (key > today ? "heatmap-future" : "heatmap-empty");
    const body = mean != null
      ? `${t("trend.dailyMean")} ${mean.toFixed(2)} · ${fmtCount(rows.length)}`
      : rows?.length
        ? `${t("trend.insufficientData")} · ${fmtCount(rows.length)}`
        : t(key > today ? "trend.upcoming" : m.dayCell ? "custom.noAnswer" : "trend.noRecord");
    const attrs = tipAttrs({ head: key, body, bucket: key, metric: m.key });
    cells.push(`<rect class="${shade}${key === today ? " heatmap-today" : ""}" x="${f(x)}" y="${f(y)}" width="${f(size)}" height="${f(size)}" rx="1.5"${attrs}/>`);
  }
  const label = `${title} · ${t("trend.heatmap")}`;
  return `<svg class="plot heatmap-plot" viewBox="0 0 ${chartW} ${f(top + 7 * rowHeight + 2)}" role="img" aria-label="${esc(label)}">${labels.join("")}${cells.join("")}</svg>`;
}
