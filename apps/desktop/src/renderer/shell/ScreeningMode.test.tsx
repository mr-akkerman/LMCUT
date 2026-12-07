// @vitest-environment jsdom
// Screening's fixed layout (ADR 0169): player, lane strip, right column with
// Briefs · Versions · Activity, the agent panel under Activity.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import i18n from '../i18n'

vi.mock('../preview/PreviewSurface', async () => {
  const { forwardRef } = await import('react')
  return { PreviewSurface: forwardRef(function Stub() { return <canvas data-testid="player" /> }) }
})
vi.mock('../agent/AgentPanel', () => ({ AgentPanel: () => <div data-testid="agent-panel" /> }))
vi.mock('../ipc', async (importActual) => ({ ...await importActual<typeof import('../ipc')>(), shellGet: vi.fn(), shellSet: vi.fn() }))

import { ScreeningMode } from './ScreeningMode'
import { resetShellForTests } from './shellStore'

beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  resetShellForTests()
})
afterEach(() => cleanup())

describe('ScreeningMode', () => {
  it('lays out the player, the lane strip and the column', () => {
    render(<ScreeningMode hasContent />)
    expect(screen.getByRole('region', { name: 'Player' }).contains(screen.getByTestId('player'))).toBe(true)
    expect(screen.getByRole('region', { name: 'Lanes' })).toBeTruthy()
    expect(screen.getAllByRole('tab').map(t => t.textContent)).toEqual(['Briefs', 'Versions', 'Activity'])
  })

  it('opens on Activity, which is the agent panel, and switches tabs', () => {
    render(<ScreeningMode hasContent />)
    expect(screen.getByRole('tab', { name: 'Activity' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByTestId('agent-panel')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'Briefs' }))
    expect(screen.getByRole('tab', { name: 'Briefs' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.queryByTestId('agent-panel')).toBeNull()
  })

  it('walks the tabs with the arrow keys', () => {
    render(<ScreeningMode hasContent />)
    const activity = screen.getByRole('tab', { name: 'Activity' })
    fireEvent.keyDown(activity, { key: 'ArrowRight' })
    expect(screen.getByRole('tab', { name: 'Briefs' }).getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Briefs' }))
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' })
    expect(screen.getByRole('tab', { name: 'Activity' }).getAttribute('aria-selected')).toBe('true')
  })
})
