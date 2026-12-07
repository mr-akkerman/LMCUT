// "Show panel X" goes through one router: the drawer, a zone or the inspector
// in Editing, Screening for the agent's activity and the version list.
import { beforeEach, describe, expect, it, vi } from 'vitest'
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

import { revealPanel } from './revealPanel'
import { loadShell, resetShellForTests, useShell } from './shellStore'
import { drawerOpenOf, drawerTabOf, DRAWER_ZONE } from './drawerModel'

async function start(doc: Partial<ShellDocument>) {
  resetShellForTests()
  mocks.shellSet.mockReset().mockImplementation(async d => d)
  mocks.shellGet.mockReset().mockResolvedValue({ version: 1, mode: 'editing', zones: {}, drawer_tab: null, ...doc })
  await loadShell()
}

describe('revealPanel', () => {
  beforeEach(() => start({}))

  it('opens a collapsed drawer on the asked tab in Editing', async () => {
    await start({ zones: { [DRAWER_ZONE]: { collapsed: true } } })
    revealPanel('caption')
    const doc = useShell.getState().doc
    expect(drawerTabOf(doc)).toBe('caption')
    expect(drawerOpenOf(doc)).toBe(true)
    expect(doc.mode).toBe('editing')
  })

  it('takes the Agent panel request to Screening Activity from Editing', () => {
    revealPanel('agent')
    expect(useShell.getState().doc.mode).toBe('screening')
    expect(useShell.getState().screeningTab).toBe('activity')
  })

  it('shows Versions for History in Screening, and leaves Screening for no Editing panel', async () => {
    await start({ mode: 'screening' })
    revealPanel('history')
    expect(useShell.getState().screeningTab).toBe('versions')
    revealPanel('media')
    expect(useShell.getState().doc.mode).toBe('screening')
  })
})
