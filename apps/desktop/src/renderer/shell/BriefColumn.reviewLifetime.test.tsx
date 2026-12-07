// @vitest-environment jsdom
// The review buttons' lifetime: a confirmation goes with the buttons it was
// opened from, and a refusal stays said after the re-read the action itself
// starts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import i18n from "../i18n";
import { useAgentActivity } from "../agent/activityStore";
import { refreshBriefReview } from "../state/briefReviewStore";
import { selectBrief } from "../state/briefSelectionStore";
import { useBriefs } from "../state/briefsStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type { BriefPlace, BriefView } from "../../shared/brief";
import type { BriefReviewScopeKind, ReviewVersion } from "../../shared/review";
import { BriefColumn } from "./BriefColumn";

const mocks = vi.hoisted(() => ({
  reviewBriefScope: vi.fn(),
  reviewApproveAll: vi.fn(),
  reviewRevertAll: vi.fn(),
  reviewBriefRevertCheck: vi.fn(),
  reviewBriefRevert: vi.fn(),
  askToRevert: vi.fn(),
}));
vi.mock("../ipc", async (importOriginal) => {
  const real = await importOriginal<typeof import("../ipc")>();
  return {
    ...real,
    reviewBriefScope: mocks.reviewBriefScope,
    reviewApproveAll: mocks.reviewApproveAll,
    reviewRevertAll: mocks.reviewRevertAll,
    reviewBriefRevertCheck: mocks.reviewBriefRevertCheck,
    reviewBriefRevert: mocks.reviewBriefRevert,
  };
});
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, useBriefsConsumer: () => {}, askToRevert: mocks.askToRevert };
});
vi.mock("../state/navigation", () => ({ seekToClamped: vi.fn() }));

const FRAME = 40_000;
const VERSION: ReviewVersion = { session: 1, revision: 7, baseline_revision: 3 };

function brief(id: string, over: Partial<BriefView> = {}): BriefView {
  const place: BriefPlace = { kind: "frame", composition_id: ROOT_ID, t_us: 0, follow: null };
  return {
    id, text: `text ${id}`, place, status: "done", revision: 1, reply: null, reply_to: null, reverts: null,
    created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
    placed: true, composition_id: ROOT_ID, t_us: 0, end_t_us: null,
    ...over,
  };
}

/** Main answers each brief's scope from `scopes`. */
function serveScopes(scopes: Record<string, BriefReviewScopeKind>) {
  mocks.reviewBriefScope.mockImplementation(async (id: string) => ({ brief_id: id, version: VERSION, scope: scopes[id] ?? "none" }));
}

const card = (n: number) => screen.getByRole("button", { name: new RegExp(`^Brief ${n},`) }).closest("li")!;
const button = (n: number, name: string | RegExp) => within(card(n)).findByRole("button", { name });

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  for (const m of Object.values(mocks)) m.mockReset();
  act(() => useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 100 * FRAME, fps_num: 25, fps_den: 1 } })));
});

afterEach(async () => {
  cleanup();
  act(() => {
    selectBrief(null);
    useBriefs.setState({ briefs: [], loaded: false });
    useAgentActivity.setState({ snapshot: null });
    useProjectStore.getState().apply(null);
  });
  await i18n.changeLanguage("en-US");
});

function show(briefs: BriefView[]) {
  act(() => useBriefs.setState({ briefs, loaded: true }));
  render(<BriefColumn />);
}

describe("the review buttons over time", () => {
  it("drops an open confirmation when the buttons go, and does not bring it back with them", async () => {
    const scopes: Record<string, BriefReviewScopeKind> = { a: "own" };
    serveScopes(scopes);
    show([brief("a")]);
    fireEvent.click(await button(1, "Revert"));
    await screen.findByRole("dialog", { name: "Revert brief 1?" });
    scopes.a = "none";
    await act(async () => { await refreshBriefReview(); });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    scopes.a = "own";
    await act(async () => { await refreshBriefReview(); });
    await button(1, "Revert");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.reviewRevertAll).not.toHaveBeenCalled();
  });

  it("keeps saying nothing was approved after the re-read that finds the changes mixed", async () => {
    const scopes: Record<string, BriefReviewScopeKind> = { a: "own" };
    serveScopes(scopes);
    mocks.reviewApproveAll.mockImplementation(async () => {
      scopes.a = "mixed";
      return { applied: false, view: {} };
    });
    show([brief("a")]);
    fireEvent.click(await button(1, "Approve"));
    await button(1, "Approve all");
    expect(within(card(1)).getByRole("alert").textContent).toMatch(/Nothing was approved/);
  });
});
