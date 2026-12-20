import { createCssVariablesTheme } from "shiki/core";

/**
 * Every token colour is a CSS variable (`var(--shiki-token-keyword)` and so on), defined in
 * globals.css in the Coach palette (light and .dark). No hex values leave the server, and a dark theme only
 * needs new variable values.
 */
export const NOTEBOOK_THEME_NAME = "loopwise-notebook";

export const NOTEBOOK_THEME = createCssVariablesTheme({
  name: NOTEBOOK_THEME_NAME,
  variablePrefix: "--shiki-",
  variableDefaults: {},
  fontStyle: true,
});
