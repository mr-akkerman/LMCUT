// @vitest-environment jsdom
// A closed brief that the agent's active session still serves (ADR 0166 §
// Which cards offer the buttons) offers no "Ask the agent to revert", in the
// action row or a refusal's note, until no session serves it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { useAgentActivity } from "../agent/activityStore";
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
  reviewBriefRevertCheck: vi.fn(),
  askToRevert: vi.fn(),
}));
vi.mock("../ipc", async (importOriginal) => {
  const real = await importOriginal<typeof import("../ipc")>();
  return { ...real, reviewBriefScope: mocks.reviewBriefScope, reviewBriefRevertCheck: mocks.reviewBriefRevertCheck };
});
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, useBriefsConsumer: () => {}, askToRevert: mocks.askToRevert };
});
vi.mock("../state/navigation", () => ({ seekToClamped: vi.fn() }));

const VERSION: ReviewVersion = { session: 1, revision: 7, baseline_revision: 3 };

function closed(id: string): BriefView {
  return {
    id, text: `text ${id}`, place: { kind: "frame", composition_id: ROOT_ID, t_us: 0, follow: null }, status: "closed",
    revision: 1, reply: null, reply_to: null, reverts: null, created_at: "x", updated_at: "x",
    placed: true, composition_id: ROOT_ID, t_us: 0, end_t_us: null,
  };
}

/** The active session: serving `briefId`, or none. */
function session(briefId: string | null) {
  const s = briefId === null ? null : {
    id: "s1", connection_id: "c1", client: "Test agent", reason: "work", started_at: "x", ended_at: null,
    end_reason: null, checkpoint_id: "k", brief_id: briefId,
  };
  act(() => useAgentActivity.setState({ snapshot: { session: s, sessions: s ? [s] : [], tacks: [], lock_reason: null } as never }));
}

function serve(scope: BriefReviewScopeKind) {
  mocks.reviewBriefScope.mockImplementation(async (id: string) => ({ brief_id: id, version: VERSION, scope }));
}

const card = () => screen.getByRole("button", { name: /^Brief 1,/ }).closest("li")!;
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
    useAgentActivity.setState({ snapshot: null });
    useProjectStore.getState().apply(null);
  });
});

describe("a closed brief a session still serves", () => {
  it("offers the request in its action row only once no session serves it", async () => {
    serve("none");
    session("a");
    act(() => useBriefs.setState({ briefs: [closed("a")], loaded: true }));
    render(<BriefColumn />);
    await waitFor(() => expect(mocks.reviewBriefScope).toHaveBeenCalledWith("a"));
    expect(asks()).toHaveLength(0);

    session(null);
    expect(asks()).toHaveLength(1);
  });

  it("offers it while a session serves another brief", async () => {
    serve("none");
    session("b");
    act(() => useBriefs.setState({ briefs: [closed("a")], loaded: true }));
    render(<BriefColumn />);
    expect(asks()).toHaveLength(1);
  });

  it("closes an open request editor, sending nothing, when a session takes the brief up", () => {
    serve("none");
    session(null);
    act(() => useBriefs.setState({ briefs: [closed("a")], loaded: true }));
    render(<BriefColumn />);
    fireEvent.click(asks()[0]!);
    expect(screen.getByRole("textbox", { name: "What to ask the agent" })).toBeTruthy();

    session("a");
    expect(screen.queryByRole("textbox", { name: "What to ask the agent" })).toBeNull();
    expect(mocks.askToRevert).not.toHaveBeenCalled();
  });

  it("puts no request in a BriefNotLatest refusal's note until no session serves it", async () => {
    serve("mixed");
    const refused: BriefRevertCheck = { brief_id: "a", version: { ...VERSION, brief_revision: 2 }, allowed: false, reason: "BriefNotLatest", discarded: [] };
    mocks.reviewBriefRevertCheck.mockResolvedValue(refused);
    session("a");
    act(() => useBriefs.setState({ briefs: [closed("a")], loaded: true }));
    render(<BriefColumn />);
    fireEvent.click(await within(card()).findByRole("button", { name: "Revert" }));
    const alert = await within(card()).findByRole("alert");
    expect(asks()).toHaveLength(0);

    session(null);
    await waitFor(() => expect(asks()).toHaveLength(1));
    expect(alert.contains(asks()[0]!)).toBe(true);
  });
});
