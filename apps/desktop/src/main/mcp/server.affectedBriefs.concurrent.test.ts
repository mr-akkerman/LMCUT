// `affected_briefs` names what the call's own changes did to the briefs: an
// edit another client lands while the call awaits is not the call's, and an
// undo through MCP is a change like any other (ADR 0165 § Place).
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { handleCallTool } from './server'
import { AgentActivityService } from '../agent/activity'
import { BriefStore } from '../briefs/store'
import { BriefOperations } from '../briefs/operations'
import { followOf } from '../briefs/resolve'
import { createActor } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject, rootComposition } from '../state/model'
import { applyAddLayer } from '../state/mutations/add'
import { mediaItemTemplate, videoClipParams } from '../state/mutations/media'
import { briefId } from '../briefs/__tests__/fixtures'

const RUST_CATALOG = readFileSync('fixtures/mcp/rust-catalog-snapshot.json', 'utf8')
const MEDIA = '00000000-0000-0000-0000-0000000000cc'
type Res = { isError?: boolean; content: Array<{ text: string }>; structuredContent?: Record<string, any> }

function host() {
  const ids = seededGen()
  const p = blankProject(ids, 'briefs')
  p.media_pool[MEDIA] = mediaItemTemplate(MEDIA, 'Video', 10_000_000)
  const track = rootComposition(p).tracks[0]!.id
  const clip = applyAddLayer(p, ids, track, videoClipParams(MEDIA, 2_000_000, 6_000_000), 1_000_000, 5_000_000)
  const actor = createActor({ initial: p, idGen: ids, clock: () => '<TS>' })
  const store = new BriefStore({ changed: () => {} })
  const agent = new AgentActivityService(actor, vi.fn(), undefined, undefined, () => store.list())
  agent.start()
  let n = 0
  const operations = new BriefOperations({ store, followOf: place => followOf(actor.snapshot(), place), newId: () => briefId(++n), liveTack: () => false })
  const ts = {
    actor, agent, briefs: { store, operations },
    mcpCall: (name: string, argsJson: string) => actor.mcpCall(name, argsJson),
    motifTool: () => [], handleInvoke: async () => null, start: () => {}, stop: () => {},
  } as any
  const backend = { mcpCallTool: async () => { throw new Error('rust must not be called') }, mcpReadResource: async () => { throw new Error('rust must not be read') }, mcpCatalog: async () => RUST_CATALOG } as any
  const tool = (name: string, args: Record<string, unknown>) => handleCallTool(backend, () => ts, name, args) as Promise<Res>
  /** A call whose body runs `body` inside the call's context. */
  const run = (name: string, body: () => Promise<Res>) => agent.run('one', 'client-one', name, {}, false, body) as Promise<Res>
  /** An edit made outside any MCP call, as the user's UI makes it. */
  const userMove = (t: number) => expect(actor.mcpCall('move_layers', JSON.stringify({ layer_ids: [clip], t_start_us: t, track_id: track })).ok).toBe(true)
  return { operations, tool, run, userMove, clip, track, rootId: p.root_id }
}

/** A promise the test resolves, so a call can be held open across a user edit. */
function gate() {
  let open!: () => void
  const opened = new Promise<void>(r => { open = r })
  return { opened, open }
}

describe('affected_briefs counts only the call\'s own changes', () => {
  it('a user edit made before the call\'s first change is not reported', async () => {
    const h = host()
    h.operations.create({ text: 'Tighten this', place: { kind: 'frame', composition_id: h.rootId, t_us: 2_000_000 } })
    const g = gate()
    const pending = h.run('add_track', async () => { await g.opened; return h.tool('add_track', { label: 'More' }) })
    h.userMove(2_000_000)
    g.open()
    const result = await pending
    expect(result.isError).toBeFalsy()
    expect(result.structuredContent).not.toHaveProperty('affected_briefs')
  })

  it('a user edit made after the call\'s last change leaves `was` and the place as the call left them', async () => {
    const h = host()
    const brief = h.operations.create({ text: 'Tighten this', place: { kind: 'frame', composition_id: h.rootId, t_us: 2_000_000 } })
    const g = gate()
    const committed = gate()
    const pending = h.run('move_layers', async () => {
      const moved = await h.tool('move_layers', { layer_ids: [h.clip], t_start_us: 2_000_000, track_id: h.track })
      committed.open()
      await g.opened
      return moved
    })
    await committed.opened
    h.userMove(4_000_000)
    g.open()
    const result = await pending
    expect(result.structuredContent!.affected_briefs).toMatchObject([{ brief_id: brief.id, t_us: 3_000_000, was: { t_us: 2_000_000 } }])
  })

  it('an undo through MCP reports the brief it carried back', async () => {
    const h = host()
    const brief = h.operations.create({ text: 'Tighten this', place: { kind: 'frame', composition_id: h.rootId, t_us: 2_000_000 } })
    await h.run('move_layers', () => h.tool('move_layers', { layer_ids: [h.clip], t_start_us: 2_000_000, track_id: h.track }))
    const undone = await h.run('undo', () => h.tool('undo', {}))
    expect(undone.isError).toBeFalsy()
    expect(undone.structuredContent!.affected_briefs).toMatchObject([{ brief_id: brief.id, t_us: 2_000_000, was: { t_us: 3_000_000 } }])
  })
})
