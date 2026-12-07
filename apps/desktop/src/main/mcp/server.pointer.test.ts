// apps/desktop/src/main/mcp/server.pointer.test.ts
// `resolve_pointer` (ADR 0168): a pasted `lmcut://` pointer answers what is at
// that place now — composition, snapped times, placements in root time, the
// layers, caption cues, cached descriptions, briefs and tacks there — and is
// refused by name when it is garbage, from another project, names something
// gone or a time outside its composition. `project://session` carries the
// project id a pointer is checked against.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { handleCallTool, handleReadResource } from './server'
import { AgentActivityService } from '../agent/activity'
import { createActor, type ActorHandle } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject } from '../state/model'
import { mediaItemTemplate } from '../state/mutations/media'
import { root } from '../state/__tests__/fixtures/project'
import { BriefStore } from '../briefs/store'
import { BriefOperations } from '../briefs/operations'
import { followOf } from '../briefs/resolve'
import { briefId } from '../briefs/__tests__/fixtures'
import { writePointer } from '../../shared/pointer'
import { POINTER_LIST_LIMIT, POINTER_TEXT_LIMIT } from '../state/pointerResolve'

const RUST_CATALOG = readFileSync('fixtures/mcp/rust-catalog-snapshot.json', 'utf8')
const VIDEO = '00000000-0000-0000-0000-0000000000b1'
const OTHER_PROJECT = '00000000-0000-4000-8000-0000000000ff'
const MISSING = '00000000-0000-4000-8000-00000000beef'

type Res = { isError?: boolean; content: Array<{ text: string }>; structuredContent?: Record<string, unknown> }
type List = { items: Array<Record<string, unknown>>; truncated: boolean; read_more?: string }

const body = <T,>(r: ReturnType<ActorHandle['mcpCall']>): T => { if (!r.ok) throw new Error(r.error.message); return JSON.parse(r.result.content[0].text) as T }

/** A project with a silent video clip and two caption cues on the root, and
 *  a host serving briefs, tacks and one cached description of the video. */
function host(opts: { open?: boolean } = {}) {
  const ids = seededGen()
  const initial = blankProject(ids, 'pointer')
  initial.media_pool[VIDEO] = mediaItemTemplate(VIDEO, 'Video', 20_000_000)
  const actor = createActor({ initial, idGen: ids, clock: () => '<TS>' })
  const aRoll = root(actor.snapshot()).tracks[0]!.id
  const video = body<{ layers: Array<{ layer_id: string }> }>(actor.mcpCall('add_layers', JSON.stringify({ layers: [{ track_id: aRoll, t_start_us: 0, t_end_us: 10_000_000, content: { kind: 'video', media_id: VIDEO, src_in_us: 2_000_000 } }] }))).layers[0]!.layer_id
  body(actor.mcpCall('apply_transcripts', JSON.stringify({ transcripts: [{ word_timing: 'none', segments: [
    { text: 'First line', t_start_us: 1_000_000, t_end_us: 2_000_000, words: [] },
    { text: 'Second line', t_start_us: 6_000_000, t_end_us: 7_000_000, words: [] },
  ] }] })))
  const agent = new AgentActivityService(actor, vi.fn())
  agent.start()
  const store = new BriefStore({ changed: vi.fn() })
  let n = 0
  const operations = new BriefOperations({ store, followOf: (place) => followOf(actor.snapshot(), place), newId: () => briefId(++n), now: () => '2026-01-01T00:00:00.000Z' })
  const ts = {
    actor, agent, briefs: { store, operations },
    openedProject: () => (opts.open === false ? null : { dir: '/home/u/pointer' }),
    mcpCall: (name: string, argsJson: string, client?: string) => actor.mcpCall(name, argsJson, client),
    hybridDeps: {}, motifTool: () => [], handleInvoke: async () => null, start: () => {}, stop: () => {},
  } as any
  // The description cache of the video: source 2–4 s and 12–14 s; the clip
  // plays source 2–12 s at 0–10 s, so the first lands at 0–2 s and the
  // second falls outside the clip.
  const description = { covered_ranges: [], segments: [
    { src_start_us: 2_000_000, src_end_us: 4_000_000, text: 'A person waves', tags: ['person'] },
    { src_start_us: 12_000_000, src_end_us: 14_000_000, text: 'Outside the clip', tags: [] },
  ] }
  const backend = {
    mcpCallTool: async () => { throw new Error('rust must not be called') },
    mcpReadResource: async (uri: string) => {
      if (uri !== `media://${VIDEO}/description`) throw new Error(`unexpected read ${uri}`)
      return JSON.stringify({ ok: true, result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(description) }] } })
    },
    mcpCatalog: async () => RUST_CATALOG,
  } as any
  const call = (name: string, args: Record<string, unknown>) =>
    agent.run('one', 'client-one', name, args, name === 'resolve_pointer', () => handleCallTool(backend, () => ts, name, args, undefined, undefined, undefined, 'client-one')) as Promise<Res>
  const resolve = (pointer: unknown) => call('resolve_pointer', { pointer })
  const projectId = actor.snapshot().project_id
  const rootId = actor.snapshot().root_id
  return { actor, agent, store, operations, call, resolve, projectId, rootId, video, backend, ts }
}

