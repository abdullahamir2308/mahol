/** First letter of a name for avatar fallbacks. Works for Latin and Urdu (first grapheme, upper-cased). */
export function initialOf(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  const first = Segmenter
    ? new Segmenter(undefined, { granularity: "grapheme" })
        .segment(trimmed)
        [Symbol.iterator]()
        .next().value?.segment
    : Array.from(trimmed)[0];
  return (first ?? "?").toLocaleUpperCase();
}
