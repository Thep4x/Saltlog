import { METRICS, METRIC_MAP, compositeScore } from "../config.js";
import { avgBy, dayKey, fmtNum } from "../date.js";
import { fmtCompositeTip, fmtCorrTitle, fmtCount, fmtCoverage, fmtDays, fmtDistAria, fmtDistTipBody, fmtDistTipHead, fmtFreqTip, fmtVsPrev, mLabel, mLevels, mShort, t } from "../i18n.js";
import {
  areaFrom, bucketMeans, chartFrame, deltaStatHtml, esc, f, gapPathFrom,
  niceMax, pathFrom, pearsonR, tipAttrs
} from "./frame.js";
import { createMenuPicker } from "../menu-picker.js";

export function buildCompareControls(host, savedKeys, onChange, backstack) {
  const initial = Array.isArray(savedKeys) ? savedKeys : ["mental", "physical"];
  const selected = new Set(initial);
  let custom = [];
  const keys = () => [...METRICS.map(m => m.key).filter(key => selected.has(key)), ...custom.filter(m => selected.has(m.key))];
  host.innerHTML = METRICS.map(m =>
    `<button type="button" class="compare-tag" data-key="${m.key}" style="--s-ink:var(--line-${m.key})" aria-pressed="${selected.has(m.key)}"></button>`
  ).join("");

  const picker = createMenuPicker({
    id: "customCompare", className: "compare-add", backstack,
    renderValue: () => `<span aria-hidden="true">+</span><span class="menu-label">${esc(t("custom.compare"))}</span>`,
    onChange: key => {
      selected.add(key);
      renderCustom();
      if (!picker.root.isConnected) host.querySelector(`[data-key="${key}"]`)?.focus();
      onChange(keys());
    }
  });
  const hint = document.createElement("p");
  hint.className = "meta compare-hint";
  hint.hidden = true;
  host.append(hint);
  function refreshLabels() {
    for (const button of host.querySelectorAll("button[data-key]")) {
      const metric = METRIC_MAP.get(button.dataset.key);
      if (metric) button.textContent = mShort(metric);
    }
    picker.label = t("custom.compare");
    hint.textContent = t("custom.compareNote");
    if (custom.length) renderCustom();
  }

  function renderCustom() {
    host.querySelectorAll(".custom-tag").forEach(b => b.remove());
    const active = custom.filter(m => selected.has(m.key));
    hint.hidden = !active.length;
    const hidePicker = !custom.length || active.length === custom.length;
    if (hidePicker) picker.root.remove();
    else if (!picker.root.isConnected) hint.before(picker.root);
    picker.setItems(custom.filter(m => !selected.has(m.key)).map(m => ({
      value: m.key, label: m.option ?? m.title, aria: m.label,
      group: m.option ? `${m.title}${m.archived ? " · " + t("custom.archived") : ""}` : "",
      color: m.color, tag: !m.option && m.archived ? t("custom.archived") : "",
      meta: m.count ? (m.binary ? fmtDays : fmtCount)(m.count) : t("custom.noAnswer")
    })), "");
    (picker.root.isConnected ? picker.root : hint).insertAdjacentHTML("beforebegin", active.map(m =>
      `<button type="button" class="compare-tag custom-tag" aria-pressed="true" data-key="${m.key}" data-custom-color="${m.color}">${esc(m.label)}<span aria-hidden="true">×</span></button>`).join(""));
  }

  function setCustom(items) {
    custom = items.flatMap(({ id, status, buckets, counts, total }, i) => {
      const ordinal = status.kind === "ordinal";
      const binary = status.kind === "binary";
      const levels = status.options.length;
      return (ordinal ? [null] : status.options).map((option, index) => {
        const points = buckets.map(({ counts: bCounts, records }) => {
          if (!records.length) return { scaled: null, raw: null };
          if (ordinal) {
            const mean = bCounts.reduce((sum, count, j) => sum + count * (j + 1), 0) / records.length;
            const fraction = (mean - 1) / (levels - 1);
            return { scaled: 1 + 4 * fraction, raw: levels === 5 ? fmtNum(mean) : `${fmtNum(mean)}/${levels}` };
          }
          const fraction = bCounts[index] / records.length;
          return { scaled: 1 + 4 * fraction, raw: `${Math.round(100 * fraction)}%` };
        });
        return {
          key: ordinal ? id : `${id}:${option.id}`,
          color: ordinal ? i % 5 : option.color,
          label: ordinal ? status.title : `${status.title} · ${option.label}`,
          title: status.title,
          option: ordinal ? null : option.label,
          archived: status.archived,
          binary,
          count: ordinal ? total : counts[index],
          values: points.map(p => p.scaled),
          raw: points.map(p => p.raw)
        };
      });
    });
    renderCustom();
  }
  refreshLabels();
  host.addEventListener("click", event => {
    const button = event.target.closest(".compare-tag");
    if (!button) return;
    const key = button.dataset.key;
    if (selected.has(key)) selected.delete(key);
    else selected.add(key);
    button.setAttribute("aria-pressed", String(selected.has(key)));
    if (button.classList.contains("custom-tag")) {
      renderCustom();
      picker.trigger.focus();
    }
    onChange(keys());
  });
  return { keys, refreshLabels, setCustom };
}

