"use client";

// The CodeMirror 6 editor. Loaded only through `next/dynamic` from the workspace, so pages
// without a code challenge never download it. Colours come from the same `--shiki-*` and
// `--code-*` variables as the server-highlighted code, so the editor matches every code block.
import { useEffect, useRef } from "react";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import {
  HighlightStyle,
  bracketMatching,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import { EditorState, type Extension } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import type { CodeLanguage } from "@/lib/challenge";

export type CodeEditorProps = {
  value: string;
  onChange: (value: string) => void;
  language: CodeLanguage;
  /** Cmd/Ctrl+Enter. */
  onRun: () => void;
  /** Cmd/Ctrl+Shift+Enter; absent where Check is not allowed (assessments). */
  onCheck?: () => void;
  readOnly?: boolean;
  /** Ids of the visible label and the keyboard hint. */
  labelledBy: string;
  describedBy: string;
};

const token = (name: string) => `var(--shiki-token-${name})`;

const coachHighlight = HighlightStyle.define([
  {
    tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword],
    color: token("keyword"),
  },
  { tag: [t.definitionKeyword, t.modifier, t.self], color: token("keyword") },
  { tag: [t.string, t.special(t.string), t.regexp, t.character], color: token("string") },
  { tag: [t.number, t.bool, t.null, t.atom], color: token("constant") },
  {
    tag: [
      t.function(t.variableName),
      t.function(t.propertyName),
      t.definition(t.function(t.variableName)),
    ],
    color: token("function"),
  },
  { tag: [t.className, t.typeName, t.namespace], color: token("constant") },
  { tag: [t.propertyName, t.attributeName], color: "var(--shiki-foreground)" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: token("comment"), fontStyle: "italic" },
  { tag: [t.operator, t.punctuation, t.bracket, t.separator], color: token("punctuation") },
  { tag: t.invalid, color: token("deleted") },
]);

// The code surface: the same always-dark panel, gutter rule, active line, selection and caret as
// every CodeBlock. The host element carries `.code-surface`, which defines these variables.
const codeSurfaceTheme = EditorView.theme(
  {
    "&": {
      backgroundColor: "var(--code-panel)",
      color: "var(--shiki-foreground)",
      fontSize: "0.86rem",
      height: "100%",
    },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": {
      fontFamily: "var(--font-mono), ui-monospace, monospace",
      lineHeight: "1.65",
      overflow: "auto",
    },
    ".cm-content": { padding: "0.875rem 0", caretColor: "var(--code-cursor)" },
    ".cm-line": { padding: "0 1rem 0 1rem" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--code-cursor)", borderLeftWidth: "2px" },
    ".cm-gutters": {
      backgroundColor: "var(--code-panel)",
      color: "var(--code-gutter)",
      border: "none",
      borderRight: "1px solid var(--code-rule)",
    },
    ".cm-lineNumbers .cm-gutterElement": {
      padding: "0 0.625rem 0 0.75rem",
      minWidth: "2.75rem",
      fontVariantNumeric: "tabular-nums",
    },
    ".cm-activeLine": { backgroundColor: "var(--code-active-line)" },
    ".cm-activeLineGutter": {
      backgroundColor: "var(--code-active-line)",
      color: "var(--shiki-foreground)",
    },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection":
      { backgroundColor: "var(--code-selection)" },
    ".cm-matchingBracket": {
      backgroundColor: "transparent",
      outline: "1px solid var(--code-focus)",
    },
    ".cm-placeholder": { color: "var(--code-gutter)", fontStyle: "italic" },
  },
  { dark: true },
);

function languageSupport(language: CodeLanguage): Extension {
  if (language === "python") return python();
  return javascript({ typescript: language === "typescript" });
}

export default function CodeEditor({
  value,
  onChange,
  language,
  onRun,
  onCheck,
  readOnly = false,
  labelledBy,
  describedBy,
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  // Callbacks change every render; the editor reads the latest through refs.
  const handlers = useRef({ onChange, onRun, onCheck });
  useEffect(() => {
    handlers.current = { onChange, onRun, onCheck };
  });

  useEffect(() => {
    if (!hostRef.current) return;
    const runKeys = keymap.of([
      {
        key: "Mod-Enter",
        preventDefault: true,
        run: () => {
          handlers.current.onRun();
          return true;
        },
      },
      {
        key: "Mod-Shift-Enter",
        preventDefault: true,
        run: () => {
          handlers.current.onCheck?.();
          return true;
        },
      },
    ]);
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          runKeys,
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          drawSelection(),
          history(),
          indentOnInput(),
          bracketMatching(),
          indentUnit.of(language === "python" ? "    " : "  "),
          EditorState.tabSize.of(language === "python" ? 4 : 2),
          // Tab indents; Escape then Tab (within 2 s) moves focus on, built into CodeMirror.
          keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
          languageSupport(language),
          syntaxHighlighting(coachHighlight),
          codeSurfaceTheme,
          placeholder("Write your code here"),
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
          EditorView.contentAttributes.of({
            "aria-labelledby": labelledBy,
            "aria-describedby": describedBy,
            "aria-multiline": "true",
            role: "textbox",
            spellcheck: "false",
            autocapitalize: "off",
            autocorrect: "off",
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) handlers.current.onChange(update.state.doc.toString());
          }),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // The editor is built once per language and mode; `value` is synced by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, readOnly, labelledBy, describedBy]);

  // Outside changes (a restored draft, Reset to starter) replace the document.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    }
  }, [value]);

  return <div ref={hostRef} className="code-surface h-full rounded-none" />;
}
