import type { Metadata } from "next";
import { Suspense } from "react";
import { IBM_Plex_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { AppHeader } from "@/components/app-header";
import { getConfig } from "@/config";
import { THEME_SCRIPT } from "@/lib/theme";
import { cn } from "@/lib/utils";
import "./globals.css";

// next/font self-hosts both families at build time: no runtime requests to Google.
const sans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  weight: ["400", "500", "600", "700", "800"],
});
const mono = IBM_Plex_Mono({ subsets: ["latin"], variable: "--font-mono", weight: ["400", "500"] });

export function generateMetadata(): Metadata {
  return { title: { default: getConfig().appName, template: `%s · ${getConfig().appName}` } };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const { appName } = getConfig();
  return (
    // suppressHydrationWarning covers only <html>'s own attributes: the head script adds the
    // `dark` class and `data-theme-pref` before React hydrates.
    <html lang="en" className={cn(sans.variable, mono.variable)} suppressHydrationWarning>
      <head>
        {/*
          Must stay a plain inline script in <head>. React hoists the stylesheet link above it,
          which is fine: the script waits for that render-blocking stylesheet, then runs before
          first paint. next/script beforeInteractive is not used because
          its execution does not block hydration and is queued by the Next runtime, which can
          paint the light theme first (Next 16 guide: preventing flash before hydration).
        */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="flex flex-col">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-card focus:px-4 focus:py-2"
        >
          Skip to content
        </a>
        {/* The header reads the search params (focus mode), so it streams behind Suspense. */}
        <Suspense fallback={null}>
          <AppHeader appName={appName} />
        </Suspense>
        <main
          id="main"
          className="mx-auto w-full max-w-6xl flex-1 px-5 pt-8 pb-24 sm:px-8 lg:px-16 lg:pt-10"
        >
          {children}
        </main>
      </body>
    </html>
  );
}
