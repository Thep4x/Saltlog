import { TREND_MODULES, normalizeTrendModuleOrder } from "./config.js";
import { t } from "./i18n.js";

export function createTrendModuleSettings({ preferences, setPreference, onChange, backstack, playSound }) {
  const dialog = document.getElementById("trendModulesDialog");
  const list = document.getElementById("trendModuleList");
  const reset = document.getElementById("resetTrendModulesBtn");
  const defaultOrder = TREND_MODULES.map(module => module.id);
  const rows = new Map(TREND_MODULES.map(({ id, label }) => {
    const row = document.createElement("li");
    const title = document.createElement("span");
    const actions = document.createElement("div");
    const up = document.createElement("button");
    const down = document.createElement("button");
    up.type = down.type = "button";
    up.textContent = "∧";
    down.textContent = "∨";
    up.onclick = () => move(id, -1);
    down.onclick = () => move(id, 1);
    actions.append(up, down);
    row.append(title, actions);
    row.dataset.module = id;
    return [id, { row, title, label, up, down }];
  }));

  function render() {
    const order = normalizeTrendModuleOrder(preferences.trendModuleOrder);
    list.replaceChildren(...order.map((id, index) => {
      const { row, title, label, up, down } = rows.get(id);
      title.textContent = t(label);
      up.setAttribute("aria-label", `${t("settings.moveModuleUp")} · ${title.textContent}`);
      down.setAttribute("aria-label", `${t("settings.moveModuleDown")} · ${title.textContent}`);
      up.disabled = index === 0;
      down.disabled = index === order.length - 1;
      return row;
    }));
    reset.disabled = order.every((id, index) => id === defaultOrder[index]);
  }

  function apply(order) {
    setPreference("trendModuleOrder", order);
    onChange();
    render();
  }

  function move(id, direction) {
    const order = [...normalizeTrendModuleOrder(preferences.trendModuleOrder)];
    const index = order.indexOf(id);
    const next = index + direction;
    if (next < 0 || next >= order.length) return;
    [order[index], order[next]] = [order[next], order[index]];
    playSound("settings");
    apply(order);
    const { up, down } = rows.get(id);
    const preferred = direction < 0 ? up : down;
    (preferred.disabled ? (direction < 0 ? down : up) : preferred).focus();
  }

  const closeButton = document.getElementById("closeTrendModulesBtn");
  const close = () => {
    if (!dialog.open) return;
    playSound("settings");
    dialog.close();
  };
  reset.onclick = () => {
    playSound("settings");
    apply(defaultOrder);
    closeButton.focus();
  };
  closeButton.onclick = close;
  dialog.addEventListener("cancel", e => { e.preventDefault(); close(); });
  dialog.addEventListener("close", () => backstack.remove(dialog.id));

  return function open() {
    if (dialog.open) return;
    render();
    dialog.showModal();
    backstack.push(dialog.id, close);
  };
}
