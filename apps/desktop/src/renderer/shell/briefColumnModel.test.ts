// What Screening's brief column lists and offers: open agent questions first,
// then briefs in creation order numbered as the pins and lane marks number
// them; a closed brief reads as closed, never accepted; the user is offered
// only reopen and close; a lost place says so; a selection seeks only to a
// place on the root.
import { describe, expect, it } from "vitest";

import type { TackView } from "../../shared/agent-activity";
import type { BriefPlace, BriefView } from "../../shared/brief";
import { marksAt } from "../preview/briefFrameMarks";
import { formatTimecode } from "../frames";
import { columnEntries, placeLine, questionPlaceLine, seekTargetUs, statusKey, userStatusActions } from "./briefColumnModel";
import { laneBriefs } from "./screeningLaneModel";

const ROOT = "root";
const GRID = { fps_num: 25, fps_den: 1 };
const tc = (us: number) => formatTimecode(us, 25, 1);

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

function tack(id: string, over: Partial<TackView> = {}): TackView {
  return {
    id, session_id: null, connection_id: "c", client: "agent", activity_id: "a", kind: "question",
    label: `tack ${id}`, body: "", status: "open", range: { composition_id: ROOT, t_us: 0, end_t_us: null },
    created_at: "2026-01-01T00:00:00Z", composition_id: ROOT, t_us: 0, end_t_us: null, outdated: false, follows: null,
    ...over,
  };
}

const frame = (t_us: number): BriefPlace => ({ kind: "frame", composition_id: ROOT, t_us, follow: null });

describe("columnEntries", () => {
  it("puts the open questions first, then every brief in creation order", () => {
    const briefs = [brief("a", frame(0), { status: "done" }), brief("b", frame(40_000), { status: "closed" }), brief("c", frame(80_000))];
    const tacks = [
      tack("q1"),
      tack("note", { kind: "note" }),
      tack("resolved", { status: "resolved" }),
      tack("q2", { composition_id: null, t_us: null }),
    ];
    const entries = columnEntries(briefs, tacks);
    expect(entries.map((e) => (e.kind === "question" ? `?${e.tack.id}` : `${e.n}:${e.brief.id}`))).toEqual([
      "?q1", "?q2", "1:a", "2:b", "3:c",
    ]);
  });

  it("numbers a brief as the lane strip and the player's pins do", () => {
    const briefs = [brief("a", frame(0)), brief("lost", frame(0), { placed: false }), brief("c", frame(0))];
    const column = new Map(columnEntries(briefs, []).flatMap((e) => (e.kind === "brief" ? [[e.brief.id, e.n]] : [])));
    for (const m of laneBriefs(briefs, ROOT)) expect(column.get(m.brief.id)).toBe(m.n);
    for (const m of marksAt(briefs, { id: ROOT, ...GRID }, 0).covering) expect(column.get(m.brief.id)).toBe(m.n);
    expect(column.get("c")).toBe(3);
  });

  it("lists the briefs answering a question by number, skipping one no longer held", () => {
    const briefs = [brief("a", frame(0)), brief("answer", frame(0), { reply_to: "q" })];
    const [q] = columnEntries(briefs, [tack("q", { answered_by: ["gone", "answer"] })]);
    expect(q).toMatchObject({ kind: "question", answers: [{ id: "answer", n: 2 }] });
  });
});

describe("status words and actions", () => {
  it("maps each status to its own word, closed never to accepted", () => {
    expect(["open", "taken", "done", "closed"].map((s) => statusKey(s as BriefView["status"]))).toEqual([
      "shell.briefs.status.open",
      "shell.briefs.status.taken",
      "shell.briefs.status.done",
      "shell.briefs.status.closed",
    ]);
    expect(statusKey("question")).toBe("shell.briefs.status.question");
  });

  it("offers close on any brief not closed and reopen on a done or closed one", () => {
    expect(userStatusActions("open")).toEqual({ close: true, reopen: false });
    expect(userStatusActions("taken")).toEqual({ close: true, reopen: false });
    expect(userStatusActions("done")).toEqual({ close: true, reopen: true });
    expect(userStatusActions("closed")).toEqual({ close: false, reopen: true });
  });
});

describe("place lines", () => {
  it("names the kind and where the place stands now", () => {
    expect(placeLine(brief("f", frame(40_000)), GRID)).toEqual({ key: "shell.briefs.place_frame", values: { at: tc(40_000) } });
    const point = brief("p", { kind: "point", composition_id: ROOT, t_us: 80_000, x: 0.5, y: 0.5, follow: null });
    expect(placeLine(point, GRID)).toEqual({ key: "shell.briefs.place_point", values: { at: tc(80_000) } });
    const range = brief("r", { kind: "range", composition_id: ROOT, t_us: 0, end_t_us: 400_000, follow: null });
    expect(placeLine(range, GRID)).toEqual({ key: "shell.briefs.place_range", values: { start: tc(0), end: tc(400_000) } });
    const clip = brief("c", { kind: "clip", composition_id: ROOT, layer_id: "l" }, { t_us: 40_000, end_t_us: 120_000 });
    expect(placeLine(clip, GRID)).toEqual({ key: "shell.briefs.place_clip", values: { start: tc(40_000), end: tc(120_000) } });
  });

  it("says a lost place is lost rather than showing its hint", () => {
    expect(placeLine(brief("l", frame(40_000), { placed: false }), GRID).key).toBe("shell.briefs.place_lost");
    expect(placeLine(brief("g", frame(40_000)), undefined).key).toBe("shell.briefs.place_lost");
    expect(questionPlaceLine(tack("q", { composition_id: null, t_us: null }), undefined).key).toBe("shell.briefs.place_lost");
    expect(questionPlaceLine(tack("q", { t_us: 0, end_t_us: 400_000 }), GRID).key).toBe("shell.briefs.place_range");
  });
});

describe("seekTargetUs", () => {
  it("seeks only to a place standing on the root", () => {
    expect(seekTargetUs(brief("a", frame(40_000)), ROOT)).toBe(40_000);
    expect(seekTargetUs(brief("l", frame(40_000), { placed: false }), ROOT)).toBeNull();
    expect(seekTargetUs(brief("g", { ...frame(40_000), composition_id: "group" }), ROOT)).toBeNull();
    expect(seekTargetUs(tack("q", { t_us: 80_000 }), ROOT)).toBe(80_000);
  });
});
