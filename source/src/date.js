import { DAY_MS } from "./config.js";
import { MONTHS_EN, fmtLastRecordedAt, fmtPeriodWeekday, fmtRecordAgo, fmtRelativeWeekSubmit, fmtWeekday, isEn, isJa, t } from "./i18n.js";

export const pad = n => String(n).padStart(2, "0");
export const padYear = y => String(y).padStart(4, "0");
export const dayKey = d => `${padYear(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d, n) => { const r = new Date(d); r.setDate(r.getDate() + n); return r; };
export const startOfWeek = d => { const s = startOfDay(d); s.setDate(s.getDate() - ((s.getDay() + 6) % 7)); return s; };

const asDate = t => t instanceof Date ? t : new Date(t);
export function fmtTime(t) {
  const d = asDate(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function fmtExactTime(t) {
  const d = asDate(t);
  return `${fmtTime(d)}:${pad(d.getSeconds())}`;
}
export function fmtDateTime(t) {
  const d = asDate(t);
  return `${dayKey(d)} ${fmtExactTime(d)}`;
}

export function entryRecordTimestamp(offset, now = new Date()) {
  return offset ? +addDays(now, -offset) : +now;
}

export function correctedRecordTimestamp(record, key) {
  const original = new Date(record.recordedAt ?? record.ts);
  if (dayKey(original) === key) return +original;
  const [year, month, date] = key.split("-").map(Number);
  original.setFullYear(year, month - 1, date);
  return dayKey(original) === key ? +original : NaN;
}

export function isBackfillRecord(record) {
  return Number.isSafeInteger(record?.recordedAt) &&
    dayKey(new Date(record.recordedAt)) !== dayKey(new Date(record.ts));
}

export function weekOffsetBetween(baseDate, targetDate) {
  const a = startOfWeek(baseDate);
  const b = startOfWeek(targetDate);
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcB - utcA) / (7 * DAY_MS));
}

export function formatPeriodRecordsTitle(view, period) {
  const suffix = t("trend.periodRecords");
  if (view !== "week") return `${period.label} ${suffix}`;
  const last = addDays(period.end, -1);
  const { week } = isoWeek(period.start);
  const sameYear = period.start.getFullYear() === last.getFullYear();
  const range = period.label.replace(/ – /g, "–");
  if (isEn()) {
    const head = sameYear ? `${range}, ${period.start.getFullYear()}` : range;
    return `${head} · W${pad(week)} ${suffix}`;
  }
  const head = sameYear ? `${period.start.getFullYear()}年${range}` : range;
  const weekTag = isJa() ? `第${pad(week)}週` : `第${pad(week)}周`;
  return `${head} ${weekTag} ${suffix}`;
}

export function formatPeriodRecordCols(record, view, period) {
  const entryDate = new Date(record.ts);
  const entryKey = dayKey(entryDate);
  const submitTs = Number.isSafeInteger(record.recordedAt) ? record.recordedAt : record.ts;
  const submitDate = submitTs === record.ts ? entryDate : new Date(submitTs);
  const submitKey = submitDate === entryDate ? entryKey : dayKey(submitDate);
  const hm = fmtTime(submitDate);
  const backfill = submitKey !== entryKey;
  const entryText = view === "week" ? fmtPeriodWeekday(entryDate.getDay()) : entryKey.slice(5);
  const tipHead = backfill
    ? `${t("log.entryDate")} ${entryKey} · ${t("log.submitTime")} ${submitKey} ${hm}`
    : `${entryKey} ${hm}`;

  if (!backfill) {
    return { entryText, submitFull: hm, submitCompact: [hm], backfill: false, tipHead };
  }

  const crossYear = submitDate.getFullYear() !== entryDate.getFullYear();
  const submitMd = submitKey.slice(5);
  if (view === "week" && period?.start) {
    const weekDiff = weekOffsetBetween(period.start, submitDate);
    const { full, compact } = fmtRelativeWeekSubmit({
      weekDiff,
      dayIdx: submitDate.getDay(),
      md: submitMd,
      ymd: submitKey,
      crossYear,
      hm
    });
    return { entryText, submitFull: full, submitCompact: compact, backfill: true, tipHead };
  }

  const submitDateFull = crossYear ? submitKey : submitMd;
  const submitDateCompact = crossYear ? submitKey.slice(2) : submitMd;
  return {
    entryText,
    submitFull: `${submitDateFull} ${hm}`,
    submitCompact: [submitDateCompact, hm],
    backfill: true,
    tipHead
  };
}

export function formatEntryLastRecord(timestamp, today = new Date()) {
  if (timestamp == null) return "";
  const record = new Date(timestamp);
  const recordDay = Date.UTC(record.getFullYear(), record.getMonth(), record.getDate());
  const todayDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const days = Math.round((todayDay - recordDay) / DAY_MS);
  return fmtLastRecordedAt({
    days,
    year: record.getFullYear(),
    month: record.getMonth(),
    day: record.getDate(),
    sameYear: record.getFullYear() === today.getFullYear(),
    time: fmtTime(record)
  });
}

export function formatLatestRecord(timestamp, today = new Date()) {
  if (timestamp == null) return "–";
  // Compare local dates on a uniform day scale so DST cannot shift the result.
  const record = new Date(timestamp);
  const recordDay = Date.UTC(record.getFullYear(), record.getMonth(), record.getDate());
  const todayDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const previousMonth = new Date(Date.UTC(today.getFullYear(), today.getMonth(), 0));
  previousMonth.setUTCDate(Math.min(today.getDate(), previousMonth.getUTCDate()));
  if (recordDay > todayDay || recordDay < +previousMonth) return dayKey(record);

  const days = (todayDay - recordDay) / DAY_MS;
  if (days >= 28) return fmtRecordAgo(1, "month");
  if (days >= 7) return fmtRecordAgo(Math.floor(days / 7), "week");
  return fmtRecordAgo(days, "day");
}

export const fmtNum = v => (v == null ? "–" : v.toFixed(2));
export function fmtDelta(v) {
  if (v == null) return "–";
  if (Math.abs(v) < 0.005) return "±0.00";
  return `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}`;
}
export const avg = arr => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);

export function avgBy(rows, score) {
  let sum = 0;
  for (const row of rows) sum += score(row);
  return rows.length ? sum / rows.length : null;
}

// Imports and date corrections may be out of order. Preserve archive order in both periods.
export function splitPeriodRecords(rows, period, previous) {
  const start = +period.start, end = +period.end;
  const prevStart = +previous.start, prevEnd = +previous.end;
  const records = [], prevRecords = [];
  for (const row of rows) {
    if (row.ts >= start && row.ts < end) records.push(row);
    if (row.ts >= prevStart && row.ts < prevEnd) prevRecords.push(row);
  }
  return { records, prevRecords };
}

export function groupByDay(records) {
  const map = new Map();
  for (const r of records) {
    const k = dayKey(new Date(r.ts));
    let bucket = map.get(k);
    if (!bucket) { bucket = []; map.set(k, bucket); }
    bucket.push(r);
  }
  return map;
}

export function isoWeek(d) {
  const t = startOfDay(d);
  t.setDate(t.getDate() - ((t.getDay() + 6) % 7) + 3);
  const year = t.getFullYear();
  const jan4 = new Date(year, 0, 4);
  const week = 1 + Math.round(((t - jan4) / DAY_MS - 3 + ((jan4.getDay() + 6) % 7)) / 7);
  return { year, week };
}

export function getPeriod(view, anchor) {
  const en = isEn();
  const ja = isJa();
  if (view === "week") {
    const start = startOfWeek(anchor);
    const end = addDays(start, 7);
    const last = addDays(end, -1);
    const { year, week } = isoWeek(start);
    const sameYear = start.getFullYear() === last.getFullYear();
    const sameMonth = sameYear && start.getMonth() === last.getMonth();
    const label = en
      ? (sameMonth
        ? `${MONTHS_EN[start.getMonth()]} ${start.getDate()} – ${last.getDate()}`
        : sameYear
          ? `${MONTHS_EN[start.getMonth()]} ${start.getDate()} – ${MONTHS_EN[last.getMonth()]} ${last.getDate()}`
          : `${MONTHS_EN[start.getMonth()]} ${start.getDate()}, ${start.getFullYear()} – ${MONTHS_EN[last.getMonth()]} ${last.getDate()}, ${last.getFullYear()}`)
      : (sameMonth
        ? `${start.getMonth() + 1}月${start.getDate()}日 – ${last.getDate()}日`
        : sameYear
          ? `${start.getMonth() + 1}月${start.getDate()}日 – ${last.getMonth() + 1}月${last.getDate()}日`
          : `${start.getFullYear()}年${start.getMonth() + 1}月${start.getDate()}日 – ${last.getFullYear()}年${last.getMonth() + 1}月${last.getDate()}日`);
    return {
      start,
      end,
      label,
      sub: en ? `${year} · W${pad(week)}` : ja ? `${year}年 · 第${pad(week)}週` : `${year}年 · 第${pad(week)}周`,
      prev: en ? "Last Wk" : ja ? "先週" : "上周"
    };
  }
  if (view === "month") {
    const start = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const end = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1);
    return {
      start,
      end,
      label: en ? `${MONTHS_EN[start.getMonth()]} ${start.getFullYear()}` : `${start.getFullYear()}年${start.getMonth() + 1}月`,
      sub: "",
      prev: en ? "Last Mo" : ja ? "先月" : "上月"
    };
  }
  const start = new Date(anchor.getFullYear(), 0, 1);
  const end = new Date(anchor.getFullYear() + 1, 0, 1);
  return {
    start,
    end,
    label: en ? `${start.getFullYear()}` : `${start.getFullYear()}年`,
    sub: "",
    prev: en ? "Last Yr" : ja ? "前年" : "上年"
  };
}

export function periodBuckets(view, period, records, today) {
  const en = isEn();
  const monthly = view === "year";
  const todayMonth = today.slice(0, 7);
  const buckets = [];
  for (let d = period.start; d < period.end; d = monthly
    ? new Date(d.getFullYear(), d.getMonth() + 1, 1)
    : addDays(d, 1)) {
    const mo = d.getMonth() + 1;
    const label = monthly
      ? (en ? MONTHS_EN[mo - 1] : `${mo}月`)
      : view === "week" ? fmtWeekday(d.getDay()) : `${d.getDate()}`;
    const shortLabel = monthly
      ? (en ? MONTHS_EN[mo - 1] : (mo === 1 ? "1月" : `${mo}`))
      : label;
    const date = monthly ? dayKey(d).slice(0, 7) : dayKey(d);
    buckets.push({
      label, shortLabel, date,
      subLabel: view === "week" ? `${mo}/${d.getDate()}` : "",
      current: monthly ? date === todayMonth : date === today,
      future: monthly ? date > todayMonth : date > today,
      records: []
    });
  }
  for (const record of records) {
    const d = new Date(record.ts);
    const index = monthly ? d.getMonth() : view === "week" ? (d.getDay() + 6) % 7 : d.getDate() - 1;
    if (buckets[index]) buckets[index].records.push(record);
  }
  return buckets;
}
