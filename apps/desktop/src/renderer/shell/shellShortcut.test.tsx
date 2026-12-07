// @vitest-environment jsdom
// The mode toggle (ADR 0169 § Keyboard): global, from the shortcut registry,
// in both modes, and dead in a text field like the direct mode keys.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

vi.mock('../ipc', () => ({
  logEmit: vi.fn(() => Promise.resolve()),
  shellGet: vi.fn(),
  shellSet: vi.fn(async (doc: unknown) => doc),
}))

import { ACTION_DEFS } from '../shortcuts/defs'
import { parseBinding } from '../shortcuts/match'
import { useShortcuts } from '../shortcuts/useShortcuts'
import { setActiveRegion } from '../focus/focusRegionStore'
import { resetShellForTests, toggleShellMode, useShell } from './shellStore'

function Harness() {
  useShortcuts({ handlers: { toggleShellMode } })
  return null
}

function pressModeKey(target: Element = document.body) {
  const b = parseBinding(ACTION_DEFS.toggleShellMode.defaultKeys[0]!)
  target.dispatchEvent(new KeyboardEvent('keydown', {
    key: b.key, ctrlKey: b.ctrl, metaKey: b.meta, shiftKey: b.shift, altKey: b.alt, bubbles: true, cancelable: true,
  }))
}

beforeEach(() => resetShellForTests())
afterEach(() => { cleanup(); setActiveRegion(null) })

describe('mode shortcut', () => {
  it('has a default chord', () => {
    expect(ACTION_DEFS.toggleShellMode.defaultKeys.length).toBeGreaterThan(0)
    expect(ACTION_DEFS.toggleShellMode.scope).toBeUndefined()
  })

  it('toggles Screening and Editing', () => {
    render(<Harness />)
    pressModeKey()
    expect(useShell.getState().doc.mode).toBe('screening')
    pressModeKey()
    expect(useShell.getState().doc.mode).toBe('editing')
  })

  it('stands down in a text field without consuming the key', () => {
    render(<Harness />)
    for (const tag of ['input', 'textarea'] as const) {
      const field = document.createElement(tag)
      document.body.appendChild(field)
      field.focus()
      const b = parseBinding(ACTION_DEFS.toggleShellMode.defaultKeys[0]!)
      const ev = new KeyboardEvent('keydown', {
        key: b.key, ctrlKey: b.ctrl, metaKey: b.meta, shiftKey: b.shift, altKey: b.alt, bubbles: true, cancelable: true,
      })
      field.dispatchEvent(ev)
      expect(ev.defaultPrevented, tag).toBe(false)
      expect(useShell.getState().doc.mode, tag).toBe('editing')
      field.remove()
    }
  })

  it('works whichever zone holds focus', () => {
    render(<Harness />)
    setActiveRegion('timeline')
    pressModeKey()
    expect(useShell.getState().doc.mode).toBe('screening')
  })
})
