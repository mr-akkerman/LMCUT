// A closed brief whose session is still at work (ADR 0166 § Which cards offer
// the buttons): no "Ask the agent to revert" until no session serves it.
import { describe, expect, it } from "vitest";

import { BRIEF_REVERT_REFUSALS } from "../../shared/review";
import type { BriefStatus } from "../../shared/brief";
import { revertAskOffered, revertOffered, sessionServes } from "./briefColumnModel";

describe("sessionServes", () => {
  it("is the active session that names the brief", () => {
    expect(sessionServes({ brief_id: "a", ended_at: null }, "a")).toBe(true);
    expect(sessionServes({ brief_id: "b", ended_at: null }, "a")).toBe(false);
    expect(sessionServes({ brief_id: null, ended_at: null }, "a")).toBe(false);
    expect(sessionServes({ brief_id: "a", ended_at: "x" }, "a")).toBe(false);
    expect(sessionServes(null, "a")).toBe(false);
    expect(sessionServes(undefined, "a")).toBe(false);
  });
});

describe("a closed brief a session still serves", () => {
  it("offers no revert request while served, and one once not", () => {
    expect(revertOffered({ status: "closed" }, true)).toBe(false);
    expect(revertOffered({ status: "closed" }, false)).toBe(true);
  });

  it("offers asking from no refusal while served", () => {
    expect(BRIEF_REVERT_REFUSALS.some((r) => revertAskOffered(r, { status: "closed" }, true))).toBe(false);
    expect(BRIEF_REVERT_REFUSALS.filter((r) => revertAskOffered(r, { status: "closed" }, false)))
      .toEqual(["BriefNotLatest", "BriefHistoryGone"]);
  });

  it("leaves the other statuses as they are", () => {
    const both = (status: BriefStatus) => [revertOffered({ status }, true), revertOffered({ status }, false)];
    expect(both("done")).toEqual([true, true]);
    expect(both("open")).toEqual([false, false]);
    expect(both("taken")).toEqual([false, false]);
  });
});
