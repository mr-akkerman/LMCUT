/** How far to scroll a view spanning `[viewTop, viewBottom]` so the box
 *  `[top, bottom]` is in it, the least distance: 0 when it already is. A box
 *  taller than the view keeps its top in view. */
export function nearestScrollDelta(top: number, bottom: number, viewTop: number, viewBottom: number): number {
  if (top < viewTop) return top - viewTop;
  if (bottom > viewBottom) return Math.min(bottom - viewBottom, top - viewTop);
  return 0;
}

function scrollsVertically(box: Element): boolean {
  if (box.scrollHeight <= box.clientHeight) return false;
  const overflow = getComputedStyle(box).overflowY;
  return overflow === "auto" || overflow === "scroll";
}

/** Bring `el` into view by scrolling only the boxes between it and
 *  `boundary` (inclusive), each the least distance — what
 *  `scrollIntoView({ block: "nearest" })` does, minus moving the page, a
 *  pane or any other ancestor outside `boundary`, which Chromium scrolls too
 *  (even an `overflow: hidden` one). */
export function scrollIntoViewWithin(el: Element, boundary: Element): void {
  for (let box = el.parentElement; box !== null; box = box.parentElement) {
    if (scrollsVertically(box)) {
      const r = el.getBoundingClientRect();
      const view = box.getBoundingClientRect();
      const viewTop = view.top + box.clientTop;
      const delta = nearestScrollDelta(r.top, r.bottom, viewTop, viewTop + box.clientHeight);
      if (delta !== 0) box.scrollTop += delta;
    }
    if (box === boundary) return;
  }
}
