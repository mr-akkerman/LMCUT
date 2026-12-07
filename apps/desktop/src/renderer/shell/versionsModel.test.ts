import { describe, expect, it } from "vitest";

import type { HistoryCheckpointSummary } from "../ipc";
import { versionAuthor, versionsCue, versionsNewestFirst } from "./versionsModel";

const cp = (id: string, created_at: string, actor: HistoryCheckpointSummary["actor"] = { kind: "User" }): HistoryCheckpointSummary =>
  ({ id, label: `label ${id}`, actor, created_at });

describe("versionsNewestFirst", () => {
  it("puts the newest checkpoint first", () => {
    const list = [cp("a", "2026-01-01T10:00:00Z"), cp("b", "2026-01-01T12:00:00Z"), cp("c", "2026-01-01T11:00:00Z")];
    expect(versionsNewestFirst(list).map((c) => c.id)).toEqual(["b", "c", "a"]);
  });

  it("keeps the later of two made in one timestamp on top", () => {
    const list = [cp("a", "2026-01-01T10:00:00Z"), cp("b", "2026-01-01T10:00:00Z")];
    expect(versionsNewestFirst(list).map((c) => c.id)).toEqual(["b", "a"]);
  });

  it("does not reorder its input", () => {
    const list = [cp("a", "2026-01-01T10:00:00Z"), cp("b", "2026-01-01T12:00:00Z")];
    versionsNewestFirst(list);
    expect(list.map((c) => c.id)).toEqual(["a", "b"]);
  });
});

describe("versionAuthor", () => {
  it("names the agent client for an agent's checkpoint and the user otherwise", () => {
    expect(versionAuthor(cp("a", "x", { kind: "Agent", client: "Test agent" }))).toEqual({ kind: "agent", client: "Test agent" });
    expect(versionAuthor(cp("b", "x"))).toEqual({ kind: "user" });
  });
});

describe("versionsCue", () => {
  it("changes with the set of checkpoints and with the lock, and only then", () => {
    const base = versionsCue([{ id: "a" }], null);
    expect(versionsCue([{ id: "a" }], null)).toBe(base);
    expect(versionsCue([{ id: "a" }, { id: "b" }], null)).not.toBe(base);
    expect(versionsCue([], null)).not.toBe(base);
    expect(versionsCue([{ id: "a" }], "rough cut")).not.toBe(base);
    expect(versionsCue(undefined, undefined)).toBe(versionsCue(undefined, null));
  });
});
