// I and O on Screening's lane strip (`laneMark`): whole frames, the out end
// covering the playhead's frame, and an end marked past the other one
// dropping it rather than inventing a boundary.
import { describe, expect, it } from "vitest";

import { laneMark } from "./screeningLaneModel";

/** One frame at 25 fps, exact in microseconds. */
const FRAME = 40_000;
const grid = { fps_num: 25, fps_den: 1, duration_us: 100 * FRAME };
const f = (n: number) => n * FRAME;
const span = (a: number, b: number) => ({ t_us: f(a), end_t_us: f(b) });

describe("laneMark", () => {
  it("starts a one-frame range at the playhead's frame when none is held", () => {
    expect(laneMark(null, "in", f(10), grid)).toEqual(span(10, 11));
    expect(laneMark(null, "out", f(10) + 1, grid)).toEqual(span(10, 11));
  });

  it("moves one end and keeps the other", () => {
    expect(laneMark(span(10, 11), "out", f(20), grid)).toEqual(span(10, 21));
    expect(laneMark(span(10, 21), "in", f(5), grid)).toEqual(span(5, 21));
    expect(laneMark(span(10, 21), "in", f(15), grid)).toEqual(span(15, 21));
  });

  it("drops the other end when the marked one passes it", () => {
    expect(laneMark(span(10, 21), "in", f(30), grid)).toEqual(span(30, 31));
    expect(laneMark(span(10, 21), "out", f(4), grid)).toEqual(span(4, 5));
  });

  it("stays inside the film", () => {
    expect(laneMark(span(90, 91), "out", grid.duration_us + f(5), grid)).toEqual(span(90, 100));
  });

  it("marks nothing in a film with no frame", () => {
    expect(laneMark(null, "in", 0, { ...grid, duration_us: 0 })).toBeNull();
  });
});
