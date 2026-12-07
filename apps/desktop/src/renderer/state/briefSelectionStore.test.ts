// The brief hover the lane strip's marks and the brief column's cards share:
// one brief at a time, a late leave never drops another brief's hover, and a
// project switch forgets it with the selection.
import { afterEach, describe, expect, it } from 'vitest'

import { summaryFixture } from '../testing/summaryFixture'
import { hoverBrief, revealBrief, unhoverBrief, useBriefSelection } from './briefSelectionStore'
import { useProjectStore } from './projectStore'

const hovered = () => useBriefSelection.getState().hoveredId

afterEach(() => {
  useBriefSelection.setState({ selectedId: null, revealed: 0, hoveredId: null })
  useProjectStore.getState().apply(null)
})

describe('the brief hover', () => {
  it('names one brief, apart from the selection', () => {
    revealBrief('a')
    hoverBrief('b')
    expect([useBriefSelection.getState().selectedId, hovered()]).toEqual(['a', 'b'])
    hoverBrief('c')
    expect(hovered()).toBe('c')
  })

  it('lets go only for the brief it names: a late leave of another keeps it', () => {
    hoverBrief('a')
    hoverBrief('b')
    unhoverBrief('a')
    expect(hovered()).toBe('b')
    unhoverBrief('b')
    expect(hovered()).toBeNull()
  })

  it('goes with the selection when another project opens', () => {
    useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 1_000_000 } }))
    revealBrief('a')
    hoverBrief('a')
    useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 1_000_000 }, project_id: 'project-2' }))
    expect([useBriefSelection.getState().selectedId, hovered()]).toEqual([null, null])
  })
})
