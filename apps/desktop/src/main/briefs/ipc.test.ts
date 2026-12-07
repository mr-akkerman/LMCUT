import { describe, expect, it, vi } from 'vitest'
import { blankProject, rootComposition } from '../state/model'
import { seededGen } from '../state/ids'
import { routeChannel } from '../state/router'
import { BRIEF_CHANNELS, type BriefRefusal } from '../../shared/brief'
import { BriefOperations } from './operations'
import { BriefStore } from './store'
import { runBriefIpc } from './ipc'
import { briefId } from './__tests__/fixtures'

function setup() {
  const project = blankProject(seededGen(), 'briefs')
  const store = new BriefStore({ changed: vi.fn() })
  let n = 0
  const operations = new BriefOperations({ store, followOf: () => null, newId: () => briefId(++n) })
  const call = (channel: string, args: Record<string, unknown> = {}) => runBriefIpc({ store, operations, project: () => project }, channel, args)
  const refusal = (channel: string, args: Record<string, unknown>): BriefRefusal => {
    try { call(channel, args) } catch (e) { return JSON.parse((e as Error).message) as BriefRefusal }
    throw new Error('expected a refusal')
  }
  return { project, store, call, refusal, root: rootComposition(project).id }
}

describe('the renderer brief channels', () => {
  it('are routed beside the project, never as a command or to native', () => {
    for (const channel of BRIEF_CHANNELS) expect(routeChannel(channel)).toEqual({ kind: 'briefs' })
  })

  it('answer a written brief with its place as read now, and list in creation order', () => {
    const { call, root } = setup()
    const first = call('brief_create', { text: 'Tighten', place: { kind: 'frame', composition_id: root, t_us: 0 } })
    expect(first).toMatchObject({ status: 'open', placed: true, composition_id: root, t_us: 0, end_t_us: null })
    call('brief_create', { text: 'Brighter', place: { kind: 'frame', composition_id: root, t_us: 0 } })
    expect((call('briefs_list') as { text: string }[]).map(b => b.text)).toEqual(['Tighten', 'Brighter'])
  })

  it('reject a refusal as the BriefRefusal JSON, naming the cause', () => {
    const { call, refusal, root } = setup()
    expect(refusal('brief_create', { text: '', place: { kind: 'frame', composition_id: root, t_us: 0 } }).error).toBe('InvalidArgument')
    expect(refusal('brief_create', { text: 'x' }).error).toBe('InvalidArgument')
    expect(refusal('brief_edit', { id: briefId(9), text: 'x' }).error).toBe('BriefNotFound')
    const b = call('brief_create', { text: 'x', place: { kind: 'frame', composition_id: root, t_us: 0 } }) as { id: string }
    expect(refusal('brief_set_status', { id: b.id, status: 'done' }).error).toBe('BriefStatusNotAllowed')
    expect(refusal('brief_delete', {}).error).toBe('InvalidArgument')
  })

  it('give the user no agent write: reply and agent statuses are refused', () => {
    const { call, refusal, store, root } = setup()
    const b = call('brief_create', { text: 'x', place: { kind: 'frame', composition_id: root, t_us: 0 } }) as { id: string }
    expect(refusal('brief_set_status', { id: b.id, status: 'taken' }).error).toBe('BriefStatusNotAllowed')
    expect(refusal('brief_answer', { id: b.id, revision: 0, reply: 'y' }).error).toBe('InvalidArgument')
    expect(store.get(b.id)).toMatchObject({ status: 'open', reply: null })
  })

  it('edit, close and delete', () => {
    const { call, store, root } = setup()
    const b = call('brief_create', { text: 'x', place: { kind: 'frame', composition_id: root, t_us: 0 } }) as { id: string }
    expect(call('brief_edit', { id: b.id, text: 'y' })).toMatchObject({ text: 'y', revision: 1 })
    expect(call('brief_set_status', { id: b.id, status: 'closed' })).toMatchObject({ status: 'closed' })
    call('brief_delete', { id: b.id })
    expect(store.list()).toEqual([])
  })
})

describe('the renderer brief channels while no project is writable', () => {
  it('refuse a write as ProjectSwitching and change nothing', () => {
    const project = blankProject(seededGen(), 'briefs')
    let writable = true
    const changed = vi.fn()
    const store = new BriefStore({ changed, writable: () => writable })
    const operations = new BriefOperations({ store, followOf: () => null })
    const call = (channel: string, args: Record<string, unknown>) => runBriefIpc({ store, operations, project: () => project }, channel, args)
    const b = call('brief_create', { text: 'x', place: { kind: 'frame', composition_id: rootComposition(project).id, t_us: 0 } }) as { id: string }
    writable = false
    changed.mockClear()
    expect(() => call('brief_edit', { id: b.id, text: 'y' })).toThrow(/"error":"ProjectSwitching"/)
    expect(changed).not.toHaveBeenCalled()
  })

  it('refuse an id that is not one, without echoing it', () => {
    const { refusal } = setup()
    const r = refusal('brief_delete', { id: 'x'.repeat(10_000) })
    expect(r.error).toBe('InvalidArgument')
    expect(r.message.length).toBeLessThan(200)
  })
})
