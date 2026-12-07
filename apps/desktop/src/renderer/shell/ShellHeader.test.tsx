// @vitest-environment jsdom
// The App frame's header in both modes (ADR 0169): the mode switch, the
// project name and the agent pill, which leads to Screening only when pressed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import i18n from '../i18n'
import type { AgentPresence } from '../agent/presence'
import type { ShellDocument } from '../../shared/shell'

const mocks = vi.hoisted(() => ({
  presence: null as AgentPresence | null,
  shellSet: vi.fn<(doc: ShellDocument) => Promise<ShellDocument>>(async d => d),
}))
vi.mock('../agent/presence', async (importActual) => ({
  ...await importActual<typeof import('../agent/presence')>(), useAgentPresence: () => mocks.presence,
}))
vi.mock('../state/briefsStore', async (importActual) => ({
  ...await importActual<typeof import('../state/briefsStore')>(), useBriefsConsumer: () => {},
}))
vi.mock('../components/WindowControls', () => ({ WindowControls: () => null }))
vi.mock('../ipc', async (importActual) => ({
  ...await importActual<typeof import('../ipc')>(), shellSet: mocks.shellSet,
}))

import { AppMenuBar } from '../app/AppMenuBar'
import { resetShellForTests, useShell } from './shellStore'

function renderHeader(onOpenAgent = vi.fn()) {
  render(
    <AppMenuBar
      pong="ok"
      onOpenSearch={() => {}}
      projectName="Holiday cut"
      onOpenAgent={onOpenAgent}
    />,
  )
  return onOpenAgent
}

beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  resetShellForTests()
  mocks.presence = null
  mocks.shellSet.mockClear()
})
afterEach(() => cleanup())

describe('shell header', () => {
  it('renders the mode switch with the current mode pressed, and the project name', () => {
    renderHeader()
    const group = screen.getByRole('group', { name: 'Mode' })
    const editing = screen.getByRole('button', { name: 'Editing' })
    const screening = screen.getByRole('button', { name: 'Directing' })
    expect(group.contains(editing) && group.contains(screening)).toBe(true)
    expect(editing.getAttribute('aria-pressed')).toBe('true')
    expect(screening.getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByText('Holiday cut')).toBeTruthy()
  })

  it('switches and persists the mode from the switch', () => {
    renderHeader()
    fireEvent.click(screen.getByRole('button', { name: 'Directing' }))
    expect(useShell.getState().doc.mode).toBe('screening')
    expect(screen.getByRole('button', { name: 'Directing' }).getAttribute('aria-pressed')).toBe('true')
    expect(mocks.shellSet).toHaveBeenCalledWith(expect.objectContaining({ mode: 'screening' }))
  })

  it('names the switch in Russian', async () => {
    await i18n.changeLanguage('ru-RU')
    renderHeader()
    expect(screen.getByRole('button', { name: 'Режиссура' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Монтаж' })).toBeTruthy()
  })

  it('shows the agent pill while a session is active; pressing it is the only way it acts', () => {
    const onOpen = renderHeader()
    expect(document.querySelector('.app-header .agent-pill')).toBeNull()
    cleanup()
    mocks.presence = { state: 'working', session_id: 's-1', client: 'Test agent', connection_id: 'c-1', place: null, step: 'split_layer' }
    renderHeader(onOpen)
    const pill = document.querySelector<HTMLButtonElement>('.app-header button.agent-pill')
    expect(pill?.textContent).toContain('Test agent')
    expect(onOpen).not.toHaveBeenCalled()
    expect(useShell.getState().doc.mode).toBe('editing')
    fireEvent.click(pill!)
    expect(onOpen).toHaveBeenCalledOnce()
  })
})
