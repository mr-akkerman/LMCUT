// @vitest-environment jsdom
// The revert request is offered only while a brief is out of the agent's hands
// (`revertOffered`): an editor opened on a done brief does not outlive the
// agent taking that brief back up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import i18n from "../i18n";
import { selectBrief } from "../state/briefSelectionStore";
import { useBriefs } from "../state/briefsStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type { BriefView } from "../../shared/brief";
import { BriefColumn } from "./BriefColumn";

const mocks = vi.hoisted(() => ({ askToRevert: vi.fn() }));
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, useBriefsConsumer: () => {}, askToRevert: mocks.askToRevert };
});
vi.mock("../state/navigation", () => ({ seekToClamped: vi.fn() }));

function brief(status: BriefView["status"]): BriefView {
  return {
    id: "a", text: "text a", place: { kind: "frame", composition_id: ROOT_ID, t_us: 0, follow: null }, status, revision: 1,
    reply: null, reply_to: null, reverts: null, created_at: "x", updated_at: "x",
    placed: true, composition_id: ROOT_ID, t_us: 0, end_t_us: null,
  };
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  mocks.askToRevert.mockReset();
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

describe("an open revert request editor", () => {
  it("closes, sending nothing, when the agent takes the brief back up", () => {
    act(() => useBriefs.setState({ briefs: [brief("done")], loaded: true }));
    render(<BriefColumn />);
    const card = screen.getByRole("button", { name: /^Brief 1,/ }).closest("li")!;
    fireEvent.click(within(card).getByRole("button", { name: "Ask the agent to revert" }));
    expect(screen.getByRole("textbox", { name: "What to ask the agent" })).toBeTruthy();

    act(() => useBriefs.setState({ briefs: [brief("taken")] }));
    expect(screen.queryByRole("textbox", { name: "What to ask the agent" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Send to agent" })).toBeNull();
    expect(mocks.askToRevert).not.toHaveBeenCalled();
  });
});
