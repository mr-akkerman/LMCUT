// A brief's `reply_to` across the life of the briefs and of the opening
// (ADR 0165 § Links between entities): tacks end with the opening, so after a
// reopen `reply_to` is a record of origin and no tack lists the brief; a
// replaced brief set takes its answers with it.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentActivityService } from '../agent/activity'
import { createActor } from '../state/actor'
import { blankProject, rootComposition } from '../state/model'
import { seededGen } from '../state/ids'
import { AGENT_ACTIVITY_EVENT, type AgentActivityUpdate } from '../../shared/agent-activity'
import type { BriefRefusal } from '../../shared/brief'
import { BriefOperations } from './operations'
import { BriefStore } from './store'
import { runBriefIpc } from './ipc'
import { briefId } from './__tests__/fixtures'

const stops: Array<() => void> = []
afterEach(() => { stops.splice(0).forEach(stop => stop()) })

/** The host's wiring: a brief write and a replaced set both re-read answers. */
function setup() {
  const ids = seededGen()
  const p = blankProject(ids, 'answers')
  const actor = createActor({ initial: p, idGen: ids, clock: () => '<TS>' })
  const send = vi.fn()
  let briefs: BriefStore | null = null
  const service = new AgentActivityService(actor, send, undefined, undefined, () => briefs?.list() ?? [])
  service.start()
  stops.push(() => service.stop())
  briefs = new BriefStore({ changed: () => service.tacks.refreshAnswers(), reset: () => service.tacks.refreshAnswers() })
  let n = 0
  const operations = new BriefOperations({ store: briefs, followOf: () => null, newId: () => briefId(++n), liveTack: id => service.tacks.has(id) })
  const question = async () => {
    const [id] = await service.run('one', 'client-one', 'create_tacks', {}, false, () =>
      service.tacks.create([{ label: 'Keep the pause?', body: '', kind: 'question', t_us: 0, end_t_us: null, composition_id: null }]))
    return id!
  }
  const answer = (tackId: string) =>
    operations.create({ text: 'Keep it', place: { kind: 'frame', composition_id: rootComposition(actor.snapshot()).id, t_us: 0 }, reply_to: tackId })
  const view = (id: string) => service.tacks.views().find(t => t.id === id)
  const updates = () => send.mock.calls.filter(([e]) => e === AGENT_ACTIVITY_EVENT).map(([, u]) => u as AgentActivityUpdate)
  return { actor, ids, service, briefs, operations, question, answer, view, updates }
}
const flush = () => new Promise<void>(r => queueMicrotask(r))

describe('reply_to after the opening it was written in', () => {
  it('is kept as a record on reopen, links no tack of the new opening, and cannot be answered again', async () => {
    const s = setup()
    const asked = await s.question()
    const brief = s.answer(asked)
    const file = structuredClone(s.briefs.list())
    // The orchestrator's open: the project is swapped, then the file's briefs load.
    s.actor.replaceState(blankProject(s.ids, 'answers'))
    s.briefs.load(file)
    expect(s.view(asked)).toBeUndefined()
    expect(s.briefs.get(brief.id)).toMatchObject({ reply_to: asked })
    const fresh = await s.question()
    expect(s.view(fresh)!.answered_by).toEqual([])
    expect(() => s.answer(asked)).toThrow(/reply_to/)
  })

  it('a replaced brief set drops its answers from the live tacks and publishes the change', async () => {
    const s = setup()
    const asked = await s.question()
    s.answer(asked)
    await flush()
    const seen = s.updates().length
    s.briefs.load(undefined)
    expect(s.view(asked)!.answered_by).toEqual([])
    await flush()
    expect(s.updates().slice(seen).flatMap(u => u.tacks)).toEqual([expect.objectContaining({ id: asked, answered_by: [] })])
  })
})

describe('the renderer channel', () => {
  it('refuses a reply_to or reverts that is not an id, writing nothing', async () => {
    const s = setup()
    await s.question()
    const place = { kind: 'frame', composition_id: rootComposition(s.actor.snapshot()).id, t_us: 0 }
    const refusal = (args: Record<string, unknown>): BriefRefusal | null => {
      try { runBriefIpc({ store: s.briefs, operations: s.operations, project: () => s.actor.snapshot() }, 'brief_create', { text: 'x', place, ...args }) }
      catch (e) { return JSON.parse((e as Error).message) as BriefRefusal }
      return null
    }
    for (const bad of ['', 'x'.repeat(100_000), 42])
      for (const field of ['reply_to', 'reverts']) {
        const r = refusal({ [field]: bad })
        expect(r?.error).toBe('InvalidArgument')
        if (typeof bad === 'string' && bad.length > 0) expect(JSON.stringify(r)).not.toContain(bad)
      }
    expect(s.briefs.list()).toEqual([])
  })
})
