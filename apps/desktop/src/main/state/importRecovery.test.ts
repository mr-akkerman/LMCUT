import { expect, it, vi } from 'vitest'
import { createActor } from './actor'
import { blankProject } from './model'
import { seededGen } from './ids'
import { mediaItemTemplate } from './mutations/media'
import { backfillVideoRotation, recoverInterruptedImports } from './importRecovery'
import type { HybridDeps } from './hybrids'

function setup() {
  const idGen = seededGen()
  const project = blankProject(idGen, 'recovery')
  const pending = { ...mediaItemTemplate(idGen(), 'Audio', 1_000_000, true),
    file_hash_blake3: 'pending-interrupted', path_abs: '/source/clip.wav', path_rel: null }
  const generated = { ...mediaItemTemplate(idGen(), 'Audio', 1_000_000, true),
    file_hash_blake3: 'generated-content', path_abs: '/workspace/Cache/voiceover/generated.wav', path_rel: null }
  project.media_pool = { [pending.id]: pending, [generated.id]: generated }
  const actor = createActor({ initial: project, idGen })
  const hash = vi.fn(async () => 'content-hash')
  const enqueue = vi.fn(async () => {})
  const copy = vi.fn(async () => {})
  let generation = 0
  const deps: HybridDeps = { actor, compute: { probeMedia: vi.fn(), hashMediaSource: hash, parseSubtitles: vi.fn(), synthesizeSpeechCompute: vi.fn() },
    enqueueDerivatives: enqueue, enqueueWorkspaceCopy: copy, workspaceDir: () => '/workspace', importGeneration: () => generation,
    readFile: vi.fn(), statPath: () => ({ kind: 'file', readable: true }), snapshotComposition: () => ({ width: 16, height: 16, duration_us: 0 }) }
  return { deps, pending, generated, hash, enqueue, copy, invalidate: () => { generation++ } }
}

it('recovers a provisional hash before derivatives and resumes only external copies', async () => {
  const { deps, pending, hash, enqueue, copy } = setup()
  const report = vi.fn()
  await recoverInterruptedImports(deps, report)
  expect(hash).toHaveBeenCalledExactlyOnceWith('/source/clip.wav')
  expect(deps.actor.snapshot().media_pool[pending.id].file_hash_blake3).toBe('content-hash')
  expect(enqueue).toHaveBeenCalledWith([expect.objectContaining({ id: pending.id, file_hash_blake3: 'content-hash' })])
  expect(copy).toHaveBeenCalledExactlyOnceWith(pending.id, '/source/clip.wav')
  expect(report).not.toHaveBeenCalled()
})

it('does not rehash a completed identity while resuming the interrupted copy', async () => {
  const { deps, pending, hash, enqueue, copy } = setup()
  deps.actor.dispatch('set_media_hash', { media: pending.id, file_hash_blake3: 'already-hashed' })
  await recoverInterruptedImports(deps, vi.fn())
  expect(hash).not.toHaveBeenCalled()
  expect(enqueue).not.toHaveBeenCalled()
  expect(copy).toHaveBeenCalledExactlyOnceWith(pending.id, '/source/clip.wav')
})

it('cannot publish a recovered hash after the same project is reopened', async () => {
  const { deps, pending, hash, enqueue, copy, invalidate } = setup()
  let resolve!: (hash: string) => void
  hash.mockImplementation(() => new Promise<string>(r => { resolve = r }))
  const recovery = recoverInterruptedImports(deps, vi.fn())
  invalidate()
  resolve('too-late')
  await expect(recovery).rejects.toThrow(/cancelled/i)
  expect(deps.actor.snapshot().media_pool[pending.id].file_hash_blake3).toBe('pending-interrupted')
  expect(enqueue).not.toHaveBeenCalled()
  expect(copy).not.toHaveBeenCalled()
})

it('keeps the provisional row retryable when its source cannot be hashed', async () => {
  const { deps, pending, hash, enqueue } = setup()
  const error = new Error('source disconnected')
  hash.mockRejectedValue(error)
  const report = vi.fn()
  await recoverInterruptedImports(deps, report)
  expect(report).toHaveBeenCalledWith(pending.id, error)
  expect(deps.actor.snapshot().media_pool[pending.id].file_hash_blake3).toBe('pending-interrupted')
  expect(enqueue).not.toHaveBeenCalled()
})

// Its source was overwritten before the copy ran: a copy now would hold other
// bytes and be discarded, so none is queued.
it('does not resume the copy of a source that no longer holds the item bytes', async () => {
  const { deps, pending, copy } = setup()
  deps.actor.dispatch('set_media_hash', { media: pending.id, file_hash_blake3: 'already-hashed' })
  const holds = vi.fn(async () => false)
  await recoverInterruptedImports(deps, vi.fn(), holds)
  expect(holds).toHaveBeenCalledWith(expect.objectContaining({ id: pending.id }))
  expect(copy).not.toHaveBeenCalled()
})

function videoSetup(rotation?: number) {
  const idGen = seededGen()
  const project = blankProject(idGen, 'rotation')
  const base = mediaItemTemplate(idGen(), 'Video', 1_000_000, false)
  const video = { width: 1920, height: 1080, ...(rotation === undefined ? {} : { rotation }) }
  const item = { ...base, path_abs: '/source/phone.mov', metadata: { ...base.metadata, video } }
  project.media_pool = { [item.id]: item }
  const actor = createActor({ initial: project, idGen })
  const probe = vi.fn(async () => JSON.stringify({ ...item, metadata: { ...item.metadata, video: { ...video, rotation: 90 } } }))
  const deps: HybridDeps = { actor, compute: { probeMedia: probe, hashMediaSource: vi.fn(), parseSubtitles: vi.fn(), synthesizeSpeechCompute: vi.fn() },
    enqueueDerivatives: vi.fn(), enqueueWorkspaceCopy: vi.fn(), workspaceDir: () => '/workspace', importGeneration: () => 0,
    readFile: vi.fn(), statPath: () => ({ kind: 'file', readable: true }), snapshotComposition: () => ({ width: 16, height: 16, duration_us: 0 }) }
  return { deps, item, probe }
}

it('reads the rotation of video probed before rotation was stored, once', async () => {
  const { deps, item, probe } = videoSetup()
  await backfillVideoRotation(deps, vi.fn())
  expect(probe).toHaveBeenCalledExactlyOnceWith('/source/phone.mov')
  expect(deps.actor.snapshot().media_pool[item.id].metadata.video?.rotation).toBe(90)
  await backfillVideoRotation(deps, vi.fn())
  expect(probe).toHaveBeenCalledOnce()
})

it('leaves video whose rotation is already known unprobed', async () => {
  const { deps, item, probe } = videoSetup(0)
  await backfillVideoRotation(deps, vi.fn())
  expect(probe).not.toHaveBeenCalled()
  expect(deps.actor.snapshot().media_pool[item.id].metadata.video?.rotation).toBe(0)
})

it('stores nothing when the probe saw no video, so the next open reads it again', async () => {
  const { deps, item, probe } = videoSetup()
  probe.mockImplementation(async () => JSON.stringify({ ...item, metadata: { ...item.metadata, video: null } }))
  const report = vi.fn()
  await backfillVideoRotation(deps, report)
  expect(deps.actor.snapshot().media_pool[item.id].metadata.video?.rotation).toBeUndefined()
  expect(report).toHaveBeenCalledOnce()
})
