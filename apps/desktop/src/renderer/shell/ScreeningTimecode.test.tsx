// @vitest-environment jsdom
// The film's timecode under Screening's player: the playhead and the film's
// length on the root's frame grid, in the Editing transport's format; the
// playhead's moves rewrite the text without rendering the component.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Profiler } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import i18n from '../i18n'

import { ScreeningTimecode } from './ScreeningTimecode'
import { formatTimecode } from '../frames'
import { setPlayheadTimeUs } from '../state/playheadStore'
import { useProjectStore } from '../state/projectStore'
import { compositionFixture, summaryFixture } from '../testing/summaryFixture'

const S = 1_000_000

function load(root: { fps_num: number; fps_den: number; duration_us: number }): void {
  useProjectStore.getState().apply(summaryFixture({
    root,
    // A Group with its own grid: the readout is the film's, never the Group's.
    groups: [compositionFixture({ id: 'group', fps_num: 60, fps_den: 1, duration_us: 3 * S })],
  }))
}

const current = () => screen.getByTestId('screening-timecode-current').textContent
const duration = () => screen.getByTestId('screening-timecode-duration').textContent

beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  setPlayheadTimeUs(0)
  load({ fps_num: 25, fps_den: 1, duration_us: 12 * S })
})
afterEach(() => {
  cleanup()
  setPlayheadTimeUs(0)
  useProjectStore.getState().apply(null)
})

describe('ScreeningTimecode', () => {
  it("reads the playhead and the film's length in the root's timecode", () => {
    setPlayheadTimeUs(2_520_000)
    render(<ScreeningTimecode />)
    expect(screen.getByRole('timer', { name: 'Film timecode' })).toBeTruthy()
    expect(current()).toBe(formatTimecode(2_520_000, 25, 1))
    expect(current()).toBe('00:00:02:13')
    expect(duration()).toBe('00:00:12:00')
  })

  it('follows the playhead with no render of its own', () => {
    let renders = 0
    render(<Profiler id="tc" onRender={() => { renders += 1 }}><ScreeningTimecode /></Profiler>)
    const settled = renders
    for (const us of [40_000, 80_000, 5 * S]) {
      act(() => setPlayheadTimeUs(us))
      expect(current()).toBe(formatTimecode(us, 25, 1))
    }
    expect(renders).toBe(settled)
  })

  it("follows a change of the root's grid and length", () => {
    setPlayheadTimeUs(S)
    render(<ScreeningTimecode />)
    act(() => load({ fps_num: 30, fps_den: 1, duration_us: 20 * S }))
    expect(duration()).toBe('00:00:20:00')
    act(() => setPlayheadTimeUs(1_500_000))
    expect(current()).toBe('00:00:01:15')
  })

  it('shows nothing with no project', () => {
    useProjectStore.getState().apply(null)
    render(<ScreeningTimecode />)
    expect(screen.queryByTestId('screening-timecode')).toBeNull()
  })
})
