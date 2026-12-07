// @vitest-environment jsdom
// The native menu in Screening (ADR 0169 § Keyboard): an action the dispatcher
// stands down there leaves the menu, so no item takes a click and does
// nothing, and it comes back when Editing is shown.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

import { useNativeMenu } from "./nativeMenu";
import type { MenuProjection } from "../../shared/menu";
import type { HandlerMap } from "../shortcuts/useShortcuts";

vi.mock("@/platform", () => ({ isMac: true }));
vi.mock("../ipc", () => ({ logEmit: vi.fn(() => Promise.resolve()) }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en-US" } }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));

const sync = vi.fn((_projection: MenuProjection) => Promise.resolve());

beforeEach(() => {
  sync.mockClear();
  vi.stubGlobal("window", {
    ...globalThis.window,
    api: { menu: { sync }, on: () => () => {} },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Harness({ handlers, screening }: { handlers: HandlerMap; screening: boolean }) {
  useNativeMenu({ handlers, overrides: {}, screening });
  return null;
}

const projected = (): string[] => Object.keys(sync.mock.calls.at(-1)![0].actions).sort();

describe("useNativeMenu in Screening", () => {
  it("leaves out what Screening stands down and brings it back in Editing", () => {
    const handlers: HandlerMap = { importMedia: vi.fn(), save: vi.fn(), export: vi.fn() };
    const { rerender } = render(<Harness handlers={handlers} screening />);
    expect(projected()).toEqual(["export", "save"]);

    rerender(<Harness handlers={handlers} screening={false} />);
    expect(projected()).toEqual(["export", "importMedia", "save"]);
  });
});
