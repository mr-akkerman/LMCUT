---
status: accepted
---

# A brief's work is reviewed as its session, and undone as history

Date: 2026-12-07

## Context

The screening view shows each brief (ADR 0165) as a card with the agent's
answer and the changes it made, and the user settles it there: accept it or
take it back. ADR 0115 settles review as a whole — Approve all, Revert all —
and rejects per-change approval and per-entity revert: a baseline overlay of
"approved" entities is costly, and reverting one entity is a new edit with its
own validity problems (overlaps, transitions, links, ripple gaps). It leaves
dropping one change to "undo, or edit it back". ADR 0116 forbids inferring
why an entity changed.

A per-brief "Approve" or "Revert" that worked on any brief at any time would be
exactly the rejected per-change review, grouped by brief. This ADR gives the
card buttons only through the paths ADR 0115 already allows.

## Decision

### Attribution

- **A work session serves at most one brief**:
  `begin_agent_session { reason, brief?: brief_id }`. The server refuses an
  unknown or `closed` brief (`BriefNotFound`, `BriefClosed`); a repeat
  `begin` from the same connection that names a different brief is refused
  (`AgentSessionBriefMismatch`). One brief may be served by several sessions
  over time.
- **The session id is the server's, never an argument.** Every recorded
  history entry from an Agent actor carries the `session_id` of the active
  session its connection holds (`Actor` gains it for agents; absent for a
  connection without a session). Attribution is by commit, a recorded fact,
  never a guess at a cause (ADR 0116).
- **History keeps per-session attribution beside `agentTouched`**: the same
  attribution pass that fills `agentTouched` fills
  `Map<EntityKey, Set<session_id>>`, cleared with it on approve and reset.
  Recomputing it from entries would fail once the cap evicts them.
- **A brief's changes** are the unreviewed changes whose entities were touched
  by sessions serving it. An entity also touched by another session (another
  brief, or a session serving none) is listed under each, marked as shared.

### Three ways to settle a brief

1. **One brief, one review.** When every unreviewed change belongs only to
   sessions serving one brief, the card's Approve and Revert are Approve all and
   Revert all, unchanged. Like Revert all, the card's Revert also takes the
   user's own changes since the baseline; its confirmation says so. This is
   also the working rule the agent is told (server instructions and skill):
   take one brief, finish it, end the session, wait for review before the
   next.
2. **Revert the latest brief through history.** The brief's **restore point**
   is the entry just before its earliest entry recorded after the current
   baseline was pinned whose effect the current state still carries: an entry
   of the brief already undone and dropped, or already reverted by a restore,
   is skipped, so the revert does not also take the user's edits made after
   that undo. A brief with no such entry since the baseline is refused as
   `BriefBeforeBaseline`; a brief already reverted, as `HistoryNotAtTip`. "Revert" records a restore of that snapshot — one
   undo step, passing that entry's effect lineage as a checkpoint restore
   does, so the brief's operations read as reverted. Nothing is edited entity
   by entity, so no overlap, transition or link can break. Preferences written
   unrecorded (track and role flags, settings, the composition envelope, the
   media pool and derivatives) are patched into every snapshot and so are not
   reverted; files already written to disk stay. It is refused, with the
   reason shown in the card, when:
   - the revert would take an operation by another agent session or a
     session-less agent commit (`BriefNotLatest`). What the revert takes is
     decided by effects, not by the entries between the restore point and the
     cursor: it is the operations the current state carries and the restore
     point's does not. A checkpoint restore can bring back operations whose
     entries a later commit dropped off the stack, and an entry still in the
     span may carry nothing any more (undone and dropped, reverted, or left
     behind by a restore); only what is taken counts. A restore's own entry
     adds nothing of its own and counts for no one. The user's own operations
     taken are allowed and the confirmation lists them as discarded, also
     those whose entries are off the stack;
   - there is a redo tail after the cursor, or the cursor is already at or
     before the restore point (`HistoryNotAtTip`);
   - the restore point would precede the baseline — work the user already
     approved (`BriefBeforeBaseline`);
   - the restore point is no longer in the stack: evicted by the cap, left at
     index 0 with no predecessor, or lost to a reopen (`BriefHistoryGone`); so
     too when an operation the revert would take can no longer be attributed
     or named, rather than take it unlisted. Sessions and history end with the
     project opening, while briefs are stored in the project, so a brief that
     no session of this opening serves but whose record says an agent answered
     it (a reply, or the status `taken` or `done`), with no reply signed by a
     session of this opening, had its work in an earlier opening and is
     refused as `BriefHistoryGone`. `BriefBeforeBaseline` is kept for work
     this opening's baseline covers, and for a brief nobody answered;
   - the history lock is held (`HistoryLocked`), as for every revert path;
   - the review view moved since the user acted (`ViewMoved`): the same token
     Approve all and Revert all check, which moves on any commit or baseline
     change, extended with the brief-attribution state.

   Revert by brief is a UI path only; there is no MCP verb, so a lock-holding
   agent cannot use its exemption to revert a brief.
