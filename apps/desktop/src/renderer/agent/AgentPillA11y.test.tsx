// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import i18n from '../i18n'
import type { AgentPresence } from './presence'

const mocks = vi.hoisted(() => ({ presence: null as AgentPresence | null }))
vi.mock('./presence', async (importActual) => ({
  ...await importActual<typeof import('./presence')>(), useAgentPresence: () => mocks.presence,
}))
vi.mock('../state/briefsStore', async (importActual) => ({
  ...await importActual<typeof import('../state/briefsStore')>(), useBriefsConsumer: () => {},
}))

import { AgentPill, truncateBrief } from './AgentPill'

beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  mocks.presence = { state: 'working', session_id: 's', client: 'Test agent', connection_id: 'c', place: null }
})
afterEach(() => cleanup())

describe('truncateBrief', () => {
  it('never splits a grapheme: an emoji sequence or a combining accent stays whole or goes whole', () => {
    const family = '\u{1F468}‍\u{1F469}‍\u{1F467}'
    const accented = 'é'
    for (const unit of [family, accented, '\u{1F1EF}\u{1F1F5}']) {
      for (let max = 2; max <= 6; max++) {
        const shown = truncateBrief(unit.repeat(10), max)
        expect(shown.endsWith('…')).toBe(true)
        expect(shown.slice(0, -1)).toBe(unit.repeat(max - 1))
      }
    }
  })
})

describe('AgentPill live region', () => {
  it('sits outside the button, and the button still names the state', () => {
    render(<AgentPill onOpen={() => {}} />)
    const button = screen.getByRole('button')
    const status = screen.getByRole('status')
    expect(button.contains(status)).toBe(false)
    expect(status.textContent).toBe('working')
    expect(button.querySelector('.agent-pill-state')?.getAttribute('aria-hidden')).not.toBe('true')
  })
})
