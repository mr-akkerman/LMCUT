import { describe, expect, it, vi } from 'vitest'
import { BRIEF_REPLY_LIMIT, BRIEF_TEXT_LIMIT, type BriefFollow } from '../../shared/brief'
import { BriefOperations } from './operations'
import { BriefStore } from './store'
import { briefId } from './__tests__/fixtures'

const COMPOSITION = '00000000-0000-4000-8000-0000000000c1'
const LAYER = '00000000-0000-4000-8000-0000000000a1'
const FOLLOW: BriefFollow = { layer: LAYER, track: '00000000-0000-4000-8000-0000000000b1', source: { kind: 'video', id: '00000000-0000-4000-8000-0000000000f1' }, src_us: 40_000 }
const AGENT = { session_id: 's-1', connection_id: 'c-1', client: 'Agent' }

function setup() {
  const changed = vi.fn()
  const store = new BriefStore({ changed })
  let id = 0
  let clock = 0
  const followOf = vi.fn(() => FOLLOW)
  const ops = new BriefOperations({
    store, followOf,
    newId: () => briefId(++id),
    now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, clock++)).toISOString(),
  })
  const brief = ops.create({ text: 'Tighten this', place: { kind: 'range', composition_id: COMPOSITION, t_us: 0, end_t_us: 1_000_000 } })
  return { store, ops, changed, followOf, brief }
}

describe('the user writing briefs', () => {
  it('creates an open brief at revision 0 with the follow anchor of its place', () => {
    const { brief, followOf } = setup()
    expect(brief).toMatchObject({ status: 'open', revision: 0, reply: null, text: 'Tighten this' })
    expect(brief.place).toMatchObject({ kind: 'range', follow: FOLLOW })
    expect(followOf).toHaveBeenCalledTimes(1)
  })

  it('takes no follow anchor for a clip place', () => {
    const { ops, followOf } = setup()
    followOf.mockClear()
    const clip = ops.create({ text: 'Fix', place: { kind: 'clip', composition_id: COMPOSITION, layer_id: LAYER } })
    expect(clip.place).toEqual({ kind: 'clip', composition_id: COMPOSITION, layer_id: LAYER })
    expect(followOf).not.toHaveBeenCalled()
  })

  it('refuses empty or overlong text', () => {
    const { ops } = setup()
    const place = { kind: 'frame', composition_id: COMPOSITION, t_us: 0 } as const
    for (const text of ['', '  \n', 'x'.repeat(BRIEF_TEXT_LIMIT + 1)]) {
      expect(() => ops.create({ text, place })).toThrow(expect.objectContaining({ error: 'InvalidArgument' }))
    }
  })

  it('an edit bumps the revision, reopens the brief and marks the reply stale', () => {
    const { ops, brief } = setup()
    ops.answer(brief.id, { revision: 0, status: 'done', reply: 'Done' }, AGENT)
    const edited = ops.edit(brief.id, { text: 'Tighten it more' })
    expect(edited).toMatchObject({ revision: 1, status: 'open', text: 'Tighten it more' })
    expect(edited.reply).toMatchObject({ text: 'Done', stale: true })
  })

  it('a status change by the user keeps the revision', () => {
    const { ops, brief } = setup()
    expect(ops.setStatus(brief.id, 'closed')).toMatchObject({ status: 'closed', revision: 0 })
    expect(ops.setStatus(brief.id, 'open')).toMatchObject({ status: 'open', revision: 0 })
    expect(() => ops.setStatus(brief.id, 'done')).toThrow(expect.objectContaining({ error: 'BriefStatusNotAllowed' }))
  })

  it('deletes a brief, and refuses an unknown one', () => {
    const { ops, store, brief } = setup()
    ops.delete(brief.id)
    expect(store.list()).toEqual([])
    expect(() => ops.delete(brief.id)).toThrow(expect.objectContaining({ error: 'BriefNotFound' }))
  })
})