const data = (r: Res) => r.structuredContent as Record<string, any>

describe('project://session', () => {
  it('names the open project by its id, the id a pointer carries', async () => {
    const h = host()
    const session = JSON.parse(((await handleReadResource(h.backend, () => h.ts, 'project://session')) as any).contents[0].text)
    expect(session.project_id).toBe(h.projectId)
    const view = await handleCallTool(h.backend, () => h.ts, 'read_project', { view: 'session' }) as Res
    expect(data(view).project_id).toBe(h.projectId)
  })

  it('names no project on the start screen', async () => {
    const h = host({ open: false })
    const session = JSON.parse(((await handleReadResource(h.backend, () => h.ts, 'project://session')) as any).contents[0].text)
    expect(session.project_id).toBeNull()
  })
})

describe('resolve_pointer: a range', () => {
  it('answers the layers, caption cues, descriptions, briefs and tacks in it, labelled by who wrote them', async () => {
    const h = host()
    const brief = h.operations.create({ text: 'Tighten this', place: { kind: 'range', composition_id: h.rootId, t_us: 1_000_000, end_t_us: 3_000_000 } })
    h.operations.create({ text: 'Later on', place: { kind: 'frame', composition_id: h.rootId, t_us: 8_000_000 } })
    const tacks = data(await h.call('create_tacks', { tacks: [{ label: 'Check the wave', t_us: 0, t_end_us: 2_000_000 }, { label: 'Far away', t_us: 9_000_000, t_end_us: 9_500_000 }] }))
    const out = await h.resolve(writePointer({ project_id: h.projectId, kind: 'range', composition_id: h.rootId, t_us: 500_000, end_t_us: 2_500_000, placement: null }))
    expect(out.isError).toBeFalsy()
    const r = data(out)
    expect(r).toMatchObject({ kind: 'range', project_id: h.projectId, t_us: 500_000, t_end_us: 2_500_000, adjusted: [], composition: { composition_id: h.rootId, root: true } })
    expect(r.placements).toEqual({ items: [], truncated: false })
    expect((r.layers as List).items.map((l) => l.layer_id)).toContain(h.video)
    expect((r.layers as List).items.find((l) => l.layer_id === h.video)).toMatchObject({ kind: 'VideoClip', media_id: VIDEO, t_start_us: 0, t_end_us: 10_000_000 })
    expect((r.captions as List).items).toEqual([expect.objectContaining({ text: 'First line', t_us: 1_000_000, t_end_us: 2_000_000, written_by: 'project' })])
    expect((r.descriptions as List).items).toEqual([expect.objectContaining({ layer_id: h.video, media_id: VIDEO, t_us: 0, t_end_us: 2_000_000, text: 'A person waves', written_by: 'model' })])
    expect((r.briefs as List).items.map((b) => b.brief_id)).toEqual([brief.id])
    expect((r.briefs as List).items[0]).toMatchObject({ text: 'Tighten this', written_by: 'user' })
    expect((r.tacks as List).items.map((t) => t.tack_id)).toEqual([tacks.tacks[0].tack_id])
    expect((r.tacks as List).items[0]).toMatchObject({ label: 'Check the wave', written_by: 'agent' })
  })

  it('snaps its times to the frame grid and echoes them in adjusted', async () => {
    const h = host()
    const r = data(await h.resolve(`lmcut://${h.projectId}/range/${h.rootId}/1000010-2000020`))
    expect(r).toMatchObject({ t_us: 1_000_000, t_end_us: 2_000_000 })
    expect(r.adjusted).toEqual([
      { field: 't_us', requested: 1_000_010, applied: 1_000_000, reason: 'grid' },
      { field: 't_end_us', requested: 2_000_020, applied: 2_000_000, reason: 'grid' },
    ])
  })

  it(`carries at most ${POINTER_LIST_LIMIT} items of a kind, saying the rest were cut and where to read them`, async () => {
    const h = host()
    const cues = Array.from({ length: POINTER_LIST_LIMIT + 10 }, (_, i) => ({ text: `Cue ${i}`, t_start_us: 10_000_000 + i * 100_000, t_end_us: 10_000_000 + (i + 1) * 100_000, words: [] }))
    body(h.actor.mcpCall('apply_transcripts', JSON.stringify({ transcripts: [{ word_timing: 'none', segments: cues }] })))
    const r = data(await h.resolve(writePointer({ project_id: h.projectId, kind: 'range', composition_id: h.rootId, t_us: 10_000_000, end_t_us: 16_000_000, placement: null })))
    const captions = r.captions as List
    expect(captions.items.length).toBe(POINTER_LIST_LIMIT)
    expect(captions.truncated).toBe(true)
    expect(captions.read_more).toContain(`project://tracks?composition=${h.rootId}`)
  })

  it('reads and records nothing', async () => {
    const h = host()
    const before = h.actor.snapshot()
    const len = h.actor.historyStatus().len
    await h.resolve(writePointer({ project_id: h.projectId, kind: 'frame', composition_id: h.rootId, t_us: 0, placement: null }))
    expect(h.actor.snapshot()).toBe(before)
    expect(h.actor.historyStatus().len).toBe(len)
  })
})

