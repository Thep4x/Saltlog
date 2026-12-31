export const DRAWER_EDGE_PX = 44;

export function createDrawer(dialog, mobile, backstack, { onOpen, onClose, onToggle }) {
  let animation;
  let gesture;
  let revision = 0;
  let committedOpen = false;
  const width = () => dialog.getBoundingClientRect().width;
  const offset = () => {
    const transform = getComputedStyle(dialog).transform;
    return transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m41;
  };
  function position(x, w) {
    dialog.style.setProperty("--drawer-x", x + "px");
    dialog.style.setProperty("--drawer-shade", String(Math.max(0, 1 + x / w)));
  }
  function commit(open) {
    if (committedOpen === open) return;
    committedOpen = open;
    onToggle();
  }
  function finish(closed) {
    animation?.cancel();
    animation = null;
    if (closed && dialog.open) {
      onClose?.();
      dialog.close();
    }
    dialog.classList.remove("dragging", "is-preopen");
    dialog.style.removeProperty("--drawer-x");
    dialog.style.removeProperty("--drawer-shade");
  }
  function settle(closed, from, w = width()) {
    commit(!closed);
    const token = ++revision;
    animation?.cancel();
    dialog.classList.remove("dragging");
    const to = closed ? -w : 0;
    if (!mobile() || matchMedia("(prefers-reduced-motion: reduce)").matches || Math.abs(to - from) < 1) {
      finish(closed);
      return;
    }
    position(to, w);
    animation = dialog.animate(
      [{ transform: "translateX(" + from + "px)" }, { transform: "translateX(" + to + "px)" }],
      { duration: 180 + 120 * Math.min(1, Math.abs(to - from) / w), easing: "cubic-bezier(.2,.8,.2,1)", fill: "both" }
    );
    animation.onfinish = () => { if (revision === token) finish(closed); };
  }
  function show() {
    onOpen();
    dialog.showModal();
    backstack.push("settingsDialog", close);
  }
  function open() {
    if (dialog.open) return;
    if (!mobile() || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      show();
      commit(true);
      return;
    }
    // Pre-position offscreen with transparent backdrop before entering the top layer to prevent first-frame flicker.
    dialog.classList.add("is-preopen");
    dialog.style.setProperty("--drawer-x", "-100%");
    dialog.style.setProperty("--drawer-shade", "0");
    show();
    const w = width();
    position(-w, w);
    void dialog.offsetWidth;
    void getComputedStyle(dialog, "::backdrop").opacity;
    dialog.classList.remove("is-preopen");
    settle(false, -w, w);
  }
  function close() {
    if (dialog.open) {
      clearGesture();
      settle(true, offset());
    }
  }
  function clearGesture() {
    if (!gesture) return;
    document.removeEventListener("touchmove", move);
    cancelAnimationFrame(gesture.frame);
    gesture = null;
  }
  function bind() {
    dialog.addEventListener("cancel", e => { e.preventDefault(); close(); });
    dialog.addEventListener("close", () => {
      backstack.remove("settingsDialog");
      clearGesture();
      ++revision;
      animation?.cancel();
      animation = null;
      dialog.classList.remove("dragging", "is-preopen");
      dialog.style.removeProperty("--drawer-x");
      dialog.style.removeProperty("--drawer-shade");
      if (committedOpen) {
        committedOpen = false;
        onClose?.();
      }
    });
    dialog.addEventListener("click", e => {
      if (!mobile() || e.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX >= r.right || e.clientY < r.top || e.clientY >= r.bottom) close();
    });
    document.addEventListener("touchstart", e => {
      if (!mobile() || e.touches.length !== 1 || document.querySelector("dialog[open]:not(#settingsDialog)")) { end(true); return; }
      const { clientX: x, clientY: y } = e.touches[0];
      if (!dialog.open && x > DRAWER_EDGE_PX) return;
      if (e.target.closest("input, textarea, select, .period-menu, .menu-pop") || (dialog.open && !dialog.contains(e.target))) return;
      const scroller = e.target.closest(".table-wrap, #charts");
      if (scroller && scroller.scrollWidth > scroller.clientWidth + 2) return;
      gesture = { x, y, dir: dialog.open ? -1 : 1, opening: !dialog.open, started: false, frame: 0 };
      document.addEventListener("touchmove", move, { passive: false });
    }, { passive: true });
    document.addEventListener("touchend", () => end(false), { passive: true });
    document.addEventListener("touchcancel", () => end(true), { passive: true });
  }
  function move(e) {
    if (!gesture) return;
    if (e.touches.length !== 1) { end(true); return; }
    const dx = e.touches[0].clientX - gesture.x, dy = e.touches[0].clientY - gesture.y;
    const distance = dx * gesture.dir;
    if (!gesture.started) {
      if (Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) { clearGesture(); return; }
      if (distance < 8 || distance < Math.abs(dy) * 1.3) return;
      if (!e.cancelable) { clearGesture(); return; }
      gesture.started = true;
      ++revision;
      animation?.cancel();
      dialog.classList.add("dragging");
      if (gesture.opening) {
        dialog.style.setProperty("--drawer-x", "-100%");
        dialog.style.setProperty("--drawer-shade", "0");
        show();
      }
      gesture.width = width();
    }
    if (e.cancelable) e.preventDefault();
    const travel = Math.max(0, Math.min(gesture.width, distance));
    gesture.offset = gesture.opening ? travel - gesture.width : -travel;
    if (!gesture.frame) gesture.frame = requestAnimationFrame(() => {
      gesture.frame = 0;
      position(gesture.offset, gesture.width);
    });
  }
  function end(cancelled) {
    const drag = gesture;
    clearGesture();
    if (drag?.started && dialog.open) {
      const progress = drag.opening ? drag.width + drag.offset : -drag.offset;
      const committed = !cancelled && progress >= Math.min(72, drag.width * .3);
      settle(drag.opening ? !committed : committed, drag.offset, drag.width);
    }
  }
  return { open, close, bind };
}
