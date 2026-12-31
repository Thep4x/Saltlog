import { METRICS } from "./config.js";
import { esc } from "./charts/frame.js";
import { fmtCount, fmtDays, mLevels, t } from "./i18n.js";
import { customCrossHtml, customOverviewHtml, customTrendHtml, overlapCount } from "./custom-trend.js";
import { newId } from "./identity.js";
import { closeMenu, createMenuPicker } from "./menu-picker.js";

const kindLabel = status => t(status.kind === "binary" ? "custom.binary" : status.kind === "category" ? "custom.category" : "custom.ordinal");
const colorDots = status => `<span class="menu-dots" aria-hidden="true">${status.options.map(o => `<i data-custom-color="${o.color}"></i>`).join("")}</span>`;

function statusOption({ id, status }, meta) {
  return { value: id, label: status.title, tag: status.archived ? t("custom.archived") : "",
    colors: status.options.map(o => o.color), meta };
}

export function createCustomStatuses({ state, store, preferences, setPreference, runMutation, renderAll, tooltip, backstack, playSound }) {
  const byId = id => document.getElementById(id);
  const questions = byId("customQuestions");
  const picker = createMenuPicker({
    id: "customPicker", className: "custom-picker", backstack, steps: true,
    onChange: id => { playSound?.("navigation"); selectTrend(id); }
  });
  byId("customPicker").replaceWith(picker.root);
  const crossSection = byId("customCross"), crossBody = byId("customCrossBody");
  const crossPicker = createMenuPicker({
    id: "customCrossPicker", className: "custom-cross-picker", backstack, steps: true,
    onChange: id => { tooltip?.hide(); playSound?.("navigation"); selectCross(id); }
  });
  byId("customCrossPicker").replaceWith(crossPicker.root);
  const template = createMenuPicker({ id: "customTemplate", backstack, onChange: () => applyTemplate() });
  byId("customTemplate").replaceWith(template.root);
  const rowColors = new WeakMap();
  const optionLookupCache = new WeakMap();
  const optionById = status => {
    let map = optionLookupCache.get(status);
    if (!map) {
      map = new Map(status.options.map(option => [option.id, option]));
      optionLookupCache.set(status, map);
    }
    return map;
  };
  let lastQuestionsSig = null;
  const overview = byId("customOverview");
  const dialog = byId("customDialog"), form = byId("customForm"), options = byId("customOptions");
  const archiveDialog = byId("customArchiveDialog"), archiveError = byId("customArchiveError");
  const manager = byId("customManager"), managerList = byId("customManagerList");
  const deleteDialog = byId("customDeleteDialog"), deleteError = byId("customDeleteError");
  const error = byId("customError");
  const selected = new Map();
  let editingId = "", editingRevision, deletingId = "";
  let trendId = "", crossId = "", archiveTarget, periodData, statuses = [];
  const enabled = () => preferences.customEnabled !== false;
  const archiveLabel = status => t(status.archived ? "custom.restore" : "custom.archive");
  const saveStatus = (id, status) => runMutation(day => store.merge([], day, false, { [id]: status }), "entry");

  function answers() {
    return enabled() ? Object.fromEntries([...selected].filter(([id]) =>
      state.customStatuses[id] && !state.customStatuses[id].archived)) : {};
  }

  function renderEntry() {
    byId("customToggle").checked = enabled();
    byId("customEntry").hidden = !enabled();
    byId("manageCustomStatus").disabled = byId("manageCustomSettings").disabled = !state.ready;
    statuses = Object.entries(state.customStatuses).filter(([, s]) => s)
      .sort(([a, x], [b, y]) => Number(x.archived) - Number(y.archived) || a.localeCompare(b));
    const active = enabled() ? statuses.filter(([, s]) => !s.archived) : [];
    if (manager.open) renderManager();
    for (const id of selected.keys()) {
      if (!enabled() || !state.customStatuses[id] || state.customStatuses[id].archived) selected.delete(id);
    }
    const sig = JSON.stringify(active);
    if (sig !== lastQuestionsSig) {
      lastQuestionsSig = sig;
      questions.innerHTML = active.map(([id, s]) =>
        `<fieldset data-question="${id}" aria-labelledby="question-${id}"><div class="scale">
          <div class="scale-label" id="question-${id}">${esc(s.title)}</div>
          <div class="scale-options custom-choices">
            ${s.options.map(o => `<button type="button" class="opt" data-option="${o.id}" data-custom-color="${o.color}"
              aria-pressed="${selected.get(id) === o.id}"><span class="opt-t">${esc(o.label)}</span></button>`).join("")}
          </div>
        </div></fieldset>`).join("");
    } else {
      for (const field of questions.children) {
        const chosen = selected.get(field.dataset.question);
        for (const button of field.querySelectorAll("button")) {
          button.setAttribute("aria-pressed", String(button.dataset.option === chosen));
        }
      }
    }
  }

  function detailRow(record, columns) {
    if (!enabled() || !record.customAnswers) return "";
    const tags = Object.entries(record.customAnswers).map(([id, choice]) => {
      const s = state.customStatuses[id];
      const o = s ? optionById(s).get(choice) : null;
      return o ? `<span data-custom-color="${o.color}"><i class="custom-dot"></i>${esc(s.title)} · ${esc(o.label)}</span>` : "";
    }).join("");
    return tags ? `<tr class="custom-detail"><td colspan="${columns}"><div>${tags}</div></td></tr>` : "";
  }

  function renderTrend(data, openLevel) {
    overview.hidden = data.custom.length < 2;
    overview.querySelector(".dist-list").innerHTML = overview.hidden ? "" : customOverviewHtml(data.custom);
    byId("customTrend").hidden = !data.custom.length;
    if (byId("customTrend").hidden) {
      periodData = null;
      picker.setItems([], "");
      crossPicker.setItems([], "");
      crossSection.hidden = true;
      crossBody.replaceChildren();
      byId("customResults").replaceChildren();
      return;
    }
    periodData = { data, openLevel };
    if (!data.custom.some(s => s.id === trendId)) trendId = (data.custom.find(s => s.total) ?? data.custom[0]).id;
    picker.label = t("custom.question");
    picker.setItems(data.custom.map(item => {
      const { status, total } = item;
      const unit = status.kind === "binary" ? fmtDays : fmtCount;
      return statusOption(item, `${kindLabel(status)} · ${total ? unit(total) : t("custom.noAnswer")}`);
    }), trendId);
    selectTrend(trendId);
  }

  function renderCross(item) {
    const others = item.total ? periodData.data.custom.filter(s => s.id !== trendId) : [];
    crossSection.hidden = !others.length;
    if (crossSection.hidden) {
      crossPicker.setItems([], "");
      crossBody.replaceChildren();
      return;
    }
    const candidates = others.map(other => ({ other, overlap: overlapCount(item, other) }));
    if (!others.some(s => s.id === crossId)) {
      const best = candidates.reduce((a, b) => (b.overlap > a.overlap ? b : a), candidates[0]);
      crossId = best.other.id;
    }
    crossPicker.label = t("custom.crossCustomTarget");
    crossPicker.setItems(candidates.map(({ other, overlap }) =>
      statusOption(other, overlap ? fmtCount(overlap) : t("custom.noAnswer"))), crossId);
    selectCross(crossId);
  }

  function selectCross(id) {
    crossId = id;
    const list = periodData.data.custom;
    crossBody.innerHTML = customCrossHtml(list.find(s => s.id === trendId), list.find(s => s.id === id));
  }

  function selectTrend(id) {
    const item = periodData?.data.custom.find(s => s.id === id);
    if (!item) return;
    tooltip?.hide();
    trendId = id;
    picker.setValue(id);
    byId("archiveCustom").textContent = archiveLabel(item.status);
    const host = byId("customResults");
    const historyOpen = host.querySelector(".dist-history")?.open;
    const width = periodData.data.trendWidth || host.clientWidth;
    host.innerHTML = customTrendHtml(item, periodData.data, width);
    const history = host.querySelector(".dist-history");
    if (history && historyOpen) history.open = true;
    renderCross(item);
  }

  function addOption(label, color, id = "") {
    const number = options.children.length + 1;
    const row = document.createElement("div");
    row.className = "custom-option-editor";
    row.dataset.optionId = id;
    const caption = t("custom.option") + " " + number;
    row.innerHTML = `<label><span>${caption}</span><input required></label>
      <div class="custom-color-field"><span aria-hidden="true">${t("custom.color")}</span></div>`;
    row.querySelector("input").value = label;
    const menu = createMenuPicker({
      className: "swatch-picker", columns: 5, backstack,
      onChange: value => { row.dataset.customColor = value; },
      renderValue: item => item ? `<i class="menu-swatch" data-custom-color="${item.value}" aria-hidden="true"></i><span class="menu-label">${esc(item.label)}</span>` : ""
    });
    menu.label = caption + " · " + t("custom.color");
    menu.setItems(t("custom.colors").split("|").map((name, i) => ({ value: String(i), label: name, color: i })), String(color));
    row.querySelector(".custom-color-field").append(menu.root);
    rowColors.set(row, menu);
    row.dataset.customColor = String(color);
    options.append(row);
  }

  function setRowColor(row, color) {
    row.dataset.customColor = String(color);
    rowColors.get(row)?.setValue(String(color));
  }

  function applyPalette(shades) {
    const rows = [...options.children];
    rows.forEach((row, i) => {
      setRowColor(row, shades ? 5 + Math.round(4 * i / (rows.length - 1)) : i);
    });
  }

  function updateOptionButtons() {
    byId("customMore").hidden = Boolean(editingId) || template.value === "binary" || options.children.length >= 5;
    byId("customLess").hidden = Boolean(editingId) || template.value === "binary" || options.children.length <= 2;
  }

  function applyTemplate() {
    options.replaceChildren();
    const labels = presets()[template.value];
    const ordered = !["binary", "category"].includes(template.value);
    labels.forEach((label, i) => addOption(label, i));
    if (ordered) applyPalette(true);
    updateOptionButtons();
    error.textContent = "";
  }

  function presets() {
    const quality = mLevels(METRICS[0]);
    return {
      binary: [t("custom.yes"), t("custom.no")],
      ordinal3: [quality[0], quality[2], quality[4]],
      ordinal5: quality,
      amount: mLevels(METRICS.find(m => m.key === "work")),
      category: ["", ""]
    };
  }

  function resetTemplate() {
    const sets = presets();
    template.label = t("custom.template");
    template.setItems(["binary", "ordinal3", "ordinal5", "amount", "category"].map(value => ({
      value, label: t("custom." + value),
      meta: value === "category" ? t("custom.categoryHint") : sets[value].join(" / "),
      colors: value === "binary" ? [0, 1] : value === "category" ? [0, 1] : sets[value].map((_, i, all) => 5 + Math.round(4 * i / (all.length - 1)))
    })), "binary");
  }

  function showDialog(element) {
    closeMenu();
    element.returnValue = "";
    element.showModal();
    backstack.push(element.id, () => element.close("cancel"));
  }

  function renderManager() {
    byId("customManagerEmpty").hidden = statuses.length > 0;
    managerList.innerHTML = statuses.map(([id, status]) => `<li data-status="${id}"${status.archived ? ' class="is-archived"' : ""}>
      <span class="custom-manager-name"><span>${esc(status.title)}${status.archived ? ` <small class="meta">${t("custom.archived")}</small>` : ""}</span>
        <small class="custom-manager-meta">${colorDots(status)}${esc(kindLabel(status))} · ${esc(status.options.map(o => o.label).join(" / "))}</small></span>
      <div class="custom-tools">
        <button type="button" class="link" data-status-action="edit">${t("custom.edit")}</button>
        <button type="button" class="link" data-status-action="archive">${archiveLabel(status)}</button>
        <button type="button" class="link danger" data-status-action="delete">${t("dialog.delete")}</button>
      </div></li>`).join("");
  }

  function openEditor(id = "") {
    const status = state.customStatuses[id];
    editingId = id;
    editingRevision = status?.revision;
    form.reset();
    resetTemplate();
    byId("customDialogTitle").textContent = t(status ? "custom.edit" : "custom.add");
    byId("customSave").textContent = t(status ? "custom.save" : "custom.create");
    byId("customTemplateField").hidden = Boolean(status);
    error.textContent = "";
    if (status) {
      byId("customTitle").value = status.title;
      options.replaceChildren();
      status.options.forEach(o => addOption(o.label, o.color, o.id));
      updateOptionButtons();
    } else {
      applyTemplate();
    }
    showDialog(dialog);
  }

  async function save(event) {
    event.preventDefault();
    if (!state.ready || state.writing) return;
    const id = editingId || newId();
    const existing = state.customStatuses[id];
    if (editingId && !existing) {
      error.textContent = t("custom.unavailable");
      return;
    }
    if (existing && existing.revision !== editingRevision) {
      error.textContent = t("custom.stale");
      return;
    }
    const title = byId("customTitle").value.trim();
    const choices = [...options.children].map(row => ({
      id: row.dataset.optionId || newId(), label: row.querySelector("input").value.trim(), color: Number(row.dataset.customColor)
    }));
    if (!title || choices.some(o => !o.label) || new Set(choices.map(o => o.label)).size !== choices.length) {
      error.textContent = t("custom.optionError");
      return;
    }
    const kind = ["binary", "category"].includes(template.value) ? template.value : "ordinal";
    const status = existing
      ? { ...existing, title, options: choices, revision: newId(existing.revision) }
      : { title, options: choices, kind, archived: false };
    const previous = trendId;
    trendId = id;
    const ok = await saveStatus(id, status);
    if (ok) {
      const saved = ok.customStatuses[id];
      if (!saved || saved.revision !== status.revision) {
        error.textContent = t(saved ? "custom.stale" : "custom.unavailable");
        return;
      }
      dialog.close();
      if (manager.open) managerList.querySelector(`[data-status="${id}"] [data-status-action="edit"]`)?.focus();
      else byId("editCustom")?.focus();
    } else {
      trendId = previous;
      error.textContent = t("custom.failed");
    }
  }

  function openArchive(id) {
    const status = state.customStatuses[id];
    if (!status || state.writing) return;
    archiveTarget = { id, archived: !status.archived, revision: status.archiveRevision };
    byId("customArchiveName").textContent = status.title;
    byId("customArchiveTitle").textContent = byId("customArchiveConfirm").textContent = archiveLabel(status);
    byId("customArchiveNote").textContent = t(status.archived ? "custom.restoreNote" : "custom.archiveNote");
    archiveError.textContent = "";
    showDialog(archiveDialog);
  }

  async function toggleArchive(event) {
    event.preventDefault();
    if (state.writing) return;
    const { id, archived, revision } = archiveTarget;
    const status = state.customStatuses[id];
    if (!status || status.archiveRevision !== revision) {
      archiveError.textContent = t(status ? "custom.stale" : "custom.unavailable");
      return;
    }
    const result = await saveStatus(id, { ...status, archived, archiveRevision: newId(revision) });
    if (result?.customStatuses[id]?.archived !== archived) {
      archiveError.textContent = t(result ? "custom.stale" : "custom.failed");
      return;
    }
    archiveDialog.close();
    if (manager.open) managerList.querySelector(`[data-status="${id}"] [data-status-action="archive"]`)?.focus();
  }

  async function deleteStatus(event) {
    event.preventDefault();
    if (state.writing) return;
    const result = await saveStatus(deletingId, null);
    if (!result) {
      deleteError.textContent = t("custom.failed");
      return;
    }
    deleteDialog.close();
    byId("addCustomStatus").focus();
  }

  function bind() {
    byId("customToggle").addEventListener("change", e => {
      setPreference("customEnabled", e.target.checked);
      renderAll();
    });
    for (const id of ["manageCustomStatus", "manageCustomSettings"]) {
      byId(id).addEventListener("click", () => {
        renderManager();
        showDialog(manager);
      });
    }
    byId("closeCustomManager").addEventListener("click", () => manager.close());
    byId("addCustomStatus").addEventListener("click", () => openEditor());
    managerList.addEventListener("click", e => {
      const button = e.target.closest("[data-status-action]");
      if (!button || state.writing) return;
      const id = button.closest("[data-status]").dataset.status;
      const status = state.customStatuses[id];
      if (!status) return;
      if (button.dataset.statusAction === "edit") openEditor(id);
      else if (button.dataset.statusAction === "archive") openArchive(id);
      else {
        deletingId = id;
        byId("customDeleteName").textContent = status.title;
        deleteError.textContent = "";
        showDialog(deleteDialog);
      }
    });
    byId("customDeleteCancel").addEventListener("click", () => deleteDialog.close());
    byId("customDeleteForm").addEventListener("submit", deleteStatus);
    byId("customCancel").addEventListener("click", () => dialog.close());
    byId("customContrast").addEventListener("click", () => applyPalette(false));
    byId("customShades").addEventListener("click", () => applyPalette(true));
    byId("customMore").addEventListener("click", () => {
      addOption("", options.children.length);
      updateOptionButtons();
      options.lastElementChild.querySelector("input").focus();
    });
    byId("customLess").addEventListener("click", () => {
      closeMenu();
      options.lastElementChild.remove();
      updateOptionButtons();
    });
    form.addEventListener("submit", save);
    questions.addEventListener("keydown", e => {
      const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
      const button = e.target.closest("[data-option]");
      if (!step || !button || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (state.writing) return;
      const items = [...button.parentElement.children];
      const next = items[(items.indexOf(button) + step + items.length) % items.length];
      next.focus();
      if (next.getAttribute("aria-pressed") !== "true") next.click();
    });
    questions.addEventListener("click", e => {
      const button = e.target.closest("[data-option]");
      if (!button || state.writing) return;
      const field = button.closest("[data-question]");
      const id = field.dataset.question;
      const buttons = [...field.querySelectorAll("button")];
      if (selected.get(id) === button.dataset.option) {
        selected.delete(id);
        playSound?.("navigation");
      } else {
        selected.set(id, button.dataset.option);
        const index = buttons.indexOf(button);
        const level = buttons.length > 1 ? Math.round(1 + 4 * index / (buttons.length - 1)) : 3;
        playSound?.("level", level);
      }
      buttons.forEach(b => b.setAttribute("aria-pressed", String(b.dataset.option === selected.get(id))));
    });
    function showDistribution(event) {
      const button = event.target.closest("[data-show-custom]");
      if (!button) return;
      selectTrend(button.dataset.showCustom);
      picker.trigger.focus({ preventScroll: true });
      byId("customTrend").scrollIntoView({ block: "start" });
    }
    byId("charts").addEventListener("click", showDistribution);
    overview.addEventListener("click", showDistribution);
    byId("customResults").addEventListener("click", event => {
      const level = event.target.closest("[data-level]")?.dataset.level;
      if (!level || !periodData) return;
      byId("customResults").querySelector(`button[data-level="${level}"]`)?.focus({ preventScroll: true });
      periodData.openLevel(Number(level), trendId);
    });
    byId("editCustom").addEventListener("click", () => { if (trendId && !state.writing) openEditor(trendId); });
    byId("archiveCustom").addEventListener("click", () => openArchive(trendId));
    byId("customArchiveCancel").addEventListener("click", () => archiveDialog.close());
    byId("customArchiveForm").addEventListener("submit", toggleArchive);
    for (const d of [manager, dialog, archiveDialog, deleteDialog]) {
      d.addEventListener("close", () => { closeMenu(); backstack.remove(d.id); });
    }
  }

  function clear() {
    selected.clear();
    questions.querySelectorAll('[aria-pressed="true"]').forEach(b => b.setAttribute("aria-pressed", "false"));
  }

  return { bind, renderEntry, renderTrend, detailRow, answers, clear, definitions: () => enabled() ? statuses : [] };
}
