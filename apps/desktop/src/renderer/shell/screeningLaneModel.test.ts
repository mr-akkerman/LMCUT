// What Screening's lane strip draws for the root and how a press maps to time:
// briefs placed on the root as marks or spans, lost ones and other
// compositions' never; the agent's open tacks of every kind, questions on
// top; the A roll as the main track; a drag selects whole frames inside the
// film, in either direction.
import { describe, expect, it } from "vitest";

import type { TackView } from "../../shared/agent-activity";
import type { BriefPlace, BriefView } from "../../shared/brief";
import type { TrackSummary } from "../ipc";
import { snapFrameFloor } from "../frames";
import {
  laneBriefs,
  laneExtentUs,
  laneFraction,
  laneTacks,
  laneRange,
  laneSeekUs,
  laneTimeAt,
  mainTrack,
} from "./screeningLaneModel";

const FRAME = 40_000;
const ROOT = { fps_num: 25, fps_den: 1, duration_us: 100 * FRAME };

function brief(id: string, place: BriefPlace, over: Partial<BriefView> = {}): BriefView {
  const t = "t_us" in place ? place.t_us : null;
  const end = place.kind === "range" ? place.end_t_us : null;
  return {
    id, text: `brief ${id}`, place, status: "open", revision: 1, reply: null, reply_to: null, reverts: null,
    created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
    placed: true, composition_id: place.composition_id, t_us: t, end_t_us: end,
    ...over,
  };
}

function tack(id: string, over: Partial<TackView>): TackView {
  return {
    id, session_id: null, connection_id: "c", client: "agent", activity_id: "a", kind: "question",
    label: `tack ${id}`, body: "", status: "open", range: { composition_id: "root", t_us: 0, end_t_us: null },
    created_at: "2026-01-01T00:00:00Z", composition_id: "root", t_us: 0, end_t_us: null, outdated: false, follows: null,
    ...over,
  };
}

function track(id: string, over: Partial<TrackSummary>): TrackSummary {
  return { id, kind: "Video", label: null, enabled: true, locked: false, muted: false, solo: false, role: null, transient: true, layers: [], ...over };
}

describe("laneBriefs", () => {
  it("draws frames and points as marks, ranges and clips as spans, numbered by list place", () => {
    const list = [
      brief("f", { kind: "frame", composition_id: "root", t_us: FRAME, follow: null }),
      brief("p", { kind: "point", composition_id: "root", t_us: 2 * FRAME, x: 0.1, y: 0.2, follow: null }),
      brief("r", { kind: "range", composition_id: "root", t_us: 3 * FRAME, end_t_us: 9 * FRAME, follow: null }),
      brief("c", { kind: "clip", composition_id: "root", layer_id: "l1" }, { t_us: 10 * FRAME, end_t_us: 20 * FRAME }),
    ];
    expect(laneBriefs(list, "root").map(({ brief: b, n, endUs }) => [b.id, n, endUs])).toEqual([
      ["f", 1, null],
      ["p", 2, null],
      ["r", 3, 9 * FRAME],
      ["c", 4, 20 * FRAME],
    ]);
  });

  it("never draws a lost place or another composition's brief, and keeps the numbering", () => {
    const list = [
      brief("lost", { kind: "frame", composition_id: "root", t_us: 0, follow: null }, { placed: false }),
      brief("group", { kind: "frame", composition_id: "g", t_us: 0, follow: null }),
      brief("here", { kind: "frame", composition_id: "root", t_us: 0, follow: null }),
    ];
    expect(laneBriefs(list, "root").map((m) => [m.brief.id, m.n])).toEqual([["here", 3]]);
  });
});

describe("laneTacks", () => {
  it("keeps the agent's open tacks of every kind on the root only", () => {
    const list = [
      tack("q", {}),
      tack("note", { kind: "note" }),
      tack("issue", { kind: "issue" }),
      tack("done", { status: "resolved" }),
      tack("dismissed", { kind: "note", status: "dismissed" }),
      tack("elsewhere", { composition_id: "g" }),
      tack("gone", { composition_id: null, t_us: null }),
    ];
    expect(laneTacks(list, "root").map((t) => t.tack.id).sort()).toEqual(["issue", "note", "q"]);
  });

  it("draws questions last, over the other kinds, keeping creation order within a kind", () => {
    const list = [
      tack("q1", {}),
      tack("n1", { kind: "note" }),
      tack("i1", { kind: "issue" }),
      tack("q2", {}),
      tack("n2", { kind: "note" }),
    ];
    expect(laneTacks(list, "root").map((t) => t.tack.id)).toEqual(["n1", "n2", "i1", "q1", "q2"]);
  });
});

