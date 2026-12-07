// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const prefs = vi.hoisted(() => ({ resolution: "full" as "full" | "half" | "quarter" }));

vi.mock("../settings/appSettingsStore", () => ({
  usePlaybackResolution: () => prefs.resolution,
}));

vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  logEmit: vi.fn(() => Promise.resolve()),
}));

import i18n from "../i18n";
import { registerCommandProvider } from "../commands/registry";
import { PlaybackResolutionControl } from "./PlaybackResolutionControl";

const runs: string[] = [];
let unregister: () => void = () => {};

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  runs.length = 0;
  unregister = registerCommandProvider(() =>
    (["Full", "Half", "Quarter"] as const).map((rung) => ({
      id: `setPlaybackResolution${rung}`,
      labelKey: "x",
      run: () => { runs.push(rung); },
    })),
  );
});

afterEach(() => {
  cleanup();
  unregister();
  prefs.resolution = "full";
});

// The transport's resolution menu: it names the rung in force and every rung
// goes through the registry's absolute setter, the path the palette takes.
describe("PlaybackResolutionControl", () => {
  it("names the rung in force", () => {
    prefs.resolution = "half";
    render(<PlaybackResolutionControl />);
    expect(screen.getByRole("button", { name: "Playback resolution" }).textContent).toContain("1/2");
  });

  it("checks the rung in force and runs the setter of the one picked", async () => {
    prefs.resolution = "quarter";
    render(<PlaybackResolutionControl />);
    fireEvent.click(screen.getByRole("button", { name: "Playback resolution" }));
    const checked = await screen.findByRole("menuitemradio", { checked: true });
    expect(checked.textContent).toContain("1/4");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Full" }));
    expect(runs).toEqual(["Full"]);
  });
});
