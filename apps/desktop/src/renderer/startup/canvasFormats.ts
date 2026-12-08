/// Canvas formats for the New project dialog and the start screen's format row.
///
/// A format is an aspect (where the film will be watched); a resolution is the
/// length of its short side. Their product is the canvas size the project is
/// created with, so a vertical 4K canvas is two choices rather than two typed
/// numbers. Sizes outside this grid are still reachable through Custom.

export type CanvasFormatId = "landscape" | "vertical" | "square" | "portrait";

export interface CanvasFormat {
  id: CanvasFormatId;
  /// Width : height, in lowest terms.
  ratio: readonly [number, number];
}

export const CANVAS_FORMATS: ReadonlyArray<CanvasFormat> = [
  { id: "landscape", ratio: [16, 9] },
  { id: "vertical", ratio: [9, 16] },
  { id: "square", ratio: [1, 1] },
  { id: "portrait", ratio: [4, 5] },
];

/// Short-side lengths, smallest first. 1080 is the default (see DEFAULT_CANVAS).
export const SHORT_SIDES = [720, 1080, 1440, 2160] as const;
export type ShortSide = (typeof SHORT_SIDES)[number];

/// The label a resolution step reads as. 2160 reads "4K", the others by height.
export function shortSideLabel(side: ShortSide): string {
  return side === 2160 ? "4K" : `${side}p`;
}

function even(n: number): number {
  const r = Math.round(n);
  return r % 2 === 0 ? r : r + 1;
}

/// The canvas a format takes at a resolution. Both sides land even, because an
/// odd side would be shaved by the encoder at export.
export function canvasSize(
  format: CanvasFormatId,
  side: ShortSide,
): { width: number; height: number } {
  const [w, h] = CANVAS_FORMATS.find((f) => f.id === format)!.ratio;
  if (w >= h) return { width: even((side * w) / h), height: side };
  return { width: side, height: even((side * h) / w) };
}

/// The format and resolution a size belongs to, or null when it is off the grid
/// (then the dialog shows it as Custom).
export function matchCanvas(size: {
  width: number;
  height: number;
}): { format: CanvasFormatId; side: ShortSide } | null {
  for (const f of CANVAS_FORMATS) {
    for (const side of SHORT_SIDES) {
      const s = canvasSize(f.id, side);
      if (s.width === size.width && s.height === size.height) {
        return { format: f.id, side };
      }
    }
  }
  return null;
}
