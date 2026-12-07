import { useId } from "react";

/**
 * Geometry of the LMCut mark in its 440×440 frame: the letters, the cut that
 * runs through them, and how far each half slides along it. The same numbers
 * are serialized in public/icons/icon.svg, which packaging rasterizes;
 * BrandMark.test.tsx fails when the two drift apart.
 */
export const BRAND_MARK = {
  letters: [
    "M92 110H136V286H196V330H92Z",
    "M220 330V110H264L284 214L304 110H348V330H310V190L296 262H272L258 190V330Z",
  ],
  aboveCut: "M-100 -100H540V77.8L-100 362.2Z",
  belowCut: "M-100 362.2L540 77.8V540H-100Z",
  upperShift: "translate(9.5 -13)",
  lowerShift: "translate(-9.5 13)",
  blade: "M34 302.7L402.8 130L409.2 144.6Z",
  /** Centre line of the blade, the path a highlight travels along. */
  bladeAxis: "M34 302.7L406 137.3",
} as const;

/**
 * The mark without its tile, for surfaces that already are the dark ground.
 * Parts carry class names so a host stylesheet can animate the cut; left
 * alone it renders the finished mark.
 */
export function BrandMark({ className }: { className?: string }) {
  const id = useId();
  const above = `${id}-above`;
  const below = `${id}-below`;
  const letters = BRAND_MARK.letters.map((d) => <path key={d} d={d} />);

  return (
    <svg
      className={className}
      viewBox="0 0 440 440"
      fill="none"
      focusable="false"
      aria-hidden="true"
    >
      <defs>
        <clipPath id={above}>
          <path d={BRAND_MARK.aboveCut} />
        </clipPath>
        <clipPath id={below}>
          <path d={BRAND_MARK.belowCut} />
        </clipPath>
      </defs>
      <g className="brand-mark-upper" transform={BRAND_MARK.upperShift}>
        <g className="brand-mark-letters" clipPath={`url(#${above})`}>
          {letters}
        </g>
      </g>
      <g className="brand-mark-lower" transform={BRAND_MARK.lowerShift}>
        <g className="brand-mark-letters" clipPath={`url(#${below})`}>
          {letters}
        </g>
      </g>
      <path className="brand-mark-blade" d={BRAND_MARK.blade} />
      <path
        className="brand-mark-glint"
        d={BRAND_MARK.bladeAxis}
        pathLength="100"
      />
    </svg>
  );
}
