// apps/desktop/src/main/mcp/server.briefChanges.test.ts
// `project://briefs/{id}/changes` (ADR 0166 § Three ways, path 3): what the
// work sessions serving a brief changed since the review baseline, shared
// entities marked, with the sessions' own history entries.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ErrorCode } from '@modelcontextprotocol/sdk/types.js'
import { buildMcpServer, handleCallTool, handleReadResource } from './server'
import { AgentActivityService } from '../agent/activity'
import { createActor } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject } from '../state/model'
import { root } from '../state/__tests__/fixtures/project'
import { BriefStore } from '../briefs/store'
import { BriefOperations } from '../briefs/operations'
import { followOf } from '../briefs/resolve'
import { briefId } from '../briefs/__tests__/fixtures'
import { NO_PROJECT_OPEN_MESSAGE } from './toolResult'

const RUST_CATALOG = readFileSync('fixtures/mcp/rust-catalog-snapshot.json', 'utf8')
const MISSING = '00000000-0000-4000-8000-00000000beef'

type Res = { isError?: boolean; content: Array<{ text: string }>; structuredContent?: Record<string, unknown> }

function host(opts: { open?: boolean } = {}) {
  const ids = seededGen()
  const actor = createActor({ initial: blankProject(ids, 'brief-changes'), idGen: ids, clock: () => '<TS>' })
  const agent = new AgentActivityService(actor, vi.fn())
  agent.start()
  const store = new BriefStore({ changed: vi.fn() })
  let n = 0
  const operations = new BriefOperations({ store, followOf: (place) => followOf(actor.snapshot(), place), newId: () => briefId(++n), now: () => '2026-01-01T00:00:00.000Z' })
  const ts = {
    actor, agent, briefs: { store, operations },
    ...(opts.open === false ? { openedProject: () => null } : {}),
    mcpCall: (name: string, argsJson: string, client?: string) => actor.mcpCall(name, argsJson, client),
    hybridDeps: { actor, compute: {}, enqueueDerivatives: vi.fn(), enqueueWorkspaceCopy: vi.fn(), workspaceDir: () => null, readFile: () => '', snapshotComposition: () => root(actor.snapshot()) },
    motifTool: () => [], handleInvoke: async () => null, start: () => {}, stop: () => {},
  } as any
  const backend = { mcpCallTool: async () => { throw new Error('rust must not be called') }, mcpReadResource: async () => { throw new Error('rust must not be read') }, mcpCatalog: async () => RUST_CATALOG } as any
  const call = (connection: string, name: string, args: Record<string, unknown> = {}) =>
    agent.run(connection, `client-${connection}`, name, args, false, () => handleCallTool(backend, () => ts, name, args, undefined, undefined, undefined, `client-${connection}`)) as Promise<Res>
  const brief = (text = 'Tighten this', reverts: string | null = null) => operations.create({ text, place: { kind: 'frame', composition_id: actor.snapshot().root_id, t_us: 0 }, reverts })
  const changes = async (id: string) => JSON.parse(((await handleReadResource(backend, () => ts, `project://briefs/${id}/changes`)) as any).contents[0].text)
  const read = (uri: string) => handleReadResource(backend, () => ts, uri)
  /** A track `connection` adds, answered with its id. */
  const track = async (connection: string, label: string) => {
    const out = await call(connection, 'add_track', { label })
    expect(out.isError).toBeFalsy()
    return (out.structuredContent as { track_id: string }).track_id
  }
  const rename = async (connection: string, id: string, label: string) =>
    expect((await call(connection, 'rename_track', { track_id: id, label })).isError).toBeFalsy()
  return { actor, agent, call, brief, changes, read, track, rename, ts, backend }
}

const json = (r: Res) => JSON.parse(r.content[0]!.text)

