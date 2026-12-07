// @vitest-environment jsdom
// The selection bar draws the registry's selection-bar commands in the
// timeline header while something is selected: icon buttons named by their
// short names, the command's own label and key in the tooltip, the command's
// enabled state. What the header has no room for is in the "…" menu, so every
// action stays reachable; a button that goes while it holds the keyboard
// hands it to the zone root.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Group, Scissors, Timer } from "lucide-react";

import i18n from "../i18n";
import { registerCommandProvider, type CommandDef } from "../commands/registry";
import { usePlaybackStore } from "../state/playbackStore";
import { clearLayerSelection, setLayerSelection } from "../state/selectionStore";
import { useLayerDragStore } from "../timeline/layerDragStore";
import { SelectionBar } from "./SelectionBar";

// A registry run logs one row through IPC, which a unit test has no bridge for.
vi.mock("../ipc", async (original) => ({
  ...(await original<typeof import("../ipc")>()),
  logEmit: vi.fn(async () => {}),
}));

/** The timeline zone: its root region, the header the bar stands in, and the
 *  lanes under it. */
function Host() {
  return (
    <section data-focus-region="timeline" tabIndex={-1} data-testid="zone">
      <div data-testid="header">
        <SelectionBar />
      </div>
      <div data-testid="timeline-track-viewport">
        <div data-layer-id="v1" />
      </div>
    </section>
  );
}

const split = vi.fn();
const retime = vi.fn();
let groupEnabled = false;
const DEFS: CommandDef[] = [
  // Registered out of order: the bar sorts by rank.
  {
    id: "groupSelected",
    actionId: "groupSelected",
    labelKey: "actions.group_selected",
    enabled: () => groupEnabled,
    selectionBar: { rank: 40, labelKey: "selection_bar.group", icon: () => Group },
    run: vi.fn(),
  },
  {
    id: "splitAtPlayhead",
    actionId: "splitAtPlayhead",
    labelKey: "actions.split_at_playhead",
    selectionBar: { rank: 10, labelKey: "selection_bar.split", icon: () => Scissors },
    run: split,
  },
  {
    id: "retimeSelected",
    labelKey: "actions.retime_selected",
    selectionBar: { rank: 60, labelKey: "selection_bar.retime", icon: () => Timer },
    run: retime,
  },
  // Not on the bar.
  { id: "undo", actionId: "undo", labelKey: "actions.undo", run: vi.fn() },
];

/** Header and button widths jsdom does not lay out: the header `headerPx`
 *  wide, each button 24 px, no gaps or padding. */
let headerPx = 1000;
function stubLayout() {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.dataset.testid === "header" ? headerPx : 0;
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("selection-bar-button") ? 24 : 0;
  });
}

let unregister: () => void = () => {};
beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  stubLayout();
  headerPx = 1000;
  unregister = registerCommandProvider(() => DEFS);
  groupEnabled = false;
  split.mockClear();
  retime.mockClear();
});

afterEach(() => {
  cleanup();
  unregister();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  act(() => {
    clearLayerSelection();
    usePlaybackStore.setState({ playing: false });
    useLayerDragStore.setState({ drag: null });
  });
});

const bar = () => screen.queryByRole("toolbar", { name: "Selection actions" });

describe("the selection bar", () => {
  it("shows the bar's commands in rank order as named icon buttons with the commands' state", () => {
    act(() => setLayerSelection("v1", ["v1"]));
    render(<Host />);
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["Split", "Group", "Retime"]);
    expect(buttons.every((b) => b.querySelector("svg") !== null)).toBe(true);
    expect(buttons[0]!.getAttribute("title")).toMatch(/^Split at playhead \(.+\)$/);
    expect((buttons[1] as HTMLButtonElement).disabled).toBe(true);
    // One Tab stop: the first enabled button.
    expect(buttons.map((b) => b.tabIndex)).toEqual([0, -1, -1]);
    fireEvent.click(buttons[0]!);
    expect(split).toHaveBeenCalledTimes(1);
  });

  it("stands in the header, not among the lanes", () => {
    act(() => setLayerSelection("v1", ["v1"]));
    render(<Host />);
    expect(screen.getByTestId("header").contains(bar())).toBe(true);
    expect(screen.getByTestId("timeline-track-viewport").contains(bar())).toBe(false);
  });

  it("is absent with nothing selected", () => {
    render(<Host />);
    expect(bar()).toBeNull();
  });

  it("stays in its slot during playback and a clip drag: it never moves, so it never chases them", () => {
    act(() => setLayerSelection("v1", ["v1"]));
    render(<Host />);
    act(() => usePlaybackStore.setState({ playing: true }));
    expect(bar()).not.toBeNull();
    act(() => useLayerDragStore.setState({ drag: {} as never }));
    expect(bar()).not.toBeNull();
  });

  it("walks its enabled buttons with the arrow keys, keeping them from the timeline", () => {
    groupEnabled = true;
    act(() => setLayerSelection("v1", ["v1"]));
    render(<Host />);
    const [first, second] = screen.getAllByRole("button");
    const outside = vi.fn();
    window.addEventListener("keydown", outside);
    try {
      first!.focus();
      fireEvent.keyDown(first!, { key: "ArrowRight" });
      expect(document.activeElement).toBe(second);
      fireEvent.keyDown(second!, { key: "ArrowLeft" });
      expect(document.activeElement).toBe(first);
      expect(outside).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", outside);
    }
  });

  it("puts what the header has no room for in the … menu, so every action stays reachable", async () => {
    // Room for one action beside the … button.
    headerPx = 50;
    act(() => setLayerSelection("v1", ["v1"]));
    render(<Host />);
    const inline = screen.getAllByRole("button").filter((b) => b.dataset.command !== undefined);
    expect(inline.map((b) => b.getAttribute("aria-label"))).toEqual(["Split"]);
    const more = screen.getByRole("button", { name: "More selection actions" });
    fireEvent.click(more);
    const rows = await screen.findAllByRole("menuitem");
    expect(rows.map((r) => r.querySelector(".app-menu-item-label")?.textContent)).toEqual([
      i18n.t("actions.group_selected"),
      i18n.t("actions.retime_selected"),
    ]);
    // Greyed by the command's own gate, as the inline button is.
    expect(rows[0]!.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(rows[1]!);
    expect(retime).toHaveBeenCalledTimes(1);
  });

  it("hands the keyboard to the zone root when the selection empties under a focused button", () => {
    act(() => setLayerSelection("v1", ["v1"]));
    render(<Host />);
    screen.getAllByRole("button")[0]!.focus();
    act(() => clearLayerSelection());
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("zone"));
  });
});
