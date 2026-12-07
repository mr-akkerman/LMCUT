// Screening («Режиссура», UI word Directing; ADR 0169): the player, the lane strip under it and a
// right column with Briefs, Versions and Activity. One fixed layout owned by
// this file; the App frame around it owns the header, the dialogs and the
// status bar.
//
// The player is THE player surface while Screening is up: the Editing preview
// is unmounted with Editing, so there is still one decode session. It shows
// the root and the brief marks (`PreviewSurface`'s `screening`), with the
// film's timecode under it (`ScreeningTimecode`); the lane strip is
// `ScreeningLanes`, the Briefs tab `BriefColumn`, the Versions tab
// `VersionsColumn`. With no agent connected, Briefs and Versions open on the
// way to connect one: a brief waits for an agent that is not there.
import { forwardRef, useLayoutEffect, useRef, type ForwardedRef, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../components/ui/button'
import { PreviewSurface, type PreviewSurfaceHandle } from '../preview/PreviewSurface'
import { AgentPanel } from '../agent/AgentPanel'
import { AgentConnectBanner } from '../agent/AgentConnectHint'
import { BriefColumn } from './BriefColumn'
import { ScreeningLanes } from './ScreeningLanes'
import { ScreeningTimecode } from './ScreeningTimecode'
import { VersionsColumn } from './VersionsColumn'
import { SCREENING_ZONE_BOUNDS, SCREENING_ZONES } from './screeningLayoutModel'
import { SPLITTER_THICKNESS } from './editingLayoutModel'
import { Splitter, useRoom, useZone } from './ZoneSplitter'
import { bumpPreviewLayoutEpoch } from '../preview/layoutRectCache'
import { useUiScale } from '../settings/layoutTheme'
import { SCREENING_TABPANEL_ID, SCREENING_TABS, setScreeningTab, setShellMode, useShell } from './shellStore'

interface ScreeningModeProps {
  hasContent: boolean
  /** The session's decodability verdict, as the Editing preview gets it: the
   *  one player must pick the same source for a clip in either mode. */
  previewDecodableOf?: (mediaId: string) => boolean
}

export const ScreeningMode = forwardRef(function ScreeningMode(
  { hasContent, previewDecodableOf }: ScreeningModeProps,
  previewRef: ForwardedRef<PreviewSurfaceHandle>,
) {
  const { t } = useTranslation()
  const tab = useShell(s => s.screeningTab)
  const scale = useUiScale()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const room = useRoom(rootRef, scale)
  // The splitter's own row is not room either zone can take.
  const lanes = useZone(SCREENING_ZONES.lanes, SCREENING_ZONE_BOUNDS.lanes, Math.max(0, room.height - SPLITTER_THICKNESS))
  // The player's overlays read a cached canvas box; the strip moving is a
  // relayout no observer on the canvas sees by itself.
  useLayoutEffect(() => {
    bumpPreviewLayoutEpoch()
  }, [lanes.size, scale])
  // Arrow keys walk the tabs (WAI-ARIA tabs pattern, automatic activation).
  // Stopped here so the window's ←/→ frame seek does not also fire.
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (step === 0 || event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) return
    event.preventDefault()
    event.stopPropagation()
    const next = SCREENING_TABS[(SCREENING_TABS.indexOf(tab) + step + SCREENING_TABS.length) % SCREENING_TABS.length]!
    setScreeningTab(next)
    document.getElementById(`screening-tab-${next}`)?.focus()
  }
  return (
    <div
      ref={rootRef}
      className="screening-shell"
      data-shell-mode="screening"
      style={{ gridTemplateRows: `minmax(0, 1fr) auto ${lanes.size * scale}px` }}
    >
      <section className="screening-player" aria-label={t('shell.zone.player')}>
        <div id="video-surface" className="video-surface">
          <PreviewSurface
            ref={previewRef}
            hasContent={hasContent}
            screening
            empty={<NothingToWatch />}
            {...(previewDecodableOf ? { previewDecodableOf } : {})}
          />
        </div>
        {hasContent && <ScreeningTimecode />}
      </section>
      <div className="screening-lanes-splitter">
        <Splitter zone={lanes} axis="y" label={t('shell.zone.lanes_splitter')} />
      </div>
      <section className="screening-lanes" aria-label={t('shell.zone.lanes')}>
        <ScreeningLanes />
      </section>
      <aside className="screening-column" aria-label={t('shell.zone.column')}>
        <div className="screening-tabs" role="tablist" aria-label={t('shell.zone.column')} onKeyDown={onTabKey}>
          {SCREENING_TABS.map(id => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`screening-tab-${id}`}
              className="screening-tab"
              aria-selected={tab === id}
              aria-controls={SCREENING_TABPANEL_ID}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => setScreeningTab(id)}
            >
              {t(`shell.tab.${id}`)}
            </button>
          ))}
        </div>
        <div
          id={SCREENING_TABPANEL_ID}
          className="screening-tabpanel"
          role="tabpanel"
          // A Tab stop of its own (WAI-ARIA tabs): a panel whose first content
          // is text, or an empty one, is otherwise skipped from the tab list.
          tabIndex={0}
          aria-labelledby={`screening-tab-${tab}`}
        >
          {/* After the panel's own Tab stop, so Tab still reaches the tabs
              first; the Activity tab says the same in the agent panel. */}
          {tab !== 'activity' && <AgentConnectBanner hintKey="shell.connect.hint" className="screening-connect" testId="screening-agent-connect" />}
          {tab === 'briefs' && <BriefColumn />}
          {tab === 'versions' && <VersionsColumn />}
          {tab === 'activity' && <AgentPanel />}
        </div>
      </aside>
    </div>
  )
})

/** The player of a film with no clip: what Screening needs before it has
 *  anything to show, and the way to Editing, where clips are added. */
function NothingToWatch() {
  const { t } = useTranslation()
  return (
    <div className="screening-empty" role="status" data-testid="screening-empty">
      <p className="screening-empty-title">{t('shell.empty.title')}</p>
      <p className="screening-empty-hint">{t('shell.empty.hint')}</p>
      <Button size="sm" onClick={() => setShellMode('editing')}>
        {t('shell.empty.open_editing')}
      </Button>
    </div>
  )
}
