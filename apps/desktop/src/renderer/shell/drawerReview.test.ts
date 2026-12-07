// An edge of the drawer's routing: a tab a later build wrote survives a
// collapse.
import { expect, it, vi } from 'vitest'
import type { ShellDocument } from '../../shared/shell'

const mocks = vi.hoisted(() => ({
  shellGet: vi.fn<() => Promise<ShellDocument>>(),
  shellSet: vi.fn<(doc: ShellDocument) => Promise<ShellDocument>>(),
}))
vi.mock('../ipc', async importActual => ({
  ...(await importActual<typeof import('../ipc')>()),
  shellGet: mocks.shellGet,
  shellSet: mocks.shellSet,
}))

import { DRAWER_ZONE } from './drawerModel'
import { loadShell, resetShellForTests, setDrawer, useShell } from './shellStore'

async function start(doc: Partial<ShellDocument>) {
  resetShellForTests()
  mocks.shellSet.mockReset().mockImplementation(async d => d)
  mocks.shellGet.mockReset().mockResolvedValue({ version: 1, mode: 'editing', zones: {}, drawer_tab: null, ...doc })
  await loadShell()
}

it('keeps a tab it does not know through a collapse and an expand', async () => {
  await start({ drawer_tab: 'later-panel' })
  setDrawer({ open: false })
  expect(useShell.getState().doc.drawer_tab).toBe('later-panel')
  expect(useShell.getState().doc.zones[DRAWER_ZONE]?.collapsed).toBe(true)
  setDrawer({ open: true })
  expect(useShell.getState().doc.drawer_tab).toBe('later-panel')
  setDrawer({ tab: 'history' })
  expect(useShell.getState().doc.drawer_tab).toBe('history')
})
