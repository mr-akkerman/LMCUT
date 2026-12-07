// The request asking the agent to put a brief's work back is a revert, never
// an undo (CONTEXT.md § Revert; ADR 0166): Undo is one step of history, which
// this request does not take.
import { describe, expect, it } from 'vitest'
import enUS from '../i18n/locales/en-US'

const briefs = (enUS as unknown as { shell: { briefs: Record<string, unknown> } }).shell.briefs
const requestKeys = ['revert_ask', 'revert_ask_label', 'revert_ask_text', 'revert_ask_send', 'revert_ask_failed', 'revert_request_for', 'revert_request_for_gone', 'revert_asked_in']

describe('the wording of a revert request', () => {
  it('says revert, never undo', () => {
    for (const key of requestKeys) {
      const text = briefs[key]
      expect(typeof text, key).toBe('string')
      expect(text as string, key).not.toMatch(/undo/i)
    }
    expect(briefs.revert_ask).toBe('Ask the agent to revert')
    expect(briefs.revert_request_for).toMatch(/^Revert request/)
  })

  it('keeps no key named for undo', () => {
    expect(Object.keys(briefs).filter(k => k.startsWith('undo'))).toEqual([])
  })
})
