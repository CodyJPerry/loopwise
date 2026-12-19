import type { Metadata } from "next";
import Link from "next/link";
import { Fraunces, IBM_Plex_Mono, Newsreader } from "next/font/google";
import { getConfig } from "@/config";
import { cn } from "@/lib/utils";
import "./globals.css";

const display = Fraunces({
  subsets: ["latin"],
  variable: "--font-display",
  axes: ["SOFT", "opsz"],
});
const body = Newsreader({ subsets: ["latin"], variable: "--font-sans", axes: ["opsz"] });
const mono = IBM_Plex_Mono({ subsets: ["latin"], variable: "--font-mono", weight: ["400", "500"] });

export function generateMetadata(): Metadata {
  return { title: { default: getConfig().appName, template: `%s · ${getConfig().appName}` } };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const { appName } = getConfig();
  return (
    <html lang="en" className={cn(display.variable, body.variable, mono.variable)}>
      <body className="flex flex-col">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:rounded focus:bg-card focus:px-3 focus:py-1.5"
        >
          Skip to content
        </a>
        <header className="notebook pt-10 pb-12">
          <Link href="/" className="group inline-flex items-baseline gap-3">
            <span className="font-display text-2xl tracking-[-0.02em] italic [font-variation-settings:'SOFT'_100]">
              {appName}
            </span>
            <span className="hidden text-sm text-muted-foreground sm:inline">
              learn it once, keep it
            </span>
          </Link>
        </header>
        <main id="main" className="notebook flex-1 pb-32">
          {children}
        </main>
      </body>
    </html>
  );
}
