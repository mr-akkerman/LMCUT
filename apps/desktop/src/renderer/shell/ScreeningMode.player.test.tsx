// @vitest-environment jsdom
// Screening's player is the same surface the Editing preview is: it gets the
// session's decodability verdict, so a clip resolves to the same source in
// either mode.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

const surfaceProps = vi.hoisted(() => ({ last: null as Record<string, unknown> | null }))
vi.mock('../preview/PreviewSurface', async () => {
  const { forwardRef } = await import('react')
  return {
    PreviewSurface: forwardRef(function Stub(props: Record<string, unknown>) {
      surfaceProps.last = props
      return <canvas />
    }),
  }
})
vi.mock('../agent/AgentPanel', () => ({ AgentPanel: () => null }))
vi.mock('../ipc', async (importActual) => ({ ...await importActual<typeof import('../ipc')>(), shellGet: vi.fn(), shellSet: vi.fn() }))

import { ScreeningMode } from './ScreeningMode'

afterEach(() => cleanup())

describe('Screening player', () => {
  it('hands the decodability verdict to the preview surface', () => {
    const verdict = (id: string) => id === 'm1'
    render(<ScreeningMode hasContent previewDecodableOf={verdict} />)
    expect(surfaceProps.last?.previewDecodableOf).toBe(verdict)
  })
})
