// Editing's zone geometry lives in shell.json: each change is one write of
// the whole document, and a change to what is already held writes nothing.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShellDocument } from '../../shared/shell'

const mocks = vi.hoisted(() => ({
  shellGet: vi.fn<() => Promise<ShellDocument>>(),
  shellSet: vi.fn<(doc: ShellDocument) => Promise<ShellDocument>>(),
}))
vi.mock('../ipc', () => ({ shellGet: mocks.shellGet, shellSet: mocks.shellSet }))

import { loadShell, resetShellForTests, resetShellLayout, setShellZone, useShell } from './shellStore'

const held = (): ShellDocument => ({ version: 1, mode: 'editing', zones: { column: { size: 300 } }, drawer_tab: null })

beforeEach(async () => {
  resetShellForTests()
  mocks.shellSet.mockReset().mockImplementation(async d => d)
  mocks.shellGet.mockReset().mockResolvedValue(held())
  await loadShell()
})

describe('reset layout', () => {
  it('drops every zone and the drawer tab in one write, keeping the mode', () => {
    resetShellLayout()
    expect(mocks.shellSet).toHaveBeenCalledOnce()
    expect(mocks.shellSet).toHaveBeenLastCalledWith({ ...held(), zones: {}, drawer_tab: null })
    expect(useShell.getState().doc.mode).toBe('editing')
  })

  it('writes nothing when the layout is already the default', () => {
    resetShellLayout()
    resetShellLayout()
    expect(mocks.shellSet).toHaveBeenCalledOnce()
  })
})

describe('zone geometry', () => {
  it('writes a zone beside the others, once per change', () => {
    setShellZone('editing.timeline', { size: 280 })
    expect(mocks.shellSet).toHaveBeenCalledOnce()
    expect(useShell.getState().doc.zones).toEqual({ column: { size: 300 }, 'editing.timeline': { size: 280 } })
    setShellZone('editing.timeline', { size: 280 })
    expect(mocks.shellSet).toHaveBeenCalledOnce()
  })
})
