// The film's timecode under Screening's player (ADR 0169): where the playhead
// is and how long the film is, on the root's frame grid, in the format the
// Editing transport reads (`formatTimecode`).
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { formatTimecode } from '../frames'
import { playheadTimeUs, usePlayheadStore } from '../state/playheadStore'
import { compositionOrRoot, useProjectStore, type ProjectStoreState } from '../state/projectStore'

const rootOf = (s: ProjectStoreState) => compositionOrRoot(s.summary, s.summary?.root_id ?? null)

export function ScreeningTimecode() {
  const { t } = useTranslation()
  // Three primitives, so only a change of the root's grid or length renders.
  const fpsNum = useProjectStore(s => rootOf(s)?.fps_num ?? null)
  const fpsDen = useProjectStore(s => rootOf(s)?.fps_den ?? null)
  const durationUs = useProjectStore(s => rootOf(s)?.duration_us ?? null)
  const current = useRef<HTMLSpanElement | null>(null)

  // The playhead moves at frame rate while playing: a transient subscription
  // writes the text node and renders nothing (`state/playheadStore.ts`, tier 2).
  useEffect(() => {
    if (fpsNum === null || fpsDen === null) return
    const paint = (us: number) => {
      if (current.current) current.current.textContent = formatTimecode(us, fpsNum, fpsDen)
    }
    paint(playheadTimeUs())
    return usePlayheadStore.subscribe(s => paint(s.timeUs))
  }, [fpsNum, fpsDen])

  if (fpsNum === null || fpsDen === null || durationUs === null) return null
  return (
    <p className="screening-timecode" role="timer" aria-label={t('shell.timecode.label')} data-testid="screening-timecode">
      <span
        ref={current}
        className="screening-timecode-current"
        data-testid="screening-timecode-current"
        title={t('shell.timecode.current')}
      >
        {formatTimecode(playheadTimeUs(), fpsNum, fpsDen)}
      </span>
      {' / '}
      <span data-testid="screening-timecode-duration" title={t('shell.timecode.duration')}>
        {formatTimecode(durationUs, fpsNum, fpsDen)}
      </span>
    </p>
  )
}
