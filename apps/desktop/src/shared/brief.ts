/** Briefs: the user's tasks for the agent, each at a place in the film.
 *  Shared by main (the store and MCP) and the renderer (the Screening
 *  cards). See ADR 0165 and CONTEXT.md § Briefs and the shell. */
import type { ExactTime } from './timeMapping'

export const BRIEF_STATUSES = ['open', 'taken', 'done', 'closed'] as const
export type BriefStatus = (typeof BRIEF_STATUSES)[number]

/** Text bounds, in UTF-16 code units (`String.length`). The store refuses
 *  past them, and past `BRIEF_CAPACITY`, rather than evicting: a brief is
 *  the user's writing. */
export const BRIEF_TEXT_LIMIT = 4000
export const BRIEF_REPLY_LIMIT = 4000
/** An agent-declared client name; bounded because `project.json` carries it
 *  back in from outside the trust boundary. */
export const BRIEF_CLIENT_LIMIT = 200
export const BRIEF_CAPACITY = 1000

/** The content a frame, point or range place moves with: a source instant
 *  of the topmost layer under its start when it was placed, the pair a
 *  `MarkerAnchor` stores, plus what another layer must play to take over (a
 *  split's far half): the same source, of the same kind — video for video,
 *  audio for audio, a Group's composition for a Group layer — nearest the
 *  `track` the layer was on. */
export interface BriefFollow {
  layer: string
  track: string
  source: { kind: 'video' | 'audio' | 'composition'; id: string }
  src_us: number
  src_fraction?: ExactTime
}

/** Where a brief was written, on the frame grid of the composition it was
 *  made in; where it stands now is derived on read (`BriefView`).
 *  `end_t_us` is exclusive. `x`, `y` are fractions of the composition frame,
 *  origin top left. `follow` is null when no layer with a source window was
 *  under the start; the place then keeps its own times. A clip place follows
 *  its named layer and has no follow anchor. */
export type BriefPlace =
  | { kind: 'frame'; composition_id: string; t_us: number; follow: BriefFollow | null }
  | { kind: 'point'; composition_id: string; t_us: number; x: number; y: number; follow: BriefFollow | null }
  | { kind: 'range'; composition_id: string; t_us: number; end_t_us: number; follow: BriefFollow | null }
  | { kind: 'clip'; composition_id: string; layer_id: string }
export type BriefPlaceKind = BriefPlace['kind']

/** A place as the user picks it; the follow anchor is the app's to take. */
export type BriefPlaceInput =
  | { kind: 'frame'; composition_id: string; t_us: number }
  | { kind: 'point'; composition_id: string; t_us: number; x: number; y: number }
  | { kind: 'range'; composition_id: string; t_us: number; end_t_us: number }
  | { kind: 'clip'; composition_id: string; layer_id: string }

/** Who wrote an agent reply. `client` is what the connection declared: it
 *  labels the text and proves nothing. */
export interface BriefReplyBy {
  session_id: string | null
  connection_id: string
  client: string
}

/** The agent's answer. `stale`: the user rewrote the brief's text or place
 *  after it was written. */
export interface BriefReply {
  text: string
  by: BriefReplyBy
  at: string
  stale: boolean
}

export interface Brief {
  id: string
  /** The user's text: the only instruction a brief carries. */
  text: string
  place: BriefPlace
  status: BriefStatus
  /** Increases when the user edits text or place, the edits an answer can
   *  go stale against; the agent's write must name the revision it read. */
  revision: number
  reply: BriefReply | null
  /** The agent question (tack id) this brief answers. Tacks end with the
   *  project opening, so after a reopen this names nothing: a record of
   *  origin, never a link to follow. */
  reply_to: string | null
  /** The brief whose work this one asks the agent to put back. */
  reverts: string | null
  created_at: string
  updated_at: string
}

/** A brief as read: the stored record plus where its place resolves in the
 *  current project. Consumers draw from these top-level fields, never from
 *  `place`, which is where the brief was written.
 *  - `placed: false` is a lost place. The times are then the stored ones, a
 *    hint the UI must not draw as real, or null for a clip brief whose layer
 *    is gone.
 *  - `composition_id` is null only when neither the followed or named layer
 *    nor the stored composition exists.
 *  - `end_t_us` is null for a frame or point.
 *  A place inside a Group is on that Group's timeline; its instances on outer
 *  timelines are the renderer's to project, as for tacks. */
export interface BriefView extends Brief {
  placed: boolean
  composition_id: string | null
  t_us: number | null
  end_t_us: number | null
}

export type BriefWriter = 'user' | 'agent'

/** Whether `writer` may set a brief's status from `from` to `to`; the table
 *  is ADR 0165 § Who writes what. Checked before the revision, so an agent
 *  writing to a closed brief learns it is closed. */
export function briefStatusAllowed(writer: BriefWriter, from: BriefStatus, to: BriefStatus): boolean {
  if (writer === 'user') return to === 'open' || to === 'closed'
  if (from === 'closed' || to === 'closed') return false
  if (from === to) return true
  if (to === 'open') return false
  return (from === 'open' && (to === 'taken' || to === 'done')) || (from === 'taken' && to === 'done') || (from === 'done' && to === 'taken')
}

/** Renderer channels for the user's writes and the read (ADR 0165 § Who
 *  writes what). Served in main beside the project, never as a command:
 *  nothing is recorded and the history lock does not apply. */
export const BRIEFS_LIST_CHANNEL = 'briefs_list'
export const BRIEF_CREATE_CHANNEL = 'brief_create'
export const BRIEF_EDIT_CHANNEL = 'brief_edit'
export const BRIEF_SET_STATUS_CHANNEL = 'brief_set_status'
export const BRIEF_DELETE_CHANNEL = 'brief_delete'
export const BRIEF_CHANNELS = [BRIEFS_LIST_CHANNEL, BRIEF_CREATE_CHANNEL, BRIEF_EDIT_CHANNEL, BRIEF_SET_STATUS_CHANNEL, BRIEF_DELETE_CHANNEL] as const

/** Sent when a brief was written or the set replaced by a project opening.
 *  Places also move with project edits, which send no such event: a reader
 *  re-reads on every project publication too. */
export const BRIEFS_CHANGED_EVENT = 'briefs:changed'

/** The MCP resource the agent reads briefs from; a subscription to it is told
 *  of every brief write and of every project open, new project or close. */
export const BRIEFS_URI = 'project://briefs'

/** A refusal as it crosses IPC: the JSON is the rejection's message, as a
 *  command refusal's is (shared/commandErrors.ts). */
export const BRIEF_ERRORS = ['BriefLimit', 'BriefNotFound', 'InvalidArgument', 'ProjectSwitching', 'BriefClosed', 'BriefChanged', 'BriefStatusNotAllowed', 'TackNotFound'] as const
export interface BriefRefusal {
  error: (typeof BRIEF_ERRORS)[number]
  message: string
}
