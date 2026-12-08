import { describe, expect, it } from "vitest";

import { canvasSizeError, DEFAULT_CANVAS } from "./canvasPresets";
import { CANVAS_FORMATS, SHORT_SIDES, canvasSize, matchCanvas } from "./canvasFormats";

describe("canvas formats", () => {
  it("every format at every resolution is a legal canvas with the format's shape", () => {
    for (const f of CANVAS_FORMATS) {
      for (const side of SHORT_SIDES) {
        const s = canvasSize(f.id, side);
        expect(canvasSizeError(s.width, s.height)).toBeNull();
        expect(Math.min(s.width, s.height)).toBe(side);
        const [w, h] = f.ratio;
        expect(Math.abs(s.width / s.height - w / h)).toBeLessThan(0.01);
      }
    }
  });

  it("round-trips every grid size and leaves off-grid sizes to Custom", () => {
    for (const f of CANVAS_FORMATS) {
      for (const side of SHORT_SIDES) {
        expect(matchCanvas(canvasSize(f.id, side))).toEqual({ format: f.id, side });
      }
    }
    expect(matchCanvas({ width: 1000, height: 600 })).toBeNull();
  });

  it("puts the default canvas on the grid", () => {
    expect(matchCanvas(DEFAULT_CANVAS)).toEqual({ format: "landscape", side: 1080 });
  });
});
