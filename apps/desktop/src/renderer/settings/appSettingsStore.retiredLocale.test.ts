// @vitest-environment jsdom
//
// A settings file written by a build that still shipped a locale this one does
// not (`zh-CN`) must boot into a supported language and stop carrying the
// retired code: main injects `app_settings.language` into `describe_clip` and
// the description cache key, so a stale code would keep describing footage in a
// language the UI no longer speaks.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import i18n, { SUPPORTED_LOCALES } from "../i18n";
import type { AppSettings } from "../ipc";
import { wireAppSettingsStream } from "./appSettingsStore";

function settings(over: Partial<AppSettings> = {}): AppSettings {
  return { ...(over as AppSettings) };
}

/// Every `language` main was asked to persist, in order.
function persistedLanguages(): string[] {
  return mocks.appSettingsSet.mock.calls
    .map((c) => (c[0] as { language?: string }).language)
    .filter((l): l is string => l !== undefined);
}

describe("wireAppSettingsStream — a retired persisted locale", () => {
  beforeEach(async () => {
    mocks.appSettingsSet.mockReset().mockImplementation(async (patch) => settings(patch));
    mocks.listen.mockReset().mockResolvedValue(() => {});
    localStorage.clear();
    await i18n.changeLanguage("en-US");
  });
  afterEach(async () => {
    localStorage.clear();
    await i18n.changeLanguage("en-US");
  });

  it("offers exactly English and Russian", () => {
    expect([...SUPPORTED_LOCALES]).toEqual(["en-US", "ru-RU"]);
  });

  it("replaces a persisted zh-CN with English on a non-Russian system", async () => {
    mocks.appSettingsGet.mockResolvedValue(settings({ language: "zh-CN" }));
    await wireAppSettingsStream();
    expect(i18n.resolvedLanguage).toBe("en-US");
    expect(persistedLanguages()).toEqual(["en-US"]);
  });

  it("replaces a persisted zh-CN with Russian on a Russian system", async () => {
    mocks.appSettingsGet.mockResolvedValue(settings({ language: "zh-CN" }));
    await i18n.changeLanguage("ru");
    await wireAppSettingsStream();
    expect(i18n.resolvedLanguage).toBe("ru-RU");
    expect(persistedLanguages()).toEqual(["ru-RU"]);
  });

  it("keeps the other settings the file carried", async () => {
    mocks.appSettingsGet.mockResolvedValue(
      settings({ language: "zh-CN", export_auto_overwrite: true }),
    );
    await wireAppSettingsStream();
    // Only the language is patched; the rest of the file is never rewritten.
    for (const [patch] of mocks.appSettingsSet.mock.calls) {
      expect(Object.keys(patch as object)).toEqual(["language"]);
    }
  });

  it("applies a persisted ru-RU and writes nothing back", async () => {
    mocks.appSettingsGet.mockResolvedValue(settings({ language: "ru-RU" }));
    await wireAppSettingsStream();
    expect(i18n.resolvedLanguage).toBe("ru-RU");
    expect(persistedLanguages()).toEqual([]);
  });

  it("ignores a retired code arriving on the change stream", async () => {
    mocks.appSettingsGet.mockResolvedValue(settings({ language: "ru-RU" }));
    await wireAppSettingsStream();
    const onChanged = mocks.listen.mock.calls.find(
      ([event]) => event === "app_settings:changed",
    )?.[1] as ((e: { payload: AppSettings }) => void) | undefined;
    expect(onChanged).toBeDefined();
    onChanged!({ payload: settings({ language: "zh-CN" }) });
    // Switching to it would land on the en-US fallback, not keep the choice.
    expect(i18n.resolvedLanguage).toBe("ru-RU");
  });

  it("replaces a retired code that arrives on the change stream before the seed read", async () => {
    // The event wins the race, so the seed branch is skipped entirely.
    mocks.appSettingsGet.mockImplementation(async () => {
      const onChanged = mocks.listen.mock.calls.find(
        ([event]) => event === "app_settings:changed",
      )?.[1] as (e: { payload: AppSettings }) => void;
      onChanged({ payload: settings({ language: "zh-CN" }) });
      return settings({ language: "zh-CN" });
    });
    await i18n.changeLanguage("ru");
    await wireAppSettingsStream();
    expect(i18n.resolvedLanguage).toBe("ru-RU");
    expect(persistedLanguages()).toEqual(["ru-RU"]);
  });

  it("writes nothing back for a supported code on the change stream", async () => {
    mocks.appSettingsGet.mockResolvedValue(settings({ language: "en-US" }));
    await wireAppSettingsStream();
    const onChanged = mocks.listen.mock.calls.find(
      ([event]) => event === "app_settings:changed",
    )?.[1] as (e: { payload: AppSettings }) => void;
    onChanged({ payload: settings({ language: "ru-RU" }) });
    expect(i18n.resolvedLanguage).toBe("ru-RU");
    expect(persistedLanguages()).toEqual([]);
  });
});
