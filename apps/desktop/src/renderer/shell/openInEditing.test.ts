// "Open in Editing" from Screening (openInEditing.ts): where a brief or a
// change takes Editing — the composition its place stands on, a Group's
// through the instance the film was at and that shows the place, a nested
// Group's through every level of that instance, the clip selected for a clip
// brief — and that a place gone moves nothing, the mode included. The
// navigation runs at once, before Editing mounts. The navigation verbs are
// recorded, not run.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CompositionCrumb } from "../state/compositionAnchorStore";

const calls: Array<[string, ...unknown[]]> = [];
vi.mock("../state/navigation", async (load) => ({
  ...(await load<typeof import("../state/navigation")>()),
  jumpToLayer: (id: string, through?: readonly CompositionCrumb[]) => {
    calls.push(through === undefined ? ["jumpToLayer", id] : ["jumpToLayer", id, through]);
    return true;
  },
}));
/** What the next `openCompositionAt` answers. */
let openAtResult = true;
vi.mock("../state/compositionAnchorStore", async (load) => ({
  ...(await load<typeof import("../state/compositionAnchorStore")>()),
  openComposition: (id: string, via: string | null) => { calls.push(["openComposition", id, via]); return true; },
  openCompositionAt: (id: string, crumbs: readonly CompositionCrumb[]) => { calls.push(["openCompositionAt", id, crumbs]); return openAtResult; },
  markCompositionFocusChosen: () => () => { calls.push(["unmarkFocusChosen"]); },
}));
vi.mock("../state/playheadProjection", async (load) => ({
  ...(await load<typeof import("../state/playheadProjection")>()),
  seekLocalUs: (id: string, t: number) => calls.push(["seekLocalUs", id, t]),
}));
vi.mock("../agent/locate", async (load) => ({
  ...(await load<typeof import("../agent/locate")>()),
  locate: (item: { change: { id: string } }) => { calls.push(["locate", item.change.id]); return true; },
}));
let playheadUs = 0;
vi.mock("../state/playheadStore", async (load) => ({
  ...(await load<typeof import("../state/playheadStore")>()),
  playheadTimeUs: () => playheadUs,
}));
vi.mock("./shellStore", async () => {
  const { create } = await import("zustand");
  const useShell = create<{ doc: { mode: "screening" | "editing" } }>(() => ({ doc: { mode: "screening" } }));
  return {
    useShell,
    setShellMode: (m: "screening" | "editing") => {
      calls.push(["setShellMode", m]);
      useShell.setState((s) => ({ doc: { ...s.doc, mode: m } }));
    },
  };
});

import type { LayerSummary, TrackSummary } from "../ipc";
import type { BriefPlace, BriefView } from "../../shared/brief";
import type { Change } from "../../shared/review";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, compositionFixture, groupLayerFixture, summaryFixture } from "../testing/summaryFixture";
import { useShell } from "./shellStore";
import type { TackView } from "../../shared/agent-activity";
import { currentSelection, primaryLayerIdOf } from "../state/selectionStore";
import {
  activityEditingPlace,
  briefEditingPlace,
  changeEditingEntry,
  openBriefInEditing,
  openChangeInEditing,
  openTackInEditing,
  showInEditing,
  tackEditingPlace,
} from "./openInEditing";

const S = 1_000_000;
const track = (id: string, layers: LayerSummary[]): TrackSummary =>
  ({ id, kind: "Video", label: null, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers });
const clip = (id: string, tStartUs: number, durUs = S): LayerSummary =>
  ({ ...groupLayerFixture({ id, tStartUs, tEndUs: tStartUs + durUs }), params: { kind: "Color" } } as unknown as LayerSummary);
const step = (layerId: string, compositionId: string) => ({ layerId, compositionId });

