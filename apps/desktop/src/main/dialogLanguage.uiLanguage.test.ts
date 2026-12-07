import { describe, expect, it } from 'vitest'
import { dialogLanguage, dialogLocale } from './dialogLanguage'

describe('dialogLocale', () => {
  it('speaks the saved UI language over the OS locale', () => {
    expect(dialogLanguage(dialogLocale('ru-RU', 'en-US'))).toBe('ru')
    expect(dialogLanguage(dialogLocale('en-US', 'ru-RU'))).toBe('en')
  })

  it('follows the OS locale while no UI language is saved', () => {
    expect(dialogLanguage(dialogLocale(undefined, 'ru-RU'))).toBe('ru')
    expect(dialogLanguage(dialogLocale('', 'ru-RU'))).toBe('ru')
    expect(dialogLanguage(dialogLocale('  ', 'ru'))).toBe('ru')
  })

  it('follows the OS locale over a saved language the app no longer offers', () => {
    expect(dialogLanguage(dialogLocale('zh-CN', 'ru-RU'))).toBe('ru')
    expect(dialogLanguage(dialogLocale('zh-CN', 'en-US'))).toBe('en')
  })
})

describe('dialogLanguage', () => {
  it('matches a whole primary subtag, not a prefix of a longer one', () => {
    // Rusyn (rue) is not Russian.
    expect(dialogLanguage('rue')).toBe('en')
    expect(dialogLanguage('ru_RU')).toBe('ru')
  })
})
