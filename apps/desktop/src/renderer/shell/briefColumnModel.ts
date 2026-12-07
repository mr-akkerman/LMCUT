// What Screening's brief column lists and offers (ADR 0165, ADR 0169): the
// agent's open questions and the user's briefs, each card's status word,
// place line and the status actions the user has. Pure; `BriefColumn.tsx`
// draws.
import { formatTimecode } from "../frames";
import type { CompositionSummary } from "../ipc";
import { briefNumber } from "../preview/briefFrameMarks";
import type { AgentWorkSession, TackView } from "../../shared/agent-activity";
import type { BriefStatus, BriefView } from "../../shared/brief";
import type { BriefReviewScopeKind, BriefRevertRefusal } from "../../shared/review";

/** Marks a card's root element with its brief id, for scrolling to it: the
 *  column on a selection, the lane strip on a mark's keyboard focus. */
export const BRIEF_CARD_ATTR = "data-brief-card";

/** A brief answering a question, by id and number. */
export interface BriefRef {
  id: string;
  n: number;
}

export type ColumnEntry =
  | { kind: "question"; tack: TackView; answers: BriefRef[] }
  | {
      kind: "brief";
      brief: BriefView;
      n: number;
      /** The brief this one asks the agent to put back: by number, `"gone"`
       *  once the list no longer holds it, null when it asks for no revert. */
      reverts: BriefRef | "gone" | null;
      /** The briefs asking the agent to put this one's work back, oldest first. */
      revertedBy: BriefRef[];
    };

/** The column's cards, top to bottom: the agent's open questions first, since
 *  each waits on the user and the agent may be blocked on it, oldest first;
 *  then every brief in creation order, so the cards read 1, 2, 3 as the pins
 *  and lane marks number them and a card never moves when its status does.
 *  A question lists the briefs that answer it, in the order main gives
 *  (oldest first); an id the list no longer holds is skipped. */
export function columnEntries(briefs: readonly BriefView[], tacks: readonly TackView[]): ColumnEntry[] {
  const numbers = new Map(briefs.map((b, i) => [b.id, briefNumber(i)]));
  const questions: ColumnEntry[] = tacks
    .filter((t) => t.kind === "question" && t.status === "open")
    .map((tack) => ({
      kind: "question",
      tack,
      answers: (tack.answered_by ?? []).flatMap((id) => {
        const n = numbers.get(id);
        return n === undefined ? [] : [{ id, n }];
      }),
    }));
  const revertedBy = new Map<string, BriefRef[]>();
  briefs.forEach((b, i) => {
    if (b.reverts === null) return;
    const list = revertedBy.get(b.reverts);
    const ref = { id: b.id, n: briefNumber(i) };
    if (list === undefined) revertedBy.set(b.reverts, [ref]);
    else list.push(ref);
  });
  const ref = (id: string | null): BriefRef | "gone" | null => {
    if (id === null) return null;
    const n = numbers.get(id);
    return n === undefined ? "gone" : { id, n };
  };
  return [
    ...questions,
    ...briefs.map((brief, i): ColumnEntry => ({
      kind: "brief",
      brief,
      n: briefNumber(i),
      reverts: ref(brief.reverts),
      revertedBy: revertedBy.get(brief.id) ?? [],
    })),
  ];
}

/** Whether two lists name the same briefs by the same numbers: a card's
 *  links are rebuilt on every column update and redraw only when this fails. */
export function sameRefs(a: readonly BriefRef[], b: readonly BriefRef[]): boolean {
  return a.length === b.length && a.every((r, i) => r.id === b[i]!.id && r.n === b[i]!.n);
}

/** Whether the agent's active work session serves brief `briefId`: it is
 *  still adding to that brief's work, whatever the brief's status says. */
export function sessionServes(
  session: Pick<AgentWorkSession, "brief_id" | "ended_at"> | null | undefined,
  briefId: string,
): boolean {
  return session != null && session.ended_at === null && session.brief_id === briefId;
}

/** Whether a card offers "Ask the agent to revert" (ADR 0166 § Three ways,
 *  path 3): once the brief is out of the agent's hands, so no session is
 *  still adding to the work. A done brief is the agent's finished work. A
 *  closed one may hold work too: closing settles nothing about it
 *  (`statusKey`), and neither its status nor the optional reply tells
 *  whether the agent changed anything, so it offers the request; one with
 *  nothing to put back costs the agent a look. Closing does not stop a
 *  session that serves the brief (`served`, `sessionServes`): until it ends,
 *  a request would be put to an agent still at work on what it asks to put
 *  back, so a closed brief offers none. An open brief waits for the agent
 *  (Reopen is how a done one goes back to it) and a taken one is being
 *  worked on. */
export function revertOffered(brief: Pick<BriefView, "status">, served = false): boolean {
  return brief.status === "done" || (brief.status === "closed" && !served);
}

/** Whether a card offers settling its brief's work (ADR 0166 § Three ways,
 *  paths 1 and 2), given changes of its own await review (`cardReviewButtons`):
 *  once the agent says it is done, while it is at work, so changes landing
 *  mid-task can be looked at as they come, and after the user closed it,
 *  since closing settles nothing about the agent's edits (`statusKey`). An
 *  open brief has no session at work on it. */
