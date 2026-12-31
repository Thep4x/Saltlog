import { esc } from "./charts/frame.js";
import { t } from "./i18n.js";

// A themed replacement for native <select>: the trigger and popup follow the app's palette on every platform.
let seq = 0;
let current = null;
const openScroll = new Map();

const viewport = () => {
  const vv = globalThis.visualViewport;
  return vv
    ? { left: vv.offsetLeft, top: vv.offsetTop, width: vv.width, height: vv.height }
    : { left: 0, top: 0, width: innerWidth, height: innerHeight };
};

if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", e => {
    if (current && !current.root.contains(e.target)) current.close(false);
  }, true);
  window.addEventListener("scroll", e => {
    if (!current) return;
    const scroller = e.target === document ? window : e.target;
    const saved = openScroll.get(scroller);
    if (!saved) return;
    const x = scroller === window ? scroller.scrollX : scroller.scrollLeft;
    const y = scroller === window ? scroller.scrollY : scroller.scrollTop;
    if (x !== saved[0] || y !== saved[1]) current.close(false);
  }, { capture: true, passive: true });
  const reposition = () => {
    if (!current) return;
    if (!current.root.isConnected || current.root.hidden) current.close(false);
    else current.place();
  };
  window.addEventListener("resize", reposition);
  globalThis.visualViewport?.addEventListener("resize", reposition);
  globalThis.visualViewport?.addEventListener("scroll", reposition);
}

export const menuOpen = () => Boolean(current);
export const closeMenu = () => current?.close(false);