describe("mainTrack", () => {
  const clip = { id: "l" } as TrackSummary["layers"][number];

  it("is the A roll wherever it sits in the stack", () => {
    const a = track("a", { role: "a-roll", transient: false, layers: [clip] });
    expect(mainTrack({ tracks: [track("v", { layers: [clip] }), track("b", { role: "b-roll", layers: [clip] }), a] })?.id).toBe("a");
  });

  it("falls back to the lowest video track holding a clip while the A roll is empty, and to none", () => {
    expect(mainTrack({ tracks: [track("a", { role: "a-roll" }), track("v", { layers: [clip] })] })?.id).toBe("v");
    const tracks = [track("audio", { kind: "Audio", layers: [clip] }), track("empty", {}), track("v1", { layers: [clip] }), track("v2", { layers: [clip] })];
    expect(mainTrack({ tracks })?.id).toBe("v1");
    expect(mainTrack({ tracks: [track("audio", { kind: "Audio", layers: [clip] })] })).toBeNull();
  });
});

describe("strip scale", () => {
  it("is the film, stretched only for a removal footprint past its end", () => {
    expect(laneExtentUs(ROOT.duration_us, [{ tEndUs: ROOT.duration_us + FRAME }])).toBe(ROOT.duration_us);
    expect(laneExtentUs(ROOT.duration_us, [{ tEndUs: ROOT.duration_us / 2, historical: true }])).toBe(ROOT.duration_us);
    expect(laneExtentUs(ROOT.duration_us, [{ tEndUs: 2 * ROOT.duration_us, historical: true }])).toBeGreaterThan(2 * ROOT.duration_us);
  });

  it("maps x to time and time to a fraction inside the strip", () => {
    expect(laneTimeAt(50, 100, 1_000)).toBe(500);
    expect(laneTimeAt(-5, 100, 1_000)).toBe(0);
    expect(laneTimeAt(500, 100, 1_000)).toBe(1_000);
    expect(laneFraction(250, 1_000)).toBe(0.25);
    expect(laneFraction(5_000, 1_000)).toBe(1);
    expect(laneFraction(10, 0)).toBe(0);
  });
});

describe("laneSeekUs", () => {
  it("lands on the frame holding the time, inside the film", () => {
    expect(laneSeekUs(3 * FRAME + FRAME / 2, ROOT)).toBe(3 * FRAME);
    expect(laneSeekUs(-FRAME, ROOT)).toBe(0);
    expect(laneSeekUs(10 * ROOT.duration_us, ROOT)).toBe(ROOT.duration_us - FRAME);
  });
});

describe("laneRange", () => {
  it("covers both ends with whole frames, in either drag direction", () => {
    const r = laneRange(2 * FRAME + 10, 5 * FRAME + 10, ROOT);
    expect(r).toEqual({ t_us: 2 * FRAME, end_t_us: 6 * FRAME });
    expect(laneRange(5 * FRAME + 10, 2 * FRAME + 10, ROOT)).toEqual(r);
    expect(snapFrameFloor(r!.t_us, 25, 1)).toBe(r!.t_us);
  });

  it("is at least one frame and never runs past the film", () => {
    expect(laneRange(4 * FRAME, 4 * FRAME, ROOT)).toEqual({ t_us: 4 * FRAME, end_t_us: 5 * FRAME });
    expect(laneRange(98 * FRAME, 10 * ROOT.duration_us, ROOT)).toEqual({ t_us: 98 * FRAME, end_t_us: ROOT.duration_us });
    expect(laneRange(10 * ROOT.duration_us, 20 * ROOT.duration_us, ROOT)).toEqual({ t_us: ROOT.duration_us - FRAME, end_t_us: ROOT.duration_us });
  });

  it("selects nothing on a film with no frame", () => {
    expect(laneRange(0, FRAME, { ...ROOT, duration_us: 0 })).toBeNull();
  });
});
