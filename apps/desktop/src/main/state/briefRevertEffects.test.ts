// apps/desktop/src/main/state/briefRevertEffects.test.ts
// Whether a brief is the latest is decided by what the revert would take
// (ADR 0166 § Three ways, path 2): the ops the current state carries and the
// restore point's does not. A checkpoint restore can bring back ops whose
// entries are off the stack, and an entry on it may carry nothing any more.
import { describe, it, expect } from 'vitest'
import { createActor, type ActorHandle } from './actor'
import type { Actor } from './history'
import { seededGen } from './ids'
import { blankProject, type Project, type Uuid } from './model'
import { root } from './__tests__/fixtures/project'
import { HISTORY_SUMMARY } from './history-labels'

const S = 1_000_000
const IN = (session: string): Actor => ({ kind: 'Agent', client: 'claude', session_id: session })

function setup() {
  const gen = seededGen()
  const a = createActor({ initial: blankProject(gen, 'brief-revert-effects'), idGen: gen, clock: () => '<TS>' })
  const [tA, tB] = root(a.snapshot()).tracks.map((t) => t.id)
  return { a, tA: tA!, tB: tB! }
}
function ok(r: ReturnType<ActorHandle['dispatch']>): unknown { if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.value }
const color = (a: ActorHandle, track: Uuid, s: number, e: number, by?: Actor) =>
  ok(a.dispatch('add_layer', { track, kind: 'color', t_start_us: s, t_end_us: e }, by)) as Uuid
const layerIds = (p: Project) => new Set(root(p).tracks.flatMap((t) => t.layers.map((l) => l.id)))

describe('a brief revert decides by the effects it would take', () => {
  it('refuses when a checkpoint restore brought back another session’s work whose entry left the stack', () => {
    const { a, tA, tB } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    const y = color(a, tB, 0, S, IN('s2'))
    const cp = ok(a.dispatch('create_checkpoint', { label: 'both' })) as Uuid
    ok(a.dispatch('undo', {}))
    color(a, tA, 2 * S, 3 * S) // the user's; drops s2's entry off the stack
    ok(a.dispatch('restore_checkpoint', { checkpoint_id: cp })) // s2's work is back
    expect(layerIds(a.snapshot())).toEqual(new Set([x, y]))

    const status = a.historyStatus()
    const check = a.briefRevertCheck(new Set(['s1']))
    expect(check).toMatchObject({ ok: false, reason: 'BriefNotLatest' })
    expect(a.revertBrief(new Set(['s1']))).toMatchObject({ ok: false, reason: 'BriefNotLatest' })
    expect(a.historyStatus()).toEqual(status)
    expect(layerIds(a.snapshot())).toEqual(new Set([x, y]))
  })

  it('lists a user edit a restore brought back though its entry left the stack, and the revert takes it', () => {
    const { a, tA, tB } = setup()
    color(a, tA, 0, S, IN('s1'))
    const u = color(a, tB, 0, S) // the user's
    const userRow = a.historyView(500).ops.at(-1)!
    const userOp = userRow.op_id
    const cp = ok(a.dispatch('create_checkpoint', { label: 'with the user’s' })) as Uuid
    ok(a.dispatch('undo', {}))
    color(a, tA, 2 * S, 3 * S, IN('s1')) // drops the user's entry off the stack
    expect(a.historyView(500).ops.some((o) => o.op_id === userOp)).toBe(false)
    ok(a.dispatch('restore_checkpoint', { checkpoint_id: cp }, IN('s1'))) // the brief's own restore
    expect(layerIds(a.snapshot()).has(u)).toBe(true)

    const check = a.briefRevertCheck(new Set(['s1']))
    expect(check.ok).toBe(true)
    // The row the history panel showed before the entry was dropped.
    expect(check.discarded).toEqual([userRow])
    expect(a.revertBrief(new Set(['s1']))).toEqual(check)
    expect(layerIds(a.snapshot())).toEqual(new Set())
  })

  it('lets the earlier brief revert after the later one was, without listing that revert as discarded', () => {
    const { a, tA, tB } = setup()
    color(a, tA, 0, S, IN('s1'))
    color(a, tB, 0, S, IN('s2'))
    expect(a.revertBrief(new Set(['s2']))).toEqual({ ok: true, discarded: [] })
    expect(a.historyView(500).ops.at(-1)!.label_key).toBe(HISTORY_SUMMARY.reviewRevertBrief.key)

    const check = a.briefRevertCheck(new Set(['s1']))
    expect(check).toEqual({ ok: true, discarded: [] })
    expect(a.revertBrief(new Set(['s1'])).ok).toBe(true)
    expect(layerIds(a.snapshot())).toEqual(new Set())
  })

  it('does not count a user edit whose effect a restore already dropped', () => {
    const { a, tA, tB } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    const cp = ok(a.dispatch('create_checkpoint', { label: 'after the brief' })) as Uuid
    color(a, tB, 0, S) // the user's, gone again with the restore below
    ok(a.dispatch('restore_checkpoint', { checkpoint_id: cp }))
    expect(layerIds(a.snapshot())).toEqual(new Set([x]))
    expect(a.briefRevertCheck(new Set(['s1']))).toEqual({ ok: true, discarded: [] })
  })
})
