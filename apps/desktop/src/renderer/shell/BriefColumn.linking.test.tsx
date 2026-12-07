// @vitest-environment jsdom
// The brief column's side of the lane linking (ADR 0169): a card under the
// pointer or the keyboard focus names its brief as hovered, a mark's hover
// lights the card, and the column going takes its hover back; a question
// card is its tack's, linked through the review focus — its press focuses
// the tack and seeks, a lane selection lights it and brings it into view.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import i18n from "../i18n";
import { useAgentActivity } from "../agent/activityStore";
import { selectTack, setReviewHover, useReviewFocus } from "../agent/reviewFocus";
import { hoverBrief, useBriefSelection } from "../state/briefSelectionStore";
import { useBriefs } from "../state/briefsStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type { AgentActivitySnapshot, TackView } from "../../shared/agent-activity";
import type { BriefView } from "../../shared/brief";
import { shellDocumentDefaults } from "../../shared/shell";
import { BriefColumn } from "./BriefColumn";
import { useShell } from "./shellStore";

const mocks = vi.hoisted(() => ({ seekToClamped: vi.fn() }));
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, useBriefsConsumer: () => {} };
});
vi.mock("../state/briefReviewStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefReviewStore")>();
  return { ...real, useBriefReviewConsumer: () => {} };
});
vi.mock("../state/navigation", () => ({ seekToClamped: mocks.seekToClamped }));

const FRAME = 40_000;

function brief(id: string, tUs: number): BriefView {
  return {
    id, text: `text ${id}`, place: { kind: "frame", composition_id: ROOT_ID, t_us: tUs, follow: null }, status: "open", revision: 1,
    reply: null, reply_to: null, reverts: null, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
    placed: true, composition_id: ROOT_ID, t_us: tUs, end_t_us: null,
  };
}

function question(id: string): TackView {
  return {
    id, session_id: null, connection_id: "c", client: "Test agent", activity_id: "a", kind: "question",
    label: "Keep the breath?", body: "", status: "open", range: { composition_id: ROOT_ID, t_us: 2 * FRAME, end_t_us: null },
    created_at: "2026-01-01T00:00:00Z", composition_id: ROOT_ID, t_us: 2 * FRAME, end_t_us: null, outdated: false, follows: null,
    answered_by: [],
  };
}

const snapshot = (tacks: TackView[]): AgentActivitySnapshot =>
  ({ workspace_id: "project", revision: 1, session: null, sessions: [], activities: [], evicted: 0, lock_reason: null, checkpoints: [], tacks });

const card = () => screen.getByRole("button", { name: /^Brief 1,/ }).closest("li")!;
const questionCard = () => screen.getByTestId("question-card");

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  mocks.seekToClamped.mockReset();
  act(() => {
    useShell.setState({ doc: { ...shellDocumentDefaults(), mode: "screening" }, screeningTab: "briefs" });
    useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 100 * FRAME, fps_num: 25, fps_den: 1 } }));
    useAgentActivity.setState({ snapshot: null, tab: "activity", expanded: {} });
    useAgentActivity.getState().receive(snapshot([question("q")]));
    useBriefs.setState({ briefs: [brief("a", 0)], loaded: true });
    useReviewFocus.setState({ focus: null, hover: null });
  });
});

afterEach(() => {
  cleanup();
  act(() => {
    useReviewFocus.setState({ focus: null, hover: null });
    useBriefSelection.setState({ selectedId: null, revealed: 0, hoveredId: null });
    useBriefs.setState({ briefs: [], loaded: false });
    useAgentActivity.setState({ snapshot: null, tab: "activity", expanded: {} });
    useShell.setState({ doc: shellDocumentDefaults(), screeningTab: "activity" });
    useProjectStore.getState().apply(null);
  });
});

describe("the brief column's link to the lane strip", () => {
  it("names a card's brief as hovered under the pointer and the keyboard focus", () => {
    render(<BriefColumn />);
    fireEvent.mouseEnter(card());
    expect(useBriefSelection.getState().hoveredId).toBe("a");
    fireEvent.mouseLeave(card());
    expect(useBriefSelection.getState().hoveredId).toBeNull();
    fireEvent.focus(screen.getByRole("button", { name: /^Brief 1,/ }));
    expect(useBriefSelection.getState().hoveredId).toBe("a");
    fireEvent.blur(screen.getByRole("button", { name: /^Brief 1,/ }));
    expect(useBriefSelection.getState().hoveredId).toBeNull();
  });

  it("lights the card of the brief whose mark is hovered", () => {
    render(<BriefColumn />);
    expect(card().hasAttribute("data-hovered")).toBe(false);
    act(() => hoverBrief("a"));
    expect(card().hasAttribute("data-hovered")).toBe(true);
  });

  it("takes back the hover its card set when the column goes, and leaves a mark's alone", () => {
    const { unmount } = render(<BriefColumn />);
    fireEvent.mouseEnter(card());
    unmount();
    expect(useBriefSelection.getState().hoveredId).toBeNull();
    render(<BriefColumn />);
    act(() => hoverBrief("a"));
    cleanup();
    expect(useBriefSelection.getState().hoveredId).toBe("a");
  });

  it("names a question card's tack as hovered, which its lane mark reads", () => {
    render(<BriefColumn />);
    fireEvent.mouseEnter(questionCard());
    expect(useReviewFocus.getState().hover).toEqual({ kind: "tack", id: "q" });
    fireEvent.mouseLeave(questionCard());
    expect(useReviewFocus.getState().hover).toBeNull();
    act(() => setReviewHover({ kind: "tack", id: "q" }));
    expect(questionCard().hasAttribute("data-hovered")).toBe(true);
  });

  it("focuses a question's tack on its card's press and seeks to it", () => {
    render(<BriefColumn />);
    fireEvent.click(screen.getByRole("button", { name: /^Agent question/ }));
    expect(useReviewFocus.getState().focus).toEqual({ kind: "tack", id: "q" });
    expect(questionCard().hasAttribute("data-selected")).toBe(true);
    expect(mocks.seekToClamped).toHaveBeenCalledWith(2 * FRAME);
  });

  it("lights a question selected on the lane and brings its card into view on every select", () => {
    const scrolled: string[] = [];
    const proto = HTMLElement.prototype as HTMLElement & { scrollIntoView?: (arg?: unknown) => void };
    const before = proto.scrollIntoView;
    proto.scrollIntoView = function (this: HTMLElement) { scrolled.push(this.getAttribute("data-tack-id") ?? ""); };
    try {
      render(<BriefColumn />);
      act(() => selectTack("q"));
      expect(questionCard().hasAttribute("data-selected")).toBe(true);
      act(() => selectTack("q"));
      expect(scrolled.filter((id) => id === "q")).toHaveLength(2);
    } finally {
      proto.scrollIntoView = before;
    }
  });
});