export function createMenuPicker({ id = "", className = "", backstack, onChange, columns = 0, renderValue, steps = false }) {
  const popId = `menu-pop-${++seq}`;
  const root = document.createElement("div");
  root.className = `menu-picker ${className}`.trim();
  if (id) root.id = id;
  root.innerHTML = `<button type="button" class="menu-trigger" aria-haspopup="listbox" aria-expanded="false" aria-controls="${popId}"></button>
    <div class="menu-pop${columns ? " is-grid" : ""}" id="${popId}" role="listbox" hidden${columns ? ` style="--menu-columns:${columns}"` : ""}></div>`;
  const trigger = root.firstElementChild;
  const pop = root.lastElementChild;
  const arrows = [];
  if (steps) {
    root.classList.add("menu-steps");
    trigger.setAttribute("aria-live", "polite");
    for (const delta of [-1, 1]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "step";
      button.hidden = true;
      button.innerHTML = `<svg class="step-ico" viewBox="0 0 16 16" aria-hidden="true"><path d="${delta < 0 ? "M10 3.5L5.5 8l4.5 4.5" : "M6 3.5L10.5 8 6 12.5"}"/></svg>`;
      button.addEventListener("click", () => step(delta));
      if (delta < 0) trigger.before(button);
      else trigger.after(button);
      arrows.push(button);
    }
    root.addEventListener("keydown", e => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      step(e.key === "ArrowLeft" ? -1 : 1);
    });
  }
  let items = [];
  let value = "";
  const api = {
    root, trigger, pop, open, close, place, setItems, setValue,
    get value() { return value; },
    set label(text) {
      trigger.setAttribute("aria-label", text);
      pop.setAttribute("aria-label", text);
      arrows.forEach((button, i) => {
        button.title = t(i ? "custom.next" : "custom.previous");
        button.setAttribute("aria-label", `${text} · ${button.title}`);
      });
    }
  };

  const dots = colors => colors?.length ? `<span class="menu-dots" aria-hidden="true">${colors.map(c => `<i data-custom-color="${c}"></i>`).join("")}</span>` : "";

  function renderTrigger() {
    const item = items.find(i => i.value === value);
    if (steps && item) {
      trigger.title = item.label;
      trigger.setAttribute("aria-label", `${pop.getAttribute("aria-label")} · ${item.label}`);
    }
    trigger.innerHTML = renderValue ? renderValue(item) : item
      ? `${dots(item.colors)}<span class="menu-label">${esc(item.label)}</span>${item.tag ? `<small class="menu-tag">${esc(item.tag)}</small>` : ""}`
      : "";
  }

  function render() {
    let group;
    pop.innerHTML = items.map(item => {
      const head = item.group === group ? "" : item.group ? `<div class="menu-group" role="presentation">${esc(item.group)}</div>`
        : group ? `<div class="menu-sep" role="presentation"></div>` : "";
      group = item.group;
      const name = [item.aria ?? item.label, item.tag, item.meta].filter(Boolean).join(" · ");
      return head + `<button type="button" role="option" tabindex="-1" data-value="${esc(item.value)}" aria-selected="${item.value === value}"
        aria-label="${esc(name)}"${item.disabled ? " disabled" : ""}${item.color != null ? ` data-custom-color="${item.color}"` : ""}>
        ${item.color != null ? `<i class="menu-swatch" aria-hidden="true"></i>` : dots(item.colors)}
        <span class="menu-label">${esc(item.label)}</span>${item.tag ? `<small class="menu-tag">${esc(item.tag)}</small>` : ""}
        ${item.meta ? `<small class="menu-meta">${esc(item.meta)}</small>` : ""}</button>`;
    }).join("");
    renderTrigger();
    if (current === api) {
      if (!items.length) close(false);
      else {
        place();
        const target = options().find(b => b.dataset.value === value) ?? options()[0];
        target?.focus({ preventScroll: true });
      }
    }
  }

  function setItems(list, selected = value) {
    items = list;
    if (steps) {
      const single = items.filter(i => !i.disabled).length < 2;
      for (const button of arrows) button.hidden = single;
    }
    value = selected;
    render();
  }

  function setValue(next) {
    if (value === next) return;
    value = next;
    pop.querySelectorAll("[role=option]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.value === value)));
    renderTrigger();
  }

  const options = () => [...pop.querySelectorAll("[role=option]:not(:disabled)")];

  function place() {
    const vp = viewport();
    const anchor = (steps ? root : trigger).getBoundingClientRect();
    if (!anchor.width && !anchor.height) { close(false); return; }
    const pad = 8;
    const matchWidth = !columns && !root.classList.contains("compare-add");
    pop.style.left = `${Math.round(vp.left)}px`;
    pop.style.top = `${Math.round(vp.top)}px`;
    pop.style.minWidth = matchWidth ? `${Math.round(anchor.width)}px` : "";
    pop.style.maxWidth = `${Math.min(416, Math.max(120, Math.floor(vp.width - pad * 2)))}px`;
    pop.style.maxHeight = "";
    const rect = pop.getBoundingClientRect();
    const below = vp.top + vp.height - anchor.bottom - pad - 4;
    const above = anchor.top - vp.top - pad - 4;
    const up = rect.height > below && above > below;
    const avail = Math.max(88, up ? above : below);
    pop.style.maxHeight = `${Math.min(320, Math.floor(avail))}px`;
    const finalRect = pop.getBoundingClientRect();
    const top = up
      ? Math.max(vp.top + pad, anchor.top - finalRect.height - 4)
      : Math.min(vp.top + vp.height - finalRect.height - pad, anchor.bottom + 4);
    let left = anchor.left;
    if (left + finalRect.width > vp.left + vp.width - pad) left = anchor.right - finalRect.width;
    left = Math.max(vp.left + pad, Math.min(left, vp.left + vp.width - finalRect.width - pad));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function scrollIntoPop(target) {
    if (!target) return;
    const top = target.offsetTop;
    const bottom = top + target.offsetHeight;
    if (top < pop.scrollTop) pop.scrollTop = top;
    else if (bottom > pop.scrollTop + pop.clientHeight) pop.scrollTop = bottom - pop.clientHeight;
  }

  function open() {
    if (current === api || !items.length) return;
    current?.close(false);
    current = api;
    openScroll.clear();
    openScroll.set(window, [window.scrollX, window.scrollY]);
    for (let node = trigger.parentElement; node; node = node.parentElement) {
      openScroll.set(node, [node.scrollLeft, node.scrollTop]);
    }
    pop.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    root.classList.add("is-open");
    place();
    const target = options().find(b => b.dataset.value === value) ?? options()[0];
    target?.focus({ preventScroll: true });
    scrollIntoPop(target);
    backstack?.push(popId, () => close());
  }

  function close(focus = true) {
    if (current !== api) return;
    current = null;
    openScroll.clear();
    pop.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    root.classList.remove("is-open");
    backstack?.remove(popId);
    if (focus) trigger.focus({ preventScroll: true });
  }

  function step(delta) {
    const list = items.filter(item => !item.disabled);
    if (list.length < 2) return;
    const index = list.findIndex(item => item.value === value);
    choose(list[(index + delta + list.length) % list.length].value);
  }

  function choose(next) {
    close();
    if (next === value) return;
    setValue(next);
    onChange?.(next);
  }

  trigger.addEventListener("click", () => (current === api ? close() : open()));
  trigger.addEventListener("keydown", e => {
    if (!["ArrowDown", "ArrowUp"].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    open();
  });
  pop.addEventListener("click", e => {
    const button = e.target.closest("[role=option]");
    if (button && !button.disabled) choose(button.dataset.value);
  });
  pop.addEventListener("keydown", e => {
    const list = options();
    const index = list.indexOf(document.activeElement);
    const step = columns
      ? { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[e.key]
      : { ArrowUp: -1, ArrowDown: 1 }[e.key];
    let target;
    if (step) target = list[Math.min(list.length - 1, Math.max(0, index + step))];
    else if (e.key === "Home") target = list[0];
    else if (e.key === "End") target = list[list.length - 1];
    else if (e.key === "Escape") close();
    else if (e.key === "Tab") { close(false); return; }
    else if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    target?.focus({ preventScroll: true });
    scrollIntoPop(target);
  });
  root.addEventListener("focusout", e => {
    if (current === api && e.relatedTarget && !root.contains(e.relatedTarget)) close(false);
  });
  return api;
}
