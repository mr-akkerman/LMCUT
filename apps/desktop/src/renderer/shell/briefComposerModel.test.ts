// The new-brief popover's anchors: which one it opens on, the place each
// writes from the session state, and the pointer each copies reading back as
// that same place.
import { describe, expect, it } from "vitest";

import type { LayerSummary, ProjectSummary, TrackSummary } from "../ipc";
import { parsePointer, writePointer } from "../../shared/pointer";
import { summaryFixture } from "../testing/summaryFixture";
import { anchorPlace, defaultAnchorKind, placePointerTarget, type BriefAnchorSources } from "./briefComposerModel";

const PROJECT = "00000000-0000-4000-8000-000000000001";
const ROOT = "00000000-0000-4000-8000-000000000002";
const CLIP = "00000000-0000-4000-8000-000000000004";

function clip(id: string, tStartUs: number, tEndUs: number): LayerSummary {
  return { id, label: null, t_start_us: tStartUs, t_end_us: tEndUs, kind: "Color", color_hint: "", enabled: true, locked: false, effects: [], params: { kind: "Color" } } as unknown as LayerSummary;
}

function track(layers: LayerSummary[]): TrackSummary {
  return { id: "00000000-0000-4000-8000-0000000000a1", kind: "Video", label: null, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers };
}

/** Root at 30 fps, 20 s, one clip on [1 s, 3 s). */
function summary(): ProjectSummary {
  return summaryFixture({ project_id: PROJECT, root: { id: ROOT, fps_num: 30, fps_den: 1, duration_us: 20_000_000, tracks: [track([clip(CLIP, 1_000_000, 3_000_000)])] } });
}

const FRAME_US = 1_000_000 / 30;

function sources(over: Partial<BriefAnchorSources> = {}): BriefAnchorSources {
  return { summary: summary(), playheadUs: 0, pending: null, range: null, clipLayerId: null, ...over };
}

const PENDING = { composition_id: ROOT, t_us: 2_000_000, x: 0.25, y: 0.75 };
const RANGE = { composition_id: ROOT, t_us: 4_000_000, end_t_us: 6_000_000 };

describe("the anchor the popover opens on", () => {
  it("prefers the dragged range, then the pending point, then the frame", () => {
    expect(defaultAnchorKind(sources({ pending: PENDING, range: RANGE, clipLayerId: CLIP }))).toBe("range");
    expect(defaultAnchorKind(sources({ pending: PENDING, clipLayerId: CLIP }))).toBe("point");
    // A selected clip is never the default: it is offered, not assumed.
    expect(defaultAnchorKind(sources({ clipLayerId: CLIP }))).toBe("frame");
  });

  it("does not open on a point or range from a composition the project lacks", () => {
    const gone = "00000000-0000-4000-8000-0000000000ff";
    expect(defaultAnchorKind(sources({ pending: { ...PENDING, composition_id: gone }, range: { ...RANGE, composition_id: gone } }))).toBe("frame");
  });
});

describe("the place each anchor writes", () => {
  it("puts the frame on the root's frame under the playhead", () => {
    const place = anchorPlace("frame", sources({ playheadUs: 10 * FRAME_US + FRAME_US / 2 }));
    expect(place).toMatchObject({ kind: "frame", composition_id: ROOT });
    // The start of the frame on screen, not the playhead's instant.
    expect(place!.kind === "frame" && Math.abs(place!.t_us - 10 * FRAME_US) < 1).toBe(true);
  });

  it("takes the point, range and clip from the session, and nothing when it holds none", () => {
    expect(anchorPlace("point", sources({ pending: PENDING }))).toEqual({ kind: "point", composition_id: ROOT, t_us: 2_000_000, x: 0.25, y: 0.75 });
    expect(anchorPlace("range", sources({ range: RANGE }))).toEqual({ kind: "range", ...RANGE });
    expect(anchorPlace("clip", sources({ clipLayerId: CLIP }))).toEqual({ kind: "clip", composition_id: ROOT, layer_id: CLIP });
    expect(anchorPlace("point", sources())).toBeNull();
    expect(anchorPlace("range", sources())).toBeNull();
    expect(anchorPlace("clip", sources({ clipLayerId: "00000000-0000-4000-8000-0000000000ee" }))).toBeNull();
    expect(anchorPlace("frame", sources({ summary: null }))).toBeNull();
  });

  it("puts a point measured on screen on the pointer's fraction grid", () => {
    const place = anchorPlace("point", sources({ pending: { ...PENDING, x: 0.123456, y: 1.2 } }));
    expect(place).toMatchObject({ x: 0.1235, y: 1 });
  });
});

describe("the pointer each anchor copies", () => {
  it("reads back as the place it was written from", () => {
    const s = sources({ pending: PENDING, range: RANGE, clipLayerId: CLIP, playheadUs: 0 });
    for (const kind of ["frame", "point", "range", "clip"] as const) {
      const place = anchorPlace(kind, s)!;
      const target = placePointerTarget(place, s.summary!)!;
      const parsed = parsePointer(writePointer(target.pointer));
      expect(parsed.ok, kind).toBe(true);
      expect(parsed.ok && parsed.pointer.kind).toBe(kind);
      expect(parsed.ok && parsed.pointer.project_id).toBe(PROJECT);
      if (parsed.ok && parsed.pointer.kind === "clip") expect(parsed.pointer.layer_id).toBe(CLIP);
      if (parsed.ok && parsed.pointer.kind === "range") expect([parsed.pointer.t_us, parsed.pointer.end_t_us]).toEqual([RANGE.t_us, RANGE.end_t_us]);
      if (parsed.ok && parsed.pointer.kind === "point") expect([parsed.pointer.x, parsed.pointer.y]).toEqual([0.25, 0.75]);
    }
  });
});
