// What Screening's Versions tab lists (ADR 0169): the project's checkpoints,
// the same list Editing's History tab shows. Pure; `VersionsColumn.tsx` draws.
import type { HistoryCheckpointSummary } from "../ipc";

/** Who made a checkpoint: the user, or an agent client (a session's
 *  `Pre-agent:` checkpoint, or the agent's `create_checkpoint`). */
export type VersionAuthor = { kind: "user" } | { kind: "agent"; client: string };

export function versionAuthor(checkpoint: Pick<HistoryCheckpointSummary, "actor">): VersionAuthor {
  return checkpoint.actor.kind === "Agent" ? { kind: "agent", client: checkpoint.actor.client } : { kind: "user" };
}

/** The checkpoints newest first. Main lists them oldest first by `created_at`;
 *  two made within one timestamp keep main's order, reversed, so the later one
 *  is still on top. */
export function versionsNewestFirst(checkpoints: readonly HistoryCheckpointSummary[]): HistoryCheckpointSummary[] {
  return checkpoints
    .map((checkpoint, i) => ({ checkpoint, i }))
    .sort((a, b) =>
      a.checkpoint.created_at < b.checkpoint.created_at ? 1
        : a.checkpoint.created_at > b.checkpoint.created_at ? -1
          : b.i - a.i)
    .map(({ checkpoint }) => checkpoint);
}

/** A key that changes whenever the set of checkpoints or the history lock
 *  does, as the agent activity snapshot reports them. Creating or deleting a
 *  checkpoint, and an agent session taking or releasing the lock, change no
 *  project state, so no `project:changed` reaches the history view; the
 *  activity snapshot carries both and is the cue to read it again. (A restore
 *  records an entry and broadcasts, so the history view follows it already.) */
export function versionsCue(
  checkpoints: readonly { id: string }[] | undefined,
  lockReason: string | null | undefined,
): string {
  return JSON.stringify([checkpoints?.map((c) => c.id) ?? null, lockReason ?? null]);
}
