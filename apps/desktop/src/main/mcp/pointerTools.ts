// apps/desktop/src/main/mcp/pointerTools.ts
// `resolve_pointer` as the MCP host serves it (ADR 0168): the project read
// (`state/pointerResolve.ts`) with the briefs beside the project, the tacks
// beside the agent activity and the cached clip descriptions added. Reads
// only; never through the actor.
import type { ServerResult } from '@modelcontextprotocol/sdk/types.js'
import type { Project } from '../state/model.js'
import { mcpDef, McpArgError } from '../state/mcp-commands.js'
import { toolRecord } from '../state/mcp-results.js'
import { capped, descriptionsIn, resolvePointer, type PlacedNote, type PointerNotes } from '../state/pointerResolve.js'
import { resolveBrief } from '../briefs/resolve.js'
import type { BriefStore } from '../briefs/store.js'
import type { TackStore } from '../agent/tacks.js'
import type { BriefView } from '../../shared/brief.js'
import { briefWire } from './briefTools.js'
import { tackWire } from './tackTools.js'
import { toolErrorResult } from './toolResult.js'

export interface PointerDeps {
  project: Project
  briefs: BriefStore | null
  tacks: TackStore | null
  /** A source's cached scene descriptions under the app's current view
   *  (`media://{id}/description`), or null when none is cached. */
  readDescription: (mediaId: string) => Promise<unknown | null>
}

function briefNote(b: BriefView): PlacedNote {
  return { wire: briefWire(b), placed: b.placed, composition_id: b.composition_id, t_us: b.t_us, t_end_us: b.end_t_us }
}

/** The host's stores as the resolver reads them. A host without a tack store
 *  reads no tacks; one without a brief store, no briefs. */
function notesOf(deps: PointerDeps): PointerNotes {
  const { project, briefs, tacks } = deps
  return {
    briefs: () => (briefs === null ? [] : briefs.list().map((b) => briefNote(resolveBrief(project, b)))),
    brief: (id) => {
      const stored = briefs?.get(id)
      return stored === undefined ? undefined : briefNote(resolveBrief(project, stored))
    },
    // Tacks are written by agents; their label and body are agent text.
    tacks: (compositionId) => (tacks === null ? [] : tacks.views(compositionId).map((t) => ({
      wire: { ...tackWire(t), written_by: 'agent' }, placed: t.t_us !== null, composition_id: t.composition_id, t_us: t.t_us, t_end_us: t.end_t_us,
    }))),
  }
}

/** `resolve_pointer { pointer }`. */
export async function runResolvePointer(deps: PointerDeps, args: Record<string, unknown>): Promise<ServerResult> {
  let raw: string
  try {
    raw = mcpDef('resolve_pointer').parseDedicated!(args).pointer as string
  } catch (e) {
    if (e instanceof McpArgError) return toolErrorResult(e.toJson())
    throw e
  }
  const r = resolvePointer(deps.project, raw, notesOf(deps))
  if (!r.ok) return toolErrorResult(r.error)
  const record = r.place === null ? r.record : {
    ...r.record,
    descriptions: capped(await descriptionsIn(r.place.composition, r.place.span, deps.readDescription), 'media://{id}/description for each media_id'),
  }
  return toolRecord(record) as unknown as ServerResult
}
