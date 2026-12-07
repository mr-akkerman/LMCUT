// Screening greys what sets how Editing's timeline shows and what reads
// Editing's clip selection (ADR 0169 § Keyboard), through App's catalogue and
// the one `commandAvailable` rule the menus, the palette and the keys share.
import { describe, expect, it } from "vitest";

import { buildAppCommands } from "./appCommands";
import { commandAvailable } from "./registry";

const noop = () => {};

function command(id: string) {
  const defs = buildAppCommands(
    { toggleFollowPlayhead: noop },
    { toggleMarkersVisible: noop } as never,
    { busy: false, canUndo: false, canRedo: false, exportLocked: false },
  );
  const found = defs.find((d) => d.id === id);
  if (!found) throw new Error(`no command ${id}`);
  // The edit gates read stores this file does not populate; the mode is the
  // subject here, so drop them.
  const { enabled: _enabled, ...rest } = found;
  return rest;
}

describe("Editing's view and selection in Screening", () => {
  it.each([
    "showAbRollTracks",
    "showAllTracks",
    "toggleFollowPlayhead",
    "toggleMarkersVisible",
    "copyClipPointer",
    "newBriefOnClip",
  ])("%s does not run in Screening and runs in Editing", (id) => {
    const cmd = command(id);
    expect(commandAvailable(cmd, true)).toBe(false);
    expect(commandAvailable(cmd, false)).toBe(true);
  });

  it.each(["toggleSafeAreaGuides", "toggleReviewOverlay", "copyFramePointer"])(
    "%s, Screening's own view, stays live",
    (id) => {
      expect(commandAvailable(command(id), true)).toBe(true);
    },
  );
});
