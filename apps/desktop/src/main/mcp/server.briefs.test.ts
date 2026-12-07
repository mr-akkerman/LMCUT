// apps/desktop/src/main/mcp/server.briefs.test.ts
// The brief read over MCP (ADR 0165): `project://briefs` and its
// `read_project` view, served by the host from the BriefStore beside the
// project, and the `resources/updated` notice a subscribed session gets.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ResourceUpdatedNotificationSchema } from '@modelcontextprotocol/sdk/types.js'
import { buildMcpServer, handleCallTool, handleReadResource, notifyResourceUpdated } from './server'
import { createActor } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject, rootComposition } from '../state/model'
import { applyAddLayer } from '../state/mutations/add'
import { mediaItemTemplate, videoClipParams } from '../state/mutations/media'
import { BriefStore } from '../briefs/store'
import { BriefOperations } from '../briefs/operations'
import { followOf } from '../briefs/resolve'
import { briefId } from '../briefs/__tests__/fixtures'

const RUST_CATALOG = readFileSync('fixtures/mcp/rust-catalog-snapshot.json', 'utf8')
const MEDIA = '00000000-0000-4000-8000-0000000000cc'
const GONE_LAYER = '00000000-0000-4000-8000-00000000dead'
const MISSING = '00000000-0000-7000-8000-00000000beef'

function host() {
  const ids = seededGen()
  const p = blankProject(ids, 'briefs')
  p.media_pool[MEDIA] = mediaItemTemplate(MEDIA, 'Video', 10_000_000)
  const clip = applyAddLayer(p, ids, rootComposition(p).tracks[0].id, videoClipParams(MEDIA, 2_000_000, 6_000_000), 1_000_000, 5_000_000)
  const actor = createActor({ initial: p, idGen: ids, clock: () => '<TS>' })
  const store = new BriefStore({ changed: vi.fn() })
  let n = 0
  const operations = new BriefOperations({ store, followOf: (place) => followOf(actor.snapshot(), place), newId: () => briefId(++n), now: () => '2026-01-01T00:00:00.000Z' })
  const ts = { actor, briefs: { store, operations }, motifTool: () => [], handleInvoke: async () => null, start: () => {}, stop: () => {} } as any
  const backend = { mcpCallTool: async () => { throw new Error('rust must not be called') }, mcpReadResource: async () => { throw new Error('rust must not be read') }, mcpCatalog: async () => RUST_CATALOG } as any
  const read = async (uri: string) => JSON.parse(((await handleReadResource(backend, () => ts, uri)) as any).contents[0].text)
  const call = (name: string, args: Record<string, unknown>) => handleCallTool(backend, () => ts, name, args) as Promise<{ isError?: boolean; content: Array<{ text: string }> }>
  return { actor, store, operations, ts, backend, read, call, clip, root: p.root_id }
}

