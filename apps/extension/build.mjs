// Builds the unpacked extension into dist/: bundles popup, options and the injected capture
// script with esbuild, copies HTML, CSS and the manifest, and draws the icons.
// Usage: node build.mjs [--watch]
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { writeIcons } from "./scripts/make-icons.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, "src");
const dist = join(root, "dist");
const watch = process.argv.includes("--watch");

const STATIC_FILES = ["manifest.json", "popup.html", "options.html", "styles.css"];

function copyStatic() {
  for (const file of STATIC_FILES) copyFileSync(join(src, file), join(dist, file));
}

/** Re-copies static files after every rebuild so watch mode picks up HTML and CSS edits. */
const copyStaticPlugin = {
  name: "copy-static",
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length === 0) copyStatic();
    });
  },
};

const shared = {
  bundle: true,
  target: "chrome116",
  platform: "browser",
  legalComments: "none",
  sourcemap: watch ? "inline" : false,
  minify: false,
  logLevel: "info",
};

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
writeIcons(join(dist, "icons"));

const pages = {
  ...shared,
  entryPoints: [join(src, "popup.ts"), join(src, "options.ts")],
  outdir: dist,
  format: "esm",
  plugins: [copyStaticPlugin],
};

// The capture script is injected with chrome.scripting.executeScript({ files }), which runs a
// classic script, so it must be an IIFE rather than an ES module.
const capture = {
  ...shared,
  entryPoints: [join(src, "capture.ts")],
  outfile: join(dist, "capture.js"),
  format: "iife",
};

if (watch) {
  const contexts = await Promise.all([esbuild.context(pages), esbuild.context(capture)]);
  await Promise.all(contexts.map((context) => context.watch()));
  process.stdout.write(
    "Watching src/ for changes. Reload the extension at chrome://extensions after edits.\n",
  );
} else {
  await Promise.all([esbuild.build(pages), esbuild.build(capture)]);
}
