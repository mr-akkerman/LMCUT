import { useLayoutEffect, useMemo, useRef } from "react";
import { useAgentPresence, useAgentPresenceStore } from "../agent/presence";
import { presenceMarkOn } from "../agent/presenceTimeline";
import { useUiScale } from "../settings/layoutTheme";
import { useProjectStore } from "../state/projectStore";
import { timelineScrollLeftPx, useTimelineScrollStore } from "../state/timelineScrollStore";
import { headerColumnPx } from "./geometry";

/// The agent's presence on the editor timeline (ADR 0167): its playhead and
/// focus span, an outline on the clips it is changing, a label on its track.
/// Paint only — every piece is `pointer-events: none` and sits in a box that
/// already exists or in its own overlay, so presence moves nothing, sizes
/// nothing and takes no press. Each piece reads the presence store through its
/// own narrow selector, so a presence change re-renders the overlay and the
/// clips whose outline flips, never the timeline around them.

/// The agent playhead over one timeline, beside the user's (`TimelinePlayhead`)
/// and under it. `working` draws it full, `viewing` dimmed, `idle` not at all.
/// A place inside a Group lands at that Group's first instance here, with the
/// count of the others (`presenceMarkOn`).
export function AgentPresencePlayhead({
  compositionId, pxPerSec, visible,
}: {
  compositionId: string | null;
  pxPerSec: number;
  visible: boolean;
}) {
  useUiScale(); // header column offset
  // The feed runs while a timeline shows; one kept mounted behind another
  // Panel (`visible` false) does not hold it, like the review consumer.
  const presence = useAgentPresence(visible);
  const summary = useProjectStore((s) => s.summary);
  const shownId = compositionId ?? summary?.root_id ?? null;
  const place = presence?.place ?? null;
  const mark = useMemo(() => presenceMarkOn(summary, shownId, place), [summary, shownId, place]);
  const axisRef = useRef<HTMLDivElement>(null);
  const drawn = visible && presence !== null && presence.state !== "idle" && mark !== null;
  useLayoutEffect(() => {
    if (!drawn) return;
    const sync = () => {
      if (axisRef.current) axisRef.current.style.transform = `translateX(${-timelineScrollLeftPx(compositionId)}px)`;
    };
    sync();
    return useTimelineScrollStore.subscribe(sync);
  }, [compositionId, drawn]);
  if (!drawn) return null;
  const left = (mark.t_us / 1_000_000) * pxPerSec;
  const spanPx = mark.t_end_us === undefined ? 0 : ((mark.t_end_us - mark.t_us) / 1_000_000) * pxPerSec;
  const name = mark.others > 0 ? `${presence.client} +${mark.others}` : presence.client;
  return (
    <div
      data-testid="agent-presence-overlay"
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 right-0 z-[19] overflow-hidden"
      style={{ left: headerColumnPx() }}
    >
      <div ref={axisRef} className="absolute inset-0"
        style={{ transform: `translateX(${-timelineScrollLeftPx(compositionId)}px)` }}>
        <div
          data-testid="agent-playhead"
          data-state={presence.state}
          data-t-us={mark.t_us}
          className="agent-playhead absolute inset-y-0"
          style={{ left }}
        >
          {spanPx > 0 && (
            <div data-testid="agent-playhead-span" className="agent-playhead-span absolute inset-y-0 left-0" style={{ width: spanPx }} />
          )}
          <div className="agent-playhead-line absolute inset-y-0 left-0" />
          <span data-testid="agent-playhead-label" className="agent-playhead-label absolute top-0">
            {name}
          </span>
        </div>
      </div>
    </div>
  );
}

/// "The agent is editing this clip": an outline inside the clip's own box,
/// only while the agent is working on it. One boolean per clip, so a presence
/// change re-renders only the clips it outlines or stops outlining.
export function AgentClipOutline({ layerId }: { layerId: string }) {
  const editing = useAgentPresenceStore(
    (s) => s.presence?.state === "working" && s.presence.place?.layer_ids?.includes(layerId) === true,
  );
  if (!editing) return null;
  return (
    <span
      data-testid="agent-clip-outline"
      aria-hidden="true"
      className="agent-clip-outline pointer-events-none absolute inset-0 z-[3] rounded-[inherit]"
    />
  );
}

/// The agent's name on the header of the track its place names, while it is
/// working or viewing there.
export function AgentTrackLabel({ trackId }: { trackId: string }) {
  // Both gated on this track, so a change elsewhere re-renders no other header.
  const here = (s: ReturnType<typeof useAgentPresenceStore.getState>) => {
    const p = s.presence;
    return p !== null && p.state !== "idle" && p.place?.track_id === trackId ? p : null;
  };
  const client = useAgentPresenceStore((s) => here(s)?.client ?? null);
  const state = useAgentPresenceStore((s) => here(s)?.state ?? null);
  if (client === null || state === null) return null;
  return (
    <span
      data-testid="agent-track-label"
      data-state={state}
      aria-hidden="true"
      className="agent-track-label pointer-events-none absolute bottom-0 left-0 z-[1] max-w-full truncate"
    >
      {client}
    </span>
  );
}
