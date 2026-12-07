// Listens for `lmcut://` links main hands over, tells main it listens, and
// shows the notice of a link that led nowhere. Mounted by the root on both
// the start screen and the editor: a link can name a project that is not open.
// The card is the compute notice's (`ComputeJobNotice.tsx`): non-modal, never
// taking focus, gone by itself.

import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { CircleAlert, X } from "lucide-react";
import { invokeRaw } from "@/bridge/ipc";
import { listen, type UnlistenFn } from "@/bridge/events";
import { AppIcon } from "@/components/AppIcon";
import {
  POINTER_LINK_NAVIGATE_EVENT,
  POINTER_LINK_NOTICE_EVENT,
  POINTER_LINKS_READY_CHANNEL,
  POINTER_LINK_NOTICE_CODES,
  type PointerLinkNavigatePayload,
  type PointerLinkNoticePayload,
} from "../../shared/pointer-links";
import {
  cancelPointerPlace,
  dismissPointerLinkNotice,
  receivePointerPlace,
  showPointerLinkNotice,
  usePointerLinkNotice,
} from "./pointerLinkStore";
import "../compute/compute.css";

/** Long enough to read two sentences. */
export const POINTER_NOTICE_VISIBLE_MS = 8_000;

const NOTICE_CODES: ReadonlySet<string> = new Set(POINTER_LINK_NOTICE_CODES);

export function PointerLinkHost() {
  const { t } = useTranslation();
  const notice = usePointerLinkNotice((s) => s.notice);
  const seq = notice?.seq ?? null;

  useEffect(() => {
    let cancelled = false;
    let stops: UnlistenFn[] = [];
    void Promise.all([
      listen<PointerLinkNavigatePayload>(POINTER_LINK_NAVIGATE_EVENT, (e) => receivePointerPlace(e.payload?.pointer)),
      listen<PointerLinkNoticePayload>(POINTER_LINK_NOTICE_EVENT, (e) => {
        const code = e.payload?.code;
        if (typeof code === "string" && NOTICE_CODES.has(code)) showPointerLinkNotice(code as PointerLinkNoticePayload["code"]);
      }),
    ]).then((unlisten) => {
      if (cancelled) return unlisten.forEach((u) => u());
      stops = unlisten;
      void invokeRaw(POINTER_LINKS_READY_CHANNEL).catch((e) => console.warn("[pointer-link] ready not sent:", e));
    });
    return () => {
      cancelled = true;
      stops.forEach((u) => u());
      cancelPointerPlace();
    };
  }, []);

  useEffect(() => {
    if (seq === null) return;
    const timer = setTimeout(() => dismissPointerLinkNotice(seq), POINTER_NOTICE_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [seq]);

  if (notice === null) return null;
  return (
    <aside className="compute-notice outcome-error" data-testid="pointer-link-notice" key={notice.seq}>
      <AppIcon icon={CircleAlert} size="body" className="compute-notice-icon" aria-hidden />
      <div role="status" className="compute-notice-copy">
        <strong>{t("pointer_link.title")}</strong>
        <p>{t(`pointer_link.${notice.code}`)}</p>
      </div>
      <button
        type="button"
        className="compute-notice-dismiss"
        aria-label={t("pointer_link.dismiss")}
        title={t("pointer_link.dismiss")}
        onClick={() => dismissPointerLinkNotice(notice.seq)}
      >
        <AppIcon icon={X} size="label" aria-hidden />
      </button>
    </aside>
  );
}
