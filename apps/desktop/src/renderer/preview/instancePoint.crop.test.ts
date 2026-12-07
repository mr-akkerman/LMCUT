// A spot a Group's frame crops away has no pin: one an instance moves off the
// outer frame, and one a nested Group moves off the frame of the Group
// holding it, even where the outer frame would show that place.
import { describe, expect, it } from "vitest";
import type { AnimTrack, LayerSummary, TrackSummary } from "../ipc";
import { ROOT_ID, compositionFixture, groupLayerFixture, summaryFixture } from "../testing/summaryFixture";
import { instancePointOn } from "./instancePoint";

const S = 1_000_000;
const stat = (value: number): AnimTrack<number> => ({ mode: "Static", value });
const track = (id: string, layers: LayerSummary[]): TrackSummary =>
  ({ id, kind: "Video", label: null, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers });

/** Root 1920×1080 holding `grp` (960×540) centred at (`gx`, 540); `grp`
 *  holds `deep` (480×270) centred at (`dx`, 270). */
function project(gx: number, dx: number) {
  return summaryFixture({
    root: { width: 1920, height: 1080, duration_us: 4 * S, tracks: [track("v1", [groupLayerFixture({ id: "g", compositionId: "grp", tStartUs: 0, tEndUs: 4 * S, x: stat(gx), y: stat(540) })])] },
    groups: [
      compositionFixture({
        id: "grp", width: 960, height: 540, duration_us: 4 * S,
        tracks: [track("g1", [groupLayerFixture({ id: "inner", compositionId: "deep", tStartUs: 0, tEndUs: 4 * S, x: stat(dx), y: stat(270) })])],
      }),
      compositionFixture({ id: "deep", width: 480, height: 270, duration_us: 4 * S }),
    ],
  });
}

const grp = [{ layerId: "g", compositionId: "grp" }];
const deep = [...grp, { layerId: "inner", compositionId: "deep" }];

describe("instancePointOn crops to each frame", () => {
  it("has no spot where the instance moves it off the shown frame", () => {
    // `grp` centred on the root's right edge: its right half is off screen.
    const s = project(1920, 480);
    expect(instancePointOn(s, ROOT_ID, grp, 0.75, 0.5, S)).toBeNull();
    expect(instancePointOn(s, ROOT_ID, grp, 0.25, 0.5, S)).not.toBeNull();
  });

  it("has no spot a nested Group moves off its holder's frame", () => {
    // `deep` centred on `grp`'s left edge; `grp` centred on the root, so the
    // spot would land inside the root's frame were `grp` not cropping it.
    const s = project(960, 0);
    expect(instancePointOn(s, ROOT_ID, deep, 0.25, 0.5, S)).toBeNull();
    expect(instancePointOn(s, ROOT_ID, deep, 0.75, 0.5, S)).not.toBeNull();
  });
});
