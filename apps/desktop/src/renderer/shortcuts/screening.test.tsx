// @vitest-environment jsdom
// Screening does not edit the timeline (ADR 0169 § Keyboard): the actions the
// catalogue rules out there stand down, the global ones keep working, and a
// scoped action cannot ride the Editing zone the region store still names
// after Editing unmounted.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

import { ACTION_DEFS, ACTION_IDS, liveInScreening, type ActionId } from "./defs";
import { parseBinding } from "./match";
import { useShortcuts, type HandlerMap } from "./useShortcuts";
import { setActiveRegion } from "../focus/focusRegionStore";

vi.mock("../ipc", () => ({ logEmit: vi.fn(() => Promise.resolve()) }));

afterEach(cleanup);
afterEach(() => setActiveRegion(null));

function Harness({ handlers, screening }: { handlers: HandlerMap; screening: boolean }) {
  useShortcuts({ handlers, screening });
  return null;
}

/** Press the action's first default chord on the page. */
function press(id: ActionId): KeyboardEvent {
  const parsed = parseBinding(ACTION_DEFS[id].defaultKeys[0]!);
  const ev = new KeyboardEvent("keydown", {
    key: parsed.key,
    ...(parsed.code ? { code: parsed.code } : {}),
    ctrlKey: parsed.ctrl,
    metaKey: parsed.meta,
    shiftKey: parsed.shift,
    altKey: parsed.alt,
    bubbles: true,
    cancelable: true,
  });
  document.body.dispatchEvent(ev);
  return ev;
}

/** The keys ADR 0169 keeps global in both modes. */
const GLOBAL: ActionId[] = [
  "togglePlay",
  "seekFrameBack",
  "seekFrameForward",
  "seekSecondBack",
  "seekSecondForward",
  "undo",
  "redo",
  "save",
  "export",
  "openSearchPalette",
  "toggleShellMode",
  "newBrief",
];

/** Unscoped actions that edit the timeline or drive Editing's zones. */
const EDITING: ActionId[] = [
  "selectTool",
  "toggleBladeMode",
  "selectTextTool",
  "selectHandTool",
  "addMarkerAtPlayhead",
  "importMedia",
  "toggleDisplayMode",
  "zoomTimelineIn",
  "restoreMaximizedPanel",
];

describe("the catalogue's Screening rule", () => {
  it("keeps the global keys live and rules the editing ones out", () => {
    expect(GLOBAL.filter((id) => !liveInScreening(id))).toEqual([]);
    expect(EDITING.filter((id) => liveInScreening(id))).toEqual([]);
  });

  it("rules out every scoped action: each region a scope names is an Editing zone", () => {
    const scopedLive = ACTION_IDS.filter((id) => ACTION_DEFS[id].scope !== undefined && liveInScreening(id));
    expect(scopedLive).toEqual([]);
  });
});

describe("useShortcuts in Screening", () => {
  it("stands an editing key down without consuming it, and runs it in Editing", () => {
    const selectTool = vi.fn();
    const { rerender } = render(<Harness handlers={{ selectTool }} screening />);
    const ev = press("selectTool");
    expect(selectTool).not.toHaveBeenCalled();
    expect(ev.defaultPrevented).toBe(false);

    rerender(<Harness handlers={{ selectTool }} screening={false} />);
    press("selectTool");
    expect(selectTool).toHaveBeenCalledTimes(1);
  });

  it("runs the global keys", () => {
    const fired: ActionId[] = [];
    const handlers: HandlerMap = Object.fromEntries(GLOBAL.map((id) => [id, () => void fired.push(id)]));
    render(<Harness handlers={handlers} screening />);
    for (const id of GLOBAL) press(id);
    expect(fired).toEqual(GLOBAL);
  });

  it("stands a scoped key down while the region store still names the timeline", () => {
    const deleteSelected = vi.fn();
    setActiveRegion("timeline");
    render(<Harness handlers={{ deleteSelected }} screening />);
    const ev = press("deleteSelected");
    expect(deleteSelected).not.toHaveBeenCalled();
    expect(ev.defaultPrevented).toBe(false);
  });

  it("keeps the range keys live: Screening gives them its own range", () => {
    const markIn = vi.fn();
    const markOut = vi.fn();
    const clearRange = vi.fn();
    render(<Harness handlers={{ markIn, markOut, clearRange }} screening />);
    press("markIn");
    press("markOut");
    press("clearRange");
    expect([markIn, markOut, clearRange].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
  });
});