describe('project://briefs/{id}/changes', () => {
  it('lists what the sessions serving the brief changed, and not another brief’s work', async () => {
    const h = host()
    const mine = h.brief('Mine'), theirs = h.brief('Theirs')
    const s1 = json(await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: mine.id, lock: false }))
    const x = await h.track('one', 'mine')
    await h.call('one', 'end_agent_session')
    await h.call('two', 'begin_agent_session', { reason: 'Theirs', brief: theirs.id, lock: false })
    const y = await h.track('two', 'theirs')

    const out = await h.changes(mine.id)
    expect(out).toMatchObject({ brief_id: mine.id, has_baseline: true, sessions: [s1.id], entries_complete: true })
    expect(out.changes).toEqual([expect.objectContaining({ id: `Track:${x}`, class: 'added', shared: false, shared_with: [] })])
    expect(out.entries).toEqual([expect.objectContaining({ session_id: s1.id, reverted: false, changes: [expect.objectContaining({ id: `Track:${x}`, class: 'added' })] })])
    expect((await h.changes(theirs.id)).changes.map((c: { id: string }) => c.id)).toEqual([`Track:${y}`])
  })

  it('marks an entity another session or a session-less agent commit touched as shared, under each brief', async () => {
    const h = host()
    const mine = h.brief('Mine'), theirs = h.brief('Theirs')
    await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: mine.id, lock: false })
    const x = await h.track('one', 'mine')
    await h.call('one', 'end_agent_session')
    const s2 = json(await h.call('two', 'begin_agent_session', { reason: 'Theirs', brief: theirs.id, lock: false }))
    await h.rename('two', x, 'theirs')
    await h.rename('three', x, 'outside')

    const [c] = (await h.changes(mine.id)).changes
    expect(c).toMatchObject({ id: `Track:${x}`, shared: true })
    expect(c.shared_with).toEqual(expect.arrayContaining([{ session_id: s2.id, brief_id: theirs.id }, { session_id: null, brief_id: null }]))
    expect(c.shared_with).toHaveLength(2)
    expect((await h.changes(theirs.id)).changes).toEqual([expect.objectContaining({ id: `Track:${x}`, shared: true })])
  })

  it('lists nothing once the user approved', async () => {
    const h = host()
    const b = h.brief()
    await h.call('one', 'begin_agent_session', { reason: 'Work', brief: b.id, lock: false })
    await h.track('one', 'mine')
    expect((await h.changes(b.id)).changes).toHaveLength(1)
    h.actor.approveReviewAll()
    expect(await h.changes(b.id)).toMatchObject({ changes: [], entries: [] })
  })

  it('a brief no session served lists nothing', async () => {
    const h = host()
    const b = h.brief()
    await h.track('one', 'mine')
    expect(await h.changes(b.id)).toMatchObject({ brief_id: b.id, sessions: [], changes: [], entries: [] })
  })

  it('an unknown brief is not found', async () => {
    const h = host()
    await expect(h.read(`project://briefs/${MISSING}/changes`)).rejects.toThrow(/no brief/)
  })

  it('with no project open the read is refused as other project reads are', async () => {
    const h = host({ open: false })
    const b = h.brief()
    await expect(h.read('project://tracks')).rejects.toThrow(NO_PROJECT_OPEN_MESSAGE)
    await expect(h.read(`project://briefs/${b.id}/changes`)).rejects.toThrow(NO_PROJECT_OPEN_MESSAGE)
  })

  it('marks a change the user made after the brief’s session as changed after', async () => {
    const h = host()
    const a = h.brief('Mine')
    await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: a.id, lock: false })
    const x = await h.track('one', 'mine')
    const y = await h.track('one', 'kept')
    await h.call('one', 'end_agent_session')
    expect(h.actor.dispatch('rename_track', { track: x, label: 'the user’s' }).ok).toBe(true)

    const byId = new Map((await h.changes(a.id)).changes.map((c: { id: string }) => [c.id, c]))
    // The user's edit names no session: not shared, yet restoring would wipe it.
    expect(byId.get(`Track:${x}`)).toMatchObject({ shared: false, changed_after: true })
    expect(byId.get(`Track:${y}`)).toMatchObject({ shared: false, changed_after: false })
  })

  it('a session reverting the brief is named as reverting and neither shares nor changes the work after', async () => {
    const h = host()
    const a = h.brief('Mine')
    await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: a.id, lock: false })
    const x = await h.track('one', 'mine')
    await h.rename('one', x, 'named')
    await h.call('one', 'end_agent_session')
    const r = h.brief('Put it back', a.id)
    const sr = json(await h.call('two', 'begin_agent_session', { reason: 'Revert', brief: r.id, lock: false }))
    await h.rename('two', x, 'mine') // halfway: the rename undone, the track still there

    const [c] = (await h.changes(a.id)).changes
    expect(c).toMatchObject({ id: `Track:${x}`, shared: false, changed_after: false })
    expect(c.shared_with).toEqual([{ session_id: sr.id, brief_id: r.id, reverting: true }])
  })

  it('a session of another brief still shares, beside a reverting one', async () => {
    const h = host()
    const a = h.brief('Mine'), other = h.brief('Theirs')
    await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: a.id, lock: false })
    const x = await h.track('one', 'mine')
    await h.call('one', 'end_agent_session')
    const so = json(await h.call('two', 'begin_agent_session', { reason: 'Theirs', brief: other.id, lock: false }))
    await h.rename('two', x, 'theirs')
    await h.call('two', 'end_agent_session')
    const r = h.brief('Put it back', a.id)
    const sr = json(await h.call('three', 'begin_agent_session', { reason: 'Revert', brief: r.id, lock: false }))
    await h.rename('three', x, 'mine')

    const [c] = (await h.changes(a.id)).changes
    expect(c.shared).toBe(true)
    expect(c.shared_with).toEqual(expect.arrayContaining([
      { session_id: so.id, brief_id: other.id },
      { session_id: sr.id, brief_id: r.id, reverting: true },
    ]))
  })

  it('says whether any session of this opening served the brief', async () => {
    const h = host()
    const served = h.brief('Served'), unserved = h.brief('Unserved')
    await h.call('one', 'begin_agent_session', { reason: 'Served', brief: served.id, lock: false })
    await h.track('one', 'mine')
    expect(await h.changes(served.id)).toMatchObject({ sessions_known: true })
    expect(await h.changes(unserved.id)).toMatchObject({ sessions_known: false, changes: [] })
    // Served, then approved: empty, but its sessions are known.
    h.actor.approveReviewAll()
    expect(await h.changes(served.id)).toMatchObject({ sessions_known: true, changes: [] })
  })

  it('refuses a subscription, saying it sends no notices', async () => {
    const h = host()
    const b = h.brief()
    const server = buildMcpServer(h.backend, { getTsHost: () => h.ts })
    const [clientT, serverT] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'brief-changes-test', version: '0' })
    await Promise.all([server.connect(serverT), client.connect(clientT)])
    const uri = `project://briefs/${b.id}/changes`
    await expect(client.subscribeResource({ uri })).rejects.toMatchObject({ code: ErrorCode.InvalidParams, message: expect.stringMatching(/sends no notices/) })
    await client.subscribeResource({ uri: 'project://briefs' })
  })

  it('marks a change the user made after the approved state and before the brief as changed before', async () => {
    const h = host()
    const x = await h.track('setup', 'approved')
    h.actor.approveReviewAll()
    // Another brief's unreviewed work keeps the baseline where it is when the
    // brief's session begins, so the user's rename lands after it.
    const other = h.brief('Theirs')
    await h.call('two', 'begin_agent_session', { reason: 'Theirs', brief: other.id, lock: false })
    await h.track('two', 'theirs')
    await h.call('two', 'end_agent_session')
    expect(h.actor.dispatch('rename_track', { track: x, label: 'the user’s' }).ok).toBe(true)
    const a = h.brief('Mine')
    await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: a.id, lock: false })
    await h.rename('one', x, 'mine')
    const y = await h.track('one', 'new')

    const byId = new Map((await h.changes(a.id)).changes.map((c: { id: string }) => [c.id, c]))
    expect(byId.get(`Track:${x}`)).toMatchObject({ shared: false, changed_after: false, changed_before: true })
    expect(byId.get(`Track:${y}`)).toMatchObject({ changed_before: false })
  })
})

