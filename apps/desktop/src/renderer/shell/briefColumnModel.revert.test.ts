// Revert requests in the brief column (ADR 0166 § Three ways, path 3): which
// cards offer one, and the links between a request and the brief it reverts.
import { describe, expect, it } from "vitest";

import type { BriefPlace, BriefStatus, BriefView } from "../../shared/brief";
import { columnEntries, sameRefs, revertOffered } from "./briefColumnModel";

const ROOT = "root";
const frame: BriefPlace = { kind: "frame", composition_id: ROOT, t_us: 0, follow: null };

function brief(id: string, over: Partial<BriefView> = {}): BriefView {
  return {
    id, text: id, place: frame, status: "open", revision: 0, reply: null, reply_to: null, reverts: null,
    created_at: "x", updated_at: "x", placed: true, composition_id: ROOT, t_us: 0, end_t_us: null, ...over,
  };
}

describe("revertOffered", () => {
  it("is offered once a brief is out of the agent's hands, never while it waits or is worked", () => {
    const offered = (status: BriefStatus) => revertOffered({ status });
    expect(offered("done")).toBe(true);
    expect(offered("closed")).toBe(true);
    expect(offered("open")).toBe(false);
    expect(offered("taken")).toBe(false);
  });
});

describe("revert links", () => {
  it("links a request to the brief it reverts and the brief to every request, by number", () => {
    const entries = columnEntries(
      [brief("a", { status: "done" }), brief("b"), brief("r1", { reverts: "a" }), brief("r2", { reverts: "a" })],
      [],
    );
    const byId = new Map(entries.flatMap((e) => (e.kind === "brief" ? [[e.brief.id, e]] : [])));
    expect(byId.get("a")).toMatchObject({ reverts: null, revertedBy: [{ id: "r1", n: 3 }, { id: "r2", n: 4 }] });
    expect(byId.get("b")).toMatchObject({ reverts: null, revertedBy: [] });
    expect(byId.get("r1")).toMatchObject({ reverts: { id: "a", n: 1 }, revertedBy: [] });
  });

  it("marks a request whose brief the list no longer holds as gone", () => {
    const [entry] = columnEntries([brief("r", { reverts: "deleted" })], []);
    expect(entry).toMatchObject({ kind: "brief", reverts: "gone" });
  });

  it("compares link lists by the briefs and numbers they name", () => {
    expect(sameRefs([{ id: "a", n: 1 }], [{ id: "a", n: 1 }])).toBe(true);
    expect(sameRefs([{ id: "a", n: 1 }], [{ id: "a", n: 2 }])).toBe(false);
    expect(sameRefs([], [{ id: "a", n: 1 }])).toBe(false);
  });
});
