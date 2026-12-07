import { afterEach, describe, expect, it } from 'vitest'
import type { AgentActivity, AgentActivitySnapshot, AgentWorkSession } from '../../shared/agent-activity'
import type { LayerSummary, ProjectSummary, TrackSummary } from '../ipc'
import { useProjectStore } from '../state/projectStore'
import { ROOT_ID, groupLayerFixture, summaryFixture } from '../testing/summaryFixture'
import { useAgentActivity } from './activityStore'
import { PRESENCE_GONE_SPANS_LIMIT, derivePresence, rememberSpans, useAgentPresenceStore, wireAgentPresence, type AgentPresence, type LayerSpan, type PresenceIndex } from './presence'

const S = 1_000_000
const T0 = Date.parse('2026-01-01T00:00:00.000Z')
const iso = (ms: number) => new Date(T0 + ms).toISOString()

const layer = (id: string, start: number, end: number): LayerSummary => groupLayerFixture({ id, tStartUs: start, tEndUs: end })
const track = (id: string, layers: LayerSummary[]): TrackSummary => ({ id, kind: 'Video', label: null, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers })
const projectWith = (project_id: string, layers: LayerSummary[]): ProjectSummary =>
  summaryFixture({ project_id, root: { duration_us: 10 * S, tracks: [track('v1', layers)] } })

function indexOf(summary: ProjectSummary | null): PresenceIndex {
  const layerById = new Map<string, LayerSummary>(), trackIdByLayerId = new Map<string, string>(), compositionIdByLayerId = new Map<string, string>()
  for (const c of Object.values(summary?.compositions ?? {})) for (const t of c.tracks) for (const l of t.layers) {
    layerById.set(l.id, l); trackIdByLayerId.set(l.id, t.id); compositionIdByLayerId.set(l.id, c.id)
  }
  return { summary, layerById, trackIdByLayerId, compositionIdByLayerId }
}

const session = (id: string): AgentWorkSession => ({
  id, connection_id: 'conn-1', client: 'Example Agent', reason: 'r', started_at: iso(0), ended_at: null, end_reason: null, checkpoint_id: 'cp-1',
})
const deleteOp = (id: string, sessionId: string): AgentActivity => ({
  id: `row-${id}`, session_id: sessionId, connection_id: 'conn-1', client: 'Example Agent', tool: 'delete_layers', kind: 'operation',
  started_at: iso(0), ended_at: iso(1), state: 'done', duration_ms: null, message: '', affected: [{ kind: 'Layer', id }], entity_labels: [],
  history_ids: ['h-1'], effect: 'applied', args: {}, error: null,
})
const snapshot = (workspace_id: string, revision: number, s: AgentWorkSession, activities: AgentActivity[] = []): AgentActivitySnapshot => ({
  workspace_id, revision, session: s, sessions: [s], activities, evicted: 0, lock_reason: null, checkpoints: [], tacks: [],
})

/** Past the coalesced recompute: without `requestAnimationFrame` (this file
 *  runs in node) it is a microtask, queued before the one this awaits. */
const settle = async () => {
  expect(typeof requestAnimationFrame).toBe('undefined')
  await Promise.resolve()
}

describe('rememberSpans', () => {
  it('keeps at most PRESENCE_GONE_SPANS_LIMIT gone layers, dropping those gone longest', () => {
    const extra = 5
    let seen: ReadonlyMap<string, LayerSpan> = new Map()
    // Each summary holds one layer; every earlier one is gone from it.
    for (let i = 0; i < PRESENCE_GONE_SPANS_LIMIT + extra + 1; i++) {
      seen = rememberSpans(seen, indexOf(projectWith('p', [layer(`l${i}`, 0, S)])))
    }
    expect(seen.size).toBe(PRESENCE_GONE_SPANS_LIMIT + 1)
    for (let i = 0; i < extra; i++) expect(seen.has(`l${i}`)).toBe(false)
    expect(seen.has(`l${extra}`)).toBe(true)
    expect(seen.has(`l${PRESENCE_GONE_SPANS_LIMIT + extra}`)).toBe(true)
  })
})

describe('carried-over place', () => {
  it('is dropped once its composition is no longer in the summary', () => {
    const previous: AgentPresence = { state: 'idle', session_id: 's-1', client: 'Example Agent', connection_id: 'conn-1', place: { composition_id: 'grp-gone', layer_ids: ['x'] } }
    const kept: AgentPresence = { ...previous, place: { composition_id: ROOT_ID, t_us: S } }
    const input = { snapshot: snapshot('ws', 1, session('s-1')), index: indexOf(projectWith('p', [])), shownCompositionId: ROOT_ID, seen: new Map(), now: T0 }
    expect(derivePresence({ ...input, previous })?.place).toBeNull()
    expect(derivePresence({ ...input, previous: kept })?.place).toEqual(kept.place)
  })
})

describe('wireAgentPresence across a project switch', () => {
  let stop: (() => void) | null = null
  afterEach(() => {
    stop?.()
    stop = null
    useProjectStore.getState().apply(null)
    useAgentActivity.setState({ snapshot: null })
  })

  it('remembers the new project’s spans whichever store switches first, and never uses the old one’s', async () => {
    useAgentActivity.setState({ snapshot: snapshot('ws-a', 1, session('s-a')) })
    useProjectStore.getState().apply(projectWith('project-a', [layer('x', 6 * S, 8 * S)]))
    stop = wireAgentPresence()
    await settle()
    // The summary of the next project lands before its activity snapshot.
    useProjectStore.getState().apply(projectWith('project-b', [layer('y', 2 * S, 4 * S)]))
    await settle()
    useAgentActivity.setState({ snapshot: snapshot('ws-b', 2, session('s-b')) })
    await settle()
    // The agent deletes y: its span is the one seen in project B's first summary.
    useProjectStore.getState().apply(projectWith('project-b', []))
    useAgentActivity.setState({ snapshot: snapshot('ws-b', 3, session('s-b'), [deleteOp('y', 's-b')]) })
    await settle()
    expect(useAgentPresenceStore.getState().presence?.place).toMatchObject({ composition_id: ROOT_ID, t_us: 2 * S, layer_ids: ['y'] })
    // x lived only in project A: naming it here gives no place.
    useAgentActivity.setState({ snapshot: snapshot('ws-b', 4, session('s-b2'), [deleteOp('x', 's-b2')]) })
    await settle()
    expect(useAgentPresenceStore.getState().presence).toMatchObject({ session_id: 's-b2', place: null })
  })
})
