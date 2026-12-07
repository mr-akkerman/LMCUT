// A shell.json written while the dock existed carries `editing_layout`, which
// picked between the dock and the fixed layout. The fixed layout is the only
// Editing layout now, so the field is dropped on read and the rest survives.
import { describe, expect, it } from 'vitest'
import { normalizeShellDocument } from './shell'

describe('a shell document from before the dock was removed', () => {
  it('drops editing_layout and keeps the mode, the zones and the drawer tab', () => {
    for (const value of ['fixed', 'dock', 1, null, { fixed: true }]) {
      const doc = normalizeShellDocument({
        version: 1,
        mode: 'screening',
        zones: { 'editing.drawer': { size: 300, collapsed: true } },
        drawer_tab: 'marker',
        editing_layout: value,
      })
      expect('editing_layout' in doc).toBe(false)
      expect(doc).toEqual({
        version: 1,
        mode: 'screening',
        zones: { 'editing.drawer': { size: 300, collapsed: true } },
        drawer_tab: 'marker',
      })
    }
  })
})
