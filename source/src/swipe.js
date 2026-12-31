import { DRAWER_EDGE_PX } from "./drawer.js";
import { menuOpen } from "./menu-picker.js";

const views = ["entry", "week", "month", "year"];

export function bindViewSwipe(el, mobile, currentView, navigateTo, isEnabled = () => true) {
  let start = null;
  let bounceAnim = null;
  let overlayAtPointerDown = false;
  const overlayOpen = () => !el.tooltip.hidden || !el.entryDayMenu.hidden || el.periodPicker.open || menuOpen() || Boolean(document.querySelector("dialog[open]"));
  const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const activeSection = () => (currentView() === "entry" ? el.entrySection : el.trendSection);

  function resetDrag(section, offset, animateBack) {
    bounceAnim?.cancel();
    bounceAnim = null;
    if (!section) return;
    section.style.transform = "";
    section.style.willChange = "";
    if (animateBack && !reducedMotion() && Math.abs(offset) > 1) {
      bounceAnim = section.animate(
        [{ transform: `translateX(${offset.toFixed(1)}px)` }, { transform: "translateX(0px)" }],
        { duration: 160, easing: "cubic-bezier(.2, .8, .2, 1)" }
      );
    }
  }

  // Pointer handlers can dismiss a tooltip or the period menu before touchstart.
  document.addEventListener("pointerdown", event => {
    if (event.pointerType === "touch") overlayAtPointerDown = overlayOpen();
  }, { capture: true, passive: true });

  document.addEventListener("touchstart", event => {
    const multiTouch = event.touches.length !== 1;
    if (start?.locked) resetDrag(start.section, start.offset, multiTouch);
    start = null;
    const blocked = overlayAtPointerDown || overlayOpen();
    overlayAtPointerDown = false;
    if (!mobile() || !isEnabled() || blocked || multiTouch || !el.main.contains(event.target)) return;
    const touch = event.touches[0];
    if (touch.clientX <= DRAWER_EDGE_PX || event.target.closest("input, textarea, select, .menu-steps")) return;
    const scroller = event.target.closest(".table-wrap, #charts[data-view='year']");
    if (scroller && scroller.scrollWidth > scroller.clientWidth + 2) return;
    bounceAnim?.cancel();
    bounceAnim = null;
    start = { x: touch.clientX, y: touch.clientY, id: touch.identifier, locked: false, offset: 0, section: activeSection() };
  }, { passive: true });

  document.addEventListener("touchmove", event => {
    if (!start) return;
    const touch = event.touches[0];
    if (event.touches.length !== 1 || overlayOpen() || !isEnabled()) {
      if (start.locked) resetDrag(start.section, start.offset, true);
      start = null;
      return;
    }
    const rawDx = touch.clientX - start.x;
    const dx = Math.abs(rawDx);
    const dy = Math.abs(touch.clientY - start.y);
    if (!start.locked) {
      if (dy > 12 && dy >= dx) { start = null; return; }
      if (dx >= 12 && dx > dy * 1.4) {
        start.locked = true;
        start.section.getAnimations?.().forEach(anim => anim.cancel());
      }
    } else if (dy > 24 && dy > dx * 1.2) {
      resetDrag(start.section, start.offset, true);
      start = null;
      return;
    }
    if (start.locked && !reducedMotion()) {
      const dir = rawDx < 0 ? 1 : -1;
      const hasNext = Boolean(views[views.indexOf(currentView()) + dir]);
      const offset = hasNext
        ? Math.sign(rawDx) * Math.min(48, dx * 0.28)
        : Math.sign(rawDx) * Math.min(14, dx * 0.12);
      start.offset = offset;
      start.section.style.willChange = "transform";
      start.section.style.transform = `translateX(${offset.toFixed(1)}px)`;
    }
  }, { passive: true });

  document.addEventListener("touchcancel", () => {
    if (start?.locked) resetDrag(start.section, start.offset, true);
    start = null;
  }, { passive: true });

  document.addEventListener("touchend", event => {
    const origin = start;
    start = null;
    const touch = event.changedTouches[0];
    if (!origin || !mobile() || !isEnabled() || overlayOpen() || event.touches.length || touch?.identifier !== origin.id) {
      if (origin?.locked) resetDrag(origin.section, origin.offset, true);
      return;
    }
    const dx = touch.clientX - origin.x, dy = touch.clientY - origin.y;
    const dir = dx < 0 ? 1 : -1;
    const next = Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(dy) * 1.5
      ? views[views.indexOf(currentView()) + dir]
      : null;
    if (!next) {
      if (origin.locked) resetDrag(origin.section, origin.offset, true);
      return;
    }
    resetDrag(origin.section, 0, false);
    if (event.cancelable) event.preventDefault();
    navigateTo(next, { swipeDir: dir });
  }, { passive: false });
}
