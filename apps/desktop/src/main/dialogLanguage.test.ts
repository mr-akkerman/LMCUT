import { describe, expect, it } from 'vitest'
import { dialogLanguage, localized } from './dialogLanguage'

describe('dialogLanguage', () => {
  it('matches the OS locale on its primary subtag', () => {
    expect(dialogLanguage('ru')).toBe('ru')
    expect(dialogLanguage('ru-RU')).toBe('ru')
    expect(dialogLanguage('RU-ua')).toBe('ru')
    expect(dialogLanguage('en-GB')).toBe('en')
  })

  it('falls back to English for a locale it has no copy for', () => {
    expect(dialogLanguage('de-DE')).toBe('en')
    expect(dialogLanguage('')).toBe('en')
    expect(dialogLanguage('zh-CN')).toBe('en')
    // The language subtag decides, not the region: fr-RU is French.
    expect(dialogLanguage('fr-RU')).toBe('en')
  })

  it('picks the matching entry of a copy table', () => {
    const texts = { en: 'Quit', ru: 'Выйти' }
    expect(localized('ru-RU', texts)).toBe('Выйти')
    expect(localized('en-US', texts)).toBe('Quit')
    expect(localized('ja-JP', texts)).toBe('Quit')
  })
})
