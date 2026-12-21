import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Page not found" };

/**
 * Any unknown URL. Without this file Next shows its built-in 404, whose inline styles paint a
 * white page in dark mode (they follow the OS setting, not the theme switch).
 */
export default function NotFound() {
  return (
    <div className="space-y-4">
      <h1 className="text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.035em]">
        This page is blank
      </h1>
      <p className="text-[1.0625rem] text-muted-foreground">
        Nothing lives at this address. It may have moved, or the link has a typo.
      </p>
      <Link href="/" className="font-semibold text-primary hover:underline">
        Back to Today
      </Link>
    </div>
  );
}
