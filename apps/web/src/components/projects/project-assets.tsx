import { CodeBlock } from "@/components/code/code-block";
import { cn } from "@/lib/utils";
import { LessonBody } from "@/components/lesson/lesson-body";
import { renderLessonMarkdown } from "@/components/lesson/render";
import type { AssetFile, BriefView } from "@/lib/project-view";
import { highlightCode, resolveLang } from "@/server/highlight";
import { AssetTabs, type AssetPanel } from "./asset-tabs";
import { DownloadButton } from "./download-button";

function FileBlock({ file }: { file: AssetFile }) {
  const lang = resolveLang(file.language);
  return (
    <div className="space-y-2">
      <CodeBlock lines={highlightCode(file.content, lang)} lang={lang} title={file.filename} />
      <DownloadButton filename={file.filename} content={file.content} />
    </div>
  );
}

function MarkdownFile({ markdown, filename }: { markdown: string; filename: string }) {
  return (
    <div className="space-y-4">
      <LessonBody value={renderLessonMarkdown(markdown)} />
      <DownloadButton filename={filename} content={markdown} mime="text/markdown" />
    </div>
  );
}

/** The wireframe: a checked SVG shown only as an <img> data URI, so it can run nothing. */
export function Wireframe({
  src,
  title,
  compact = false,
}: {
  src: string;
  title: string;
  /** The header preview: a short window onto the top of the design. */
  compact?: boolean;
}) {
  return (
    // White paper in both themes on purpose: wireframes are drawn in black strokes and text.
    <figure className="overflow-hidden rounded-xl border border-border bg-white p-3">
      {/* eslint-disable-next-line @next/next/no-img-element -- a data URI, not an optimisable asset */}
      <img
        src={src}
        alt={`Wireframe: ${title}`}
        className={cn(
          "mx-auto w-full object-contain",
          compact ? "max-h-64 object-top" : "h-auto max-h-[36rem]",
        )}
      />
    </figure>
  );
}

/** Spec, sample data, starter README, wireframe and acceptance tests, each with Download. */
export function ProjectAssets({ brief }: { brief: BriefView }) {
  const { assets } = brief;
  const tests = assets.acceptanceTests;
  const panels: AssetPanel[] = [
    {
      key: "spec",
      label: "Spec",
      content: <MarkdownFile markdown={assets.specMarkdown} filename="SPEC.md" />,
    },
  ];
  if (assets.sampleData.length > 0) {
    panels.push({
      key: "data",
      label: "Sample data",
      content: (
        <div className="space-y-5">
          {assets.sampleData.map((file) => (
            <FileBlock key={file.filename} file={file} />
          ))}
        </div>
      ),
    });
  }
  panels.push({
    key: "readme",
    label: "Starter README",
    content: <MarkdownFile markdown={assets.starterReadmeMarkdown} filename="README.md" />,
  });
  if (assets.wireframeDataUri) {
    panels.push({
      key: "wireframe",
      label: "Wireframe",
      content: <Wireframe src={assets.wireframeDataUri} title={brief.title} />,
    });
  }
  panels.push({
    key: "tests",
    label: "Acceptance tests",
    content: (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Run these on your machine before you submit:{" "}
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.8125rem] text-foreground">
            {tests.run}
          </code>
        </p>
        <FileBlock file={tests} />
      </div>
    ),
  });
  return <AssetTabs panels={panels} />;
}
