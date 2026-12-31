import { METRIC_MAP } from "./config.js";
import { fmtDateTime, fmtExactTime, fmtNum, isBackfillRecord } from "./date.js";
import { isEn, mLevels } from "./i18n.js";

export function createTooltip(tooltipEl, getBucket, { backstack, getOverallScore, getOverallScorer, getCustomStatus } = {}) {
  let lastKey = "";
  let lastTarget = null;
  let hideTimer = 0;
  const shownScroll = new Map();
  let pinnedByTouch = false;
  let tap = null;
  let tipWidth = 0;
  let tipHeight = 0;

  function renderContent(target) {
    const { tipHead, tipBody, bucket, metric } = target.dataset;
    tooltipEl.replaceChildren();
    if (tipBody) {
      const head = document.createElement("div");
      head.className = "tip-head";
      head.textContent = tipHead;
      const body = document.createElement("div");
      body.className = "tip-body";
      body.textContent = tipBody;
      tooltipEl.append(head, body);
    } else {
      tooltipEl.textContent = tipHead || "";
    }

    const custom = metric && getCustomStatus?.(metric);
    const bucketRows = bucket ? getBucket(bucket) : null;
    const rows = custom ? bucketRows?.filter(r => r.customAnswers?.[metric]) : bucketRows;
    tooltipEl.classList.toggle("is-scrollable", Boolean(rows && rows.length > 5));
    if (rows?.length) {
      const times = document.createElement("div");
      times.className = "tip-times";
      const field = metric ? METRIC_MAP.get(metric) : null;
      const overall = metric === "overall" ? (getOverallScorer ? getOverallScorer() : getOverallScore) : null;
      const isMonth = /^\d{4}-\d{2}$/.test(bucket);
      const sortedRows = rows.slice().sort((a, b) => a.ts - b.ts || (a.recordedAt ?? a.ts) - (b.recordedAt ?? b.ts));
      for (const r of sortedRows) {
        const when = isMonth ? fmtDateTime(r.ts).slice(5) : fmtExactTime(r.ts);
        const score = custom ? custom.options.find(o => o.id === r.customAnswers[metric])?.label
          : overall ? fmtNum(overall(r)) : field ? mLevels(field)[r[field.key] - 1] : null;
        const row = document.createElement("div");
        const timeSpan = document.createElement("span");
        if (isBackfillRecord(r)) timeSpan.className = "is-backfill";
        timeSpan.textContent = when;
        row.append(timeSpan);
        if (score != null) row.append(`${isEn() ? "  " : "　"}${score}`);
        times.append(row);
      }
      tooltipEl.append(times);
    }
  }

  function hide() {
    tap = null;
    clearTimeout(hideTimer);
    hideTimer = 0;
    lastTarget = null;
    shownScroll.clear();
    tooltipEl.hidden = true;
    tooltipEl.classList.remove("is-touch");
    if (pinnedByTouch) {
      pinnedByTouch = false;
      backstack?.remove("tooltip");
    }
  }

  function queueHide() {
    if (tooltipEl.hidden || pinnedByTouch) return;
    if (tooltipEl.classList.contains("is-scrollable")) {
      if (!hideTimer) {
        hideTimer = setTimeout(() => {
          hideTimer = 0;
          lastTarget = null;
          tooltipEl.hidden = true;
        }, 160);
      }
    } else {
      hide();
    }
  }

  function positionAt(clientX, clientY, forTouch) {
    const tw = tipWidth, th = tipHeight;
    let left;
    let top;
    if (forTouch) {
      // 触控轻触时优先水平居中并放在手指上方，避免被手指遮挡
      left = clientX - tw / 2;
      top = clientY - th - 26;
      if (top < 10) top = clientY + 26;
    } else {
      const padX = 14, padY = 14;
      left = clientX + padX;
      top = clientY - th - 10;
      if (left + tw > window.innerWidth - 12) left = clientX - tw - padX;
      if (top < 10) top = clientY + padY;
    }
    left = Math.max(8, Math.min(left, window.innerWidth - tw - 8));
    top = Math.max(8, Math.min(top, window.innerHeight - th - 8));
    tooltipEl.style.transform = `translate(${left}px, ${top}px)`;
  }

  function showForTarget(target, clientX, clientY, forTouch) {
    clearTimeout(hideTimer);
    hideTimer = 0;
    const key = [target.dataset.tipHead, target.dataset.tipBody, target.dataset.bucket, target.dataset.metric].join("|");
    const wasHidden = tooltipEl.hidden;
    const changed = key !== lastKey || wasHidden;
    if (changed) {
      renderContent(target);
      lastKey = key;
    } else if (!forTouch && target === lastTarget && tooltipEl.classList.contains("is-scrollable")) {
      return;
    }
    if (changed || target !== lastTarget || pinnedByTouch !== forTouch) {
      tooltipEl.hidden = false;
      tooltipEl.classList.toggle("is-touch", forTouch);
      tipWidth = tooltipEl.offsetWidth;
      tipHeight = tooltipEl.offsetHeight;
      shownScroll.clear();
      shownScroll.set(window, [window.scrollX, window.scrollY]);
      for (let node = target; node; node = node.parentElement) {
        shownScroll.set(node, [node.scrollLeft, node.scrollTop]);
      }
      lastTarget = target;
    }
    positionAt(clientX, clientY, forTouch);
    if (forTouch) {
      pinnedByTouch = true;
      backstack?.push("tooltip", hide);
    } else if (pinnedByTouch) {
      pinnedByTouch = false;
      backstack?.remove("tooltip");
    }
  }

  function handleMove(e) {
    if (e.pointerType === "touch") {
      if (tap?.id === e.pointerId && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) >= 8) tap = null;
      return;
    }
    const target = e.target.closest?.("[data-tip-head]");
    if (!target) { queueHide(); return; }
    showForTarget(target, e.clientX, e.clientY, false);
  }

  function reset() {
    lastKey = "";
    hide();
  }

  function bind(container) {
    container.addEventListener("pointermove", handleMove);
    container.addEventListener("pointerleave", queueHide);
    document.addEventListener("pointerdown", e => {
      if (e.pointerType !== "touch") return;
      tap = null;
      if (!e.isPrimary || tooltipEl.contains(e.target)) return;
      const target = container.contains(e.target) ? e.target.closest?.("[data-tip-head]") : null;
      if (!target) {
        if (!tooltipEl.hidden) hide();
        return;
      }
      // 忽略行内交互控件（如删除按钮），避免点击删除时弹出提示浮层
      const interactive = e.target.closest?.("button, a, input, select, summary");
      if (interactive && target.contains(interactive)) {
        hide();
        return;
      }
      tap = { id: e.pointerId, target, x: e.clientX, y: e.clientY };
    }, { passive: true });
    document.addEventListener("pointercancel", () => { tap = null; }, { passive: true });
    document.addEventListener("pointerup", e => {
      if (tap?.id !== e.pointerId) return;
      const { target, x, y } = tap;
      tap = null;
      if (!target.isConnected || Math.hypot(e.clientX - x, e.clientY - y) >= 8) return;
      if (!tooltipEl.hidden && pinnedByTouch && target === lastTarget) {
        hide();
        return;
      }
      showForTarget(target, e.clientX, e.clientY, true);
    }, { passive: true });
    tooltipEl.addEventListener("pointerenter", () => {
      clearTimeout(hideTimer);
      hideTimer = 0;
    });
    tooltipEl.addEventListener("pointerleave", queueHide);
    window.addEventListener("scroll", e => {
      if (tap && (e.target === document || e.target.contains?.(tap.target))) tap = null;
      if (tooltipEl.hidden) return;
      const scroller = e.target === document ? window : e.target;
      const saved = shownScroll.get(scroller);
      if (!saved) return;
      const x = scroller === window ? scroller.scrollX : scroller.scrollLeft;
      const y = scroller === window ? scroller.scrollY : scroller.scrollTop;
      if (x !== saved[0] || y !== saved[1]) hide();
    }, { capture: true, passive: true });
    window.addEventListener("resize", hide);
  }

  return { bind, hide, reset };
}

export function createStatusMessenger(nodes, autoClearMs = 4000, keepErrors = false) {
  const targets = (Array.isArray(nodes) ? nodes : [nodes]).filter(Boolean);
  let timer = 0;
  let message;
  function refresh() {
    const text = typeof message === "function" ? message() : message;
    if (text != null) for (const node of targets) node.textContent = text;
  }
  function setStatus(value, isError = false) {
    message = value;
    refresh();
    for (const node of targets) node.classList.toggle("is-error", isError);
    clearTimeout(timer);
    if (!isError || !keepErrors) {
      timer = setTimeout(() => {
        message = "";
        refresh();
      }, autoClearMs);
    }
  }
  setStatus.refresh = refresh;
  return setStatus;
}
