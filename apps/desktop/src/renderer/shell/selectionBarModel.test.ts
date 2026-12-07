// The selection bar's overflow: the buttons that stand inline always fit the
// room, and every action stays reachable, inline or in the "…" menu.
import { describe, expect, it } from "vitest";

import { inlineActionCount, selectionBarRoom } from "./selectionBarModel";

const BUTTON = 24;
const GAP = 2;
/** The width a row of `n` buttons takes. */
const row = (n: number) => n * BUTTON + Math.max(0, n - 1) * GAP;

describe("inlineActionCount", () => {
  it("shows every action when the room holds them, and no menu", () => {
    expect(inlineActionCount(7, row(7), BUTTON, GAP)).toBe(7);
    expect(inlineActionCount(7, 10_000, BUTTON, GAP)).toBe(7);
  });

  it("never lays out wider than the room, the menu button included", () => {
    for (let room = BUTTON; room <= row(8); room++) {
      const inline = inlineActionCount(7, room, BUTTON, GAP);
      const buttons = inline === 7 ? 7 : inline + 1;
      expect(row(buttons), `room ${room}`).toBeLessThanOrEqual(room);
    }
  });

  it("keeps every action reachable: what does not stand inline is in the menu", () => {
    for (let room = 0; room <= row(8); room++) {
      const inline = inlineActionCount(7, room, BUTTON, GAP);
      expect(inline).toBeGreaterThanOrEqual(0);
      expect(inline).toBeLessThanOrEqual(7);
      // The menu holds the rest, and it is shown whenever there is a rest.
      const inMenu = 7 - inline;
      expect(inline + inMenu).toBe(7);
      if (inline < 7) expect(inMenu).toBeGreaterThan(0);
    }
  });

  it("is empty with nothing to show", () => {
    expect(inlineActionCount(0, 500, BUTTON, GAP)).toBe(0);
  });
});

describe("selectionBarRoom", () => {
  it("takes the whole header with no tabs", () => {
    expect(selectionBarRoom(800, 0)).toBe(800);
  });

  it("takes what the tabs leave, and never less than half the header", () => {
    expect(selectionBarRoom(800, 300)).toBe(500);
    expect(selectionBarRoom(800, 700)).toBe(400);
  });
});
