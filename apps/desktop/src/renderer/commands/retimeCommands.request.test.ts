// @vitest-environment jsdom
// A retime request belongs to the clip it was made for while that clip stays
// the primary selection; one nobody consumed must not open the rate field
// after the user has moved on.
import { afterEach, beforeEach, expect, it } from "vitest";

import type { LayerSummary, TrackSummary } from "../ipc";
import { useProjectStore } from "../state/projectStore";
import { clearLayerSelection, setLayerSelection } from "../state/selectionStore";
import { summaryFixture } from "../testing/summaryFixture";
import { openRetimeForSelection, useRateEditRequest } from "./retimeCommands";

function clip(id: string): LayerSummary {
  return {
    id, label: id, kind: "VideoClip", enabled: true, locked: false, effects: [], color_hint: "",
    t_start_us: 0, t_end_us: 2_000_000, params: { kind: "VideoClip", src_in_us: 0, src_out_us: 2_000_000 },
  } as unknown as LayerSummary;
}

function project(ids: string[]) {
  const tracks = [{ id: "t1", label: null, enabled: true, locked: false, layers: ids.map(clip) }] as TrackSummary[];
  useProjectStore.getState().apply(summaryFixture({ root: { tracks, duration_us: 10_000_000 } }));
}

beforeEach(() => project(["a", "b"]));
afterEach(() => {
  clearLayerSelection();
  useRateEditRequest.setState({ layerId: null });
  useProjectStore.getState().apply(null);
});

it("stays pending while its clip is still the primary selection", () => {
  setLayerSelection("a", ["a"]);
  openRetimeForSelection();
  setLayerSelection("a", ["a", "b"]);
  expect(useRateEditRequest.getState().layerId).toBe("a");
});

it("is dropped when another clip becomes the primary selection", () => {
  setLayerSelection("a", ["a"]);
  openRetimeForSelection();
  setLayerSelection("b", ["b"]);
  expect(useRateEditRequest.getState().layerId).toBeNull();
});

it("is dropped when the selection is cleared", () => {
  setLayerSelection("a", ["a"]);
  openRetimeForSelection();
  clearLayerSelection();
  expect(useRateEditRequest.getState().layerId).toBeNull();
});

it("is dropped when its clip leaves the project", () => {
  setLayerSelection("a", ["a"]);
  openRetimeForSelection();
  project(["b"]);
  expect(useRateEditRequest.getState().layerId).toBeNull();
});
