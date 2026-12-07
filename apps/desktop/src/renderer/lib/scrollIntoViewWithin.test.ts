// @vitest-environment jsdom
// Bringing an element into view inside a boundary: the least scroll of the
// scrollable boxes up to the boundary, nothing outside it moved.
import { afterEach, describe, expect, it } from "vitest";

import { nearestScrollDelta, scrollIntoViewWithin } from "./scrollIntoViewWithin";

describe("nearestScrollDelta", () => {
  it("is zero for a box in view, and the least distance otherwise", () => {
    expect(nearestScrollDelta(20, 40, 0, 100)).toBe(0);
    expect(nearestScrollDelta(-30, -10, 0, 100)).toBe(-30);
    expect(nearestScrollDelta(110, 130, 0, 100)).toBe(30);
  });

  it("keeps the top of a box taller than the view in view", () => {
    expect(nearestScrollDelta(50, 250, 0, 100)).toBe(50);
  });
});

/** A box laid out at `top` with `height` px of view over `content` px. */
function box(top: number, height: number, content: number, overflow: string): HTMLDivElement {
  const el = document.createElement("div");
  el.style.overflowY = overflow;
  Object.defineProperty(el, "clientHeight", { value: height });
  Object.defineProperty(el, "scrollHeight", { value: content });
  Object.defineProperty(el, "scrollTop", { value: 0, writable: true });
  el.getBoundingClientRect = () => ({ top, bottom: top + height } as DOMRect);
  return el;
}

afterEach(() => { document.body.replaceChildren(); });

describe("scrollIntoViewWithin", () => {
  it("scrolls the list inside the boundary, never a scroller outside it", () => {
    const outside = box(0, 200, 900, "auto");
    const boundary = box(0, 300, 300, "visible");
    const list = box(0, 300, 1000, "auto");
    const row = document.createElement("div");
    row.getBoundingClientRect = () => ({ top: 400 - list.scrollTop, bottom: 420 - list.scrollTop } as DOMRect);
    list.appendChild(row);
    boundary.appendChild(list);
    outside.appendChild(boundary);
    document.body.appendChild(outside);

    scrollIntoViewWithin(row, boundary);
    expect([list.scrollTop, outside.scrollTop]).toEqual([120, 0]);
    scrollIntoViewWithin(row, boundary);
    expect(list.scrollTop).toBe(120);
  });
});