// The root places `grp` three times: whole at 2 s (`first`) and at 6 s
// (`second`), and at 8.5 s trimmed to its second half (`third`, showing
// [1 s, 2 s) of it). `grp` holds clip `inner` over [0, 0.5 s) and `late`
// over [1.2 s, 1.6 s). It places `nest` once (`deep`, at 0); the root places
// `outer` twice (`o1` at 0, `o2` at 3 s), and `outer` places `nest` once
// (`in1`), so `nest` is reached through `grp` and through either `outer`.
function seed(): void {
  useProjectStore.getState().apply(summaryFixture({
    root: {
      duration_us: 12 * S,
      tracks: [
        track("v1", [
          clip("top", 0, S / 2),
          groupLayerFixture({ id: "first", compositionId: "grp", tStartUs: 2 * S, tEndUs: 4 * S, srcInUs: 0, srcOutUs: 2 * S }),
          groupLayerFixture({ id: "second", compositionId: "grp", tStartUs: 6 * S, tEndUs: 8 * S, srcInUs: 0, srcOutUs: 2 * S }),
          groupLayerFixture({ id: "third", compositionId: "grp", tStartUs: 8.5 * S, tEndUs: 9.5 * S, srcInUs: S, srcOutUs: 2 * S }),
        ]),
        track("v2", [
          groupLayerFixture({ id: "o1", compositionId: "outer", tStartUs: 0, tEndUs: S, srcInUs: 0, srcOutUs: S }),
          groupLayerFixture({ id: "o2", compositionId: "outer", tStartUs: 3 * S, tEndUs: 4 * S, srcInUs: 0, srcOutUs: S }),
        ]),
      ],
    },
    groups: [
      compositionFixture({ id: "grp", duration_us: 2 * S, tracks: [track("g1", [clip("inner", 0, S / 2), clip("late", 1.2 * S, 0.4 * S)])] }),
      compositionFixture({ id: "outer", duration_us: S, tracks: [track("o", [groupLayerFixture({ id: "in1", compositionId: "nest", tStartUs: 0, tEndUs: S, srcInUs: 0, srcOutUs: S })])] }),
      compositionFixture({ id: "nest", duration_us: S, tracks: [track("n", [clip("leaf", 0, S)])] }),
    ],
  }));
}

const brief = (place: BriefPlace, at: Partial<BriefView> = {}): BriefView => ({
  id: "b1", text: "x", place, status: "open", revision: 1, reply: null, reply_to: null, reverts: null,
  created_at: "", updated_at: "",
  placed: true,
  composition_id: place.composition_id,
  t_us: place.kind === "clip" ? 0 : place.t_us,
  end_t_us: null,
  ...at,
});
const frameIn = (compositionId: string, tUs: number) =>
  brief({ kind: "frame", composition_id: compositionId, t_us: tUs, follow: null });
const clipBrief = (compositionId: string, layerId: string) =>
  brief({ kind: "clip", composition_id: compositionId, layer_id: layerId });
const setMode = (mode: "screening" | "editing") => useShell.setState({ doc: { mode } } as never);

beforeEach(() => {
  calls.length = 0;
  playheadUs = 0;
  openAtResult = true;
  setMode("screening");
  seed();
});

describe("briefEditingPlace", () => {
  const index = () => useProjectStore.getState();

  it("selects a clip brief's clip on the root, through no Group", () => {
    expect(briefEditingPlace(clipBrief(ROOT_ID, "top"), index(), 0)).toEqual({ kind: "clip", layer_id: "top", via: null });
  });

  it("selects a clip brief's clip in a Group through the instance the film is at", () => {
    expect(briefEditingPlace(clipBrief("grp", "inner"), index(), 6.2 * S))
      .toEqual({ kind: "clip", layer_id: "inner", via: { path: [step("second", "grp")] } });
  });

  it("opens the root at a root place, through no Group", () => {
    expect(briefEditingPlace(frameIn(ROOT_ID, S), index(), 0)).toEqual({ kind: "moment", composition_id: ROOT_ID, t_us: S, via: null });
  });

  it("opens a Group through the instance the film is at", () => {
    expect(briefEditingPlace(frameIn("grp", S / 5), index(), 7 * S)).toMatchObject({ composition_id: "grp", t_us: S / 5, via: { path: [step("second", "grp")] } });
    expect(briefEditingPlace(frameIn("grp", S / 5), index(), 3 * S)).toMatchObject({ via: { path: [step("first", "grp")] } });
  });

  it("opens a Group through its first instance when the film is in none", () => {
    expect(briefEditingPlace(frameIn("grp", S / 5), index(), 5 * S)).toMatchObject({ via: { path: [step("first", "grp")] } });
  });

  it("passes over the instance the film is at when its trim leaves the place out", () => {
    // `third` shows [1 s, 2 s) of the Group: a place at 0.2 s is not in it.
    expect(briefEditingPlace(frameIn("grp", S / 5), index(), 9 * S)).toMatchObject({ via: { path: [step("first", "grp")] } });
    expect(briefEditingPlace(frameIn("grp", 1.5 * S), index(), 9 * S)).toMatchObject({ via: { path: [step("third", "grp")] } });
    expect(briefEditingPlace(clipBrief("grp", "inner"), index(), 9 * S)).toMatchObject({ via: { path: [step("first", "grp")] } });
    expect(briefEditingPlace(clipBrief("grp", "late"), index(), 9 * S)).toMatchObject({ via: { path: [step("third", "grp")] } });
  });

  it("opens a nested Group through every level of the instance the film is at", () => {
    expect(briefEditingPlace(frameIn("nest", S / 2), index(), 3.5 * S))
      .toMatchObject({ via: { path: [step("o2", "outer"), step("in1", "nest")] } });
    expect(briefEditingPlace(frameIn("nest", S / 2), index(), S / 2))
      .toMatchObject({ via: { path: [step("o1", "outer"), step("in1", "nest")] } });
  });

  it("has no place for a lost brief, a deleted clip or a deleted composition", () => {
    expect(briefEditingPlace(frameIn(ROOT_ID, S), index(), 0)).not.toBeNull();
    expect(briefEditingPlace({ ...frameIn(ROOT_ID, S), placed: false }, index(), 0)).toBeNull();
    expect(briefEditingPlace(clipBrief(ROOT_ID, "gone"), index(), 0)).toBeNull();
    expect(briefEditingPlace(frameIn("gone", S), index(), 0)).toBeNull();
  });
});