export function reviewOffered(brief: Pick<BriefView, "status">): boolean {
  return brief.status === "done" || brief.status === "taken" || brief.status === "closed";
}

/** The card's review buttons for a brief's scope, or null for none.
 *  `own`: Approve and Revert are Approve all and Revert all (path 1). `mixed`:
 *  the approve button is Approve all and says so — never a per-brief approve
 *  (ADR 0166 § The boundary) — and Revert goes through history (path 2). */
export function reviewButtons(scope: BriefReviewScopeKind): { approveKey: string; revert: "all" | "history" } | null {
  if (scope === "own") return { approveKey: "shell.briefs.approve", revert: "all" };
  if (scope === "mixed") return { approveKey: "shell.briefs.approve_all", revert: "history" };
  return null;
}

/** The review buttons a card shows: those of its scope, on a brief whose
 *  status offers them. */
export function cardReviewButtons(
  brief: Pick<BriefView, "status">,
  scope: BriefReviewScopeKind,
): { approveKey: string; revert: "all" | "history" } | null {
  return reviewOffered(brief) ? reviewButtons(scope) : null;
}

/** The card's text for a refused revert through history. */
export function revertRefusalKey(reason: BriefRevertRefusal): string {
  return `shell.briefs.revert_refused.${reason}`;
}

/** Whether a refused revert offers asking the agent instead (path 3): when
 *  history cannot reach the brief's work — later work by another session, or
 *  the restore point gone — and the brief is out of the agent's hands
 *  (`revertOffered`). A lock, a moved view or a redo tail pass, so asking is no
 *  answer to them; approved work is no longer the brief's to put back. */
export function revertAskOffered(reason: BriefRevertRefusal, brief: Pick<BriefView, "status">, served = false): boolean {
  return (reason === "BriefNotLatest" || reason === "BriefHistoryGone") && revertOffered(brief, served);
}

/** The status word's key under `shell.briefs.status`; `question` is an agent
 *  question's card. A closed brief reads as closed, never accepted: closing
 *  settles nothing about the agent's work, which Approve and Revert do
 *  (ADR 0166; CONTEXT.md § Brief status). */
export function statusKey(status: BriefStatus | "question"): string {
  return `shell.briefs.status.${status}`;
}

/** The status changes a card offers the user (ADR 0165 § Status
 *  transitions: the user may only reopen or close). Close is offered on any
 *  brief not closed. Reopen is offered on a closed brief, and on a done one
 *  to send it back to the agent; on an open brief it changes nothing, and on
 *  a taken one the agent is at work on it. */
export function userStatusActions(status: BriefStatus): { close: boolean; reopen: boolean } {
  return { close: status !== "closed", reopen: status === "closed" || status === "done" };
}

type Grid = Pick<CompositionSummary, "fps_num" | "fps_den">;

/** The card's place line: its kind and where it stands now, as an i18n key
 *  and values. A lost place, or one whose composition is gone, says so
 *  instead of showing the stored times (ADR 0165 § Resolution on read). */
export function placeLine(
  brief: Pick<BriefView, "place" | "placed" | "t_us" | "end_t_us">,
  comp: Grid | undefined,
): { key: string; values: Record<string, string> } {
  if (!brief.placed || comp === undefined || brief.t_us === null) return { key: "shell.briefs.place_lost", values: {} };
  const tc = (us: number) => formatTimecode(us, comp.fps_num, comp.fps_den);
  const kind = brief.place.kind;
  if ((kind === "range" || kind === "clip") && brief.end_t_us !== null) {
    return { key: `shell.briefs.place_${kind}`, values: { start: tc(brief.t_us), end: tc(brief.end_t_us) } };
  }
  return { key: kind === "point" ? "shell.briefs.place_point" : "shell.briefs.place_frame", values: { at: tc(brief.t_us) } };
}

/** The question's place line, by `placeLine`'s rule: a tack whose
 *  composition is gone has none. */
export function questionPlaceLine(
  tack: Pick<TackView, "t_us" | "end_t_us">,
  comp: Grid | undefined,
): { key: string; values: Record<string, string> } {
  if (comp === undefined || tack.t_us === null) return { key: "shell.briefs.place_lost", values: {} };
  const tc = (us: number) => formatTimecode(us, comp.fps_num, comp.fps_den);
  return tack.end_t_us !== null && tack.end_t_us > tack.t_us
    ? { key: "shell.briefs.place_range", values: { start: tc(tack.t_us), end: tc(tack.end_t_us) } }
    : { key: "shell.briefs.place_frame", values: { at: tc(tack.t_us) } };
}

/** The root time a card's selection seeks to, or null when its place is not
 *  on the root the player shows: lost, or on a Group's own timeline. */
export function seekTargetUs(
  at: { placed?: boolean; composition_id: string | null; t_us: number | null },
  rootId: string,
): number | null {
  if (at.placed === false || at.composition_id !== rootId || at.t_us === null) return null;
  return at.t_us;
}