function compositeChart(width, view, buckets, prevRecords) {
  const w = Math.max(300, width || 960);
  const monthly = view === "year";
  const fr = chartFrame({ w, h: 142, m: { l: 28, r: 12, t: 14, b: 26 }, n: buckets.length });

  const { means, periodMean } = bucketMeans(buckets, compositeScore);
  const prevMean = avgBy(prevRecords, compositeScore);
  const delta = periodMean != null && prevMean != null ? periodMean - prevMean : null;

  const pts = means.map((v, i) => (v == null ? null : [fr.cx(i), fr.yScore(v)]));
  const area = areaFrom(pts, fr.m.t + fr.ph);
  const gap = gapPathFrom(pts);
  const line = pathFrom(pts);
  const refLine = periodMean != null
    ? `<line class="ref-line" x1="${fr.m.l}" x2="${f(fr.m.l + fr.pw)}" y1="${f(fr.yScore(periodMean))}" y2="${f(fr.yScore(periodMean))}"/>`
    : "";

  const markers = means.map((v, i) => {
    if (v == null) return "";
    const b = buckets[i];
    const mM = avgBy(b.records, r => r.mental).toFixed(1);
    const mP = avgBy(b.records, r => r.physical).toFixed(1);
    const mA = avgBy(b.records, r => r.anxiety).toFixed(1);
    const body = fmtCompositeTip(v.toFixed(2), b.records.length, mM, mP, mA);
    const attrs = tipAttrs({
      head: b.date,
      body,
      bucket: b.date
    });
    const cx = f(fr.cx(i));
    const cy = f(fr.yScore(v));
    return `<g class="pt-wrap"${attrs}><circle class="hit-target" cx="${cx}" cy="${cy}" r="12"/><circle class="pt" cx="${cx}" cy="${cy}" r="3.4"/></g>`;
  }).join("");

  const svg = `<svg class="plot" viewBox="0 0 ${w} ${fr.h}" role="img" aria-label="${esc(t("trend.compositeAria"))}">` +
    (!monthly ? fr.todayBand(buckets, true) : "") +
    fr.yGrid([1, 3, 5], [2, 4]) +
    refLine +
    fr.xAxis(buckets, monthly) +
    (area ? `<path class="comp-area" d="${area}"/>` : "") +
    (gap ? `<path class="gap-link" d="${gap}"/>` : "") +
    (line ? `<path class="line" d="${line}"/>` : "") +
    markers +
    `</svg>`;

  return { svg, periodMean, delta };
}

