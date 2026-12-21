"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const RESET_MS = 2000;

type CopyState = "idle" | "copied" | "failed";

const LABEL: Record<CopyState, string> = { idle: "Copy", copied: "Copied", failed: "Copy failed" };
const ANNOUNCE: Record<CopyState, string> = {
  idle: "",
  copied: "Code copied to clipboard",
  failed: "Could not copy the code",
};

/**
 * Copies the code of the enclosing CodeBlock. It reads the rendered <code> text, so the clipboard
 * gets exactly what is shown and never the line-number gutter, which sits outside <code>.
 */
export function CopyButton() {
  const ref = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState<CopyState>("idle");

  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), RESET_MS);
    return () => clearTimeout(timer);
  }, [state]);

  async function copy() {
    const code = ref.current?.closest("[data-code-block]")?.querySelector("pre code");
    try {
      await navigator.clipboard.writeText(code?.textContent ?? "");
      setState("copied");
    } catch {
      setState("failed");
    }
  }

  const Icon = state === "copied" ? Check : Copy;
  return (
    <>
      <button
        ref={ref}
        type="button"
        onClick={copy}
        data-state={state}
        className="code-surface-copy"
      >
        <Icon aria-hidden className="size-3.5" />
        <span>{LABEL[state]}</span>
        {state === "failed" ? null : <span className="sr-only"> code</span>}
      </button>
      <span role="status" className="sr-only">
        {ANNOUNCE[state]}
      </span>
    </>
  );
}
