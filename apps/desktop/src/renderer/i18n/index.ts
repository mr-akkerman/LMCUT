import i18n from "i18next";
import LanguageDetector from "i18next-browser-languagedetector";
import { initReactI18next } from "react-i18next";

import enUS from "./locales/en-US";
import ruRU from "./locales/ru-RU";

export const SUPPORTED_LOCALES = ["en-US", "ru-RU"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

/// Autonyms (each language's name in itself). Combined with a globe
/// icon in the locale toggle, this gives the universally-recognized
/// "language picker" affordance (Wikipedia / Google convention) and
/// keeps the label readable across switches.
export const LOCALE_LABELS: Record<Locale, string> = {
  "en-US": "English",
  "ru-RU": "Русский",
};

// Register the same payload under the bare language code as well as the
// region-tagged code. `LanguageDetector` may surface `"en"` or `"ru"` from
// `navigator.language` depending on the OS / browser; without these aliases
// `t(...)` falls back to the literal key name. Cheap belt + suspenders.
const resources = {
  "en-US": { translation: enUS },
  en: { translation: enUS },
  "ru-RU": { translation: ruRU },
  ru: { translation: ruRU },
};

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    fallbackLng: "en-US",
    supportedLngs: ["en-US", "en", "ru-RU", "ru"],
    nonExplicitSupportedLngs: true,
    load: "currentOnly",
    detection: {
      // The detector only DETECTS the OS default for a genuine first launch
      // (navigator → <html lang>); `caches: []` stops it writing anywhere, so it
      // cannot fight the persisted value (see settings/appSettingsStore.ts).
      order: ["navigator", "htmlTag"],
      caches: [],
    },
    interpolation: {
      escapeValue: false, // React already escapes
    },
    react: {
      // We bundle resources synchronously, so suspense isn't needed and only
      // causes flashes-of-blank-UI without an outer <Suspense> boundary.
      useSuspense: false,
    },
    returnNull: false,
    // Flip to true while debugging missing-key issues — i18next then logs each
    // lookup to the browser console, which makes it obvious when a locale or
    // namespace isn't loading.
    debug: false,
  });

export default i18n;