export function frequencyChart(width, view, buckets, metric) {
  const w = Math.max(260, width || 460);
  const monthly = view === "year";
  const fr = chartFrame({ w, h: 146, m: { l: 26, r: 6, t: 14, b: 28 }, n: buckets.length });
  const base = fr.m.t + fr.ph;
  const peak = Math.max(0, ...buckets.map(b => b.records.length));
  const ceil = niceMax(Math.max(1, peak));
  const y = n => base - (n / ceil) * fr.ph;
  const bw = Math.max(4, Math.min(18, fr.col * 0.54));

  const grid =
    `<line class="hgrid" x1="${fr.m.l}" x2="${w - fr.m.r}" y1="${fr.m.t}" y2="${fr.m.t}"/>` +
    `<text x="${fr.m.l - 7}" y="${fr.m.t + 4}" text-anchor="end">${ceil}</text>` +
    `<line class="baseline" x1="${fr.m.l}" x2="${w - fr.m.r}" y1="${base}" y2="${base}"/>` +
    `<text x="${fr.m.l - 7}" y="${base + 4}" text-anchor="end">0</text>`;

  const bars = buckets.map((b, i) => {
    const cx = fr.cx(i);
    const n = b.records.length;
    const value = fmtFreqTip(n, b.future);
    const showLbl = fr.showAxisLabel(i, buckets.length, monthly);
    const lblText = monthly ? (fr.col >= 38 ? b.label : b.shortLabel) : b.label;
    const attrs = tipAttrs({ head: b.date, body: value, bucket: b.date, metric });
    return `<g${attrs}>` +
      `<rect fill="transparent" x="${f(cx - fr.col / 2)}" y="${fr.m.t}" width="${f(fr.col)}" height="${fr.ph + 6}"/>` +
      (n ? `<rect class="frequency-bar${b.current ? " is-current" : ""}" x="${f(cx - bw / 2)}" y="${f(y(n))}" width="${f(bw)}" height="${f(base - y(n))}"/>`
        : b.future ? `<rect class="future-tick" x="${f(cx - 1)}" y="${base - 2}" width="2" height="2"/>` : "") +
      (showLbl ? `<text x="${f(cx)}" y="${fr.h - 10}" text-anchor="middle"${b.current ? ' class="strong"' : ""}>${lblText}</text>` : "") +
      `</g>`;
  }).join("");

  return `<svg class="plot frequency-plot" viewBox="0 0 ${w} ${fr.h}" role="img" aria-label="${esc(t("trend.freqAria"))}">${grid}${bars}</svg>`;
}

export function ratingDistribution(records) {
  const counts = METRICS.map(() => [0, 0, 0, 0, 0]);
  for (const r of records) {
    METRICS.forEach((m, i) => { counts[i][r[m.key] - 1]++; });
  }
  const rows = METRICS.map((m, i) => {
    const sum = counts[i].reduce((total, count, level) => total + count * (level + 1), 0);
    const mean = records.length ? sum / records.length : null;
    const short = mShort(m);
    const levels = mLevels(m);
    const parts = counts[i].map((count, level) => {
      if (!count) return "";
      const pc = (count * 100) / records.length;
      const attrs = tipAttrs({
        head: fmtDistTipHead(short, level + 1, levels[level]),
        body: fmtDistTipBody(count, pc.toFixed(1))
      });
      return `<span class="shade-${level + 1}" style="width:${pc}%"${attrs}></span>`;
    }).join("");
    const description = fmtDistAria(m, counts[i], levels);
    return `<div class="dist-row" data-key="${m.key}" data-kind="${m.kind}" data-palette="${m.palette}">` +
      `<button type="button" class="dist-name" data-metric="${m.key}" title="${esc(mLabel(m))}">${esc(short)}</button>` +
      `<div class="dist-track" role="img" aria-label="${esc(description)}">${parts}</div>` +
      `<span class="dist-mean${mean == null ? " is-empty" : ""}">${fmtNum(mean)}</span>` +
      `</div>`;
  }).join("");
  return `<div class="dist-list">${rows}</div>`;
}

