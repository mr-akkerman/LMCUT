// A brief inside a Group is marked on the root's frame while an instance of
// the Group shows its place: a pin per instance for a point, the badge once
// for a frame or range, nothing outside the instances.
import { describe, expect, it } from "vitest";

import type { BriefPlace, BriefView } from "../../shared/brief";
import type { LayerSummary, TrackSummary } from "../ipc";
import { ROOT_ID, compositionFixture, groupLayerFixture, summaryFixture } from "../testing/summaryFixture";
import { markId, marksAt, marksKey } from "./briefFrameMarks";

const S = 1_000_000;
const track = (id: string, layers: LayerSummary[]): TrackSummary =>
  ({ id, kind: "Video", label: null, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers });

// Two instances of `grp` playing at once (picture in picture), from 2 s; a
// third from 6 s that starts 1 s into `grp`.
const summary = summaryFixture({
  root: {
    fps_num: 25, fps_den: 1, duration_us: 20 * S,
    tracks: [
      track("v1", [
        groupLayerFixture({ id: "left", compositionId: "grp", tStartUs: 2 * S, tEndUs: 4 * S }),
        groupLayerFixture({ id: "late", compositionId: "grp", tStartUs: 6 * S, tEndUs: 7 * S, srcInUs: S, srcOutUs: 2 * S }),
      ]),
      track("v2", [groupLayerFixture({ id: "right", compositionId: "grp", tStartUs: 2 * S, tEndUs: 4 * S })]),
    ],
  },
  groups: [compositionFixture({ id: "grp", fps_num: 25, fps_den: 1, duration_us: 2 * S })],
});
const ROOT = { id: ROOT_ID, fps_num: 25, fps_den: 1 };

function brief(id: string, place: BriefPlace): BriefView {
  const t = "t_us" in place ? place.t_us : null;
  const end = place.kind === "range" ? place.end_t_us : null;
  return {
    id, text: id, place, status: "open", revision: 1, reply: null, reply_to: null, reverts: null, created_at: "", updated_at: "",
    placed: true, composition_id: place.composition_id, t_us: t, end_t_us: end,
  };
}

const pin = brief("pin", { kind: "point", composition_id: "grp", t_us: 0.4 * S, x: 0.5, y: 0.5, follow: null });
const range = brief("range", { kind: "range", composition_id: "grp", t_us: 0, end_t_us: 2 * S, follow: null });

describe("marksAt inside a Group", () => {
  it("pins a point once per instance showing it, each named by its instance", () => {
    const m = marksAt([pin], ROOT, 2.4 * S, summary);
    expect(m.points.map(markId)).toEqual(["pin@left", "pin@right"]);
    expect(m.points.map((p) => p.n)).toEqual([1, 1]);
  });

  it("lists a covering range once in the badge, however many instances show it", () => {
    expect(marksAt([pin, range], ROOT, 3 * S, summary).covering.map((c) => c.brief.id)).toEqual(["range"]);
  });

  it("marks nothing where no instance shows the place", () => {
    // Before the instances, between them, and in the late instance, which
    // starts past the point.
    for (const t of [S, 5 * S, 6.2 * S]) expect(marksAt([pin], ROOT, t, summary).points).toEqual([]);
    expect(marksAt([range], ROOT, 5 * S, summary).covering).toEqual([]);
  });

  it("changes its key with the instances it marks", () => {
    expect(marksKey(marksAt([pin], ROOT, 2.4 * S, summary))).toBe("pin@left,pin@right|");
    expect(marksKey(marksAt([pin], ROOT, 2.4 * S))).toBe("|");
  });
});
