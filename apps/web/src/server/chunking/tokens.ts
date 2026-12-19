/** Token estimate: ceil(chars / 4). An estimate only; exact counts come back from the API. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
