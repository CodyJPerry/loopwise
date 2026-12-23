import {
  BRAND_DOT,
  BRAND_DOT_CENTER,
  BRAND_LINE,
  BRAND_LOOP_PATH,
  BRAND_TILE,
} from "@/lib/brand";
import { cn } from "@/lib/utils";

/**
 * The Loopwise mark (the same drawing as the favicon). Decorative: the wordmark beside it
 * carries the name, so it is hidden from assistive technology.
 */
export function LogoMark({ className }: { className?: string }) {
  const { cx, cy, r } = BRAND_DOT_CENTER;
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
      className={cn("size-7 shrink-0", className)}
    >
      <rect width="32" height="32" rx="8" fill={BRAND_TILE} />
      <path
        d={BRAND_LOOP_PATH}
        fill="none"
        stroke={BRAND_LINE}
        strokeWidth={2.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={cx} cy={cy} r={r} fill={BRAND_DOT} />
    </svg>
  );
}
