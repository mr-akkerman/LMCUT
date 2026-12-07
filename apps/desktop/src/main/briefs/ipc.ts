// The user's brief channels (ADR 0165 § Who writes what): read every brief
// resolved against the current project, and write through `BriefOperations`.
// The agent's writes come through MCP instead; this file serves only the
// renderer, so it reaches no agent-only operation.
import {
  BRIEF_CREATE_CHANNEL, BRIEF_DELETE_CHANNEL, BRIEF_EDIT_CHANNEL, BRIEF_SET_STATUS_CHANNEL, BRIEFS_LIST_CHANNEL,
  type BriefRefusal, type BriefStatus, type BriefView,
} from '../../shared/brief'
import type { Project } from '../state/model'
import { isUuid } from '../state/ids'
import { BriefError, type BriefStore } from './store'
import type { BriefCreateInput, BriefEditInput, BriefOperations, BriefPlaceInput } from './operations'
import { resolveBrief } from './resolve'

export interface BriefIpcDeps {
  store: BriefStore
  operations: BriefOperations
  project: () => Project
}

function id(args: Record<string, unknown>): string {
  if (!isUuid(args.id)) throw new BriefError('InvalidArgument', 'id must be a brief id')
  return args.id
}

/** `reply_to` names a tack, `reverts` and `follow_from` a brief, all minted
 *  as UUIDs; the shape is checked here so no other string is stored or
 *  echoed in a refusal. */
function optionalId(v: unknown, field: string): string | null {
  if (v === undefined || v === null) return null
  if (!isUuid(v)) throw new BriefError('InvalidArgument', `${field} must be an id or null`)
  return v
}

/** Every brief, in creation order, as read against the current project. */
export function listBriefs(store: BriefStore, project: Project): BriefView[] {
  return store.list().map(b => resolveBrief(project, b))
}

/** Run one renderer channel. A refusal rejects with the `BriefRefusal` JSON
 *  as its message, the one field Electron carries across. */
export function runBriefIpc(deps: BriefIpcDeps, channel: string, args: Record<string, unknown>): unknown {
  try {
    return run(deps, channel, args)
  } catch (e) {
    if (e instanceof BriefError) throw new Error(JSON.stringify({ error: e.error, message: e.message } satisfies BriefRefusal))
    throw e
  }
}

function run(deps: BriefIpcDeps, channel: string, args: Record<string, unknown>): unknown {
  const view = (brief: { id: string }) => resolveBrief(deps.project(), deps.store.get(brief.id)!)
  switch (channel) {
    case BRIEFS_LIST_CHANNEL:
      return listBriefs(deps.store, deps.project())
    case BRIEF_CREATE_CHANNEL: {
      const input: BriefCreateInput = {
        text: args.text as string,
        place: args.place as BriefPlaceInput,
        reply_to: optionalId(args.reply_to, 'reply_to'),
        reverts: optionalId(args.reverts, 'reverts'),
        follow_from: optionalId(args.follow_from, 'follow_from'),
      }
      if (typeof input.place !== 'object' || input.place === null) throw new BriefError('InvalidArgument', 'a brief needs a place')
      return view(deps.operations.create(input))
    }
    case BRIEF_EDIT_CHANNEL: {
      const input: BriefEditInput = {}
      if (args.text !== undefined) input.text = args.text as string
      if (args.place !== undefined) {
        if (typeof args.place !== 'object' || args.place === null) throw new BriefError('InvalidArgument', 'place must be a place')
        input.place = args.place as BriefPlaceInput
      }
      return view(deps.operations.edit(id(args), input))
    }
    case BRIEF_SET_STATUS_CHANNEL:
      return view(deps.operations.setStatus(id(args), args.status as BriefStatus))
    case BRIEF_DELETE_CHANNEL:
      deps.operations.delete(id(args))
      return null
  }
  throw new BriefError('InvalidArgument', `unknown brief channel ${channel}`)
}
