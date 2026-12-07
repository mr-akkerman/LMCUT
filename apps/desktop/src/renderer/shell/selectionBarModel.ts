// How many of the selection bar's actions (`SelectionBar.tsx`) stand as
// buttons in the room the timeline header leaves them, the rest going into
// its "…" menu. Pure arithmetic over sizes the component reads in its
// ResizeObserver, so the rule is testable without a layout engine.

/** The room the bar may take in a header `inner` px wide, beside composition
 *  tabs that want `tabs` px (0 with none): what the tabs leave, but never
 *  less than half the header. Past that the tabs scroll, so a long row of
 *  tabs cannot push every action into the menu. */
export function selectionBarRoom(inner: number, tabs: number): number {
  return Math.max(0, tabs > 0 ? Math.max(inner - tabs, inner / 2) : inner);
}

/**
 * How many of `count` actions stand as buttons in `room` px, each `button`
 * px wide with `gap` px between neighbours. All of them when they fit;
 * otherwise as many as fit beside the "…" button that holds the others,
 * which is itself one button wide. Never negative, never more than `count`.
 */
export function inlineActionCount(count: number, room: number, button: number, gap: number): number {
  if (count <= 0) return 0;
  const width = (n: number) => n * button + Math.max(0, n - 1) * gap;
  if (width(count) <= room) return count;
  // n actions and the "…" button: n + 1 buttons.
  const n = Math.floor((room - button) / (button + gap));
  return Math.max(0, Math.min(count - 1, n));
}
