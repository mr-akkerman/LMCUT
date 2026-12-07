// @vitest-environment jsdom
// Screening's Changes row (ADR 0169): one mark per review range on the root,
// placed on the film's width, carrying its change class and its label.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import i18n from '../i18n'
import type { ReviewRangeMark } from '../agent/reviewHighlight'

const mocks = vi.hoisted(() => ({ ranges: [] as ReviewRangeMark[], asked: [] as Array<string | null> }))
vi.mock('../agent/reviewStore', async (importActual) => ({
  ...await importActual<typeof import('../agent/reviewStore')>(),
  useReviewConsumer: () => {},
  useCompositionChangeRanges: (id: string | null) => { mocks.asked.push(id); return mocks.ranges },
  useChangeMarkLabel: () => (m: ReviewRangeMark) => `${m.cls} ${m.changeId}`,
}))
vi.mock('../state/briefsStore', async (importActual) => ({
  ...await importActual<typeof import('../state/briefsStore')>(), useBriefsConsumer: () => {},
}))
vi.mock('../ipc', async (importActual) => ({ ...await importActual<typeof import('../ipc')>(), shellGet: vi.fn(), shellSet: vi.fn() }))

import { ScreeningLanes } from './ScreeningLanes'
import { useProjectStore } from '../state/projectStore'
import { ROOT_ID, summaryFixture } from '../testing/summaryFixture'

const S = 1_000_000

beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  mocks.ranges = []
  mocks.asked = []
  useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 4 * S } }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useProjectStore.getState().apply(null)
})

describe('ScreeningLanes — the Changes row', () => {
  it('draws one mark per range of the root, with its class, label and place on the film', () => {
    mocks.ranges = [
      { changeId: 'Layer:a', cls: 'added', compositionId: ROOT_ID, tStartUs: 0, tEndUs: S },
      { changeId: 'Layer:m', cls: 'modified', compositionId: ROOT_ID, tStartUs: 2 * S, tEndUs: 3 * S },
    ]
    render(<ScreeningLanes />)
    expect(mocks.asked.every(id => id === ROOT_ID)).toBe(true)
    expect(mocks.asked.length).toBeGreaterThan(0)
    const row = screen.getByRole('group', { name: 'Changes' })
    const marks = row.querySelectorAll<HTMLElement>('[data-testid="lane-change"]')
    expect([...marks].map(m => m.getAttribute('data-change-class'))).toEqual(['added', 'modified'])
    expect([...marks].map(m => m.getAttribute('aria-label'))).toEqual(['added Layer:a', 'modified Layer:m'])
    expect(marks[0]!.style.left).toBe('0%')
    expect(marks[0]!.style.width).toBe('25%')
    expect(marks[1]!.style.left).toBe('50%')
  })

  it('sets a removed clip’s baseline footprint apart from current ranges', () => {
    mocks.ranges = [{ changeId: 'Layer:r', cls: 'removed', compositionId: ROOT_ID, tStartUs: S, tEndUs: 2 * S, historical: true }]
    render(<ScreeningLanes />)
    const mark = screen.getByTestId('lane-change')
    expect(mark.getAttribute('data-change-class')).toBe('removed')
    expect(mark.classList.contains('is-historical')).toBe(true)
  })

  it('draws no mark without a change', () => {
    render(<ScreeningLanes />)
    expect(screen.queryByTestId('lane-change')).toBeNull()
  })
})
