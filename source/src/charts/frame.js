import { fmtDelta } from "../date.js";
import { isEn, t } from "../i18n.js";

export const f = n => n.toFixed(1);

export function esc(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function tipAttrs({ head, body = "", bucket = "", metric = "" }) {
  let out = ` data-tip-head="${esc(head)}"`;
  if (body) out += ` data-tip-body="${esc(body)}"`;
  if (bucket) out += ` data-bucket="${esc(bucket)}"`;
  if (metric) out += ` data-metric="${esc(metric)}"`;
  return out;
}

export function showBucketLabel(i, length) {
  return length <= 12 || i === 0 || ((i + 1) % 5 === 0 && length - i > 2) || i === length - 1;
}

// The reference line weights records equally, even when buckets have different sizes.
export function bucketMeans(buckets, score) {
  let total = 0, count = 0;
  const means = buckets.map(({ records }) => {
    let sum = 0;
    for (const row of records) {
      const value = score(row);
      sum += value;
      total += value;
    }
    count += records.length;
    return records.length ? sum / records.length : null;
  });
  return { means, periodMean: count ? total / count : null };
}

export function niceMax(v) {
  if (v <= 1) return 1;
  const steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  const mag = Math.pow(10, Math.floor(Math.log10(v)));
  const norm = v / mag;
  for (const s of steps) if (s >= norm) return Math.round(s * mag);
  return Math.round(10 * mag);
}

export function pathFrom(points) {
  let d = "";
  let pen = false;
  for (const pt of points) {
    if (!pt) { pen = false; continue; }
    d += `${pen ? "L" : "M"}${f(pt[0])},${f(pt[1])}`;
    pen = true;
  }
  return d;
}

export function gapPathFrom(points) {
  let d = "";
  let prev = null;
  let gapped = false;
  for (const pt of points) {
    if (!pt) { if (prev) gapped = true; continue; }
    if (prev && gapped) d += `M${f(prev[0])},${f(prev[1])}L${f(pt[0])},${f(pt[1])}`;
    prev = pt;
    gapped = false;
  }
  return d;
}

export function areaFrom(points, baseY) {
  let d = "";
  let seg = [];
  const flush = () => {
    if (seg.length < 2) { seg = []; return; }
    d += `M${f(seg[0][0])},${f(baseY)}`;
    for (const pt of seg) d += `L${f(pt[0])},${f(pt[1])}`;
    d += `L${f(seg[seg.length - 1][0])},${f(baseY)}Z`;
    seg = [];
  };
  for (const pt of points) {
    if (!pt) flush();
    else seg.push(pt);
  }
  flush();
  return d;
}

export function chartFrame({ w, h, m, n = 0, maxScore = 5 }) {
  const pw = w - m.l - m.r;
  const ph = h - m.t - m.b;
  const col = n > 0 ? pw / n : 0;
  const cx = i => m.l + (i + 0.5) * col;
  const xBand = i => m.l + i * col;
  const yScore = v => m.t + ((maxScore - v) / (maxScore - 1)) * ph;

  function yGrid(labels = [1, 3, 5], subLines = [2, 4]) {
    if (maxScore !== 5) {
      labels = Array.from({ length: maxScore }, (_, i) => i + 1);
      subLines = [];
    }
    const x2 = f(m.l + pw);
    const sub = subLines.map(v =>
      `<line class="hgrid-sub" x1="${m.l}" x2="${x2}" y1="${f(yScore(v))}" y2="${f(yScore(v))}"/>`
    ).join("");
    const main = labels.map(v =>
      `<line class="hgrid" x1="${m.l}" x2="${x2}" y1="${f(yScore(v))}" y2="${f(yScore(v))}"/>` +
      `<text x="${m.l - 8}" y="${f(yScore(v) + 4)}" text-anchor="end">${v}</text>`
    ).join("");
    return sub + main;
  }

  function showAxisLabel(i, length, monthly) {
    if (monthly) return col >= (isEn() ? 28 : 22) || i === 0 || i === 3 || i === 6 || i === 9 || i === 11;
    return showBucketLabel(i, length);
  }

  function xAxis(buckets, monthly, yPos = h - 8) {
    return buckets.map((b, i) => {
      if (!showAxisLabel(i, buckets.length, monthly)) return "";
      const txt = monthly ? (col >= 38 ? b.label : b.shortLabel) : b.label;
      return `<text x="${f(cx(i))}" y="${yPos}" text-anchor="middle"${b.current ? ' class="strong"' : ""}>${txt}</text>`;
    }).join("");
  }

  function todayBand(buckets, cap = false) {
    return buckets.map((b, i) => {
      if (!b.current) return "";
      const x0 = f(xBand(i));
      const bw = f(col);
      return `<rect class="band" x="${x0}" y="${m.t}" width="${bw}" height="${ph}"/>` +
        (cap ? `<rect class="band-cap" x="${x0}" y="${m.t}" width="${bw}" height="2"/>` : "");
    }).join("");
  }

  function scoreBar(i, y, width, current, attrs) {
    const base = yScore(1);
    const height = Math.max(3, base - y);
    const x = f(cx(i) - width / 2);
    const top = f(base - height);
    const cur = current ? " is-current" : "";
    return `<g class="pt-wrap"${attrs}>` +
      `<rect class="hit-target" x="${f(xBand(i))}" y="${m.t - 4}" width="${f(col)}" height="${ph + 10}"/>` +
      `<rect class="overall-bar${cur}" x="${x}" y="${top}" width="${f(width)}" height="${f(height)}"/>` +
      `<rect class="overall-bar-cap${cur}" x="${x}" y="${top}" width="${f(width)}" height="2"/>` +
      `</g>`;
  }

  return { w, h, m, pw, ph, col, cx, xBand, yScore, yGrid, showAxisLabel, xAxis, todayBand, scoreBar };
}

export function pearsonR(xs, ys) {
  const pairs = [];
  for (let i = 0; i < xs.length; i++) {
    if (xs[i] != null && ys[i] != null) pairs.push([xs[i], ys[i]]);
  }
  const n = pairs.length;
  if (n < 3) return { r: null, n };
  const mx = pairs.reduce((s, p) => s + p[0], 0) / n;
  const my = pairs.reduce((s, p) => s + p[1], 0) / n;
  let num = 0, dx2 = 0, dy2 = 0;
  for (const [x, y] of pairs) {
    const dx = x - mx;
    const dy = y - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const den = Math.sqrt(dx2 * dy2);
  if (den < 1e-9) return { r: null, n };
  return { r: num / den, n };
}

export function deltaTone(delta, kind) {
  if (delta == null || Math.abs(delta) < 0.005) return "flat";
  if (kind === "neutral") return "neutral";
  return delta > 0 ? "good" : "bad";
}

export function deltaStatHtml(delta, kind, { compact = false, emptyTitle } = {}) {
  const titleText = emptyTitle ?? t("delta.emptyTitle");
  if (delta == null) return `<dd class="is-empty" title="${esc(titleText)}">–</dd>`;
  if (Math.abs(delta) < 0.005) return `<dd>${esc(t("delta.flat"))}</dd>`;
  const tone = deltaTone(delta, kind);
  if (compact) {
    const arrow = delta > 0 ? "▲" : "▼";
    return `<span class="delta-${tone}">${arrow} ${fmtDelta(delta)}</span>`;
  }
  let label = delta > 0 ? t("delta.neuUp") : t("delta.neuDown");
  if (kind === "positive") label = delta > 0 ? t("delta.posUp") : t("delta.posDown");
  return `<dd class="delta-${tone}">${esc(label)} ${fmtDelta(delta)}</dd>`;
}
