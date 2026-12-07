// Where an OS link takes the view (showPointerPlace.ts) and what it leaves
// alone: the navigation verbs are recorded, not run.
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: Array<[string, ...unknown[]]> = [];
vi.mock("../state/navigation", () => ({
  jumpToLayer: (id: string) => { calls.push(["jumpToLayer", id]); return true; },
  jumpToTimeUs: (t: number) => calls.push(["jumpToTimeUs", t]),
  seekToClamped: (t: number) => calls.push(["seekToClamped", t]),
}));
vi.mock("../state/compositionAnchorStore", () => ({
  openComposition: (id: string, via: string | null) => { calls.push(["openComposition", id, via]); return true; },
}));
vi.mock("../state/playheadProjection", () => ({
  seekLocalUs: (id: string, t: number) => calls.push(["seekLocalUs", id, t]),
}));
vi.mock("../state/briefSelectionStore", () => ({
  revealBrief: (id: string) => calls.push(["revealBrief", id]),
}));
vi.mock("../state/screeningRangeStore", () => ({
  setScreeningRange: (r: unknown) => calls.push(["setScreeningRange", r]),
}));
let mode: "screening" | "editing" = "editing";
vi.mock("../shell/shellStore", () => ({
  setShellMode: (m: "screening" | "editing") => { calls.push(["setShellMode", m]); mode = m; },
  useShell: { getState: () => ({ doc: { mode }, loaded: true }) },
}));

import type { BriefView } from "../../shared/brief";
import type { Pointer } from "../../shared/pointer";
import { useProjectStore } from "../state/projectStore";
import { showPointerPlace } from "./showPointerPlace";

const PROJECT = "00000000-0000-0000-0000-00000000000a";
const ROOT = "00000000-0000-0000-0000-000000000101";
const GROUP = "00000000-0000-0000-0000-000000000102";
const CLIP = "00000000-0000-0000-0000-000000000201";
const GROUP_LAYER = "00000000-0000-0000-0000-000000000202";
const BRIEF = "00000000-0000-0000-0000-000000000301";

const comp = (id: string) => ({ id, fps_num: 25, fps_den: 1, duration_us: 10_000_000, tracks: [], markers: [] });

function seed(): void {
  const layers = new Map<string, unknown>([
    [CLIP, { id: CLIP, params: { kind: "Color" } }],
    [GROUP_LAYER, { id: GROUP_LAYER, params: { kind: "CompositionRef", composition_id: GROUP } }],
  ]);
  useProjectStore.setState({
    summary: { project_id: PROJECT, root_id: ROOT, compositions: { [ROOT]: comp(ROOT), [GROUP]: comp(GROUP) } } as never,
    layerById: layers as never,
    compositionIdByLayerId: new Map([[CLIP, ROOT], [GROUP_LAYER, ROOT]]),
  });
}

const briefs = (list: Partial<BriefView>[]) => ({ briefs: async () => list as BriefView[] });
const none = briefs([]);
const names = () => calls.map((c) => c[0]);

beforeEach(() => {
  calls.length = 0;
  mode = "editing";
  seed();
});

describe("showPointerPlace", () => {
  it("moves nothing, the mode included, for a clip the index places in no composition", async () => {
    useProjectStore.setState({ compositionIdByLayerId: new Map() });
    const p: Pointer = { project_id: PROJECT, kind: "clip", layer_id: CLIP };
    expect(await showPointerPlace(p, none)).toBe(false);
    expect(calls).toEqual([]);
  });

  it("shows a clip in Editing the way a search hit does", async () => {
    const p: Pointer = { project_id: PROJECT, kind: "clip", layer_id: CLIP };
    expect(await showPointerPlace(p, none)).toBe(true);
    expect(calls).toEqual([["setShellMode", "editing"], ["jumpToLayer", CLIP]]);
  });

  it("shows a brief in Screening: selects its card and goes to its place", async () => {
    const p: Pointer = { project_id: PROJECT, kind: "brief", brief_id: BRIEF };
    const list = briefs([{ id: BRIEF, placed: true, composition_id: ROOT, t_us: 2_000_000, end_t_us: null }]);
    expect(await showPointerPlace(p, list)).toBe(true);
    expect(calls).toEqual([["setShellMode", "screening"], ["revealBrief", BRIEF], ["seekToClamped", 2_000_000]]);
  });

  it("moves the playhead on the film's clock and keeps the mode", async () => {
    const p: Pointer = { project_id: PROJECT, kind: "frame", composition_id: ROOT, t_us: 1_000_000, placement: null };
    expect(await showPointerPlace(p, none)).toBe(true);
    expect(names()).not.toContain("setShellMode");
    expect(calls).toEqual([["jumpToTimeUs", 1_000_000]]);
  });

  it("selects a range on Screening's strip when Screening is on screen", async () => {
    mode = "screening";
    const p: Pointer = { project_id: PROJECT, kind: "range", composition_id: ROOT, t_us: 1_000_000, end_t_us: 2_000_000, placement: null };
    expect(await showPointerPlace(p, none)).toBe(true);
    expect(calls).toEqual([
      ["jumpToTimeUs", 1_000_000],
      ["setScreeningRange", { composition_id: ROOT, t_us: 1_000_000, end_t_us: 2_000_000 }],
    ]);
  });

  it("opens a Group's timeline through the named placement in Editing", async () => {
    const p: Pointer = { project_id: PROJECT, kind: "frame", composition_id: GROUP, t_us: 1_000_000, placement: GROUP_LAYER };
    expect(await showPointerPlace(p, none)).toBe(true);
    expect(calls).toEqual([
      ["setShellMode", "editing"],
      ["openComposition", GROUP, GROUP_LAYER],
      ["seekLocalUs", GROUP, 1_000_000],
    ]);
  });

  it.each<[string, Pointer]>([
    ["another project", { project_id: "00000000-0000-0000-0000-00000000000b", kind: "clip", layer_id: CLIP }],
    ["a deleted clip", { project_id: PROJECT, kind: "clip", layer_id: "00000000-0000-0000-0000-000000000299" }],
    ["a deleted brief", { project_id: PROJECT, kind: "brief", brief_id: BRIEF }],
    ["a deleted composition", { project_id: PROJECT, kind: "frame", composition_id: "00000000-0000-0000-0000-000000000199", t_us: 0, placement: null }],
    ["a placement that does not place the Group", { project_id: PROJECT, kind: "frame", composition_id: GROUP, t_us: 0, placement: CLIP }],
  ])("moves nothing, the mode included, for %s", async (_name, p) => {
    expect(await showPointerPlace(p, none)).toBe(false);
    expect(calls).toEqual([]);
  });
});
