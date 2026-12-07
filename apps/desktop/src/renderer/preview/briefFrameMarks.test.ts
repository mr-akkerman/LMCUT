// Which briefs Screening marks on the frame on screen: point pins on their
// frame only, frame and range briefs in the badge while they cover it, lost
// places and other compositions never.
import { describe, expect, it } from "vitest";

import type { BriefPlace, BriefView } from "../../shared/brief";
import { marksAt, onFrameAt, truncateBriefText } from "./briefFrameMarks";

const ROOT = { id: "root", fps_num: 25, fps_den: 1 };
const FRAME = 40_000;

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
const point = (id: string, t: number, over: Partial<BriefView> = {}) =>
  brief(id, { kind: "point", composition_id: "root", t_us: t, x: 0.25, y: 0.5, follow: null }, over);

describe("marksAt", () => {
  it("pins a point brief on its own frame only", () => {
    const list = [point("a", 10 * FRAME), point("b", 11 * FRAME)];
    expect(marksAt(list, ROOT, 10 * FRAME).points.map((m) => m.brief.id)).toEqual(["a"]);
    // Mid-frame, during playback: still frame 10.
    expect(marksAt(list, ROOT, 10 * FRAME + FRAME / 2).points.map((m) => m.brief.id)).toEqual(["a"]);
    expect(marksAt(list, ROOT, 11 * FRAME).points.map((m) => m.brief.id)).toEqual(["b"]);
    expect(marksAt(list, ROOT, 12 * FRAME).points).toEqual([]);
  });

  it("numbers a mark by its place in the list", () => {
    const list = [point("a", 0), point("b", 5 * FRAME), point("c", 5 * FRAME)];
    expect(marksAt(list, ROOT, 5 * FRAME).points.map((m) => m.n)).toEqual([2, 3]);
  });

  it("never marks a lost place or another composition's brief", () => {
    const list = [
      point("lost", 3 * FRAME, { placed: false }),
      brief("group", { kind: "point", composition_id: "g1", t_us: 3 * FRAME, x: 0.5, y: 0.5, follow: null }, { composition_id: "g1" }),
      brief("lost-range", { kind: "range", composition_id: "root", t_us: 0, end_t_us: 10 * FRAME, follow: null }, { placed: false }),
    ];
    expect(marksAt(list, ROOT, 3 * FRAME)).toEqual({ points: [], covering: [] });
  });

  it("lists frame and range briefs covering the frame in the badge", () => {
    const list = [
      brief("range", { kind: "range", composition_id: "root", t_us: 2 * FRAME, end_t_us: 6 * FRAME, follow: null }),
      brief("frame", { kind: "frame", composition_id: "root", t_us: 4 * FRAME, follow: null }),
      brief("clip", { kind: "clip", composition_id: "root", layer_id: "l1" }, { t_us: 0, end_t_us: 10 * FRAME }),
    ];
    expect(marksAt(list, ROOT, 4 * FRAME).covering.map((m) => m.brief.id)).toEqual(["range", "frame"]);
    expect(marksAt(list, ROOT, 5 * FRAME).covering.map((m) => m.brief.id)).toEqual(["range"]);
    // The range's end is exclusive.
    expect(marksAt(list, ROOT, 6 * FRAME).covering).toEqual([]);
    expect(marksAt(list, ROOT, 1 * FRAME).covering).toEqual([]);
  });

  it("takes a time within half a frame of the frame's start as on it", () => {
    expect(onFrameAt(10 * FRAME + FRAME / 4, ROOT, 10 * FRAME)).toBe(true);
    expect(onFrameAt(10 * FRAME - FRAME / 4, ROOT, 10 * FRAME)).toBe(true);
    expect(onFrameAt(10 * FRAME + FRAME / 2, ROOT, 10 * FRAME)).toBe(false);
  });
});

describe("truncateBriefText", () => {
  it("keeps one line and cuts a long text", () => {
    expect(truncateBriefText("a\n  b")).toBe("a b");
    const cut = truncateBriefText("x".repeat(100), 10);
    expect(cut).toHaveLength(10);
    expect(cut.endsWith("…")).toBe(true);
  });
});
