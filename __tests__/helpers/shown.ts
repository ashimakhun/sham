// What a line of Markdown shows, for tests of the toolbar edits: each shown character with its bold / italic flags
// and its link, read with the app's own parser (`showLine`). Spaces carry no format: bold or italic on a space does
// not show.
import { showLine } from '@/lib/markdown';

export type ShownChar = { c: string; f: number; l?: string; at: number };

const LIST_MARKER = /^(\s*)(?:[-*•]|\d{1,4}[.)]) /;
export const markerLength = (line: string) => LIST_MARKER.exec(line)?.[0].length ?? 0;

/** One line (with its list marker, if any): the characters shown after the marker. `at` is the offset in the line. */
export function shownChars(line: string): ShownChar[] {
  const off = markerLength(line);
  const shown = showLine(line.slice(off));
  return shown.chars.map((c, k) => ({ c, f: /\s/.test(c) ? 0 : shown.formats[k], l: shown.links[k], at: shown.at[k] + off }));
}

/** A short string for comparing what two lines show. */
export const picture = (chars: { c: string; f: number; l?: string }[]) =>
  chars.map((x) => `${x.c}${x.f || ''}${x.l ? `<${x.l}>` : ''}`).join('·');

/**
 * What the line should show after Bold (1) or Italic (2) is pressed on [start, end): the same characters, with the
 * format on every selected character with ink, or off them all if they all had it. Null when nothing with ink is
 * selected.
 */
export function afterPress(before: ShownChar[], start: number, end: number, format: number) {
  const ink = before.map((_, k) => k).filter((k) => before[k].at >= start && before[k].at < end && !/\s/.test(before[k].c));
  if (ink.length === 0) return null;
  const off = ink.every((k) => before[k].f & format);
  const lo = ink[0];
  const hi = ink[ink.length - 1];
  return before.map((x, k) => ({
    c: x.c,
    l: x.l,
    f: /\s/.test(x.c) ? 0 : k >= lo && k <= hi ? (off ? x.f & ~format : x.f | format) : x.f,
  }));
}
