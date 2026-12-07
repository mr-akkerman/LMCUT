// The renderer half of an `lmcut://` link opened from the operating system
// (`main/pointerLinks.ts` decides whether a link leads anywhere): the place
// main hands over waits here until its project is the one on screen, and a
// link that led nowhere leaves one notice in the slot below.

import { create } from "zustand";
import { parsePointer, type Pointer } from "../../shared/pointer";
import type { PointerLinkNoticeCode } from "../../shared/pointer-links";
import { briefsList } from "../ipc";
import { useProjectStore } from "../state/projectStore";
import { useShell } from "../shell/shellStore";
import { showPointerPlace, type ShowPlaceDeps } from "./showPointerPlace";

/** How long a place waits for its project to reach the screen: an open the
 *  user agreed to runs a full project load first. Past it the place is
 *  dropped and the user told. */
export const POINTER_PLACE_WAIT_MS = 30_000;

interface PointerLinkNoticeState {
  /** The latest notice; a newer one replaces it. `seq` keys the card so a
   *  repeat of the same code shows afresh. */
  notice: { code: PointerLinkNoticeCode; seq: number } | null;
}

export const usePointerLinkNotice = create<PointerLinkNoticeState>(() => ({ notice: null }));

let seq = 0;

export function showPointerLinkNotice(code: PointerLinkNoticeCode): void {
  usePointerLinkNotice.setState({ notice: { code, seq: ++seq } });
}

export function dismissPointerLinkNotice(at?: number): void {
  const held = usePointerLinkNotice.getState().notice;
  if (held === null || (at !== undefined && held.seq !== at)) return;
  usePointerLinkNotice.setState({ notice: null });
}

/** Whether `p`'s project is on screen with the shell ready to switch modes:
 *  a mode set before shell.json is read would be overwritten by it. */
function placeCanShow(p: Pointer): boolean {
  return useProjectStore.getState().summary?.project_id === p.project_id && useShell.getState().loaded;
}

/** The wait in progress, cancelled when a newer place arrives. */
let waiting: (() => void) | null = null;

const defaultDeps: ShowPlaceDeps = { briefs: () => briefsList() };

/** Take a place main handed over. Main already parsed it; it crossed a
 *  process boundary, so it is parsed again and dropped unless exact. The
 *  latest place wins over one still waiting. */
export function receivePointerPlace(raw: unknown, deps: ShowPlaceDeps = defaultDeps): void {
  const parsed = parsePointer(raw);
  if (!parsed.ok) {
    console.warn(`[pointer-link] place ignored: malformed (${parsed.reason})`);
    return;
  }
  const p = parsed.pointer;
  waiting?.();
  waiting = null;

  const show = (): void => {
    void showPointerPlace(p, deps).then(
      (shown) => { if (!shown) showPointerLinkNotice("place_not_found"); },
      (e) => console.warn("[pointer-link] place not shown:", e),
    );
  };
  if (placeCanShow(p)) return show();

  let done = false;
  const stop = (): void => {
    done = true;
    stopProject();
    stopShell();
    clearTimeout(timer);
    if (waiting === stop) waiting = null;
  };
  const check = (): void => {
    if (done || !placeCanShow(p)) return;
    stop();
    show();
  };
  const stopProject = useProjectStore.subscribe(check);
  const stopShell = useShell.subscribe(check);
  const timer = setTimeout(() => {
    if (done) return;
    stop();
    console.warn("[pointer-link] place dropped: its project did not reach the screen");
    showPointerLinkNotice("place_timeout");
  }, POINTER_PLACE_WAIT_MS);
  waiting = stop;
}

/** Drop a place still waiting; for the host's unmount. */
export function cancelPointerPlace(): void {
  waiting?.();
  waiting = null;
}
