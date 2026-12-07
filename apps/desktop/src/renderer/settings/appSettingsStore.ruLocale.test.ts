// @vitest-environment jsdom
//
// ru-RU joins the first-launch pin: an OS reporting Russian, in any spelling
// i18next resolves it to, persists as the ru-RU locale; a saved choice still
// wins over it.

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  appSettingsGet: vi.fn(),
  appSettingsSet: vi.fn(),
  listen: vi.fn(),
}));

vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  appSettingsGet: mocks.appSettingsGet,
  appSettingsSet: mocks.appSettingsSet,
}));
vi.mock("@/bridge/events", async (importActual) => ({
  ...(await importActual<typeof import("@/bridge/events")>()),
  listen: mocks.listen,
}));

import i18n, { LOCALE_LABELS, SUPPORTED_LOCALES } from "../i18n";
import type { AppSettings } from "../ipc";
import { wireAppSettingsStream } from "./appSettingsStore";

const settings = (over: Partial<AppSettings> = {}): AppSettings => ({ ...(over as AppSettings) });

function persistedLanguage(): string | undefined {
  const call = mocks.appSettingsSet.mock.calls.find(
    (c) => (c[0] as { language?: string }).language !== undefined,
  );
  return (call?.[0] as { language?: string } | undefined)?.language;
}

describe("ru-RU as a UI language", () => {
  beforeEach(async () => {
    mocks.appSettingsSet.mockReset().mockImplementation(async (patch) => settings(patch));
    mocks.listen.mockReset().mockResolvedValue(() => {});
    localStorage.clear();
    await i18n.changeLanguage("en-US");
  });

  it("is a supported locale named in Russian", () => {
    expect(SUPPORTED_LOCALES).toContain("ru-RU");
    expect(LOCALE_LABELS["ru-RU"]).toBe("Русский");
  });

  it.each(["ru", "ru-RU", "ru-UA"])("pins %s detected on a first launch as ru-RU", async (detected) => {
    mocks.appSettingsGet.mockResolvedValue(settings({}));
    await i18n.changeLanguage(detected);
    await wireAppSettingsStream();
    expect(persistedLanguage()).toBe("ru-RU");
  });

  it("serves Russian strings once ru-RU is applied", async () => {
    mocks.appSettingsGet.mockResolvedValue(settings({ language: "ru-RU" }));
    await wireAppSettingsStream();
    expect(i18n.resolvedLanguage).toBe("ru-RU");
    expect(i18n.t("language.switch_label")).toBe("Язык");
    expect(persistedLanguage()).toBeUndefined();
  });

  it("leaves a saved choice alone on a Russian OS", async () => {
    mocks.appSettingsGet.mockResolvedValue(settings({ language: "en-US" }));
    await i18n.changeLanguage("ru");
    await wireAppSettingsStream();
    expect(i18n.resolvedLanguage).toBe("en-US");
    expect(persistedLanguage()).toBeUndefined();
  });
});
