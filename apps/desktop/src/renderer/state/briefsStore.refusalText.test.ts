// What a refused brief write tells the user: a translated text by the
// refusal's code, never main's English message, which is kept only for a code
// the renderer does not know.
import { describe, expect, it, vi } from 'vitest'
vi.mock('@/bridge/ipc', () => ({ invoke: vi.fn() }))
vi.mock('@/bridge/events', () => ({ listen: vi.fn(async () => () => {}) }))
import enUS from '../i18n/locales/en-US'
import ruRU from '../i18n/locales/ru-RU'
import { BRIEF_ERRORS } from '../../shared/brief'
import { briefRefusalText } from './briefsStore'

type Tree = { [key: string]: string | Tree }
function lookup(tree: Tree, key: string): string | undefined {
  let at: string | Tree | undefined = tree
  for (const part of key.split('.')) at = typeof at === 'object' ? at[part] : undefined
  return typeof at === 'string' ? at : undefined
}
const translate = (tree: Tree) => (key: string) => lookup(tree, key) ?? `<missing ${key}>`
const en = translate(enUS as unknown as Tree)
const ru = translate(ruRU as unknown as Tree)
const rejection = (error: string, message: string) => new Error(`Error invoking remote method 'brief_create': Error: ${JSON.stringify({ error, message })}`)

describe('the text of a refused brief write', () => {
  it('has its own text in every locale for every code main refuses with', () => {
    for (const code of BRIEF_ERRORS) {
      for (const t of [en, ru]) {
        const text = briefRefusalText(rejection(code, 'main says why, in English'), t, 'shell.briefs.failed')
        expect(text).not.toMatch(/^<missing/)
        expect(text).not.toBe('main says why, in English')
      }
    }
    expect(new Set(BRIEF_ERRORS.map(c => briefRefusalText(rejection(c, 'x'), en, 'shell.briefs.failed'))).size).toBe(BRIEF_ERRORS.length)
  })

  it('reads by the code, in the language shown', () => {
    const err = rejection('ProjectSwitching', 'no project is open, or one is being opened or closed; try again once it is open')
    expect(briefRefusalText(err, en, 'shell.briefs.failed')).toBe(lookup(enUS as unknown as Tree, 'shell.brief_refused.ProjectSwitching'))
    expect(briefRefusalText(err, ru, 'shell.briefs.failed')).toBe(lookup(ruRU as unknown as Tree, 'shell.brief_refused.ProjectSwitching'))
  })

  it('says a question removed meanwhile is gone, not that the brief was malformed', () => {
    const err = rejection('TackNotFound', 'reply_to: no tack in this project opening')
    for (const [t, tree] of [[en, enUS], [ru, ruRU]] as const) {
      const text = briefRefusalText(err, t, 'shell.briefs.answer_failed')
      expect(text).toBe(lookup(tree as unknown as Tree, 'shell.brief_refused.TackNotFound'))
      expect(text).not.toBe(lookup(tree as unknown as Tree, 'shell.brief_refused.InvalidArgument'))
    }
  })

  it("keeps main's message for a code it does not know", () => {
    expect(briefRefusalText(rejection('BriefSomethingNew', 'a newer main refused this'), en, 'shell.briefs.failed')).toBe('a newer main refused this')
  })

  it('says the fallback for a failure that is no refusal', () => {
    const fallback = lookup(enUS as unknown as Tree, 'shell.new_brief.failed')
    expect(briefRefusalText(new Error('the window closed'), en, 'shell.new_brief.failed')).toBe(fallback)
    expect(briefRefusalText(rejection('BriefSomethingNew', ' '), en, 'shell.new_brief.failed')).toBe(fallback)
    expect(briefRefusalText(undefined, en, 'shell.new_brief.failed')).toBe(fallback)
  })
})