describe('resolve_pointer: a frame or point', () => {
  it('answers the layers under the frame, and echoes a point\'s position', async () => {
    const h = host()
    const r = data(await h.resolve(writePointer({ project_id: h.projectId, kind: 'point', composition_id: h.rootId, t_us: 6_500_000, x: 0.25, y: 0.75, placement: null })))
    expect(r).toMatchObject({ kind: 'point', t_us: 6_500_000, t_end_us: null, x: 0.25, y: 0.75 })
    expect((r.captions as List).items.map((c) => c.text)).toEqual(['Second line'])
    expect((r.descriptions as List).items).toEqual([])
  })

  it('in a Group: every placement in root time, or only the one the pointer names', async () => {
    const h = host()
    const group = body<{ composition_id: string; layer_id: string }>(h.actor.mcpCall('create_group', JSON.stringify({ layer_ids: [h.video] })))
    const again = body<{ layers: Array<{ layer_id: string }> }>(h.actor.mcpCall('add_layers', JSON.stringify({ layers: [{ t_start_us: 20_000_000, content: { kind: 'group', composition_id: group.composition_id } }] }))).layers[0]!.layer_id
    const first = root(h.actor.snapshot()).tracks.flatMap((t) => t.layers).find((l) => l.params.kind === 'CompositionRef' && l.id !== again)!.id
    const at = (placement: string | null) => writePointer({ project_id: h.projectId, kind: 'frame', composition_id: group.composition_id, t_us: 1_000_000, placement })
    const all = data(await h.resolve(at(null)))
    expect(all.composition).toMatchObject({ composition_id: group.composition_id, root: false })
    const byPath = Object.fromEntries((all.placements as List).items.map((p) => [(p.group_path as string[]).join('/'), p.t_us]))
    expect(byPath).toEqual({ [first]: 1_000_000, [again]: 21_000_000 })
    const one = data(await h.resolve(at(again)))
    expect((one.placements as List).items).toEqual([{ group_path: [again], t_us: 21_000_000, t_end_us: null }])
    const gone = await h.resolve(at(h.video))
    expect(gone.isError).toBe(true)
    expect(data(gone)).toMatchObject({ code: 'invalid_request', error: 'PointerTargetGone', which: 'placement', id: h.video })
  })
})

