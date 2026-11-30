/**
 * Keeps palette searches literal: every typed word must appear in the label or keywords. Label
 * hits rank first, and among those a word's start beats its middle, so "as" finds asset-browser
 * before tasks. cmdk's default scorer treats any ordered letter subsequence as a match, which is
 * surprising for keyword-rich rows.
 */
export function literalWordScore(value: string, search: string, keywords?: string[]): number {
  const label = value.toLowerCase();
  const haystack = `${label} ${keywords?.join(" ").toLowerCase() ?? ""}`;
  const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  if (!words.every((word) => haystack.includes(word))) return 0;
  return words.reduce((score, word) => score + labelScore(label, word), 0);
}

function labelScore(label: string, word: string): number {
  if (label.split(/[^a-z0-9]+/).some((part) => part.startsWith(word))) return 3;
  return label.includes(word) ? 2 : 1;
}
