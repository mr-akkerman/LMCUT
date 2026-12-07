/// The language of main's own native dialogs: the app's UI language
/// (`app_settings.language`, read by main from userData before any of them can
/// show), else — on a first launch, before the renderer pins it — the OS locale
/// (`app.getLocale()`). Matched on the primary subtag.
export type DialogLanguage = 'en' | 'ru'

export function dialogLanguage(locale: string): DialogLanguage {
  const primary = locale.toLowerCase().split(/[-_]/)[0]
  if (primary === 'ru') return 'ru'
  return 'en'
}

/// The tag dialogs speak: the saved UI language, or the OS locale when none is
/// saved (an empty string is "unset", as `app_settings` clears it). A saved
/// language the app no longer offers counts as unset too: the renderer replaces
/// it with the OS language on startup, and the dialogs must agree with it.
export function dialogLocale(uiLanguage: string | undefined, osLocale: string): string {
  const saved = uiLanguage?.trim()
  if (!saved) return osLocale
  return isOffered(saved) ? saved : osLocale
}

/// The UI language main hands the vision model (`getVlm` in index.ts), which
/// writes its prose in it and keys the description cache by it. A saved
/// language the app no longer offers is replaced by the locale the renderer
/// re-pins in its place (`pinDetectedLocale` in
/// `renderer/settings/appSettingsStore.ts`: the OS language when offered, else
/// English), so nothing is described in, or cached under, a language the UI
/// does not speak — even before that re-pin lands. Unset stays null: Rust's own
/// default answers then.
export function vlmLanguage(uiLanguage: string | undefined, osLocale: string): string | null {
  const saved = uiLanguage?.trim()
  if (!saved) return null
  if (isOffered(saved)) return saved
  return dialogLanguage(osLocale) === 'ru' ? 'ru-RU' : 'en-US'
}

function isOffered(tag: string): boolean {
  const primary = tag.toLowerCase().split(/[-_]/)[0]
  return primary === 'en' || primary === 'ru'
}

/// The copy for `locale` out of one table per dialog string.
export function localized<T>(locale: string, texts: Record<DialogLanguage, T>): T {
  return texts[dialogLanguage(locale)]
}