describe('resolve_pointer: a clip', () => {
  it('finds the layer where it is now, and refuses once it is deleted', async () => {
    const h = host()
    body(h.actor.mcpCall('move_layers', JSON.stringify({ layer_ids: [h.video], delta_us: 2_000_000 })))
    const pointer = writePointer({ project_id: h.projectId, kind: 'clip', layer_id: h.video })
    const r = data(await h.resolve(pointer))
    expect(r).toMatchObject({ kind: 'clip', t_us: 2_000_000, t_end_us: 12_000_000, layer: { layer_id: h.video, t_start_us: 2_000_000 } })
    expect((r.layers as List).items.map((l) => l.layer_id)).toContain(h.video)
    body(h.actor.mcpCall('delete_layers', JSON.stringify({ layer_ids: [h.video] })))
    expect(data(await h.resolve(pointer))).toMatchObject({ code: 'invalid_request', error: 'PointerTargetGone', which: 'layer_id', id: h.video })
  })
})

describe('resolve_pointer: a brief', () => {
  it('answers the brief at its place, or placed: false once its place is lost', async () => {
    const h = host()
    const brief = h.operations.create({ text: 'Fix this clip', place: { kind: 'clip', composition_id: h.rootId, layer_id: h.video } })
    const pointer = writePointer({ project_id: h.projectId, kind: 'brief', brief_id: brief.id })
    const placed = data(await h.resolve(pointer))
    expect(placed).toMatchObject({ kind: 'brief', placed: true, t_us: 0, t_end_us: 10_000_000, brief: { brief_id: brief.id, text: 'Fix this clip', written_by: 'user' } })
    expect((placed.briefs as List).items.map((b) => b.brief_id)).toContain(brief.id)
    body(h.actor.mcpCall('delete_layers', JSON.stringify({ layer_ids: [h.video] })))
    const lost = await h.resolve(pointer)
    expect(lost.isError).toBeFalsy()
    expect(data(lost)).toMatchObject({ kind: 'brief', placed: false, brief: { brief_id: brief.id, placed: false } })
    expect(data(lost)).not.toHaveProperty('layers')
    expect(data(await h.resolve(writePointer({ project_id: h.projectId, kind: 'brief', brief_id: MISSING })))).toMatchObject({ error: 'PointerTargetGone', which: 'brief_id' })
  })
})

