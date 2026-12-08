import { captureImportSession, type MediaImportDeps } from './mediaImport'
import type { MediaItem } from './model'

/** Resume the durable half of imports interrupted between probe, hash and copy.
 * Generated Cache/ sources are already workspace-owned and must not be copied
 * into Media/. Work is sequential; a large reopen cannot fan out hash readers. */
export async function recoverInterruptedImports(
  deps: MediaImportDeps,
  report: (mediaId: string, error: unknown) => void,
  /** Whether the item's file still holds its bytes; a copy of other bytes
   *  would be discarded anyway (ADR 0153). Absent: every file is copied. */
  holds?: (item: MediaItem) => Promise<boolean>,
): Promise<void> {
  const dir = deps.workspaceDir()
  if (!dir) return
  const assertCurrent = captureImportSession(deps)
  const normalized = (p: string) => p.replaceAll('\\', '/').replace(/\/$/, '')
  const cachePrefix = normalized(dir) + '/Cache/'
  const items = Object.values(deps.actor.snapshot().media_pool)
    .filter(item => item.file_hash_blake3.startsWith('pending-') || item.path_rel === null)
  for (const item of items) {
    assertCurrent()
    try {
      const facts = deps.statPath(item.path_abs)
      if (!facts || facts.kind !== 'file' || !facts.readable) continue
      let current = deps.actor.snapshot().media_pool[item.id]
      if (!current || current.path_abs !== item.path_abs) continue
      if (current.file_hash_blake3.startsWith('pending-')) {
        const hash = await deps.compute.hashMediaSource(item.path_abs)
        assertCurrent()
        current = deps.actor.snapshot().media_pool[item.id]
        if (!current || current.path_abs !== item.path_abs) continue
        const result = deps.actor.dispatch('set_media_hash', { media: item.id, file_hash_blake3: hash })
        if (!result.ok) continue
        await deps.enqueueDerivatives([{ ...current, file_hash_blake3: hash }])
        assertCurrent()
      }
      // A producer may have completed the copy while the hash was running.
      current = deps.actor.snapshot().media_pool[item.id]
      if (current?.path_rel === null && !normalized(current.path_abs).startsWith(cachePrefix)) {
        if (holds && !(await holds(current))) continue
        assertCurrent()
        await deps.enqueueWorkspaceCopy(item.id, current.path_abs)
      }
    } catch (error) {
      assertCurrent()
      report(item.id, error)
    }
  }
}

/** Read the display rotation of video imported before probes reported it.
 * Without it a phone's portrait clip previews and exports on its side. Each
 * item is probed once: the answer, 0 included, is stored on the item. */
export async function backfillVideoRotation(
  deps: Pick<MediaImportDeps, 'actor' | 'compute' | 'statPath' | 'importGeneration' | 'workspaceDir'>,
  report: (mediaId: string, error: unknown) => void,
): Promise<void> {
  const assertCurrent = captureImportSession(deps)
  const items = Object.values(deps.actor.snapshot().media_pool)
    .filter(item => item.metadata.video != null && item.metadata.video.rotation === undefined)
  for (const item of items) {
    assertCurrent()
    try {
      const facts = deps.statPath(item.path_abs)
      if (!facts || facts.kind !== 'file' || !facts.readable) continue
      const probed = JSON.parse(await deps.compute.probeMedia(item.path_abs)) as MediaItem
      assertCurrent()
      const current = deps.actor.snapshot().media_pool[item.id]
      if (!current || current.path_abs !== item.path_abs || current.metadata.video?.rotation !== undefined) continue
      deps.actor.dispatch('set_media_rotation', { media: item.id, rotation: probed.metadata.video?.rotation ?? 0 })
    } catch (error) {
      assertCurrent()
      report(item.id, error)
    }
  }
}
