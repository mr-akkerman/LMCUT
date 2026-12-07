// A spot in a Group's frame lands on the outer frame through each instance's
// position, scale, rotation and anchor, nested Groups innermost first.
import { describe, expect, it } from "vitest";
import type { AnimTrack, LayerSummary, TrackSummary } from "../ipc";
import { ROOT_ID, compositionFixture, groupLayerFixture, summaryFixture } from "../testing/summaryFixture";
import { instancePointOn } from "./instancePoint";

const S = 1_000_000;
const stat = (value: number): AnimTrack<number> => ({ mode: "Static", value });
const track = (id: string, layers: LayerSummary[]): TrackSummary =>
  ({ id, kind: "Video", label: null, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers });

/** Root 1920×1080 holding `grp` (960×540) through `layer`; `grp` holds
 *  `deep` (480×270) centred on its top-left quadrant. */
function project(layer: LayerSummary) {
  return summaryFixture({
    root: { width: 1920, height: 1080, duration_us: 10 * S, tracks: [track("v1", [layer])] },
    groups: [
      compositionFixture({
        id: "grp", width: 960, height: 540, duration_us: 4 * S,
        tracks: [track("g1", [groupLayerFixture({ id: "inner", compositionId: "deep", tStartUs: 0, tEndUs: 4 * S, x: stat(240), y: stat(135) })])],
      }),
      compositionFixture({ id: "deep", width: 480, height: 270, duration_us: 4 * S }),
    ],
  });
}

const grpPath = (layerId: string) => [{ layerId, compositionId: "grp" }];
const close = (p: { x: number; y: number } | null, x: number, y: number) => {
  expect(p).not.toBeNull();
  expect(p!.x).toBeCloseTo(x, 6);
  expect(p!.y).toBeCloseTo(y, 6);
};

describe("instancePointOn", () => {
  it("moves a spot with the instance's position", () => {
    const s = project(groupLayerFixture({ id: "g", compositionId: "grp", tStartUs: 0, tEndUs: 4 * S, x: stat(480), y: stat(270) }));
    close(instancePointOn(s, ROOT_ID, grpPath("g"), 0.5, 0.5, S), 0.25, 0.25);
    close(instancePointOn(s, ROOT_ID, grpPath("g"), 0, 0, S), 0, 0);
  });

  it("scales a spot about the instance's anchor", () => {
    const s = project(groupLayerFixture({ id: "g", compositionId: "grp", tStartUs: 0, tEndUs: 4 * S, x: stat(960), y: stat(540), scale_x: stat(2), scale_y: stat(2) }));
    close(instancePointOn(s, ROOT_ID, grpPath("g"), 0, 0, S), 0, 0);
    close(instancePointOn(s, ROOT_ID, grpPath("g"), 0.75, 0.5, S), 0.75, 0.5);
  });

  it("turns a spot with the instance's rotation", () => {
    const s = project(groupLayerFixture({ id: "g", compositionId: "grp", tStartUs: 0, tEndUs: 4 * S, x: stat(960), y: stat(540), rotation_deg: stat(90) }));
    // 480 px right of the anchor turns to 480 px below it.
    close(instancePointOn(s, ROOT_ID, grpPath("g"), 1, 0.5, S), 0.5, 1020 / 1080);
  });

  it("pivots about a moved anchor", () => {
    const s = project(groupLayerFixture({ id: "g", compositionId: "grp", tStartUs: 0, tEndUs: 4 * S, x: stat(0), y: stat(0), anchor_x: stat(0), anchor_y: stat(0) }));
    close(instancePointOn(s, ROOT_ID, grpPath("g"), 0.5, 0.5, S), 0.25, 0.25);
  });

  it("follows nested Groups, innermost first", () => {
    const s = project(groupLayerFixture({ id: "g", compositionId: "grp", tStartUs: 0, tEndUs: 4 * S, x: stat(960), y: stat(540), scale_x: stat(2), scale_y: stat(2) }));
    const path = [...grpPath("g"), { layerId: "inner", compositionId: "deep" }];
    close(instancePointOn(s, ROOT_ID, path, 0.5, 0.5, S), 0.25, 0.25);
  });

  it("has no spot once the chain no longer stands", () => {
    const s = project(groupLayerFixture({ id: "g", compositionId: "grp", tStartUs: 0, tEndUs: 4 * S }));
    expect(instancePointOn(s, ROOT_ID, grpPath("gone"), 0.5, 0.5, S)).toBeNull();
    expect(instancePointOn(s, ROOT_ID, [], 0.5, 0.5, S)).toBeNull();
  });
});