describe("openBriefInEditing", () => {
  it("from Screening: switches to Editing and opens the Group through the instance under the playhead at once", () => {
    playheadUs = 7 * S;
    expect(openBriefInEditing(frameIn("grp", S / 5))).toBe(true);
    expect(calls).toEqual([
      ["setShellMode", "editing"],
      ["openCompositionAt", "grp", [step("second", "grp")]],
      ["seekLocalUs", "grp", S / 5],
    ]);
  });

  it("from Screening: selects a clip brief's clip at once", () => {
    playheadUs = 6.2 * S;
    expect(openBriefInEditing(clipBrief("grp", "inner"))).toBe(true);
    expect(calls).toEqual([["setShellMode", "editing"], ["jumpToLayer", "inner", [step("second", "grp")]]]);
  });

  it("in Editing: selects a clip brief's clip at once", () => {
    setMode("editing");
    expect(openBriefInEditing(clipBrief(ROOT_ID, "top"))).toBe(true);
    expect(calls).toEqual([["setShellMode", "editing"], ["jumpToLayer", "top"]]);
  });

  it("moves nothing, the mode included, for a lost place", () => {
    const lost = { ...frameIn(ROOT_ID, S), placed: false };
    expect(openBriefInEditing(lost)).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe("showInEditing", () => {
  it("moves nothing for a placement that does not place the composition", () => {
    expect(showInEditing({ kind: "moment", composition_id: "grp", t_us: 0, via: { layer: "top" } })).toBe(false);
    expect(showInEditing({ kind: "moment", composition_id: "nest", t_us: 0, via: { path: [step("first", "grp"), step("in1", "nest")] } })).toBe(false);
    expect(calls).toEqual([]);
  });

  it("reports a navigation refused when it runs at once", () => {
    setMode("editing");
    openAtResult = false;
    expect(showInEditing({ kind: "moment", composition_id: "grp", t_us: 0, via: { path: [step("first", "grp")] } })).toBe(false);
  });

  it("puts the mode and the focus mark back when the navigation is refused after the switch", () => {
    openAtResult = false;
    expect(showInEditing({ kind: "moment", composition_id: "grp", t_us: 0, via: { path: [step("first", "grp")] } })).toBe(false);
    expect(useShell.getState().doc.mode).toBe("screening");
    expect(calls).toEqual([
      ["setShellMode", "editing"],
      ["openCompositionAt", "grp", [step("first", "grp")]],
      ["unmarkFocusChosen"],
      ["setShellMode", "screening"],
    ]);
  });
});

describe("openChangeInEditing", () => {
  const changeOf = (layer: string, compositionId: string, tUs: number, endUs: number): Change => ({
    id: `Layer:${layer}`, class: "modified", details: [], composition_id: compositionId,
    ranges: [{ composition_id: compositionId, track_id: null, t_start_us: tUs, t_end_us: endUs }],
  });

  it("switches to Editing, then locates the change there", () => {
    const change = changeOf("top", ROOT_ID, 0, S / 2);
    expect(openChangeInEditing(change)).toBe(true);
    expect(calls).toEqual([["setShellMode", "editing"], ["locate", "Layer:top"]]);
  });

  it("enters a Group the change sits in through the instance the player is in, then locates", () => {
    playheadUs = 6.1 * S;
    expect(openChangeInEditing(changeOf("inner", "grp", 0, S / 2))).toBe(true);
    expect(calls.slice(1)).toEqual([["openCompositionAt", "grp", [step("second", "grp")]], ["locate", "Layer:inner"]]);
  });

  it("picks the instance that shows the change's footprint", () => {
    const index = useProjectStore.getState();
    expect(changeEditingEntry(changeOf("late", "grp", 1.2 * S, 1.6 * S), index, 9 * S)).toEqual({ composition_id: "grp", path: [step("third", "grp")] });
    expect(changeEditingEntry(changeOf("inner", "grp", 0, S / 2), index, 9 * S)).toEqual({ composition_id: "grp", path: [step("first", "grp")] });
    expect(changeEditingEntry(changeOf("top", ROOT_ID, 0, S / 2), index, 9 * S)).toEqual({ composition_id: ROOT_ID, path: null });
  });

  it("moves nothing, the mode included, for a change with no place left", () => {
    const gone: Change = { id: "Layer:gone", class: "removed", details: [], composition_id: "comp-gone", ranges: [] };
    expect(openChangeInEditing(gone)).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe("tackEditingPlace", () => {
  const index = () => useProjectStore.getState();
  const tack = (at: Partial<TackView>): Pick<TackView, "composition_id" | "t_us" | "end_t_us" | "follows"> => ({
    composition_id: ROOT_ID, t_us: 0, end_t_us: null, follows: null, ...at,
  });

  it("opens its composition at its start, a Group through the instance the film is at, with the clip it follows selected", () => {
    expect(tackEditingPlace(tack({ composition_id: "grp", t_us: 0.1 * S, follows: { layer_id: "inner", t_us: 0 } }), index(), 6.1 * S)).toEqual({
      kind: "moment", composition_id: "grp", t_us: 0.1 * S, via: { path: [step("second", "grp")] }, select: "inner",
    });
  });

  it("selects no clip the tack follows on another composition", () => {
    expect(tackEditingPlace(tack({ t_us: S, follows: { layer_id: "inner", t_us: 0 } }), index(), 0)).toEqual({
      kind: "moment", composition_id: ROOT_ID, t_us: S, via: null,
    });
  });

  it("has no place once its composition is gone", () => {
    expect(tackEditingPlace(tack({ composition_id: null, t_us: null }), index(), 0)).toBeNull();
    expect(tackEditingPlace(tack({ composition_id: "comp-gone" }), index(), 0)).toBeNull();
  });

  it("switches to Editing, opens and seeks there, then selects the clip", () => {
    expect(openTackInEditing(tack({ composition_id: "grp", t_us: 0.1 * S, follows: { layer_id: "inner", t_us: 0 } }))).toBe(true);
    expect(calls.slice(0, 2)).toEqual([["setShellMode", "editing"], ["openCompositionAt", "grp", [step("first", "grp")]]]);
    expect(calls[2]?.[0]).toBe("seekLocalUs");
    expect(primaryLayerIdOf(currentSelection())).toBe("inner");
  });

  it("moves nothing, the mode included, once it has no place", () => {
    expect(openTackInEditing(tack({ composition_id: "comp-gone" }))).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe("activityEditingPlace", () => {
  const index = () => useProjectStore.getState();

  it("selects the first clip the call touched that still exists", () => {
    const affected = [{ kind: "Marker", id: "m1" }, { kind: "Layer", id: "gone" }, { kind: "Layer", id: "top" }] as const;
    expect(activityEditingPlace({ affected: [...affected] }, index(), 0)).toEqual({ kind: "clip", layer_id: "top", via: null });
  });

  it("opens a composition it touched at its start when no clip is left", () => {
    expect(activityEditingPlace({ affected: [{ kind: "Composition", id: "grp" }] }, index(), 6.1 * S)).toEqual({
      kind: "moment", composition_id: "grp", t_us: 0, via: { path: [step("second", "grp")] },
    });
  });

  it("has no place for a call that touched only what Editing cannot open", () => {
    expect(activityEditingPlace({ affected: [{ kind: "Track", id: "v1" }, { kind: "Media", id: "x" }] }, index(), 0)).toBeNull();
  });
});
