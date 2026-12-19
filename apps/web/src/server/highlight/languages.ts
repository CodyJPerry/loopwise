// Which languages are bundled, how fence info strings map onto them, and the topic fallback.

export const BUNDLED = [
  "javascript",
  "typescript",
  "jsx",
  "tsx",
  "python",
  "json",
  "shellscript",
  "html",
  "css",
  "sql",
] as const;

export type CodeLang = (typeof BUNDLED)[number] | "text";

const ALIASES: Record<string, CodeLang> = {
  js: "javascript",
  javascript: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  node: "javascript",
  ts: "typescript",
  typescript: "typescript",
  mts: "typescript",
  jsx: "jsx",
  tsx: "tsx",
  py: "python",
  python: "python",
  python3: "python",
  json: "json",
  jsonc: "json",
  sh: "shellscript",
  bash: "shellscript",
  shell: "shellscript",
  zsh: "shellscript",
  console: "shellscript",
  shellscript: "shellscript",
  html: "html",
  xml: "html",
  css: "css",
  sql: "sql",
  text: "text",
  txt: "text",
  plain: "text",
  plaintext: "text",
};

/**
 * "```js title=a.js" -> "javascript". An empty info string uses the fallback (the topic's code
 * language); anything unknown becomes plain text rather than a guess.
 */
export function resolveLang(info: string, fallback: CodeLang = "text"): CodeLang {
  const word = info
    .trim()
    .split(/[\s{]/, 1)[0]!
    .toLowerCase()
    .replace(/^language-/, "");
  if (!word) return fallback;
  return ALIASES[word] ?? "text";
}

/**
 * The fallback language for fences with no info string. Until `learning_topics.code_language`
 * exists (code challenges, Task 6) topics have none and this returns "text"; once the column
 * lands it is read structurally, with no change needed here.
 */
export function topicCodeLang(topic: unknown): CodeLang {
  const value =
    topic && typeof topic === "object" && "codeLanguage" in topic
      ? (topic as { codeLanguage?: unknown }).codeLanguage
      : null;
  return typeof value === "string" ? resolveLang(value) : "text";
}
