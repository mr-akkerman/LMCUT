// The root's markers the lane strip's Markers row draws: every marker with a
// place on the strip, in time order; a hibernating one never, a range that
// does not advance as a point; nothing past the strip's end.
import { describe, expect, it } from "vitest";

import type { MarkerSummary } from "../ipc";
import { computeLaneMarkers, placedMarkers } from "../timeline/rulerModel";
import { laneMarkers } from "./screeningLaneModel";

const EXTENT = 10_000_000;

function marker(id: string, tUs: number, over: Partial<MarkerSummary> = {}): MarkerSummary {
  return {
    id, t_us: tUs, end_t_us: null, label: id, note: "", color_hint: "#ff8800",
    anchor_layer: null, anchor_src_us: null, hibernating: false, ...over,
  };
}

describe("laneMarkers", () => {
  it("lists the markers in time order, a tie by id, whatever order the project holds them in", () => {
    const out = laneMarkers([marker("c", 3_000_000), marker("b", 1_000_000), marker("a", 1_000_000)], EXTENT);
    expect(out.map((m) => m.marker.id)).toEqual(["a", "b", "c"]);
  });

  it("draws a range marker as a span and a point marker as a mark", () => {
    const [point, span] = laneMarkers([marker("p", 0), marker("r", 1_000_000, { end_t_us: 2_000_000 })], EXTENT);
    expect([point!.startUs, point!.endUs]).toEqual([0, null]);
    expect([span!.startUs, span!.endUs]).toEqual([1_000_000, 2_000_000]);
  });

  it("takes a range whose end does not advance for a point", () => {
    expect(laneMarkers([marker("r", 1_000_000, { end_t_us: 1_000_000 })], EXTENT)[0]!.endUs).toBeNull();
  });

  it("leaves out a hibernating marker: its time names a moment nothing shows", () => {
    const out = laneMarkers([marker("awake", 0), marker("asleep", 1_000_000, { anchor_layer: "l", hibernating: true })], EXTENT);
    expect(out.map((m) => m.marker.id)).toEqual(["awake"]);
  });

  it("leaves out a marker at or past the strip's end, and ends a range running past it there", () => {
    const out = laneMarkers([
      marker("inside", EXTENT - 1_000_000, { end_t_us: EXTENT + 2_000_000 }),
      marker("at-end", EXTENT),
      marker("past", EXTENT + 1_000_000, { end_t_us: EXTENT + 3_000_000 }),
    ], EXTENT);
    expect(out.map((m) => [m.marker.id, m.startUs, m.endUs])).toEqual([["inside", EXTENT - 1_000_000, EXTENT]]);
  });

  it("follows the same rules as the timeline's marker lane", () => {
    const markers = [
      marker("b", 2_000_000), marker("a", 2_000_000), marker("z", 0, { end_t_us: 0 }),
      marker("h", 1_000_000, { anchor_layer: "l", hibernating: true }), marker("r", 3_000_000, { end_t_us: 4_000_000 }),
    ];
    const lane = computeLaneMarkers({ markers, pxPerSec: 100, scrollLeftPx: 0, viewportWidthPx: 10_000 });
    expect(laneMarkers(markers, EXTENT).map((m) => [m.marker.id, m.endUs])).toEqual(lane.map((m) => [m.id, m.endTUs]));
    expect(placedMarkers(markers).map((m) => m.marker.id)).toEqual(lane.map((m) => m.id));
  });
});