describe('resolve_pointer: refusals', () => {
  it('refuses garbage, and a pointer with its description still in front, as PointerMalformed', async () => {
    const h = host()
    const garbage = await h.resolve('lmcut://not-a-pointer')
    expect(garbage.isError).toBe(true)
    expect(data(garbage)).toMatchObject({ code: 'invalid_request', error: 'PointerMalformed' })
    const line = `Frame 00:00:01 · ${writePointer({ project_id: h.projectId, kind: 'frame', composition_id: h.rootId, t_us: 0, placement: null })}`
    const pasted = await h.resolve(line)
    expect(data(pasted)).toMatchObject({ code: 'invalid_request', error: 'PointerMalformed' })
    expect(pasted.content[0]!.text).toContain('token alone')
    const trailing = await h.resolve(`${writePointer({ project_id: h.projectId, kind: 'clip', layer_id: h.video })}\n`)
    expect(data(trailing)).toMatchObject({ error: 'PointerMalformed' })
    const upper = await h.resolve(`lmcut://${h.projectId}/clip/${h.video.slice(0, -2)}AB`)
    expect(data(upper)).toMatchObject({ error: 'PointerMalformed', reason: 'id' })
  })

  it('refuses a pointer from another project without naming either project\'s path', async () => {
    const h = host()
    const out = await h.resolve(writePointer({ project_id: OTHER_PROJECT, kind: 'clip', layer_id: h.video }))
    expect(data(out)).toMatchObject({ code: 'invalid_request', error: 'PointerProjectMismatch', pointer_project_id: OTHER_PROJECT, project_id: h.projectId })
    expect(out.content[0]!.text).not.toContain('/home/u')
  })

  it('refuses a composition that is gone and a time outside the composition', async () => {
    const h = host()
    const gone = await h.resolve(writePointer({ project_id: h.projectId, kind: 'frame', composition_id: MISSING, t_us: 0, placement: null }))
    expect(data(gone)).toMatchObject({ code: 'invalid_request', error: 'PointerTargetGone', which: 'composition_id' })
    const end = h.actor.snapshot().compositions[h.rootId]!.duration_us
    const late = await h.resolve(writePointer({ project_id: h.projectId, kind: 'frame', composition_id: h.rootId, t_us: end + 1_000_000, placement: null }))
    expect(data(late)).toMatchObject({ code: 'invalid_request', error: 'PointerOutOfRange', field: 't_us', duration_us: end })
    const long = await h.resolve(writePointer({ project_id: h.projectId, kind: 'range', composition_id: h.rootId, t_us: 0, end_t_us: end + 1_000_000, placement: null }))
    expect(data(long)).toMatchObject({ error: 'PointerOutOfRange', field: 't_end_us' })
  })

  it('refuses a frame at the composition\'s end, where nothing plays, and takes a range that ends there', async () => {
    const h = host()
    const end = h.actor.snapshot().compositions[h.rootId]!.duration_us
    const atEnd = await h.resolve(writePointer({ project_id: h.projectId, kind: 'frame', composition_id: h.rootId, t_us: end, placement: null }))
    expect(data(atEnd)).toMatchObject({ code: 'invalid_request', error: 'PointerOutOfRange', field: 't_us', duration_us: end })
    const whole = await h.resolve(writePointer({ project_id: h.projectId, kind: 'range', composition_id: h.rootId, t_us: 0, end_t_us: end, placement: null }))
    expect(whole.isError).toBeFalsy()
    expect(data(whole)).toMatchObject({ t_us: 0, t_end_us: end })
  })

  it('refuses an argument it does not take, and a missing pointer', async () => {
    const h = host()
    const extra = await h.call('resolve_pointer', { pointer: 'x', composition_id: h.rootId })
    expect(data(extra)).toMatchObject({ code: 'invalid_params' })
    const none = await h.call('resolve_pointer', {})
    expect(data(none)).toMatchObject({ code: 'invalid_params' })
  })

  it('is refused with no project open, like every project tool', async () => {
    const h = host({ open: false })
    const out = await h.resolve(writePointer({ project_id: h.projectId, kind: 'clip', layer_id: h.video }))
    expect(out.isError).toBe(true)
    expect(data(out)).toMatchObject({ error: 'NoProjectOpen' })
  })
})

describe('resolve_pointer: a bare state actor', () => {
  it('answers from the project alone, and refuses a brief pointer as invalid_request', () => {
    const h = host()
    const brief = h.operations.create({ text: 'Fix this clip', place: { kind: 'clip', composition_id: h.rootId, layer_id: h.video } })
    const call = (pointer: string) => h.actor.mcpCall('resolve_pointer', JSON.stringify({ pointer }))
    const r = body<Record<string, unknown>>(call(writePointer({ project_id: h.projectId, kind: 'range', composition_id: h.rootId, t_us: 0, end_t_us: 2_000_000, placement: null })))
    expect((r.captions as List).items.map((c) => c.text)).toEqual(['First line'])
    expect(r).not.toHaveProperty('briefs')
    expect(r).not.toHaveProperty('tacks')
    expect(r).not.toHaveProperty('descriptions')
    const refused = call(writePointer({ project_id: h.projectId, kind: 'brief', brief_id: brief.id }))
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error.code).toBe('invalid_request')
  })
})

describe('resolve_pointer: long text', () => {
  it('cuts a caption past the text limit and says so on the item', async () => {
    const h = host()
    const long = 'y'.repeat(POINTER_TEXT_LIMIT + 10)
    body(h.actor.mcpCall('apply_transcripts', JSON.stringify({ transcripts: [{ word_timing: 'none', segments: [{ text: long, t_start_us: 12_000_000, t_end_us: 13_000_000, words: [] }] }] })))
    const r = data(await h.resolve(writePointer({ project_id: h.projectId, kind: 'frame', composition_id: h.rootId, t_us: 12_000_000, placement: null })))
    const [cue] = (r.captions as List).items
    expect(cue).toMatchObject({ truncated: true, written_by: 'project' })
    expect((cue!.text as string).length).toBe(POINTER_TEXT_LIMIT)
    expect((r.captions as List).items.map((c) => c.truncated)).toEqual([true])
  })
})
