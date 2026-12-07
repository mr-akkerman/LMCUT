// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      ({ "actions.select_hand_tool": "Hand tool" } as Record<string, string>)[key] ??
      options?.defaultValue ??
      key,
  }),
}));

vi.mock("../settings/appSettingsStore", () => ({
  useDisplayMode: () => "AbRoll",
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
const labels = () =>
  screen
    .getAllByRole("menuitem")
    .map((item) => item.querySelector(".app-menu-item-label")?.textContent ?? "");

// The Hand tool's menu home (ADR 0169): the View menu, beside the preview's
// Fit, since it pans the preview's view.
describe("ViewMenu Hand tool", () => {
  it("sits right after the preview's Fit and runs the registry command", async () => {
    let armed = false;
    const run = vi.fn(() => { armed = true; });
    provide([
      { id: "selectHandTool", actionId: "selectHandTool", labelKey: "actions.select_hand_tool", run, checked: () => armed },
    ]);
    renderMenu();

    await openView();
    const hand = await row("Hand tool");
    expect(labels().indexOf("Hand tool")).toBe(labels().indexOf("actions.preview_zoom_fit") + 1);
    expect(isChecked(hand)).toBe(false);
    fireEvent.click(hand);
    expect(run).toHaveBeenCalledOnce();

    await openView();
    expect(isChecked(await row("Hand tool"))).toBe(true);
  });

  it("is disabled while the command says the tool cannot arm", async () => {
    provide([
      { id: "selectHandTool", labelKey: "actions.select_hand_tool", run: vi.fn(), enabled: () => false },
    ]);
    renderMenu();
    await openView();
    expect((await row("Hand tool")).getAttribute("aria-disabled")).toBe("true");
  });

  it("is absent while no provider registers the tool", async () => {
    renderMenu();
    await openView();
    await screen.findByText("Show markers");
    expect(screen.queryByText("Hand tool")).toBeNull();
  });
});