function comparisonChart(width, view, buckets, selectedKeys) {
  const w = Math.max(300, width || 960);
  const monthly = view === "year";
  const fr = chartFrame({ w, h: 176, m: { l: 28, r: 12, t: 14, b: 28 }, n: buckets.length });
  const means = selectedKeys.map(key => key.values ?? buckets.map(b => avgBy(b.records, r => r[key])));
  const series = selectedKeys.map((key, i) => {
    const points = means[i].map((v, j) => v == null ? null : [fr.cx(j), fr.yScore(v)]);
    const markers = points.filter(Boolean).map(([x, y]) =>
      `<circle class="series-pt" cx="${f(x)}" cy="${f(y)}" r="3"/>`
    ).join("");
    const marker = key.key ? `data-key="${key.key}" data-custom-color="${key.color}"` : `data-key="${key}" style="--s-ink:var(--line-${key})"`;
    return `<g class="series" ${marker}>` +
      `<path class="gap-link" d="${gapPathFrom(points)}"/><path class="series-line" d="${pathFrom(points)}"/>${markers}</g>`;
  }).join("");
  const targets = buckets.map((b, j) => {
    if (!b.records.length) return "";
    const values = selectedKeys.map((key, i) => `${key.label ?? mShort(METRIC_MAP.get(key))} ${key.raw ? (key.raw[j] ?? "–") : fmtNum(means[i][j])}`);
    const attrs = tipAttrs({ head: b.date, body: [...values, fmtCount(b.records.length)].join(" · "), bucket: b.date });
    return `<rect fill="transparent" x="${f(fr.xBand(j))}" y="${fr.m.t - 4}" width="${f(fr.col)}" height="${fr.ph + 8}"${attrs}/>`;
  }).join("");
  const svg = `<svg class="plot" viewBox="0 0 ${w} ${fr.h}" role="img" aria-label="${esc(t("trend.compareAria"))}">` +
    (!monthly ? fr.todayBand(buckets) : "") + fr.yGrid() + fr.xAxis(buckets, monthly) + series + targets + "</svg>";
  return { svg, corr: means.length === 2 ? pearsonR(...means) : null };
}

export function renderOverview(els, { view, period, records, prevRecords, buckets, selectedKeys, frequencyWidth, compositeWidth, comparisonWidth }) {
  const freqW = frequencyWidth ?? els.frequency.clientWidth;
  const compW = compositeWidth ?? els.compositePlot.clientWidth;
  const cmpW = comparisonWidth ?? els.comparisonPlot.clientWidth;
  const days = view === "year"
    ? new Set(records.map(r => dayKey(new Date(r.ts)))).size
    : buckets.filter(b => b.records.length).length;
  els.coverage.textContent = fmtCoverage(days);
  els.frequency.innerHTML = frequencyChart(freqW, view, buckets);

  // 综合状态指数
  if (records.length) {
    const { svg, periodMean, delta } = compositeChart(compW, view, buckets, prevRecords);
    els.compositePlot.innerHTML = svg;
    els.compositeStats.innerHTML =
      `<div><dt>${esc(t("trend.mean"))}</dt><dd>${fmtNum(periodMean)}</dd></div>` +
      `<div><dt>${esc(fmtVsPrev(period.prev))}</dt>${deltaStatHtml(delta, "positive")}</div>`;
  } else {
    els.compositePlot.innerHTML = `<p class="empty comparison-empty">${esc(t("trend.emptyPeriod"))}</p>`;
    els.compositeStats.innerHTML = "";
  }

  renderComparison(els, view, buckets, records.length, selectedKeys, cmpW);
}

export function renderComparison(els, view, buckets, recordCount, selectedKeys, width = els.comparisonPlot.clientWidth) {
  els.compareCorr.hidden = true;
  if (selectedKeys.length && recordCount) {
    const { svg, corr } = comparisonChart(width, view, buckets, selectedKeys);
    els.comparisonPlot.innerHTML = svg;
    if (!corr) return;
    if (corr.r != null) {
      const sign = corr.r < 0 ? "−" : "";
      const val = `${sign}${Math.abs(corr.r).toFixed(2)}`;
      els.compareCorr.textContent = `r = ${val}`;
      els.compareCorr.title = fmtCorrTitle(val, corr.n);
      els.compareCorr.hidden = false;
    } else {
      els.compareCorr.textContent = "r = –";
      els.compareCorr.title = fmtCorrTitle(null, corr.n);
      els.compareCorr.hidden = false;
    }
  } else {
    els.comparisonPlot.innerHTML = `<p class="empty comparison-empty">${esc(t(selectedKeys.length ? "trend.emptyShort" : "trend.selectMetric"))}</p>`;
    els.compareCorr.hidden = true;
  }
}
