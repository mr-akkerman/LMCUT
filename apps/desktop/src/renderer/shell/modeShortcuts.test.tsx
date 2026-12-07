// @vitest-environment jsdom
// The direct mode keys (ADR 0169 § Keyboard): one per mode beside the toggle,
// rebindable through the keybindings overrides, live in both modes and dead in
// a text field, where a switch would unmount the field being typed in.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

vi.mock('../ipc', () => ({
  logEmit: vi.fn(() => Promise.resolve()),
  shellGet: vi.fn(),
  shellSet: vi.fn(async (doc: unknown) => doc),
}))

import { ACTION_DEFS, liveInScreening, type ActionId } from '../shortcuts/defs'
import { bindingsEqual, parseBinding } from '../shortcuts/match'
import { useShortcuts, type OverrideMap } from '../shortcuts/useShortcuts'
import { setActiveRegion } from '../focus/focusRegionStore'
import { resetShellForTests, setShellMode, useShell } from './shellStore'

const seekNextMarker = vi.fn()
const handlers = {
  goToScreening: () => setShellMode('screening'),
  goToEditing: () => setShellMode('editing'),
  seekNextMarker,
}

function Harness({ overrides, screening = false }: { overrides?: OverrideMap; screening?: boolean }) {
  useShortcuts({ handlers, screening, ...(overrides ? { overrides } : {}) })
  return null
}

function press(spec: string, target: Element = document.body): KeyboardEvent {
  const b = parseBinding(spec)
  const ev = new KeyboardEvent('keydown', {
    key: b.key, ctrlKey: b.ctrl, metaKey: b.meta, shiftKey: b.shift, altKey: b.alt, bubbles: true, cancelable: true,
  })
  target.dispatchEvent(ev)
  return ev
}

const defaultKey = (id: ActionId) => ACTION_DEFS[id].defaultKeys[0]!
const mode = () => useShell.getState().doc.mode

beforeEach(() => {
  resetShellForTests()
  seekNextMarker.mockClear()
})
afterEach(() => {
  cleanup()
  setActiveRegion(null)
  document.body.replaceChildren()
})

describe('direct mode keys', () => {
  it('bind Screening and Editing to the first two digit chords, unscoped and live in Screening', () => {
    expect(ACTION_DEFS.goToScreening.defaultKeys).toEqual(['Mod+1'])
    expect(ACTION_DEFS.goToEditing.defaultKeys).toEqual(['Mod+2'])
    for (const id of ['goToScreening', 'goToEditing'] as const) {
      expect(ACTION_DEFS[id].scope).toBeUndefined()
      expect(liveInScreening(id)).toBe(true)
    }
    // The toggle stays as the spare key, on a chord of its own.
    expect(bindingsEqual(defaultKey('toggleShellMode'), defaultKey('goToScreening'))).toBe(false)
    expect(bindingsEqual(defaultKey('toggleShellMode'), defaultKey('goToEditing'))).toBe(false)
  })

  it('open their own mode, whichever mode is shown', () => {
    const { rerender } = render(<Harness />)
    expect(press(defaultKey('goToScreening')).defaultPrevented).toBe(true)
    expect(mode()).toBe('screening')
    // Pressing the shown mode's key leaves it shown.
    rerender(<Harness screening />)
    press(defaultKey('goToScreening'))
    expect(mode()).toBe('screening')
    press(defaultKey('goToEditing'))
    expect(mode()).toBe('editing')
  })

  it('work whichever zone holds focus', () => {
    setActiveRegion('timeline')
    render(<Harness />)
    press(defaultKey('goToScreening'))
    expect(mode()).toBe('screening')
  })

  it('follow a keybindings override and drop the default chord', () => {
    render(<Harness overrides={{ goToScreening: ['Mod+Alt+S'] }} />)
    expect(press(defaultKey('goToScreening')).defaultPrevented).toBe(false)
    expect(mode()).toBe('editing')
    press('Mod+Alt+S')
    expect(mode()).toBe('screening')
    // An override of one action leaves the other on its default.
    press(defaultKey('goToEditing'))
    expect(mode()).toBe('editing')
  })

  it('work on a layout whose digit row types no digit', () => {
    render(<Harness />)
    // AZERTY: the 1 and 2 keys type `&` and `é` unshifted.
    const b = parseBinding(defaultKey('goToScreening'))
    const ev = new KeyboardEvent('keydown', {
      key: '&', code: 'Digit1', ctrlKey: b.ctrl, metaKey: b.meta, bubbles: true, cancelable: true,
    })
    document.body.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(mode()).toBe('screening')
    const e = parseBinding(defaultKey('goToEditing'))
    document.body.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'é', code: 'Digit2', ctrlKey: e.ctrl, metaKey: e.meta, bubbles: true, cancelable: true,
    }))
    expect(mode()).toBe('editing')
  })

  it('yield a default chord another action took by override', () => {
    render(<Harness overrides={{ seekNextMarker: [defaultKey('goToScreening')] }} />)
    press(defaultKey('goToScreening'))
    expect(seekNextMarker).toHaveBeenCalledTimes(1)
    expect(mode()).toBe('editing')
    // The other mode key keeps its default.
    setShellMode('screening')
    press(defaultKey('goToEditing'))
    expect(mode()).toBe('editing')
  })

  it('stand down unbound', () => {
    render(<Harness overrides={{ goToScreening: [] }} />)
    press(defaultKey('goToScreening'))
    expect(mode()).toBe('editing')
  })

  it('stand down in a text field without consuming the key', () => {
    render(<Harness />)
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()
    const ev = press(defaultKey('goToScreening'), input)
    expect(ev.defaultPrevented).toBe(false)
    expect(mode()).toBe('editing')

    setShellMode('screening')
    const textarea = document.createElement('textarea')
    document.body.appendChild(textarea)
    press(defaultKey('goToEditing'), textarea)
    expect(mode()).toBe('screening')
  })

  it('stand down in an open menu', () => {
    render(<Harness />)
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    const item = document.createElement('div')
    item.setAttribute('role', 'menuitem')
    item.tabIndex = -1
    menu.appendChild(item)
    document.body.appendChild(menu)
    press(defaultKey('goToScreening'), item)
    expect(mode()).toBe('editing')
  })
})
