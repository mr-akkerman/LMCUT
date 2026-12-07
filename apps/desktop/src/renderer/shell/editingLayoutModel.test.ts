// Editing's zone sizes: a stored size is honoured inside the zone's floor and
// the room the other zone's floor leaves, and a drag moves the far-side zone
// against the splitter.
import { describe, expect, it } from "vitest";
import { draggedZoneSize, EDITING_ZONE_BOUNDS, fitZoneSize, type ZoneBounds } from "./editingLayoutModel";

const B: ZoneBounds = { defaultSize: 300, min: 200, otherMin: 400 };

describe("fitZoneSize", () => {
  it("takes the default until the user sizes the zone", () => {
    expect(fitZoneSize(undefined, B, 2000)).toBe(B.defaultSize);
    expect(fitZoneSize(500, B, 2000)).toBe(500);
  });

  it("never goes below the zone's floor", () => {
    expect(fitZoneSize(10, B, 2000)).toBe(B.min);
  });

  it("leaves the other zone its floor", () => {
    expect(fitZoneSize(1900, B, 1000)).toBe(1000 - B.otherMin);
  });

  it("keeps its own floor when the room cannot hold both", () => {
    expect(fitZoneSize(500, B, B.min + B.otherMin - 100)).toBe(B.min);
  });

  it("fits every Editing zone's default into a room holding both floors and the default", () => {
    for (const bounds of Object.values(EDITING_ZONE_BOUNDS)) {
      expect(bounds.defaultSize).toBeGreaterThanOrEqual(bounds.min);
      const room = bounds.defaultSize + bounds.otherMin;
      expect(fitZoneSize(undefined, bounds, room)).toBe(bounds.defaultSize);
    }
  });
});

describe("draggedZoneSize", () => {
  it("grows the zone as the splitter moves toward the origin, and shrinks it the other way", () => {
    expect(draggedZoneSize(300, -50, B, 2000)).toBe(350);
    expect(draggedZoneSize(300, 50, B, 2000)).toBe(250);
  });

  it("stops at the bounds a fit enforces", () => {
    expect(draggedZoneSize(300, 1000, B, 2000)).toBe(B.min);
    expect(draggedZoneSize(300, -5000, B, 2000)).toBe(2000 - B.otherMin);
  });
});
