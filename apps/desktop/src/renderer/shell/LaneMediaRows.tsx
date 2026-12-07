// The Film and Audio rows of Directing's lane strip: the film as the editor
// cut it, one card per clip at its place in film time. A card shows what the
// timeline's clip shows (frames for video, the waveform for audio, through
// `TimelineVisualPreview`), its name and a stripe in its track role's hue, so
// the strip reads as the same film Editing holds without being editable here.
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { CompositionSummary, LayerSummary, TrackRole } from "../ipc";
import { formatTimecode } from "../frames";
import { layerDisplayName } from "../lib/layerName";
import { useProjectStore } from "../state/projectStore";
import { TimelineVisualPreview } from "../timeline/TimelineVisualPreview";
import { audioLayers, filmLayers, laneFraction } from "./screeningLaneModel";

interface RowGeometry {
  /** The film's time on the strip, µs. */
  extentUs: number;
  /** The strip body's width, px. */
  widthPx: number;
  at: (us: number) => string;
  width: (a: number, b: number) => string;
}

/** A row's height in px and the UI scale its card insets are drawn at
 *  (`--layout-font-scale`, which `--ui-px` multiplies), for the previews'
 *  frame size. */
function useHeight(ref: { current: HTMLElement | null }): { height: number; scale: number } {
  const [size, setSize] = useState({ height: 0, scale: 1 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const scale = parseFloat(getComputedStyle(el).getPropertyValue("--layout-font-scale")) || 1;
      setSize({ height: el.clientHeight, scale });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** The picture: the main track's clips with the B roll over them. */
export function FilmRow({ root, ...geo }: { root: CompositionSummary } & RowGeometry) {
  const { t } = useTranslation();
  const layers = useMemo(() => filmLayers(root), [root]);
  const ref = useRef<HTMLDivElement | null>(null);
  const { height, scale } = useHeight(ref);
  return (
    <div ref={ref} className="screening-lane-row screening-lane-film" role="group" aria-label={t("shell.lanes.edit")}>
      {layers.length === 0 && (
        <span className="screening-lane-empty" data-testid="lane-no-clips">
          {t("shell.lanes.no_clips")}
        </span>
      )}
      {layers.map(({ layer, role }) => (
        <ClipCard key={layer.id} root={root} layer={layer} role={role} rowHeight={height} uiScale={scale} {...geo} />
      ))}
    </div>
  );
}

/** The sound: every audio track's clips, voice and music alike. */
export function AudioRow({ root, ...geo }: { root: CompositionSummary } & RowGeometry) {
  const { t } = useTranslation();
  const layers = useMemo(() => audioLayers(root), [root]);
  const ref = useRef<HTMLDivElement | null>(null);
  const { height, scale } = useHeight(ref);
  return (
    <div ref={ref} className="screening-lane-row screening-lane-audio" role="group" aria-label={t("shell.lanes.audio")}>
      {layers.map(({ layer, role }) => (
        <ClipCard key={layer.id} root={root} layer={layer} role={role} rowHeight={height} uiScale={scale} {...geo} />
      ))}
    </div>
  );
}

/** The cards' vertical inset in the row, px: the card's own gap above and below. */
const CARD_INSET_PX = 6;
/** The name strip under a video card's frames, in `--ui-px`. */
const NAME_STRIP_PX = 16;

function ClipCard({
  root, layer, role, rowHeight, uiScale, extentUs, widthPx, at, width,
}: { root: CompositionSummary; layer: LayerSummary; role: TrackRole | null; rowHeight: number; uiScale: number } & RowGeometry) {
  const { t } = useTranslation();
  const groupOrdinals = useProjectStore((s) => s.groupOrdinals);
  const tc = (us: number): string => formatTimecode(us, root.fps_num, root.fps_den);
  const name = layerDisplayName(layer, t, groupOrdinals);
  const label = t("shell.lanes.clip", { name, start: tc(layer.t_start_us), end: tc(layer.t_end_us) });
  const cardPx = (laneFraction(layer.t_end_us, extentUs) - laneFraction(layer.t_start_us, extentUs)) * widthPx;
  const audio = layer.params.kind === "Audio";
  // The frames take the card's height less its name strip; a waveform the
  // whole card, its name laid over it.
  const mediaPx = Math.max(0, rowHeight - uiScale * (2 * CARD_INSET_PX + (audio ? 0 : NAME_STRIP_PX)));
  const pxPerSec = extentUs > 0 ? widthPx / (extentUs / 1_000_000) : 0;
  return (
    <span
      role="img"
      data-testid="lane-clip"
      data-role={role ?? undefined}
      data-kind={layer.params.kind}
      className="screening-lane-clip"
      aria-label={label}
      title={label}
      style={{ left: at(layer.t_start_us), width: width(layer.t_start_us, layer.t_end_us) }}
    >
      <span className="screening-lane-clip-media" aria-hidden="true">
        {cardPx > 0 && mediaPx > 0 && pxPerSec > 0 && (
          <TimelineVisualPreview layer={layer} layerWidthPx={cardPx} layerHeightPx={mediaPx} pxPerSec={pxPerSec} />
        )}
      </span>
      <span className="screening-lane-clip-name" aria-hidden="true">
        {name}
      </span>
    </span>
  );
}
