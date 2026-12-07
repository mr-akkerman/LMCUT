// A closed brief's work is still settled from its card (ADR 0166 § Which
// cards offer the buttons): closing withdraws the brief and settles nothing,
// so the scope read, the revert check and the revert answer for it as for a
// done one.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { handleCallTool } from '../mcp/server'
import { AgentActivityService } from '../agent/activity'
import { createActor } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject } from '../state/model'
import { root } from '../state/__tests__/fixtures/project'
import { BriefStore } from './store'
import { BriefOperations } from './operations'
import { followOf } from './resolve'
import { briefId } from './__tests__/fixtures'
import { runBriefRevertIpc, runBriefScopeIpc, workedInEarlierOpening, type BriefRevertDeps, type BriefScopeDeps } from './revert'
import { BRIEF_REVERT_CHANNEL, BRIEF_REVERT_CHECK_CHANNEL, type BriefRevertCheck, type BriefRevertResult } from '../../shared/review'

const RUST_CATALOG = readFileSync('fixtures/mcp/rust-catalog-snapshot.json', 'utf8')

type Res = { isError?: boolean; content: Array<{ text: string }>; structuredContent?: Record<string, unknown> }

function host() {
  const ids = seededGen()
  const actor = createActor({ initial: blankProject(ids, 'brief-closed-review'), idGen: ids, clock: () => '<TS>' })
  const agent = new AgentActivityService(actor, vi.fn())
  agent.start()
  const store = new BriefStore({ changed: vi.fn() })
  let n = 0
  const operations = new BriefOperations({ store, followOf: (place) => followOf(actor.snapshot(), place), newId: () => briefId(++n), now: () => '2026-01-01T00:00:00.000Z' })
  const ts = {
    actor, agent, briefs: { store, operations },
    mcpCall: (name: string, argsJson: string, client?: string) => actor.mcpCall(name, argsJson, client),
    hybridDeps: { actor, compute: {}, enqueueDerivatives: vi.fn(), enqueueWorkspaceCopy: vi.fn(), workspaceDir: () => null, readFile: () => '', snapshotComposition: () => root(actor.snapshot()) },
    motifTool: () => [], handleInvoke: async () => null, start: () => {}, stop: () => {},
  } as any
  const backend = { mcpCallTool: async () => { throw new Error('rust must not be called') }, mcpReadResource: async () => { throw new Error('rust must not be read') }, mcpCatalog: async () => RUST_CATALOG } as any
  const call = (connection: string, name: string, args: Record<string, unknown> = {}) =>
    agent.run(connection, `client-${connection}`, name, args, false, () => handleCallTool(backend, () => ts, name, args, undefined, undefined, undefined, `client-${connection}`)) as Promise<Res>
  const brief = (text: string) => operations.create({ text, place: { kind: 'frame', composition_id: actor.snapshot().root_id, t_us: 0 } })
  const track = async (connection: string, label: string) => {
    const out = await call(connection, 'add_track', { label })
    expect(out.isError).toBeFalsy()
    return (out.structuredContent as { track_id: string }).track_id
  }
  let revision = 0
  actor.subscribe(() => { revision += 1 })
  const deps: BriefRevertDeps & BriefScopeDeps = {
    actor, sessionsServing: (id) => agent.sessionsServing(id), briefRevision: () => agent.briefAttributionRevision(),
    hasBrief: (id) => store.get(id) !== undefined,
    workedEarlier: (id) => workedInEarlierOpening(store.get(id)!, (s) => agent.briefOf(s) !== undefined),
    reviewVersion: () => ({ session: 1, revision, baseline_revision: actor.reviewRevision() }),
  }
  const scope = (id: string) => runBriefScopeIpc(deps, { brief_id: id }).scope
  const check = (id: string) => runBriefRevertIpc(deps, BRIEF_REVERT_CHECK_CHANNEL, { brief_id: id }) as BriefRevertCheck
  const revert = (id: string, version: unknown) => runBriefRevertIpc(deps, BRIEF_REVERT_CHANNEL, { brief_id: id, version }) as BriefRevertResult
  return { actor, call, brief, track, scope, check, revert, close: (id: string) => operations.setStatus(id, 'closed') }
}

/** A brief whose session made a track and ended, then
 *  closed by the user. */
async function closedAfterWork(h: ReturnType<typeof host>, text: string, connection: string) {
  const b = h.brief(text)
  await h.call(connection, 'begin_agent_session', { reason: text, brief: b.id, lock: false })
  const track = await h.track(connection, text)
  await h.call(connection, 'end_agent_session')
  h.close(b.id)
  return { id: b.id, track }
}

describe('a closed brief whose work awaits review', () => {
  it('keeps its scope: own while its changes alone await review', async () => {
    const h = host()
    const { id } = await closedAfterWork(h, 'Mine', 'one')
    expect(h.scope(id)).toBe('own')
  })

  it('is mixed beside another brief’s work, and none once approved', async () => {
    const h = host()
    const first = await closedAfterWork(h, 'First', 'one')
    const second = h.brief('Second')
    await h.call('two', 'begin_agent_session', { reason: 'Second', brief: second.id, lock: false })
    await h.track('two', 'second')
    expect(h.scope(first.id)).toBe('mixed')
    h.actor.approveReviewAll()
    expect(h.scope(first.id)).toBe('none')
  })

  it('is reverted through history, as one recorded step', async () => {
    const h = host()
    const { id, track } = await closedAfterWork(h, 'Mine', 'one')
    const check = h.check(id)
    expect(check).toMatchObject({ allowed: true, reason: null })
    const len = h.actor.historyStatus().len
    expect(h.revert(id, check.version)).toMatchObject({ applied: true, reason: null })
    expect(h.actor.historyStatus().len).toBe(len + 1)
    expect(root(h.actor.snapshot()).tracks.some((t) => t.id === track)).toBe(false)
  })
})
