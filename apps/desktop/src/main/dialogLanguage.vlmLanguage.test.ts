import { describe, expect, it } from 'vitest'
import { vlmLanguage } from './dialogLanguage'

describe('vlmLanguage', () => {
  it('hands the vision model the saved UI language', () => {
    expect(vlmLanguage('ru-RU', 'en-US')).toBe('ru-RU')
    expect(vlmLanguage('en-US', 'ru-RU')).toBe('en-US')
  })

  it('leaves an unset language to the engine default', () => {
    expect(vlmLanguage(undefined, 'ru-RU')).toBeNull()
    expect(vlmLanguage('  ', 'ru-RU')).toBeNull()
  })

  it('never passes on a saved language the app no longer offers', () => {
    expect(vlmLanguage('zh-CN', 'ru-RU')).toBe('ru-RU')
    expect(vlmLanguage('zh-CN', 'en-GB')).toBe('en-US')
    // An OS language the app does not offer either lands on English, as the
    // renderer's re-pin does.
    expect(vlmLanguage('zh-CN', 'zh-CN')).toBe('en-US')
  })
})