describe('project://briefs', () => {
  it('reads every brief oldest first, labelled as the user’s, with where it stands now and the place as written', async () => {
    const h = host()
    const range = h.operations.create({ text: 'Shorten this stretch', place: { kind: 'range', composition_id: h.root, t_us: 2_000_000, end_t_us: 3_000_000 } })
    const lost = h.operations.create({ text: 'Recolour this', place: { kind: 'clip', composition_id: h.root, layer_id: GONE_LAYER } })
    // The store keeps the follow anchor; the wire leaves it out.
    expect(h.store.get(range.id)!.place).toHaveProperty('follow')
    const briefs = await h.read('project://briefs')
    expect(briefs.map((b: { brief_id: string }) => b.brief_id)).toEqual([range.id, lost.id])
    expect(briefs[0]).toEqual({
      brief_id: range.id, text: 'Shorten this stretch', written_by: 'user', status: 'open', revision: 0,
      placed: true, composition_id: h.root, t_us: 2_000_000, t_end_us: 3_000_000,
      place: { kind: 'range', composition_id: h.root, t_us: 2_000_000, t_end_us: 3_000_000 },
      reply: null, reply_to: null, reverts: null, created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
    })
    expect(JSON.stringify(briefs)).not.toContain('follow')
    expect(JSON.stringify(briefs)).not.toContain('end_t_us":')
    // A clip whose layer is gone: lost, no times, its stored composition.
    expect(briefs[1]).toMatchObject({ placed: false, composition_id: h.root, t_us: null, t_end_us: null, place: { kind: 'clip', layer_id: GONE_LAYER } })
  })

  it('labels an agent reply as agent text and names who wrote it', async () => {
    const h = host()
    const b = h.operations.create({ text: 'Tighten', place: { kind: 'frame', composition_id: h.root, t_us: 2_000_000 } })
    h.operations.answer(b.id, { revision: 0, status: 'done', reply: 'Trimmed the pause' }, { session_id: null, connection_id: 'conn-a', client: 'agent-a' })
    const [brief] = await h.read('project://briefs')
    expect(brief.text).toBe('Tighten')
    expect(brief.written_by).toBe('user')
    expect(brief.reply).toEqual({ text: 'Trimmed the pause', written_by: 'agent', by: { session_id: null, connection_id: 'conn-a', client: 'agent-a' }, at: '2026-01-01T00:00:00.000Z', stale: false })
  })

  it('filters by status and by composition, and the read_project view answers the same records', async () => {
    const h = host()
    const open = h.operations.create({ text: 'One', place: { kind: 'frame', composition_id: h.root, t_us: 2_000_000 } })
    const closed = h.operations.create({ text: 'Two', place: { kind: 'frame', composition_id: h.root, t_us: 3_000_000 } })
    h.operations.setStatus(closed.id, 'closed')
    const ids = (briefs: Array<{ brief_id: string }>) => briefs.map((b) => b.brief_id)
    expect(ids(await h.read('project://briefs?status=open'))).toEqual([open.id])
    expect(ids(await h.read('project://briefs?status=closed'))).toEqual([closed.id])
    expect(ids(await h.read('project://briefs?status=taken'))).toEqual([])
    expect(ids(await h.read(`project://briefs?composition=${h.root}`))).toEqual([open.id, closed.id])
    expect(ids(await h.read(`project://briefs?composition=${h.root}&status=open`))).toEqual([open.id])

    const viaTool = await h.call('read_project', { view: 'briefs' })
    expect(JSON.parse(viaTool.content[0]!.text)).toEqual(await h.read('project://briefs'))
    const scoped = await h.call('read_project', { view: 'briefs', composition_id: h.root })
    expect(JSON.parse(scoped.content[0]!.text)).toEqual(await h.read(`project://briefs?composition=${h.root}`))
    expect((await h.call('read_project', { view: 'briefs', composition_id: MISSING })).isError).toBe(true)
  })

  it('refuses an unknown query key, status or composition as not found', async () => {
    const h = host()
    await expect(handleReadResource(h.backend, () => h.ts, 'project://briefs?track=x')).rejects.toThrow(/unknown query key/)
    await expect(handleReadResource(h.backend, () => h.ts, 'project://briefs?status=resolved')).rejects.toThrow(/unknown status/)
    await expect(handleReadResource(h.backend, () => h.ts, `project://briefs?composition=${MISSING}`)).rejects.toThrow(/no composition/)
  })

  it('is served by the host: a bare actor says so', () => {
    const h = host()
    const v = h.actor.mcpCall('read_project', JSON.stringify({ view: 'briefs' }))
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.error.message).toContain('served by the MCP host')
  })
})

describe('resources/subscribe and resources/updated', () => {
  async function session(h: ReturnType<typeof host>) {
    const server = buildMcpServer(h.backend, { getTsHost: () => h.ts })
    const [clientT, serverT] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'briefs-test', version: '0' })
    const updated: string[] = []
    client.setNotificationHandler(ResourceUpdatedNotificationSchema, (n) => { updated.push(n.params.uri) })
    await Promise.all([server.connect(serverT), client.connect(clientT)])
    // A round trip after the notice: the transport keeps order, so anything
    // sent before the answer has been handled when it arrives.
    const settle = async () => { await client.ping() }
    return { server, client, updated, settle }
  }

  it('declares subscribe, and tells only the sessions subscribed to the resource', async () => {
    const h = host()
    const a = await session(h)
    const b = await session(h)
    expect(a.client.getServerCapabilities()?.resources?.subscribe).toBe(true)
    await a.client.subscribeResource({ uri: 'project://briefs' })
    for (const s of [a, b]) notifyResourceUpdated(s.server, 'project://briefs')
    await Promise.all([a.settle(), b.settle()])
    expect(a.updated).toEqual(['project://briefs'])
    expect(b.updated).toEqual([])
  })

  it('tells a subscription to a query variant, naming the URI it subscribed to', async () => {
    const h = host()
    const s = await session(h)
    await s.client.subscribeResource({ uri: 'project://briefs?status=open' })
    await s.client.subscribeResource({ uri: 'project://tacks' })
    notifyResourceUpdated(s.server, 'project://briefs')
    await s.settle()
    expect(s.updated).toEqual(['project://briefs?status=open'])
  })

  it('stops after resources/unsubscribe, and a URI that only shares a prefix is not covered', async () => {
    const h = host()
    const s = await session(h)
    await s.client.subscribeResource({ uri: 'project://briefsx' })
    await s.client.subscribeResource({ uri: 'project://briefs' })
    await s.client.unsubscribeResource({ uri: 'project://briefs' })
    notifyResourceUpdated(s.server, 'project://briefs')
    await s.settle()
    expect(s.updated).toEqual([])
  })

  it('skips a session that has closed', async () => {
    const h = host()
    const s = await session(h)
    await s.client.subscribeResource({ uri: 'project://briefs' })
    await s.client.close()
    expect(() => notifyResourceUpdated(s.server, 'project://briefs')).not.toThrow()
  })
})

