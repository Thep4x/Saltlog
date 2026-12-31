import { dayKey } from "./date.js";
import { validId } from "./identity.js";
import { t } from "./i18n.js";

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const hasText = value => typeof value === "string" && value.trim().length > 0;

export function validateStatuses(statuses = {}) {
  const invalid = () => { throw new Error(t("custom.invalid")); };
  if (!isObject(statuses)) invalid();
  for (const [id, s] of Object.entries(statuses)) {
    if (!validId(id)) invalid();
    if (s === null) continue;
    if (!isObject(s) || Object.keys(s).length !== 4 + Number("revision" in s) + Number("archiveRevision" in s) ||
        ("revision" in s && !validId(s.revision)) || ("archiveRevision" in s && !validId(s.archiveRevision)) || !hasText(s.title) ||
        typeof s.archived !== "boolean" || !["binary", "ordinal", "category"].includes(s.kind) ||
        !Array.isArray(s.options) || s.options.length < 2 || s.options.length > (s.kind === "binary" ? 2 : 5)) invalid();
    const ids = new Set(), labels = new Set();
    for (const o of s.options) {
      if (!isObject(o) || Object.keys(o).length !== 3 || !validId(o.id) || ids.has(o.id) ||
          !hasText(o.label) || labels.has(o.label) || !Number.isInteger(o.color) || o.color < 0 || o.color >= 10) invalid();
      ids.add(o.id);
      labels.add(o.label);
    }
  }
  return statuses;
}

export function validateAnswers(row, statuses) {
  const answers = row?.customAnswers;
  if (answers === undefined) return;
  if (!isObject(answers) || Object.entries(answers).some(([id, selected]) =>
    !Object.hasOwn(statuses, id) || !validId(selected) ||
    (statuses[id] !== null && !statuses[id].options.some(o => o.id === selected)))) {
    throw new Error(t("custom.invalidAnswers"));
  }
}

export function purgeDeletedAnswers(row, statuses) {
  if (!row?.customAnswers) return row;
  const entries = Object.entries(row.customAnswers);
  const retained = entries.filter(([id]) => statuses[id] !== null);
  if (retained.length === entries.length) return row;
  const clean = { ...row };
  if (retained.length) clean.customAnswers = Object.fromEntries(retained);
  else delete clean.customAnswers;
  return clean;
}

export function mergeStatuses(existing, incoming) {
  const merged = { ...existing };
  let changed = false;
  for (const [id, status] of Object.entries(validateStatuses(incoming))) {
    const old = merged[id];
    if (old === null) continue;
    if (old === undefined || status === null) {
      merged[id] = status;
      changed = true;
      continue;
    }
    if (old.kind !== status.kind || old.options.length !== status.options.length ||
        old.options.some((o, i) => o.id !== status.options[i].id)) {
      throw new Error(t("custom.conflict"));
    }
    const oldRevision = old.revision ?? "";
    const revision = status.revision ?? "";
    if (revision === oldRevision && (old.title !== status.title || old.options.some((o, i) =>
      o.label !== status.options[i].label || o.color !== status.options[i].color))) {
      throw new Error(t("custom.conflict"));
    }
    // Archive state and question text can change independently on different devices.
    const newerArchive = (status.archiveRevision ?? "") > (old.archiveRevision ?? "");
    const archive = newerArchive ? status : old;
    const archived = old.archiveRevision === status.archiveRevision ? old.archived || status.archived : archive.archived;
    if (revision > oldRevision || newerArchive || archived !== old.archived) {
      const next = { ...(revision > oldRevision ? status : old), archived };
      if (archive.archiveRevision) next.archiveRevision = archive.archiveRevision;
      merged[id] = next;
      changed = true;
    }
  }
  return { statuses: merged, changed };
}

export function summarizeStatus(id, status, records) {
  const counts = status.options.map(() => 0);
  const optionIndex = new Map(status.options.map((o, i) => [o.id, i]));
  const days = new Map();
  const answers = [];
  for (const row of records) {
    const answer = row.customAnswers?.[id];
    if (!answer) continue;
    const index = optionIndex.get(answer);
    if (index === undefined) continue;
    answers.push(row);
    const date = dayKey(new Date(row.ts));
    const day = days.get(date) ?? { records: [], sum: 0 };
    days.set(date, day);
    if (status.kind === "binary") {
      const time = row.recordedAt ?? row.ts;
      if (!day.records.length || time > day.time || (time === day.time && row.id > day.records[0].id)) {
        day.time = time;
        day.value = index + 1;
        day.records[0] = row;
      }
    } else {
      counts[index]++;
      day.records.push(row);
      if (status.kind === "ordinal") {
        day.sum += index + 1;
        day.value = day.sum / day.records.length;
      }
    }
  }
  if (status.kind === "binary") for (const day of days.values()) counts[day.value - 1]++;
  const rows = status.kind === "binary" ? Array.from(days.values(), day => day.records[0]) : answers;
  return { counts, days, rows, answers, total: rows.length };
}
