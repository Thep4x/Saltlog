import { AMOUNT, AMOUNT_EN, AMOUNT_JA, METRICS, QUALITY, QUALITY_EN, QUALITY_JA, compositeScore } from "./config.js";
import { addDays, avg, avgBy, dayKey, fmtDelta, fmtNum, groupByDay, pad } from "./date.js";
import { fmtCount, fmtDays, getLang, t } from "./i18n.js";
import { normalizeOverallMethod, overallDayMeans } from "./charts/overall.js";

const METHOD_KEYS = {
  equal: "trend.overallEqual",
  wellbeing: "trend.overallWellbeing",
  output: "trend.overallOutput",
  rhythm: "trend.overallRhythm",
  baseline: "trend.overallBaseline",
  stability: "trend.overallStability"
};

const METRIC_CODES = ["M", "P", "N", "W", "S", "F"];

function encodeHalfStep(value) {
  return String(Math.min(9, Math.max(1, Math.round((value - 1) * 2) + 1)));
}

function utcOffset(date) {
  const local = new Date(0);
  local.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate());
  local.setUTCHours(date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds());
  const seconds = (local.getTime() - date.getTime()) / 1000;
  const abs = Math.abs(seconds);
  const remainder = abs % 60;
  return `${seconds < 0 ? "-" : "+"}${pad(Math.floor(abs / 3600))}${pad(Math.floor(abs / 60) % 60)}${remainder ? pad(remainder) : ""}`;
}

function formatRecordTime(ts, defaultOffset) {
  const date = new Date(ts);
  const ms = date.getMilliseconds();
  const fraction = ms ? `.${String(ms).padStart(3, "0")}` : "";
  const offset = utcOffset(date);
  return `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}${fraction}${offset === defaultOffset ? "" : offset}`;
}

function encodeRecordDigits(record) {
  return METRICS.map(m => String(record[m.key])).join("");
}

function formatSummaryLine({ lang, compMean, compDelta, overallMean, overallDelta, scoringMethod, metricMeans }) {
  const methodLabel = t(METHOD_KEYS[normalizeOverallMethod(scoringMethod)] || METHOD_KEYS.equal);
  const compDeltaText = compDelta != null ? `(${fmtDelta(compDelta)})` : "";
  const overallDeltaText = overallDelta != null ? `(${fmtDelta(overallDelta)})` : "";
  const metricsStr = METRICS.map((m, i) => `${METRIC_CODES[i]} ${fmtNum(metricMeans[i])}`).join(" ");
  if (lang === "en") {
    return `Summary: StateIndex ${fmtNum(compMean)}${compDeltaText} | Overall(${methodLabel}) ${fmtNum(overallMean)}${overallDeltaText} | ${metricsStr}`;
  }
  if (lang === "ja") {
    return `要約: 状態指数 ${fmtNum(compMean)}${compDeltaText} | 全体(${methodLabel}) ${fmtNum(overallMean)}${overallDeltaText} | ${metricsStr}`;
  }
  return `汇总: 状态指数 ${fmtNum(compMean)}${compDeltaText} | 总体(${methodLabel}) ${fmtNum(overallMean)}${overallDeltaText} | ${metricsStr}`;
}

function formatLegendLine(lang, view, defaultOffset) {
  if (view === "year") {
    if (lang === "en") {
      return "Code: MM|days[|counts]. From day 1 (trailing blanks omitted): . = empty, or 6 daily avg digits MPNWSF (Mental,Physical,Negative,Work,Study,Free; higher N=less). Digit d = (d+1)/2. Counts for nonempty days, comma-separated base36 (a=10); omitted=all 1.";
    }
    if (lang === "ja") {
      return "符号: MM|日列[|件数]。1日から順に（末尾の空日は省略）、. は空、6桁の日平均はMPNWSF（精神/身体/ネガ/仕事/学習/自由、N高=ネガ少）。数字dの値=(d+1)/2。記録日の件数はカンマ区切りの36進数(a=10)、省略時は各1件。";
    }
    return "编码: MM|日序列[|条数]。从1日开始（省略月末空日），.为空日，6位日均码按MPNWSF（精神/身体/负面/工作/学习/自由，N越高负面越少），数字d还原为(d+1)/2。有记录日的条数用逗号分隔的36进制(a=10)，省略则各1条。";
  }
  const qLevels = lang === "en" ? QUALITY_EN : lang === "ja" ? QUALITY_JA : QUALITY;
  const aLevels = lang === "en" ? AMOUNT_EN : lang === "ja" ? AMOUNT_JA : AMOUNT;
  const qScale = qLevels.join("/");
  const aScale = aLevels.join("/");
  const day = view === "week" ? "MM-DD" : lang === "en" ? "D" : "日";
  const time = "HHMMSS[.mmm][±HHMM[SS]]";
  if (lang === "en") {
    return `Code: 6 digits=MPNWSF (M=Mental P=Physical N=Negative[1=${aLevels[4]}..5=${aLevels[0]},higher=better] W=Work S=Study F=Free); MP 1-5=${qScale}; WSF 1-5=${aScale}; ${day}@${time}:code (same-day comma, days |, default UTC offset ${defaultOffset})`;
  }
  if (lang === "ja") {
    return `符号: 6桁=MPNWSF(M精神 P身体 Nネガ[1=${aLevels[4]}..5=${aLevels[0]},高値良好] W仕事 S学習 F自由); MP1-5=${qScale}; WSF1-5=${aScale}; ${day}@${time}:6桁(同日カンマ,日区切|,既定UTC差${defaultOffset})`;
  }
  return `编码: 每条6位数字=MPNWSF(M精神 P身体 N负面[1=${aLevels[4]}..5=${aLevels[0]},高优] W工作 S学习 F自由); MP档1-5=${qScale}; WSF档1-5=${aScale}; ${day}@${time}:6位码(同日逗号分隔,日间|分隔,默认UTC偏移${defaultOffset})`;
}