3. **Ask the agent to put it back.** For a brief that cannot be reverted
   through history, the card offers "Ask the agent to revert": the UI creates
   a new brief with the same place, its follow anchor included
   (`follow_from`, ADR 0165 § Place), `reverts: <brief_id>` and a fixed text.
   The agent puts the work back with ordinary edit tools, whose own checks refuse
   broken overlaps, transitions and links, and its result comes back to review
   like any work. MCP exposes the brief's changes as the history's own
   operation diffs of its sessions' entries (values before and after each
   entry), with entities shared with other sessions marked, so the agent
   restores what this brief changed and not what others did. Once the user
   has approved the brief's work its changes are no longer listed; reverting
   it is then an ordinary new brief written in the user's own words.

### Which cards offer the buttons

The card's Approve and Revert (paths 1 and 2) are offered on a brief that is
`taken` (changes landing mid-task can be looked at as they come), `done`,
or `closed`, while its sessions have unreviewed changes (scope own or
mixed). Closing is the user withdrawing the brief; it settles nothing about
the agent's edits already made, so they stay approvable and revertable from
the card. The server's scope read, check and revert do not look at the
brief's status. An `open` brief has no session at work on it and offers
none. A closed brief offers "Ask the agent to revert" (path 3) too, as a
done one does, and a refusal that offers it carries the card's only such
button. Closing does not end a session that serves the brief: while the
agent's active session still serves a closed brief, the card offers no
"Ask the agent to revert", neither in its action row nor in a refusal's
note, and offers it again once no session serves the brief.

### The boundary

- **Approve is never per brief while other unreviewed changes exist.** Approving
  one brief and keeping another under review is the per-entity "approved"
  overlay ADR 0115 rejected. When changes are mixed, the card's button reads
  "Approve all" and does Approve all.
- Nothing here re-pins the baseline per session (rejected in ADR 0115: a
  second run before the user looks would hide the first).

## Consequences

- The common case — the agent finishes one brief and the user looks — has
  per-brief Approve and Revert with no new review machinery.
- Reverting an older, unapproved brief goes through the agent and is reviewed
  like any other work.
- `Actor` and history entries gain `session_id`; the history panel can group
  by session with it.
- A single session longer than the history cap cannot be reverted through
  history; the card offers path 3.

Rejected: several briefs per session (every change would be shared and a
revert of one would take the other); per-brief approval with others pending
(ADR 0115's overlay); per-brief entity revert (ADR 0115's validity
problems); moving the cursor with `jump_to` for revert (it records nothing
and the next edit silently drops the redo tail; a recorded restore is one undo
step back); a checkpoint per brief restored on revert (would discard every
later brief's work); restoring to before the brief's first entry ever (it
would undo work the user already approved); agent drafts or branches merged
on accept (a separate, larger project if reverting older briefs turns out to
be common).
