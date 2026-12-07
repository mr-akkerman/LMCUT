// A brief inside a Group played at another speed is marked on the root frames
// that show its Group frame, as the Compositor reads the instance's clock:
// every root frame of a slowed instance holding that frame, none past it.
import { describe, expect, it } from "vitest";

import type { BriefPlace, BriefView } from "../../shared/brief";
import type { LayerSummary, TrackSummary } from "../ipc";
import { groupInstances } from "../render/groupInstances";
import { localClockUs } from "../render/timeProjection";
import { ROOT_ID, compositionFixture, groupLayerFixture, summaryFixture } from "../testing/summaryFixture";
import { marksAt } from "./briefFrameMarks";

const S = 1_000_000;
const FRAME = 40_000;
const track = (id: string, layers: LayerSummary[]): TrackSummary =>
  ({ id, kind: "Video", label: null, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers });
const slowed = (layer: LayerSummary): LayerSummary =>
  ({ ...layer, params: { ...layer.params, time_map: { kind: "Affine", rate: { num: 1, den: 2 } } } as LayerSummary["params"] });

const summary = summaryFixture({
  root: {
    fps_num: 25, fps_den: 1, duration_us: 10 * S,
    tracks: [track("v1", [slowed(groupLayerFixture({ id: "slow", compositionId: "grp", tStartUs: 0, tEndUs: 4 * S, srcOutUs: 2 * S }))])],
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

describe("marksAt inside a Group played at another speed", () => {
  it("pins a point on every root frame that shows its Group frame, and on no other", () => {
    const groupFrame = 10 * FRAME;
    const pin = brief("pin", { kind: "point", composition_id: "grp", t_us: groupFrame, x: 0.5, y: 0.5, follow: null });
    const [inst] = groupInstances(summary, ROOT_ID, "grp");
    const frames = Array.from({ length: 50 }, (_, k) => k * FRAME);
    const shows = frames.filter((r) => localClockUs(inst!.frame, r) === groupFrame);
    // Half speed holds each Group frame on more than one root frame.
    expect(shows.length).toBeGreaterThan(1);
    expect(frames.filter((r) => marksAt([pin], ROOT, r, summary).points.length > 0)).toEqual(shows);
  });

  it("lists a frame brief on every root frame that shows its Group frame", () => {
    const groupFrame = 7 * FRAME;
    const fr = brief("fr", { kind: "frame", composition_id: "grp", t_us: groupFrame, follow: null });
    const [inst] = groupInstances(summary, ROOT_ID, "grp");
    const frames = Array.from({ length: 50 }, (_, k) => k * FRAME);
    const shows = frames.filter((r) => localClockUs(inst!.frame, r) === groupFrame);
    expect(frames.filter((r) => marksAt([fr], ROOT, r, summary).covering.length > 0)).toEqual(shows);
  });
});
