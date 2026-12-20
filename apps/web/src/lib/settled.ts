// Server-side helper for pages that read several things at once: one failed read becomes null
// (and a log line) so it shows its own section error instead of taking down the whole page.

/** Resolves to null instead of throwing, logging the failure under `label`. */
export async function settled<T>(promise: Promise<T>, label: string): Promise<T | null> {
  try {
    return await promise;
  } catch (error) {
    console.error(`[page] ${label} failed:`, error);
    return null;
  }
}
