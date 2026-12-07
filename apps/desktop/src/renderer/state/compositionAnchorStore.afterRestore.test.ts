// A navigation made before Editing's first restore of a session keeps its
// focus: the stored ACTIVE tab is a fresh session's opening position and is
// not re-applied over it. `openCompositionAt` anchors a nested Group at every
// level of the path it is given.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LayerSummary, TrackSummary } from "../ipc";
import { viewStateDefaults, type ViewState } from "../../shared/view-state";
import { ROOT_ID, compositionFixture, groupLayerFixture, summaryFixture } from "../testing/summaryFixture";

const ipcMocks = vi.hoisted(() => ({
  viewStateGet: vi.fn<() => Promise<ViewState>>(),
  viewStateSet: vi.fn<(state: ViewState) => Promise<void>>(),
}));
vi.mock("../ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ipc")>()),
  viewStateGet: ipcMocks.viewStateGet,
  viewStateSet: ipcMocks.viewStateSet,
}));
import {
  anchorPath,
  markCompositionFocusChosen,
  openComposition,
  openCompositionAt,
  restoreCompositionTabs,
  useCompositionAnchorStore,
} from "./compositionAnchorStore";
import { useProjectStore } from "./projectStore";

const track = (id: string, layers: LayerSummary[]): TrackSummary =>
  ({ id, kind: "Video", label: null, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers });
const GROUP = "comp-g";
const OUTER = "comp-outer";
const NEST = "comp-nest";
const focused = () => useCompositionAnchorStore.getState().focusedId;

// The root places GROUP once (`ref-g`) and OUTER twice (`o1`, `o2`); OUTER
// places NEST once (`in1`).
function seed(projectId = "p-after-restore"): void {
  useProjectStore.getState().apply(summaryFixture({
    project_id: projectId,
    root: {
      duration_us: 4_000_000,
      tracks: [
        track("t1", [groupLayerFixture({ id: "ref-g", compositionId: GROUP })]),
        track("t2", [
          groupLayerFixture({ id: "o1", compositionId: OUTER, tStartUs: 0, tEndUs: 1_000_000, srcOutUs: 1_000_000 }),
          groupLayerFixture({ id: "o2", compositionId: OUTER, tStartUs: 2_000_000, tEndUs: 3_000_000, srcOutUs: 1_000_000 }),
        ]),
      ],
    },
    groups: [
      compositionFixture({ id: GROUP, duration_us: 2_000_000 }),
      compositionFixture({
        id: OUTER,
        duration_us: 1_000_000,
        tracks: [track("o", [groupLayerFixture({ id: "in1", compositionId: NEST, tEndUs: 1_000_000, srcOutUs: 1_000_000 })])],
      }),
      compositionFixture({ id: NEST, duration_us: 1_000_000 }),
    ],
  }));
}

beforeEach(() => {
  // The project's first restore re-applies a stored focus on the root.
  ipcMocks.viewStateGet.mockReset().mockResolvedValue({ ...viewStateDefaults(), active_composition_id: ROOT_ID });
  ipcMocks.viewStateSet.mockReset().mockResolvedValue(undefined);
  useProjectStore.getState().apply(null);
  seed();
});

afterEach(() => {
  useProjectStore.getState().apply(null);
});

describe("the session's first restore", () => {
  it("applies the stored focus when nothing was navigated before it", async () => {
    useCompositionAnchorStore.setState({ focusedId: GROUP });
    await restoreCompositionTabs();
    expect(focused()).toBe(ROOT_ID);
  });

  it("keeps the focus a navigation chose before it", async () => {
    openComposition(GROUP, "ref-g");
    await restoreCompositionTabs();
    expect(focused()).toBe(GROUP);
  });

  it("keeps the focus a navigation that moved no tab chose before it", async () => {
    useCompositionAnchorStore.setState({ focusedId: GROUP });
    markCompositionFocusChosen();
    await restoreCompositionTabs();
    expect(focused()).toBe(GROUP);
  });

  it("applies the stored focus again in another project", async () => {
    openComposition(GROUP, "ref-g");
    useProjectStore.getState().apply(null);
    seed("p-next");
    useCompositionAnchorStore.setState({ focusedId: GROUP });
    await restoreCompositionTabs();
    expect(focused()).toBe(ROOT_ID);
  });
});

describe("openCompositionAt", () => {
  it("anchors a nested Group at every level of the path given, whatever its parent's anchor", () => {
    openComposition(OUTER, "o1");
    expect(openCompositionAt(NEST, [{ layerId: "o2", compositionId: OUTER }, { layerId: "in1", compositionId: NEST }])).toBe(true);
    expect(anchorPath(NEST)).toEqual([{ layerId: "o2", compositionId: OUTER }, { layerId: "in1", compositionId: NEST }]);
    expect(focused()).toBe(NEST);
  });

  it("refuses a path that does not lead to the composition, changing nothing", () => {
    expect(openCompositionAt(NEST, [{ layerId: "in1", compositionId: NEST }])).toBe(false);
    expect(openCompositionAt(NEST, [{ layerId: "ref-g", compositionId: GROUP }, { layerId: "in1", compositionId: NEST }])).toBe(false);
    expect(openCompositionAt(GROUP, [{ layerId: "o1", compositionId: GROUP }])).toBe(false);
    expect(openCompositionAt(ROOT_ID, [{ layerId: "ref-g", compositionId: GROUP }])).toBe(false);
    expect(focused()).toBe(ROOT_ID);
    expect(anchorPath(NEST)).toBeNull();
  });
});
