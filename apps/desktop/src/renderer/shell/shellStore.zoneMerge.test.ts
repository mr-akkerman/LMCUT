// A zone write lands over what the zone already holds: a size from a splitter
// keeps the zone's `collapsed`, which a later build may have written.
import { beforeEach, expect, it, vi } from 'vitest'
import type { ShellDocument } from '../../shared/shell'

const mocks = vi.hoisted(() => ({
  shellGet: vi.fn<() => Promise<ShellDocument>>(),
  shellSet: vi.fn<(doc: ShellDocument) => Promise<ShellDocument>>(),
}))
vi.mock('../ipc', () => ({ shellGet: mocks.shellGet, shellSet: mocks.shellSet }))

import { loadShell, resetShellForTests, setShellZone, useShell } from './shellStore'

beforeEach(async () => {
  resetShellForTests()
  mocks.shellSet.mockReset().mockImplementation(async d => d)
  mocks.shellGet.mockReset().mockResolvedValue({
    version: 1,
    mode: 'editing',
    zones: { 'editing.timeline': { size: 300, collapsed: true } },
    drawer_tab: null,
  })
  await loadShell()
})

it('keeps the fields a zone write leaves out', () => {
  setShellZone('editing.timeline', { size: 280 })
  expect(useShell.getState().doc.zones['editing.timeline']).toEqual({ size: 280, collapsed: true })
  expect(mocks.shellSet).toHaveBeenCalledOnce()
})

it('writes nothing when the merged zone is what is held', () => {
  setShellZone('editing.timeline', { size: 300 })
  expect(mocks.shellSet).not.toHaveBeenCalled()
})
