// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      ({
        "view.clip_snapping": "Clip snapping",
        "view.link_override": "Link override",
      } as Record<string, string>)[key] ??
      options?.defaultValue ??
      key,
  }),
}));

const prefs = vi.hoisted(() => ({ displayMode: "AbRoll" as "AbRoll" | "AllTracks" }));

vi.mock("../settings/appSettingsStore", () => ({
  useDisplayMode: () => prefs.displayMode,
  useFollowPlayheadEnabled: () => false,
  useMarkersVisible: () => true,
  useSafeAreaGuidesVisible: () => false,
}));

vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  logEmit: vi.fn(() => Promise.resolve()),
}));

import { registerCommandProvider, type CommandDef } from "../commands/registry";
import { ViewMenu } from "./ViewMenu";

const unregisters: Array<() => void> = [];
const provide = (defs: CommandDef[]) => unregisters.push(registerCommandProvider(() => defs));

afterEach(() => {
  cleanup();
  for (const un of unregisters.splice(0)) un();
  prefs.displayMode = "AbRoll";
});

function renderMenu() {
  render(
    <ViewMenu />,
  );
}

async function openView() {
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: /View/ }));
}

const row = (label: string) => screen.findByText(label).then((el) => el.closest('[role="menuitem"]')!);
const isChecked = (item: Element) => item.querySelector(".app-menu-item-check svg") !== null;

// The two editing switches the View menu carries alongside the display
// toggles. Their state is the command's own `checked`, so the row agrees with
// the palette and every other surface that runs the same command.
describe("ViewMenu editing switches", () => {
  for (const [id, label] of [
    ["toggleTailSnap", "Clip snapping"],
    ["toggleLinkOverride", "Link override"],
  ] as const) {
    it(`${label}: shows the command's state on each open and runs it`, async () => {
      let on = false;
      const run = vi.fn(() => { on = !on; });
      provide([{ id, labelKey: `actions.${id}`, run, checked: () => on }]);
      renderMenu();

      await openView();
      const off = await row(label);
      expect(isChecked(off)).toBe(false);
      fireEvent.click(off);
      expect(run).toHaveBeenCalledOnce();

      await openView();
      expect(isChecked(await row(label))).toBe(true);
    });
  }

  it("leaves out a switch no provider has registered", async () => {
    provide([{ id: "toggleTailSnap", labelKey: "actions.toggle_tail_snap", run: vi.fn(), checked: () => true }]);
    renderMenu();
    await openView();
    await row("Clip snapping");
    expect(screen.queryByText("Link override")).toBeNull();
  });
});

// The two track-display rows name a mode each, so choosing the one already
// shown must not flip it: they run the absolute setters, never the toggle.
describe("ViewMenu track display", () => {
  it("runs the setter for the mode each row names, never the toggle", async () => {
    const toggle = vi.fn();
    const showAb = vi.fn();
    const showAll = vi.fn();
    provide([
      { id: "toggleDisplayMode", actionId: "toggleDisplayMode", labelKey: "actions.toggle_display_mode", run: toggle },
      { id: "showAbRollTracks", labelKey: "actions.show_ab_roll_tracks", run: showAb, checked: () => true },
      { id: "showAllTracks", labelKey: "actions.show_all_tracks", run: showAll, checked: () => false },
    ]);
    renderMenu();

    await openView();
    fireEvent.click(await screen.findByText("A/B Roll"));
    await openView();
    fireEvent.click(await screen.findByText("All Tracks"));

    expect(showAb).toHaveBeenCalledOnce();
    expect(showAll).toHaveBeenCalledOnce();
    expect(toggle).not.toHaveBeenCalled();
  });
});
