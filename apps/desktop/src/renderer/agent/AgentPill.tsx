// The agent pill (ADR 0167 § State and drawing, CONTEXT.md "Agent pill"): the
// active session agent's client, the brief it serves, its current step and
// its presence state, as one compact header control. It places itself nowhere
// and opens nothing itself: the header owns where it sits and what `onOpen`
// does.
import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { formatClock } from '../history/historyRows'
import { useBriefs, useBriefsConsumer } from '../state/briefsStore'
import { useAgentActivity } from './activityStore'
import { toolLabel } from './activityRows'
import { useAgentPresence } from './presence'
import './activity.css'

/** Longest brief text the pill shows before cutting it with an ellipsis; the
 *  tooltip carries the whole text. */
export const PILL_BRIEF_MAX_CHARS = 40

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

function subscribeReducedMotion(onChange: () => void): () => void {
  const query = typeof window.matchMedia === 'function' ? window.matchMedia(REDUCED_MOTION) : null
  query?.addEventListener?.('change', onChange)
  return () => query?.removeEventListener?.('change', onChange)
}
const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION).matches

const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null

/** `text` cut to `max` characters with an ellipsis. A character is a grapheme,
 *  so the cut never splits an emoji sequence or a letter from its accent. */
export function truncateBrief(text: string, max = PILL_BRIEF_MAX_CHARS): string {
  const flat = text.trim().replace(/\s+/g, ' ')
  const chars = graphemes ? Array.from(graphemes.segment(flat), s => s.segment) : [...flat]
  return chars.length <= max ? flat : `${chars.slice(0, max - 1).join('').trimEnd()}…`
}

export interface AgentPillProps {
  /** Makes the pill a button. Without it the pill is a status, not a control. */
  onOpen?: () => void
  /** With no active session, show a compact "No agent" pill instead of nothing. */
  showWhenAbsent?: boolean
  /** Feeds presence while true; a header mounted but hidden passes false. */
  enabled?: boolean
  className?: string
}

export function AgentPill({ onOpen, showWhenAbsent = false, enabled = true, className }: AgentPillProps) {
  const { t } = useTranslation()
  const presence = useAgentPresence(enabled)
  const briefId = presence?.brief_id
  useBriefsConsumer(enabled && briefId !== undefined)
  const briefText = useBriefs(s => briefId === undefined ? undefined : s.briefs.find(b => b.id === briefId)?.text)
  const briefStatus = useBriefs(s => briefId === undefined ? undefined : s.briefs.find(b => b.id === briefId)?.status)
  const startedAt = useAgentActivity(s => {
    const session = s.snapshot?.session
    return presence && session?.id === presence.session_id ? session.started_at : undefined
  })
  const noMotion = useSyncExternalStore(subscribeReducedMotion, reducedMotion, () => false)

  if (!presence && !showWhenAbsent) return null
  const state = presence?.state ?? 'absent'
  const stateLabel = t(`agent_pill.state.${state}`)
  const client = presence ? presence.client || t('agent_pill.unnamed_client') : t('agent_pill.no_agent')
  const brief = briefText ? truncateBrief(briefText) : null
  const step = presence?.step ? toolLabel(t, presence.step) : null
  const tooltip = presence
    ? [
        t('agent_pill.tooltip_client', { client }),
        t('agent_pill.tooltip_connection', { id: presence.connection_id }),
        ...(startedAt ? [t('agent_pill.tooltip_started', { time: formatClock(startedAt) })] : []),
        ...(briefText ? [t('agent_pill.tooltip_brief', { text: briefText })] : []),
      ].join('\n')
    : t('agent_pill.no_agent_hint')
  const pulse = state === 'working' && !noMotion

  const body = <>
    <span className={`agent-pill-dot${pulse ? ' is-pulsing' : ''}`} aria-hidden />
    <span className="agent-pill-client">{client}</span>
    {brief && <span className="agent-pill-brief">{brief}</span>}
    {brief && briefStatus && <span className="agent-pill-brief-status">{t(`agent_pill.brief_status.${briefStatus}`)}</span>}
    {step && <span className="agent-pill-step">{step}</span>}
    {/* In the button the state is part of its name; in the status span the
        live region below already reads it. */}
    {presence && <span className="agent-pill-state" aria-hidden={!onOpen}>{stateLabel}</span>}
  </>
  // Only the state is live: the step changes with every call and would flood
  // a screen reader. The region sits beside the pill, never inside a button,
  // whose children are presentational and may not announce.
  const live = <span className="sr-only" role="status" aria-live="polite">{presence ? stateLabel : ''}</span>
  const classes = `agent-pill${className ? ` ${className}` : ''}`
  return onOpen
    ? <><button type="button" className={classes} data-state={state} title={tooltip} onClick={onOpen}>{body}</button>{live}</>
    : <span className={classes} data-state={state} title={tooltip}>{body}{live}</span>
}
