/**
 * A word that names a colour and so differs by theme ("dark tick" is a light tick in dark mode).
 * Only the current theme's word is displayed; the other is display:none, so screen readers skip
 * it too, which also makes it safe inside sr-only text.
 */
export function ThemeWord({ light, dark }: { light: string; dark: string }) {
  return (
    <>
      <span className="dark:hidden">{light}</span>
      <span className="hidden dark:inline">{dark}</span>
    </>
  );
}
