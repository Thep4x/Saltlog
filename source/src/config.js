export const STORAGE_KEY = "saltlog";
export const LEGACY_STORAGE_KEY = "state-log-v2";
export const STORAGE_CHANGE_KEY = STORAGE_KEY + "-changed";
export const MAX_RECORD_TS = Date.UTC(9999, 11, 31, 23, 59, 59, 999);
export const DAY_MS = 86_400_000;
export const MAX_ENTRY_DAY_OFFSET = 7;

export function normalizeEntryDayOffset(value) {
  return Number.isInteger(value) && value >= 0 && value <= MAX_ENTRY_DAY_OFFSET ? value : 0;
}

export const QUALITY = ["很差", "较差", "一般", "良好", "优秀"];
export const QUALITY_EN = ["Awful", "Poor", "Fair", "Good", "Great"];
export const QUALITY_JA = ["最悪", "悪い", "普通", "良い", "最高"];
export const AMOUNT = ["无", "很少", "中等", "较多", "很多"];
export const AMOUNT_EN = ["None", "Low", "Mid", "High", "Max"];
export const AMOUNT_JA = ["なし", "少ない", "普通", "多い", "最多"];

export const METRICS = [
  { key: "mental", label: "精神状态", labelEn: "Mental State", labelJa: "精神状態", short: "精神", shortEn: "Mental", shortJa: "精神", compact: "精神", compactEn: "Men", compactJa: "精神", levels: QUALITY, levelsEn: QUALITY_EN, levelsJa: QUALITY_JA, kind: "positive", palette: "state" },
  { key: "physical", label: "身体状态", labelEn: "Physical State", labelJa: "身体状態", short: "身体", shortEn: "Physical", shortJa: "身体", compact: "身体", compactEn: "Phy", compactJa: "身体", levels: QUALITY, levelsEn: QUALITY_EN, levelsJa: QUALITY_JA, kind: "positive", palette: "state" },
  { key: "anxiety", label: "负面思维", labelEn: "Negative Thoughts", labelJa: "ネガティブ思考", short: "负面思维", shortEn: "Negative", shortJa: "ネガティブ", compact: "负面", compactEn: "Neg", compactJa: "ネガ", levels: [...AMOUNT].reverse(), levelsEn: [...AMOUNT_EN].reverse(), levelsJa: [...AMOUNT_JA].reverse(), kind: "positive", palette: "state" },
  { key: "work", label: "工作完成量", labelEn: "Work Completed", labelJa: "仕事達成量", short: "工作", shortEn: "Work", shortJa: "仕事", compact: "工作", compactEn: "Wrk", compactJa: "仕事", levels: AMOUNT, levelsEn: AMOUNT_EN, levelsJa: AMOUNT_JA, kind: "positive", palette: "effort" },
  { key: "study", label: "学习时间", labelEn: "Study Time", labelJa: "学習時間", short: "学习", shortEn: "Study", shortJa: "学習", compact: "学习", compactEn: "Std", compactJa: "学習", levels: AMOUNT, levelsEn: AMOUNT_EN, levelsJa: AMOUNT_JA, kind: "positive", palette: "effort" },
  { key: "free", label: "自由时间", labelEn: "Free Time", labelJa: "自由時間", short: "自由时间", shortEn: "Free Time", shortJa: "自由時間", compact: "自由", compactEn: "Free", compactJa: "自由", levels: AMOUNT, levelsEn: AMOUNT_EN, levelsJa: AMOUNT_JA, kind: "neutral", palette: "free" }
];

export const METRIC_MAP = new Map(METRICS.map(m => [m.key, m]));

export const TREND_MODULES = [
  { id: "composite", label: "trend.compositeTitle" },
  { id: "overview", label: "trend.overviewTitle" },
  { id: "comparison", label: "trend.compareTitle" },
  { id: "detail", label: "trend.detailTitle" }
];

export function normalizeTrendModuleOrder(value) {
  const defaults = TREND_MODULES.map(({ id }) => id);
  if (!Array.isArray(value)) return defaults;
  return [...new Set([...value.filter(id => defaults.includes(id)), ...defaults])];
}

export function compositeScore(r) {
  return (r.mental + r.physical + r.anxiety) / 3;
}
