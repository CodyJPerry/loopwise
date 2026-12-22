"use client";

import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Saves `content` as `filename` from a Blob in the browser; nothing goes to the server. */
export function DownloadButton({
  filename,
  content,
  mime = "text/plain",
}: {
  filename: string;
  content: string;
  mime?: string;
}) {
  function save() {
    const url = URL.createObjectURL(new Blob([content], { type: `${mime};charset=utf-8` }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={save}
      className="min-h-11 sm:min-h-9"
    >
      <Download aria-hidden />
      Download {filename}
    </Button>
  );
}