export function formatPeriodReport({ view, period, records, prevRecords = [], byDay: historyByDay = null, scoringMethod = "equal" }) {
  const lang = getLang();
  const method = normalizeOverallMethod(scoringMethod);
  const sorted = records.slice().sort((a, b) => a.ts - b.ts);
  const byDay = groupByDay(sorted);
  const days = [...byDay.keys()].sort();
  const startKey = dayKey(period.start);
  const endKey = dayKey(addDays(period.end, -1));
  const viewName = t(view === "week" ? "trend.tabWeek" : view === "month" ? "trend.tabMonth" : "trend.tabYear");
  const title = period.sub ? `${period.label} (${period.sub})` : period.label;
  const header = `Saltlog | ${viewName} | ${title} [${startKey}..${endKey}] | ${fmtCount(sorted.length)} / ${fmtDays(days.length)}`;

  if (!sorted.length) {
    return `${header}\n${t("trend.emptyPeriod")}`;
  }

  const compMean = avgBy(sorted, compositeScore);
  const prevCompMean = avgBy(prevRecords, compositeScore);
  const compDelta = compMean != null && prevCompMean != null ? compMean - prevCompMean : null;

  const allByDay = historyByDay || groupByDay([...prevRecords, ...sorted]);
  const overallMean = avg(overallDayMeans(byDay, method, allByDay));
  const prevOverallMean = prevRecords.length ? avg(overallDayMeans(groupByDay(prevRecords), method, allByDay)) : null;
  const overallDelta = overallMean != null && prevOverallMean != null ? overallMean - prevOverallMean : null;

  const metricMeans = METRICS.map(m => avgBy(sorted, r => r[m.key]));
  const summary = formatSummaryLine({ lang, compMean, compDelta, overallMean, overallDelta, scoringMethod: method, metricMeans });
  if (view === "year") {
    const byMonth = new Map();
    for (const key of days) {
      const [mo, dd] = key.slice(-5).split("-");
      const rows = byDay.get(key);
      const code = METRICS.map(m => encodeHalfStep(avgBy(rows, r => r[m.key]))).join("");
      let month = byMonth.get(mo);
      if (!month) {
        month = { days: [], counts: [] };
        byMonth.set(mo, month);
      }
      while (month.days.length < Number(dd) - 1) month.days.push(".");
      month.days.push(code);
      month.counts.push(rows.length);
    }
    const lines = [...byMonth].map(([mo, month]) => {
      const counts = month.counts.some(n => n > 1) ? `|${month.counts.map(n => n.toString(36)).join(",")}` : "";
      return `${mo}|${month.days.join("")}${counts}`;
    });
    return [header, summary, formatLegendLine(lang, view), ...lines].join("\n");
  }

  const defaultOffset = utcOffset(new Date(sorted[0].ts));
  const dayTokens = days.map(key => {
    const dayTag = view === "week" ? key.slice(-5) : String(Number(key.slice(-2)));
    const entries = byDay.get(key).map(r => `${formatRecordTime(r.ts, defaultOffset)}:${encodeRecordDigits(r)}`).join(",");
    return `${dayTag}@${entries}`;
  });
  const dataPrefix = lang === "en" ? "Data: " : lang === "ja" ? "データ: " : "数据: ";
  return [header, summary, formatLegendLine(lang, view, defaultOffset), `${dataPrefix}${dayTokens.join(" | ")}`].join("\n");
}

export async function copyTextToClipboard(text) {
  if (typeof window !== "undefined" && typeof window.SaltlogClipboard?.copyText === "function") {
    try {
      const ok = window.SaltlogClipboard.copyText(text);
      if (ok !== false) return true;
    } catch { /* fall through */ }
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* fall through to textarea copy */ }
  }
  if (typeof document === "undefined") return false;
  const prevFocus = document.activeElement;
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.inputMode = "none";
  ta.style.cssText = "position:fixed;top:0;left:-9999px;opacity:0;user-select:text;-webkit-user-select:text;";
  document.body.append(ta);
  ta.focus({ preventScroll: true });
  ta.select();
  ta.setSelectionRange(0, ta.value.length);
  let copied = false;
  try { copied = document.execCommand("copy"); } catch { copied = false; }
  ta.remove();
  prevFocus?.focus?.({ preventScroll: true });
  return copied;
}
