// A brief's review scope (ADR 0166 § Three ways): whether every unreviewed
// change belongs only to sessions serving the brief, which picks the card's
// Approve and Revert.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { handleCallTool } from '../mcp/server'
import { AgentActivityService } from '../agent/activity'
import { createActor } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject } from '../state/model'
import { root } from '../state/__tests__/fixtures/project'
import { routeChannel } from '../state/router'
import { BriefStore } from './store'
import { BriefOperations } from './operations'
import { followOf } from './resolve'
import { briefId } from './__tests__/fixtures'
import { runBriefScopeIpc, type BriefScopeDeps } from './revert'
import { BRIEF_REVIEW_SCOPE_CHANNEL } from '../../shared/review'

const RUST_CATALOG = readFileSync('fixtures/mcp/rust-catalog-snapshot.json', 'utf8')
const MISSING = '00000000-0000-4000-8000-00000000beef'

type Res = { isError?: boolean; content: Array<{ text: string }>; structuredContent?: Record<string, unknown> }

function host() {
  const ids = seededGen()
  const actor = createActor({ initial: blankProject(ids, 'brief-review-scope'), idGen: ids, clock: () => '<TS>' })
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
  let open = true
  const deps: BriefScopeDeps = {
    actor, sessionsServing: (id) => agent.sessionsServing(id),
    hasBrief: (id) => store.get(id) !== undefined,
    reviewVersion: () => open ? { session: 1, revision, baseline_revision: actor.reviewRevision() } : null,
  }
  const scope = (id: string) => runBriefScopeIpc(deps, { brief_id: id })
  return { actor, call, brief, track, scope, close: () => { open = false } }
}

const refusal = (fn: () => unknown) => {
  try { fn() } catch (e) { return JSON.parse((e as Error).message) }
  throw new Error('expected a refusal')
}

describe('brief review scope', () => {
  it('routes to the review kind, never as a command', () => {
    expect(routeChannel(BRIEF_REVIEW_SCOPE_CHANNEL)).toEqual({ kind: 'review' })
  })

  it('is own for the brief whose sessions alone made every unreviewed change, none for another', async () => {
    const h = host()
    const mine = h.brief('Mine'), other = h.brief('Other')
    expect(h.scope(mine.id).scope).toBe('none')
    await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: mine.id, lock: false })
    await h.track('one', 'a')
    await h.track('one', 'b')
    await h.call('one', 'end_agent_session')
    const s = h.scope(mine.id)
    expect(s).toMatchObject({ brief_id: mine.id, scope: 'own' })
    expect(s.version).toEqual({ session: 1, revision: expect.any(Number), baseline_revision: h.actor.reviewRevision() })
    expect(h.scope(other.id).scope).toBe('none')
  })

  it('stays own when the user edits too: Revert all takes those, and says so', async () => {
    const h = host()
    const mine = h.brief('Mine')
    await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: mine.id, lock: false })
    const x = await h.track('one', 'mine')
    expect(h.actor.dispatch('add_track', {}).ok).toBe(true)
    expect(h.actor.dispatch('rename_track', { track: x, label: 'renamed' }).ok).toBe(true)
    expect(h.scope(mine.id).scope).toBe('own')
  })

  it('is mixed for each of two briefs whose sessions both await review', async () => {
    const h = host()
    const first = h.brief('First'), second = h.brief('Second')
    await h.call('one', 'begin_agent_session', { reason: 'First', brief: first.id, lock: false })
    await h.track('one', 'first')
    await h.call('one', 'end_agent_session')
    await h.call('two', 'begin_agent_session', { reason: 'Second', brief: second.id, lock: false })
    await h.track('two', 'second')
    expect(h.scope(first.id).scope).toBe('mixed')
    expect(h.scope(second.id).scope).toBe('mixed')
  })

  it('is mixed when an agent commit outside any session awaits review too', async () => {
    const h = host()
    const mine = h.brief('Mine')
    await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: mine.id, lock: false })
    await h.track('one', 'mine')
    await h.call('one', 'end_agent_session')
    await h.track('two', 'loose')
    expect(h.scope(mine.id).scope).toBe('mixed')
  })

  it('is none once the work is approved', async () => {
    const h = host()
    const mine = h.brief('Mine')
    await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: mine.id, lock: false })
    await h.track('one', 'mine')
    h.actor.approveReviewAll()
    expect(h.scope(mine.id).scope).toBe('none')
  })

  it('is none with no view when nothing is current', async () => {
    const h = host()
    const mine = h.brief('Mine')
    await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: mine.id, lock: false })
    await h.track('one', 'mine')
    h.close()
    expect(h.scope(mine.id)).toEqual({ brief_id: mine.id, version: null, scope: 'none' })
  })

  it('refuses an unknown brief and a malformed id', () => {
    const h = host()
    expect(refusal(() => h.scope(MISSING))).toMatchObject({ error: 'BriefNotFound' })
    expect(refusal(() => h.scope('nope'))).toMatchObject({ error: 'InvalidArgument' })
  })
})