import { ErrorCode } from '@modelcontextprotocol/sdk/types.js'
import { SUBSCRIBE_URI_MAX, SUBSCRIPTIONS_MAX } from './server'
import { NO_PROJECT_OPEN_MESSAGE } from './toolResult'

describe('briefs: refusals on read and subscribe', () => {
  async function session(h: ReturnType<typeof host>) {
    const server = buildMcpServer(h.backend, { getTsHost: () => h.ts })
    const [clientT, serverT] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'briefs-refusals', version: '0' })
    const updated: string[] = []
    client.setNotificationHandler(ResourceUpdatedNotificationSchema, (n) => { updated.push(n.params.uri) })
    await Promise.all([server.connect(serverT), client.connect(clientT)])
    return { server, client, updated }
  }

  it('refuses a repeated query key as not found, rather than letting the last one win', async () => {
    const h = host()
    await expect(handleReadResource(h.backend, () => h.ts, 'project://briefs?status=open&status=closed')).rejects.toThrow(/given twice/)
    await expect(handleReadResource(h.backend, () => h.ts, `project://briefs?composition=${h.root}&composition=${h.root}`)).rejects.toThrow(/given twice/)
  })

  it('answers neither the resource nor the read_project view while no project is open', async () => {
    const h = host()
    h.operations.create({ text: 'Tighten', place: { kind: 'frame', composition_id: h.root, t_us: 0 } })
    const closed = { ...h.ts, openedProject: () => null }
    await expect(handleReadResource(h.backend, () => closed, 'project://briefs')).rejects.toThrow(NO_PROJECT_OPEN_MESSAGE)
    await expect(handleReadResource(h.backend, () => closed, 'project://briefs?status=open')).rejects.toThrow(NO_PROJECT_OPEN_MESSAGE)
    const viaTool = await handleCallTool(h.backend, () => closed, 'read_project', { view: 'briefs' }) as { isError?: boolean; content: Array<{ text: string }> }
    expect(viaTool.isError).toBe(true)
    expect(viaTool.content[0]!.text).not.toContain('Tighten')
  })

  it('refuses a briefs subscription whose query a read would refuse for its shape, and keeps none of them', async () => {
    const h = host()
    const s = await session(h)
    for (const uri of ['project://briefs?track=x', 'project://briefs?status=resolved', 'project://briefs?status=open&status=done']) {
      await expect(s.client.subscribeResource({ uri })).rejects.toMatchObject({ code: ErrorCode.InvalidParams })
    }
    notifyResourceUpdated(s.server, 'project://briefs')
    await s.client.ping()
    expect(s.updated).toEqual([])
  })

  it('takes a composition that does not exist yet: it may exist by the time a notice arrives', async () => {
    const h = host()
    const s = await session(h)
    await s.client.subscribeResource({ uri: `project://briefs?composition=${MISSING}` })
    notifyResourceUpdated(s.server, 'project://briefs')
    await s.client.ping()
    expect(s.updated).toEqual([`project://briefs?composition=${MISSING}`])
  })

  it('refuses a URI longer than the bound', async () => {
    const h = host()
    const s = await session(h)
    const uri = `project://briefs?composition=${'x'.repeat(SUBSCRIBE_URI_MAX)}`
    await expect(s.client.subscribeResource({ uri })).rejects.toMatchObject({ code: ErrorCode.InvalidParams })
  })

  it('refuses a subscription past the per-session bound until one is dropped, and re-subscribing a held URI is not a new one', async () => {
    const h = host()
    const s = await session(h)
    const variant = (i: number) => `project://briefs?composition=c-${i}`
    for (let i = 0; i < SUBSCRIPTIONS_MAX; i++) await s.client.subscribeResource({ uri: variant(i) })
    await s.client.subscribeResource({ uri: variant(0) })
    await expect(s.client.subscribeResource({ uri: variant(SUBSCRIPTIONS_MAX) })).rejects.toThrow(/unsubscribe/)
    await s.client.unsubscribeResource({ uri: variant(0) })
    await s.client.subscribeResource({ uri: variant(SUBSCRIPTIONS_MAX) })
    notifyResourceUpdated(s.server, 'project://briefs')
    await s.client.ping()
    expect(s.updated).toHaveLength(SUBSCRIPTIONS_MAX)
    expect(s.updated).toContain(variant(SUBSCRIPTIONS_MAX))
    expect(s.updated).not.toContain(variant(0))
  })
})
