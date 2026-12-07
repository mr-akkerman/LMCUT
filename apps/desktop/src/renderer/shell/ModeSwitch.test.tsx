// @vitest-environment jsdom
// The header's mode switch (ADR 0169): each button's tooltip names the key
// that opens its mode as the user has it bound, or none.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, options?: { mode?: string; key?: string }) =>
      key === 'shell.switch_hint'
        ? `${options?.mode} (${options?.key})`
        : ({ 'shell.mode.screening': 'Screening', 'shell.mode.editing': 'Editing' } as Record<string, string>)[key] ?? key,
  }),
}))

vi.mock('../ipc', () => ({
  logEmit: vi.fn(() => Promise.resolve()),
  shellGet: vi.fn(),
  shellSet: vi.fn(async (doc: unknown) => doc),
}))

import { ShortcutBindingsProvider } from '../shortcuts/bindings-context'
import { resolveAccelerator } from '../shortcuts/match'
import type { OverrideMap } from '../shortcuts/useShortcuts'
import { ModeSwitch } from './ModeSwitch'
import { resetShellForTests } from './shellStore'

function renderSwitch(overrides: OverrideMap = {}) {
  render(
    <ShortcutBindingsProvider overrides={overrides}>
      <ModeSwitch />
    </ShortcutBindingsProvider>,
  )
}

const title = (name: string) => screen.getByRole('button', { name }).getAttribute('title')

afterEach(() => {
  cleanup()
  resetShellForTests()
})

describe('ModeSwitch tooltips', () => {
  it("name each mode's own key", () => {
    renderSwitch()
    expect(title('Screening')).toBe(`Screening (${resolveAccelerator('Mod+1')})`)
    expect(title('Editing')).toBe(`Editing (${resolveAccelerator('Mod+2')})`)
  })

  it('follow a rebind and drop the key of an unbound mode', () => {
    renderSwitch({ goToScreening: ['Mod+Alt+S'], goToEditing: [] })
    expect(title('Screening')).toBe(`Screening (${resolveAccelerator('Mod+Alt+S')})`)
    expect(title('Editing')).toBe('Editing')
  })

  // A keybindings file saved before the mode keys existed can hold Mod+1 or
  // Mod+2 on another action; the override owns the chord, so the tooltip must
  // not name it.
  it('name no key for a mode whose default chord another action took by override', () => {
    renderSwitch({ seekNextMarker: ['Mod+1'], seekPrevMarker: ['Mod+2'] })
    expect(title('Screening')).toBe('Screening')
    expect(title('Editing')).toBe('Editing')
  })
})
