// The main -> renderer events of an `lmcut://` link opened from the operating
// system (`main/pointerLinks.ts`, `renderer/pointerLinks/`), and the invoke
// channel the renderer answers with once it listens.

/** A place to show: `pointer` is the link exactly as `shared/pointer.ts`
 *  writes it. The renderer parses it again and shows it once the pointer's
 *  project is the one on screen. */
export const POINTER_LINK_NAVIGATE_EVENT = 'pointerLink:navigate'
export interface PointerLinkNavigatePayload { pointer: string }

/** A link that led nowhere. */
export const POINTER_LINK_NOTICE_EVENT = 'pointerLink:notice'
/** `project_not_found`: the link's project is neither open nor in Recents.
 *  `project_busy`: switching projects would cut a running export short.
 *  `open_failed`: the user agreed to open it and the open failed.
 *  `link_cooldown`: the user just declined a link; this one was dropped.
 *  `place_not_found`: the project is open and the place is gone from it.
 *  `place_timeout`: the project did not reach the screen in time. */
export const POINTER_LINK_NOTICE_CODES = [
  'project_not_found', 'project_busy', 'open_failed', 'link_cooldown', 'place_not_found', 'place_timeout',
] as const
export type PointerLinkNoticeCode = (typeof POINTER_LINK_NOTICE_CODES)[number]
export interface PointerLinkNoticePayload { code: PointerLinkNoticeCode }

/** Invoked by the main window's renderer once it listens to both events. */
export const POINTER_LINKS_READY_CHANNEL = 'pointer_links_ready'
