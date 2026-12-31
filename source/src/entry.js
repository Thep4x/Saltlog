import { MAX_ENTRY_DAY_OFFSET, METRICS, normalizeEntryDayOffset } from "./config.js";
import { addDays, correctedRecordTimestamp, dayKey, entryRecordTimestamp, fmtDateTime, fmtTime, formatPeriodRecordCols, isBackfillRecord } from "./date.js";
import { fmtCount, fmtDeletePrompt, fmtEntryDayOption, fmtMissingMetrics, fmtRecordAgo, fmtSavedAt, isEn, mCompact, mLabel, mLevels, mShort, t } from "./i18n.js";
import { esc, tipAttrs } from "./charts/frame.js";
import { createStatusMessenger } from "./ui.js";

export function createEntry({ el, state, store, tooltip, backstack, custom, preferences, setPreference, setFeedback, setArchiveStatus, runMutation, playSound }) {
  const MORE_OFFSETS = Array.from({ length: MAX_ENTRY_DAY_OFFSET - 2 }, (_, i) => i + 3);
  const notice = createStatusMessenger(el.recordNotice);
  const entryDay = offset => addDays(new Date(`${state.today}T00:00:00`), -offset);
  let dayOffset = 0;

  function renderDayMenu() {
    el.entryDayMenu.innerHTML = MORE_OFFSETS.map(offset => {
      const d = entryDay(offset);
      const active = dayOffset === offset;
      return `<button type="button" role="menuitemradio" data-day-offset="${offset}" aria-checked="${active}"${active ? ' aria-current="date"' : ""}>
        <span>${esc(fmtEntryDayOption(d))}</span><small>${esc(fmtRecordAgo(offset, "day"))}</small>
      </button>`;
    }).join("");
  }

  function syncDayPicker() {
    const quickButtons = [...el.entryDayOptions.querySelectorAll("[data-day-offset]")];
    for (const btn of quickButtons) {
      const active = Number(btn.dataset.dayOffset) === dayOffset;
      btn.setAttribute("aria-pressed", String(active));
      btn.tabIndex = active ? 0 : -1;
    }
    const isMore = dayOffset >= 3;
    el.entryDayMoreBtn.setAttribute("aria-pressed", String(isMore));
    el.entryDayMoreBtn.tabIndex = isMore ? 0 : -1;
    const date = entryDay(dayOffset);
    el.entryDayMoreText.textContent = isMore ? dayKey(date).slice(5) : "";
    el.entryDayMoreText.hidden = !isMore;
    const label = isMore ? `${t("entry.dayMore")} · ${fmtEntryDayOption(date)}` : t("entry.dayMore");
    el.entryDayMoreBtn.setAttribute("aria-label", label);
    el.entryDayMoreBtn.title = label;
    el.entryDayBar.classList.toggle("is-backfill", dayOffset > 0);
    if (!el.entryDayMenu.hidden) renderDayMenu();
  }

  function openDayMenu({ focusActive = false } = {}) {
    if (el.entryDayMenu.hidden) {
      tooltip.hide();
      renderDayMenu();
      el.entryDayMenu.hidden = false;
      const bar = el.entryDayBar.getBoundingClientRect();
      el.entryDayMenu.classList.toggle("above", bar.top > innerHeight - bar.bottom);
      el.entryDayMoreBtn.setAttribute("aria-expanded", "true");
      backstack?.push("entryDayMenu", () => closeDayMenu());
    }
    if (focusActive) {
      const active = el.entryDayMenu.querySelector('[aria-current="date"]') || el.entryDayMenu.querySelector("button[data-day-offset]");
      active?.focus();
    }
  }

  function closeDayMenu({ focusTrigger = false } = {}) {
    if (el.entryDayMenu.hidden) return;
    el.entryDayMenu.hidden = true;
    el.entryDayMoreBtn.setAttribute("aria-expanded", "false");
    backstack?.remove("entryDayMenu");
    if (focusTrigger) el.entryDayMoreBtn.focus();
  }

  function chooseDayOffset(next, { fromMenu = false } = {}) {
    const offset = normalizeEntryDayOffset(next);
    const changed = offset !== dayOffset;
    dayOffset = offset;
    syncDayPicker();
    setPreference?.("entryDayOffset", offset);
    if (changed) playSound?.("navigation");
    closeDayMenu({ focusTrigger: fromMenu });
  }

  function handleDayMenuKeydown(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      closeDayMenu({ focusTrigger: true });
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const items = [...el.entryDayMenu.querySelectorAll("button[data-day-offset]")];
      if (!items.length) return;
      e.preventDefault();
      const cur = items.indexOf(document.activeElement);
      const step = e.key === "ArrowDown" ? 1 : -1;
      const idx = cur === -1 ? (step > 0 ? 0 : items.length - 1) : (cur + step + items.length) % items.length;
      items[idx].focus();
    }
  }
  function buildScales() {
    el.scales.innerHTML = METRICS.map(m => {
      const label = esc(mLabel(m));
      const levels = mLevels(m);
      return `
      <div class="scale" data-key="${m.key}" data-kind="${m.kind}" data-palette="${m.palette}">
        <div class="scale-label">${label}</div>
        <div class="scale-options" role="radiogroup" aria-label="${label}">
          ${levels.map((lv, i) => `
            <button type="button" class="opt" role="radio" aria-checked="false" tabindex="${i ? -1 : 0}" data-value="${i + 1}">
              <span class="opt-t">${esc(lv)}</span>
            </button>`).join("")}
        </div>
      </div>`;
    }).join("");
    el.scales.querySelectorAll(".scale").forEach(syncScale);
  }

  function buildLogHead() {
    const cols = `${METRICS.map(m => `<th><span class="th-full">${esc(mShort(m))}</span><span class="th-short">${esc(mCompact(m))}</span></th>`).join("")}<th class="act"></th>`;
    el.logHead.innerHTML = `<tr><th>${esc(t("log.time"))}</th>${cols}</tr>`;
    el.periodLogHead.innerHTML = `<tr><th class="col-entry-date"><span class="th-full">${esc(t("log.entryDate"))}</span><span class="th-short">${esc(t("log.entryDateShort"))}</span></th><th class="col-submit-time"><span class="th-full">${esc(t("log.submitTime"))}</span><span class="th-short">${esc(t("log.submitTimeShort"))}</span></th>${cols}</tr>`;
  }

  function syncScale(row) {
    const v = state.selection[row.dataset.key];
    row.querySelectorAll(".opt").forEach(b => {
      const on = Number(b.dataset.value) === v;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-checked", String(on));
      b.tabIndex = Number(b.dataset.value) === (v || 1) ? 0 : -1;
    });
  }

  function clearSelection() {
    state.selection = {};
    custom.clear();
    el.scales.querySelectorAll(".scale").forEach(syncScale);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!state.ready || state.writing) return;
    const missing = METRICS.filter(m => !state.selection[m.key]);
    if (missing.length) {
      setFeedback(() => fmtMissingMetrics(missing), true);
      return;
    }
    closeDayMenu();
    const now = new Date();
    const nowTs = now.getTime();
    const ts = entryRecordTimestamp(dayOffset, now);
    const random = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0"));
    const record = { id: `${ts.toString(36)}-${random.join("")}`, ts };
    if (dayOffset > 0) record.recordedAt = nowTs;
    for (const m of METRICS) record[m.key] = state.selection[m.key];

    const answers = custom.answers();
    if (Object.keys(answers).length) record.customAnswers = answers;
    const ok = await runMutation(day => store.add(record, day), "entry");
    if (!ok) return;

    playSound("success");
    clearSelection();
    const savedAt = dayOffset > 0 ? `${dayKey(new Date(ts)).slice(5)} ${fmtTime(ts)}` : fmtTime(ts);
    setFeedback(() => fmtSavedAt(savedAt));
  }

  function renderRecordCells(r) {
    const sep = isEn() ? ": " : "：";
    return METRICS.map(m => {
      const v = r[m.key];
      const text = mLevels(m)[v - 1];
      const label = `${mShort(m)}${sep}${text}`;
      return `<td data-kind="${m.kind}" data-palette="${m.palette}" data-level="${v}" aria-label="${esc(label)}"><span class="cell-dot" aria-hidden="true"></span><span class="cell-text">${esc(text)}</span></td>`;
    }).join("");
  }

  function recordTipBody(r) {
    return METRICS.map(m => `${mCompact(m)} ${mLevels(m)[r[m.key] - 1]}`).join(" · ");
  }

  function recordActions(r, period = false) {
    const label = esc(t("log.delete"));
    const disabled = !state.ready || state.writing ? " disabled" : "";
    const id = esc(r.id);
    return `<td class="act"><div>
      <button type="button" data-move="${id}" aria-label="${esc(t("log.changeDate"))} · ${fmtDateTime(r.ts)}" aria-haspopup="dialog"${disabled}>
        <span class="th-full">${esc(t("log.move"))}</span><span class="th-short">${esc(t("log.moveShort"))}</span>
      </button>
      <button type="button" class="link danger" aria-label="${label}" ${period ? "data-period-del" : "data-del"}="${id}"${disabled}>
        <span class="th-full">${label}</span><span class="th-short">${esc(t("log.deleteShort"))}</span>
      </button>
    </div></td>`;
  }

  function renderLog() {
    const recs = (state.recordsByDay.get(state.today) || []).slice().sort((a, b) =>
      a.ts - b.ts || (a.recordedAt ?? a.ts) - (b.recordedAt ?? b.ts));

    el.todayCount.textContent = recs.length ? fmtCount(recs.length) : "";
    el.logTable.hidden = !recs.length;
    el.logEmpty.hidden = recs.length > 0;
    const compact = document.documentElement.dataset.layout === "mobile";
    el.logBody.innerHTML = recs.map(r => {
      const tip = compact ? tipAttrs({ head: fmtDateTime(r.ts), body: recordTipBody(r) }) : "";
      const cls = isBackfillRecord(r) ? ' class="is-backfill"' : "";
      return `
      <tr>
        <td${cls}${tip}>${fmtTime(r.ts)}</td>
        ${renderRecordCells(r)}
        ${recordActions(r)}
      </tr>${custom.detailRow(r, METRICS.length + 2)}`;
    }).join("");
  }

  function dayNumber(ts) {
    const d = new Date(ts);
    return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
  }

  const pageSize = 50;
  const pages = document.getElementById("periodPages");
  let page = 0, pageKey, periodRows;
  function renderPeriodRecords(recs, view = state.view, period = null) {
    const key = view + ":" + Number(period?.start);
    if (key !== pageKey) {
      page = 0;
      pageKey = key;
      el.periodLogBody.closest(".table-wrap").scrollTop = 0;
    }
    if (periodRows?.source !== recs) {
      periodRows = { source: recs, view, period, sorted: recs.slice().sort(compareRows) };
    }
    paintPage();
  }

  function compareRows(a, b) {
    if (a.recordedAt == null && b.recordedAt == null) return b.ts - a.ts;
    return dayNumber(b.ts) - dayNumber(a.ts) ||
      (b.recordedAt ?? b.ts) - (a.recordedAt ?? a.ts) ||
      b.ts - a.ts;
  }

  function paintPage() {
    const { sorted, view, period } = periodRows;
    const count = Math.ceil(sorted.length / pageSize);
    page = Math.max(0, Math.min(page, count - 1));
    pages.hidden = count <= 1;
    pages.querySelector("span").textContent = (page + 1) + " / " + count;
    pages.querySelector('[data-step="-1"]').disabled = page === 0;
    pages.querySelector('[data-step="1"]').disabled = page + 1 >= count;
    const compact = document.documentElement.dataset.layout === "mobile";
    el.periodLogBody.innerHTML = sorted.slice(page * pageSize, (page + 1) * pageSize).map(r => {
      const info = formatPeriodRecordCols(r, view, period);
      const tip = compact ? tipAttrs({ head: info.tipHead, body: recordTipBody(r) }) : "";
      const submitCls = info.backfill ? ' class="col-submit-time is-backfill"' : ' class="col-submit-time"';
      const submitInner = info.submitCompact.length > 1
        ? `<span class="dt-full">${esc(info.submitFull)}</span><span class="dt-compact">${info.submitCompact.map(part => `<span>${esc(part)}</span>`).join("")}</span>`
        : esc(info.submitFull);
      return `
      <tr>
        <td class="col-entry-date"${tip}>${esc(info.entryText)}</td>
        <td${submitCls}${tip}>${submitInner}</td>
        ${renderRecordCells(r)}
        ${recordActions(r, true)}
      </tr>${custom.detailRow(r, METRICS.length + 3)}`;
    }).join("");
  }

  function bindEvents() {
    pages.addEventListener("click", e => {
      const button = e.target.closest("[data-step]");
      if (!button || button.disabled || !periodRows) return;
      page += Number(button.dataset.step);
      tooltip.reset();
      paintPage();
      el.periodLogBody.closest(".table-wrap").scrollTop = 0;
    });
    el.periodRecords.addEventListener("toggle", () => {
      if (!el.periodRecords.open) periodRows = null;
    });
    el.entryDayOptions.addEventListener("click", e => {
      const btn = e.target.closest("button");
      if (!btn || state.writing) return;
      if (btn === el.entryDayMoreBtn) {
        if (el.entryDayMenu.hidden) openDayMenu({ focusActive: e.detail === 0 });
        else closeDayMenu();
        return;
      }
      if (btn.dataset.dayOffset != null) chooseDayOffset(Number(btn.dataset.dayOffset));
    });

    el.entryDayOptions.addEventListener("keydown", e => {
      const btn = e.target.closest("button");
      if (!btn || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
      if (!el.entryDayMenu.hidden && (e.key === "Escape" || e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.stopPropagation();
        handleDayMenuKeydown(e);
        return;
      }
      if (btn === el.entryDayMoreBtn && e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        if (!state.writing) openDayMenu({ focusActive: true });
        return;
      }
      const delta = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
      if (!delta) return;
      e.preventDefault();
      e.stopPropagation();
      if (state.writing) return;
      const buttons = [...el.entryDayOptions.querySelectorAll("button")];
      const next = buttons[(buttons.indexOf(btn) + delta + buttons.length) % buttons.length];
      next.focus();
      if (next.dataset.dayOffset != null) chooseDayOffset(Number(next.dataset.dayOffset));
    });

    el.entryDayMenu.addEventListener("click", e => {
      const btn = e.target.closest("[data-day-offset]");
      if (!btn || state.writing) return;
      chooseDayOffset(Number(btn.dataset.dayOffset), { fromMenu: true });
    });

    document.addEventListener("pointerdown", e => {
      if (!el.entryDayMenu.hidden && !el.entryDayBar.contains(e.target)) closeDayMenu();
    });

    el.entryDayBar.addEventListener("focusout", e => {
      if (!el.entryDayMenu.hidden && e.relatedTarget && !el.entryDayBar.contains(e.relatedTarget)) closeDayMenu();
    });

    el.scales.addEventListener("click", e => {
      const btn = e.target.closest(".opt");
      if (!btn || state.writing) return;
      const row = btn.closest(".scale");
      const key = row.dataset.key;
      const value = Number(btn.dataset.value);
      state.selection[key] = state.selection[key] === value ? undefined : value;
      syncScale(row);
      if (state.selection[key]) playSound("level", value);
    });

    el.scales.addEventListener("keydown", e => {
      const btn = e.target.closest(".opt");
      if (!btn || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const delta = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
      if (!delta) return;
      e.preventDefault();
      e.stopPropagation();
      if (state.writing) return;
      const row = btn.closest(".scale");
      const value = (Number(btn.dataset.value) - 1 + delta + 5) % 5 + 1;
      state.selection[row.dataset.key] = value;
      syncScale(row);
      if (!e.repeat) playSound("level", value);
      row.querySelector(`[data-value="${value}"]`).focus();
    });

    el.entryForm.addEventListener("submit", handleSubmit);

    let selectedRecord, deleteSource;
    function promptRecordAction(e) {
      const button = e.target.closest(".act button");
      if (!button || !state.ready || state.writing) return;
      const { move, del, periodDel } = button.dataset;
      const id = move ?? del ?? periodDel;
      const rec = state.records.find(r => r.id === id);
      if (!rec) return;
      tooltip.hide();
      selectedRecord = rec;
      const dialog = move ? el.recordDateDialog : el.deleteDialog;
      if (move) {
        el.recordDate.value = dayKey(new Date(rec.ts));
        el.recordDate.max = dayKey(new Date());
        el.recordSubmitted.textContent = fmtDateTime(rec.recordedAt ?? rec.ts);
        el.recordDateError.textContent = "";
        el.recordDateSave.disabled = true;
      } else {
        deleteSource = periodDel ? "period" : "log";
        el.deleteMessage.textContent = fmtDeletePrompt(fmtDateTime(rec.ts));
      }
      dialog.returnValue = "";
      dialog.showModal();
      backstack?.push(dialog.id, () => dialog.close("cancel"));
    }
    el.logBody.addEventListener("click", promptRecordAction);
    el.periodLogBody.addEventListener("click", promptRecordAction);
    el.recordDateDialog.addEventListener("close", () => backstack?.remove(el.recordDateDialog.id));
    el.recordDateCancel.addEventListener("click", () => el.recordDateDialog.close());
    el.recordDate.addEventListener("input", () => {
      el.recordDateSave.disabled = !el.recordDate.validity.valid || el.recordDate.value === dayKey(new Date(selectedRecord.ts));
    });
    el.recordDateForm.addEventListener("submit", async e => {
      e.preventDefault();
      if (state.writing || el.recordDateSave.disabled) return;
      const date = el.recordDate.value;
      const ts = correctedRecordTimestamp(selectedRecord, date);
      if (!Number.isSafeInteger(ts) || ts < 0 || date > dayKey(new Date())) {
        el.recordDateError.textContent = t("log.invalidDate");
        return;
      }
      el.recordDateSave.disabled = true;
      const result = await runMutation(day => store.move(selectedRecord, ts, day));
      if (!result?.count) {
        el.recordDateError.textContent = t(result ? "log.dateStale" : "custom.failed");
        el.recordDateSave.disabled = Boolean(result);
        return;
      }
      el.recordDateDialog.close();
      notice(() => `${t("log.dateChanged")} · ${date}`);
    });

    el.deleteDialog.addEventListener("close", async () => {
      backstack?.remove("deleteDialog");
      if (el.deleteDialog.returnValue !== "delete") return;
      const res = await runMutation(day => store.remove(selectedRecord.id, day), deleteSource);
      if (res) {
        const msg = () => t(res.count ? "entry.deleted" : "entry.alreadyDeleted");
        if (deleteSource === "period") setArchiveStatus(msg);
        else setFeedback(msg);
        if (deleteSource === "period" || !el.entryPanel.open) notice(msg);
      }
    });
  }

  function refreshI18n() {
    notice.refresh();
    buildScales();
    buildLogHead();
    syncDayPicker();
  }

  function init() {
    dayOffset = normalizeEntryDayOffset(preferences?.entryDayOffset);
    refreshI18n();
  }

  return { bindEvents, clearSelection, closeDayMenu, handleDayMenuKeydown, init, refreshI18n, renderLog, renderPeriodRecords, syncDayPicker };
}
