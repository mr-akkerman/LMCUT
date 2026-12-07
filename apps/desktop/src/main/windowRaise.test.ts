import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { commandLine: { appendSwitch: vi.fn() } } }))

const { runsInBackground } = await import('./windowRaise')

describe('runsInBackground', () => {
  it('keeps a local E2E build out of the user’s way unless asked to come forward', () => {
    expect(runsInBackground(true, false, false)).toBe(true)
    expect(runsInBackground(true, true, false)).toBe(false)
  })

  it('keeps the foreground on CI, where specs assert the OS focus', () => {
    expect(runsInBackground(true, false, true)).toBe(false)
  })

  it('never applies outside an E2E build', () => {
    expect(runsInBackground(false, false, false)).toBe(false)
    expect(runsInBackground(false, true, false)).toBe(false)
  })
})
