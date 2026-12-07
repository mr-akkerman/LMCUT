// @vitest-environment jsdom
// A refused delete keeps its card, and the column forgets it asked: when that
// brief later goes by another hand, the focus is not moved for it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import i18n from "../i18n";
import { useAgentActivity } from "../agent/activityStore";
import { selectBrief } from "../state/briefSelectionStore";
import { useBriefs } from "../state/briefsStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type { BriefPlace, BriefView } from "../../shared/brief";
import { BriefColumn } from "./BriefColumn";

const mocks = vi.hoisted(() => ({ deleteBrief: vi.fn() }));
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, useBriefsConsumer: () => {}, deleteBrief: mocks.deleteBrief };
});
vi.mock("../state/navigation", () => ({ seekToClamped: vi.fn() }));

const FRAME = 40_000;

function brief(id: string, t_us: number): BriefView {
  const place: BriefPlace = { kind: "frame", composition_id: ROOT_ID, t_us, follow: null };
  return {
    id, text: `text ${id}`, place, status: "open", revision: 1, reply: null, reply_to: null, reverts: null,
    created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
    placed: true, composition_id: ROOT_ID, t_us, end_t_us: null,
  };
}

const head = (n: number) => screen.getByRole("button", { name: new RegExp(`^Brief ${n},`) });

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  mocks.deleteBrief.mockReset();
  act(() => useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 100 * FRAME, fps_num: 25, fps_den: 1 } })));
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

describe("a refused delete", () => {
  it("does not move the focus when the brief goes later", async () => {
    const [a, b] = [brief("a", 0), brief("b", FRAME)];
    act(() => useBriefs.setState({ briefs: [a, b], loaded: true }));
    render(<BriefColumn />);

    mocks.deleteBrief.mockRejectedValueOnce(new Error("refused"));
    fireEvent.click(within(head(1).closest("li")!).getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete brief 1?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete brief" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(head(1).closest("li")?.getAttribute("data-brief-card")).toBe("a");

    // Focus parked nowhere, then brief "a" goes by another hand.
    (document.activeElement as HTMLElement | null)?.blur();
    act(() => useBriefs.setState({ briefs: [b] }));
    await act(async () => {});
    expect(document.activeElement).toBe(document.body);
  });
});
