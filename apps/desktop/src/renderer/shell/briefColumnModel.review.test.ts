// The card's review buttons (ADR 0166 § Three ways, paths 1 and 2; § Which
// cards offer the buttons; § The boundary): which statuses offer them, what
// the buttons are for a scope, the refusal texts, and when a refusal offers
// asking the agent.
import { describe, expect, it } from "vitest";

import i18n from "../i18n";
import { BRIEF_REVERT_REFUSALS } from "../../shared/review";
import { cardReviewButtons, reviewButtons, reviewOffered, revertAskOffered, revertRefusalKey } from "./briefColumnModel";

describe("review buttons", () => {
  it("are offered on a done brief, one the agent is at work on, and one the user closed", () => {
    const offered = (["open", "taken", "done", "closed"] as const).filter((status) => reviewOffered({ status }));
    expect(offered).toEqual(["taken", "done", "closed"]);
  });

  it("stay on a closed brief while its own or mixed changes await review, and go with none", () => {
    const closed = { status: "closed" } as const;
    expect(cardReviewButtons(closed, "own")).toEqual(reviewButtons("own"));
    expect(cardReviewButtons(closed, "mixed")).toEqual(reviewButtons("mixed"));
    expect(cardReviewButtons(closed, "none")).toBeNull();
    expect(cardReviewButtons({ status: "open" }, "own")).toBeNull();
  });

  it("are Approve and Revert all when only the brief's changes await review", () => {
    expect(reviewButtons("own")).toEqual({ approveKey: "shell.briefs.approve", revert: "all" });
  });

  it("approve everything, saying so, and revert through history when changes are mixed", () => {
    expect(reviewButtons("mixed")).toEqual({ approveKey: "shell.briefs.approve_all", revert: "history" });
  });

  it("are none when no change awaiting review is the brief's", () => {
    expect(reviewButtons("none")).toBeNull();
  });

  it("word the mixed approve as Approve all in both locales", () => {
    expect(i18n.getFixedT("en-US")("shell.briefs.approve_all")).toBe("Approve all");
    expect(i18n.getFixedT("ru-RU")("shell.briefs.approve_all")).toBe("Принять всё");
    expect(i18n.getFixedT("ru-RU")("shell.briefs.approve")).toBe("Принять");
    expect(i18n.getFixedT("ru-RU")("shell.briefs.revert")).toBe("Откатить");
  });
});

describe("a refused revert", () => {
  it("has its own text for every refusal, in en-US and ru-RU", () => {
    for (const lng of ["en-US", "ru-RU"]) {
      const t = i18n.getFixedT(lng);
      const texts = BRIEF_REVERT_REFUSALS.map((r) => t(revertRefusalKey(r)));
      for (const [i, text] of texts.entries()) expect(text, `${lng} ${BRIEF_REVERT_REFUSALS[i]}`).not.toBe(revertRefusalKey(BRIEF_REVERT_REFUSALS[i]!));
      expect(new Set(texts).size).toBe(texts.length);
    }
  });

  it("says revert, never undo, in English", () => {
    const t = i18n.getFixedT("en-US");
    for (const r of BRIEF_REVERT_REFUSALS) expect(t(revertRefusalKey(r))).not.toMatch(/\bundo\b/i);
    expect(t("shell.briefs.revert_ask")).toBe("Ask the agent to revert");
  });

  it("offers asking the agent only where history cannot reach the work and the agent is done", () => {
    const asks = BRIEF_REVERT_REFUSALS.filter((r) => revertAskOffered(r, { status: "done" }));
    expect(asks).toEqual(["BriefNotLatest", "BriefHistoryGone"]);
    expect(BRIEF_REVERT_REFUSALS.some((r) => revertAskOffered(r, { status: "taken" }))).toBe(false);
  });
});