describe('the agent answering a brief', () => {
  it('takes, answers and finishes, recording who wrote the reply', () => {
    const { ops, brief } = setup()
    ops.answer(brief.id, { revision: 0, status: 'taken' }, AGENT)
    const done = ops.answer(brief.id, { revision: 0, status: 'done', reply: 'Cut two seconds' }, AGENT)
    expect(done).toMatchObject({ status: 'done', revision: 0 })
    expect(done.reply).toMatchObject({ text: 'Cut two seconds', by: AGENT, stale: false })
  })

  it('refuses a closed brief before it looks at the revision', () => {
    const { ops, brief } = setup()
    ops.edit(brief.id, { text: 'Changed' })
    ops.setStatus(brief.id, 'closed')
    expect(() => ops.answer(brief.id, { revision: 0, reply: 'x' }, AGENT)).toThrow(expect.objectContaining({ error: 'BriefClosed' }))
  })

  it('refuses an answer to a revision the user has moved past', () => {
    const { ops, brief, store } = setup()
    ops.edit(brief.id, { text: 'Changed' })
    expect(() => ops.answer(brief.id, { revision: 0, reply: 'stale' }, AGENT)).toThrow(expect.objectContaining({ error: 'BriefChanged' }))
    expect(store.get(brief.id)!.reply).toBeNull()
  })

  it('refuses a move the table forbids and an overlong reply, changing nothing', () => {
    const { ops, brief, store, changed } = setup()
    changed.mockClear()
    expect(() => ops.answer(brief.id, { revision: 0, status: 'closed' }, AGENT)).toThrow(expect.objectContaining({ error: 'BriefStatusNotAllowed' }))
    expect(() => ops.answer(brief.id, { revision: 0, reply: 'x'.repeat(BRIEF_REPLY_LIMIT + 1) }, AGENT)).toThrow(expect.objectContaining({ error: 'InvalidArgument' }))
    expect(() => ops.answer(brief.id, { revision: 0 }, AGENT)).toThrow(expect.objectContaining({ error: 'InvalidArgument' }))
    expect(store.get(brief.id)).toEqual(brief)
    expect(changed).not.toHaveBeenCalled()
  })

  it('a reply alone keeps the status', () => {
    const { ops, brief } = setup()
    expect(ops.answer(brief.id, { revision: 0, reply: 'Which take?' }, AGENT)).toMatchObject({ status: 'open' })
  })
})

describe('what the operations refuse or skip', () => {
  it('checks a place before it reads the project for the follow anchor', () => {
    const { ops, followOf } = setup()
    followOf.mockClear()
    const bad = [
      { kind: 'frame', composition_id: COMPOSITION, t_us: Number.NaN },
      { kind: 'scene', composition_id: COMPOSITION, t_us: 0 },
      { kind: 'range', composition_id: 'not-a-uuid', t_us: 0, end_t_us: 1 },
    ]
    for (const place of bad) {
      expect(() => ops.create({ text: 'x', place: place as never })).toThrow(expect.objectContaining({ error: 'InvalidArgument' }))
    }
    expect(followOf).not.toHaveBeenCalled()
  })

  it('refuses malformed agent input as such, never as a changed brief', () => {
    const { ops, brief } = setup()
    for (const input of [{ revision: '0', reply: 'x' }, { revision: Number.NaN, reply: 'x' }, { revision: 0, reply: null }, { revision: 0, status: 'finished' }]) {
      expect(() => ops.answer(brief.id, input as never, AGENT)).toThrow(expect.objectContaining({ error: 'InvalidArgument' }))
    }
  })

  it('writes nothing when the user changes nothing', () => {
    const { ops, brief, changed } = setup()
    changed.mockClear()
    expect(ops.setStatus(brief.id, 'open')).toBe(brief)
    expect(ops.edit(brief.id, { text: brief.text, place: { kind: 'range', composition_id: COMPOSITION, t_us: 0, end_t_us: 1_000_000 } })).toBe(brief)
    expect(changed).not.toHaveBeenCalled()
  })

  it('an edit reopens a taken brief and a new place takes a fresh follow anchor', () => {
    const { ops, brief, followOf } = setup()
    ops.answer(brief.id, { revision: 0, status: 'taken' }, AGENT)
    followOf.mockClear()
    const edited = ops.edit(brief.id, { place: { kind: 'frame', composition_id: COMPOSITION, t_us: 40_000 } })
    expect(edited).toMatchObject({ status: 'open', revision: 1, place: { kind: 'frame', t_us: 40_000, follow: FOLLOW } })
    expect(followOf).toHaveBeenCalledTimes(1)
  })

  it('a reply after an edit is current again', () => {
    const { ops, brief } = setup()
    ops.answer(brief.id, { revision: 0, reply: 'First' }, AGENT)
    ops.edit(brief.id, { text: 'Changed' })
    expect(ops.answer(brief.id, { revision: 1, reply: 'Second' }, AGENT).reply).toMatchObject({ text: 'Second', stale: false })
  })

  it('passes the store\'s refusal during a project switch through', () => {
    let writable = true
    const store = new BriefStore({ changed: vi.fn(), writable: () => writable })
    const ops = new BriefOperations({ store, followOf: () => null })
    const brief = ops.create({ text: 'x', place: { kind: 'frame', composition_id: COMPOSITION, t_us: 0 } })
    writable = false
    expect(() => ops.answer(brief.id, { revision: 0, reply: 'y' }, AGENT)).toThrow(expect.objectContaining({ error: 'ProjectSwitching' }))
  })
})
