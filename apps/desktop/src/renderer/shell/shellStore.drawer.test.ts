// The drawer's tab and open state persist in shell.json: the tab in
// `drawer_tab`, the open state as the drawer zone's `collapsed` beside its
// width, each in one write and only when something changed.
import { beforeEach, expect, it, vi } from 'vitest'
import type { ShellDocument } from '../../shared/shell'

const mocks = vi.hoisted(() => ({
  shellGet: vi.fn<() => Promise<ShellDocument>>(),
  shellSet: vi.fn<(doc: ShellDocument) => Promise<ShellDocument>>(),
}))
vi.mock('../ipc', () => ({ shellGet: mocks.shellGet, shellSet: mocks.shellSet }))

import { DRAWER_ZONE } from './drawerModel'
import { loadShell, resetShellForTests, setDrawer, useShell } from './shellStore'

beforeEach(async () => {
  resetShellForTests()
  mocks.shellSet.mockReset().mockImplementation(async d => d)
  mocks.shellGet.mockReset().mockResolvedValue({
    version: 1,
    mode: 'editing',
    zones: { [DRAWER_ZONE]: { size: 300 } },
    drawer_tab: null,
  })
  await loadShell()
})

it('keeps the picked tab', () => {
  setDrawer({ tab: 'history' })
  expect(mocks.shellSet).toHaveBeenCalledOnce()
  expect(mocks.shellSet.mock.calls[0]![0].drawer_tab).toBe('history')
})

it('collapses and expands through the zone, keeping its width', () => {
  setDrawer({ open: false })
  expect(useShell.getState().doc.zones[DRAWER_ZONE]).toEqual({ size: 300, collapsed: true })
  setDrawer({ tab: 'marker', open: true })
  const doc = useShell.getState().doc
  expect(doc.zones[DRAWER_ZONE]).toEqual({ size: 300, collapsed: false })
  expect(doc.drawer_tab).toBe('marker')
  expect(mocks.shellSet).toHaveBeenCalledTimes(2)
})

it('writes nothing when the drawer already shows what is asked', () => {
  setDrawer({ tab: 'media', open: true })
  expect(mocks.shellSet).not.toHaveBeenCalled()
})
