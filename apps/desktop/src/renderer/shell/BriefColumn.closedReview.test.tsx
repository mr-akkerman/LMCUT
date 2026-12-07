// @vitest-environment jsdom
// Approve and Revert on a closed brief (ADR 0166 § Which cards offer the
// buttons): closing withdraws the brief but settles nothing about the agent's
// edits, so the card keeps its review buttons while they await review, and
// offers one "Ask the agent to revert" at a time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import i18n from "../i18n";
import { selectBrief } from "../state/briefSelectionStore";
import { useBriefs } from "../state/briefsStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type { BriefView } from "../../shared/brief";
import type { BriefReviewScopeKind, BriefRevertCheck, ReviewVersion } from "../../shared/review";
import { BriefColumn } from "./BriefColumn";

const mocks = vi.hoisted(() => ({
  reviewBriefScope: vi.fn(),
  reviewApproveAll: vi.fn(),
  reviewRevertAll: vi.fn(),
  reviewBriefRevertCheck: vi.fn(),
  reviewBriefRevert: vi.fn(),
}));
vi.mock("../ipc", async (importOriginal) => {
  const real = await importOriginal<typeof import("../ipc")>();
  return { ...real, ...mocks };
});
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, useBriefsConsumer: () => {} };
});
vi.mock("../state/navigation", () => ({ seekToClamped: vi.fn() }));

const VERSION: ReviewVersion = { session: 1, revision: 7, baseline_revision: 3 };
const REPLY = { text: "Done.", by: { session_id: "s", connection_id: "c", client: "Test agent" }, at: "x", stale: false };

function closed(id: string): BriefView {
  return {
    id, text: `text ${id}`, place: { kind: "frame", composition_id: ROOT_ID, t_us: 0, follow: null }, status: "closed",
    revision: 1, reply: REPLY, reply_to: null, reverts: null, created_at: "x", updated_at: "x",
    placed: true, composition_id: ROOT_ID, t_us: 0, end_t_us: null,
  };
}

function serve(scope: BriefReviewScopeKind) {
  mocks.reviewBriefScope.mockImplementation(async (id: string) => ({ brief_id: id, version: VERSION, scope }));
}

function show(briefs: BriefView[]) {
  act(() => useBriefs.setState({ briefs, loaded: true }));
  render(<BriefColumn />);
}

const card = () => screen.getByRole("button", { name: /^Brief 1,/ }).closest("li")!;
const reviewButtons = () => within(card()).queryAllByRole("button", { name: /^(Approve|Approve all|Revert)$/ });
const asks = () => within(card()).queryAllByRole("button", { name: "Ask the agent to revert" });

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  for (const m of Object.values(mocks)) m.mockReset();
  act(() => useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 4_000_000, fps_num: 25, fps_den: 1 } })));
});

afterEach(() => {
  cleanup();
  act(() => {
    selectBrief(null);
    useBriefs.setState({ briefs: [], loaded: false });
    useProjectStore.getState().apply(null);
  });
});

describe("a closed brief", () => {
  it("keeps Approve and Revert while its own changes await review, and reverts all", async () => {
    serve("own");
    mocks.reviewRevertAll.mockResolvedValue({ applied: true, view: {} });
    show([closed("a")]);
    const revert = await within(card()).findByRole("button", { name: "Revert" });
    expect(within(card()).getByRole("button", { name: "Approve" })).not.toBeNull();
    fireEvent.click(revert);
    const dialog = await screen.findByRole("dialog", { name: "Revert brief 1?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Revert" }));
    await waitFor(() => expect(mocks.reviewRevertAll).toHaveBeenCalledWith({ version: VERSION }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(asks()).toHaveLength(1);
  });

  it("approves all from the card", async () => {
    serve("own");
    mocks.reviewApproveAll.mockResolvedValue({ applied: true, view: {} });
    show([closed("a")]);
    fireEvent.click(await within(card()).findByRole("button", { name: "Approve" }));
    await waitFor(() => expect(mocks.reviewApproveAll).toHaveBeenCalledWith({ version: VERSION }));
  });

  it("shows no review buttons when none of the changes awaiting review is its", async () => {
    serve("none");
    show([closed("a")]);
    await waitFor(() => expect(mocks.reviewBriefScope).toHaveBeenCalledWith("a"));
    expect(reviewButtons()).toHaveLength(0);
    expect(asks()).toHaveLength(1);
  });

  it("offers one Ask the agent to revert, the refusal's, when history cannot reach its work", async () => {
    serve("mixed");
    const refused: BriefRevertCheck = { brief_id: "a", version: { ...VERSION, brief_revision: 2 }, allowed: false, reason: "BriefNotLatest", discarded: [] };
    mocks.reviewBriefRevertCheck.mockResolvedValue(refused);
    show([closed("a")]);
    expect(await within(card()).findByRole("button", { name: "Approve all" })).not.toBeNull();
    expect(asks()).toHaveLength(1);
    fireEvent.click(within(card()).getByRole("button", { name: "Revert" }));
    const alert = await within(card()).findByRole("alert");
    await waitFor(() => expect(asks()).toHaveLength(1));
    expect(alert.contains(asks()[0]!)).toBe(true);
  });
});
