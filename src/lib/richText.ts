// ARU-250: the model behind the formatting editor that shows bold, italic and lists while typing, with no marks.
//
// The editor holds the text as lines of shown characters, each with its formats (bold, italic) and its link, and a
// list kind per line. It is read from the stored Markdown with the same parser the read views use
// (src/lib/markdown.ts), and written back as that Markdown: `- ` and `1. ` lists, `**bold**`, `*italic*`, links as
// `[text](url)`, and the ARU-251 backslash escape for "*", "_" and list starts typed by hand. Every line written is
// read back with the parser and must show exactly what the editor showed; escapes are only added where they are
// needed for that. Pure functions, so they behave the same on iOS, Android and web.

import {
  cutToLimit,
  isWebUrl,
  LIST_RULES,
  type Selection,
  SHOWN_BOLD,
  SHOWN_ITALIC,
  showText,
} from '@/lib/markdown';

export const BOLD = SHOWN_BOLD;
export const ITALIC = SHOWN_ITALIC;

export type ListKind = 'bullets' | 'numbers';

/** One line of the editor: its list kind, its number (numbered lists), and its shown characters (UTF-16 units). */
export type RichLine = {
  readonly list: ListKind | null;
  /** The number shown in front of a numbered item; 0 when not set yet (renumbering gives it one). */
  readonly n: number;
  /** A stored numbered list's first item: the number it starts at, kept while the item is the list's first. */
  readonly startsAt?: number;
  readonly text: string;
  readonly formats: readonly number[];
  readonly links: readonly (string | undefined)[];
};
export type RichDoc = readonly RichLine[];

const isBlank = (c: string) => /\s/.test(c);

function line(list: ListKind | null, n: number, text: string, formats: number[], links: (string | undefined)[]): RichLine {
  return { list, n, text, formats, links };
}

const EMPTY_LINE = line(null, 0, '', [], []);

// ---------------------------------------------------------------------------------------------------------------
// Reading Markdown

function shownLine(list: ListKind | null, n: number, content: string, lineStart: boolean): RichLine {
  const shown = showText(content, lineStart);
  return line(list, n, shown.chars.join(''), shown.formats.slice(), shown.links.slice());
}

/** The stored Markdown as the editor shows it: what the read view shows, line by line. */
export function fromMarkdown(source: string): RichDoc {
  return source
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((text, i, all) => {
      const bullet = LIST_RULES.bullet.exec(text);
      if (bullet) return shownLine('bullets', 0, bullet[2], false);
      const number = LIST_RULES.number.exec(text);
      if (number) {
        const l = shownLine('numbers', Number(number[2]), number[3], false);
        const first = i === 0 || !LIST_RULES.number.exec(all[i - 1]);
        return first ? { ...l, startsAt: l.n } : l;
      }
      return shownLine(null, 0, text, true);
    });
}

// ---------------------------------------------------------------------------------------------------------------
// Writing Markdown

type Piece =
  | { kind: 'mark'; s: string }
  | { kind: 'char'; c: string; escapable: boolean }
  | { kind: 'link'; s: string };

/**
 * The formats each character is written with. Bold or italic on a space shows nothing, so a space only keeps a format
 * when the text on both sides of it has that format too (the run goes on across it); at the edges of a run it is
 * left out, which also keeps italic marks next to text (`*a*`, never `*a *`).
 */
function writtenFormats(l: RichLine): number[] {
  const out = l.formats.slice();
  const n = l.text.length;
  let k = 0;
  while (k < n) {
    if (!isBlank(l.text[k])) {
      k++;
      continue;
    }
    let end = k;
    while (end < n && isBlank(l.text[end])) end++;
    const before = k > 0 ? l.formats[k - 1] : 0;
    const after = end < n ? l.formats[end] : 0;
    const keep = before & after;
    for (let j = k; j < end; j++) out[j] = l.formats[j] & keep;
    k = end;
  }
  // A link is one unit: it is written with the formats of its first character.
  for (let j = 0; j < n; j++) if (l.links[j] && j > 0 && l.links[j - 1] === l.links[j]) out[j] = out[j - 1];
  return out;
}

/**
 * The pieces of one line's text: characters, links, and bold and italic marks opened and closed around them. Italic
 * is written with underscores (`_word_`, as the toolbar always wrote it) or with asterisks (`un*believ*able`).
 */
function pieces(l: RichLine, italic: '_' | '*'): Piece[] {
  const MARK: Record<number, string> = { [BOLD]: '**', [ITALIC]: italic };
  const formats = writtenFormats(l);
  // Atoms: one character, or a whole link.
  const atoms: { piece: Piece; f: number }[] = [];
  for (let k = 0; k < l.text.length; ) {
    const url = l.links[k];
    if (url) {
      let end = k;
      while (end < l.text.length && l.links[end] === url) end++;
      // `]` can't be in a link's text; a "\" before "*" or "_" there is written twice so that it shows.
      const text = l.text.slice(k, end).replace(/\\(?=[*_\\]|$)/g, '\\\\');
      atoms.push({ piece: { kind: 'link', s: `[${text}](${url})` }, f: formats[k] });
      k = end;
    } else {
      const c = l.text[k];
      atoms.push({ piece: { kind: 'char', c, escapable: c === '*' || c === '_' }, f: formats[k] });
      k++;
    }
  }
  // Where each format's run (from atom i on) ends: the format that lasts longer is opened first, so marks nest.
  const runEnd = (i: number, bit: number) => {
    let j = i;
    while (j < atoms.length && atoms[j].f & bit) j++;
    return j;
  };
  const out: Piece[] = [];
  const open: number[] = [];
  for (let i = 0; i <= atoms.length; i++) {
    const want = i < atoms.length ? atoms[i].f : 0;
    // Close what ends here; anything opened inside it is closed first and opened again below.
    const firstGone = open.findIndex((bit) => !(want & bit));
    if (firstGone >= 0) {
      while (open.length > firstGone) out.push({ kind: 'mark', s: MARK[open.pop() as number] });
    }
    if (i === atoms.length) break;
    const toOpen = [BOLD, ITALIC].filter((bit) => want & bit && !open.includes(bit));
    toOpen.sort((a, b) => runEnd(i, b) - runEnd(i, a));
    for (const bit of toOpen) {
      out.push({ kind: 'mark', s: MARK[bit] });
      open.push(bit);
    }
    out.push(atoms[i].piece);
  }
  return out;
}

/** The written line for one set of escaped characters (`escaped` holds piece indexes). */
function build(ps: Piece[], escaped: Set<number>, lineStart: boolean): string {
  // Right to left, so a "\" typed by hand knows what follows it: before "*" or "_" (a mark, an escaped one, or a
  // run of backslashes that ends at one) it is written as "\\" so that it shows (ARU-251).
  const parts: string[] = [];
  let beforeStar = false;
  for (let i = ps.length - 1; i >= 0; i--) {
    const p = ps[i];
    if (p.kind === 'mark') {
      parts.push(p.s);
      beforeStar = true;
    } else if (p.kind === 'link') {
      parts.push(p.s);
      beforeStar = false;
    } else if (p.c === '\\') {
      parts.push(beforeStar ? '\\\\' : '\\');
    } else if (escaped.has(i)) {
      parts.push('\\' + p.c);
      beforeStar = true;
    } else {
      parts.push(p.c);
      beforeStar = p.c === '*' || p.c === '_';
    }
  }
  let out = parts.reverse().join('');
  // A paragraph line that would read as a list item gets the escape: `\- `, `\* `, `\• `, `1\. `, `1\) `.
  if (lineStart) {
    const m = LIST_RULES.prefix.exec(out);
    if (m) {
      const lead = /^\s*/.exec(out)![0].length;
      const digits = /^\d*/.exec(out.slice(lead))![0].length;
      const at = lead + digits;
      out = out.slice(0, at) + '\\' + out.slice(at);
    }
  }
  return out;
}

const LINK_TYPED = /\[([^\]\n]+)\]\(([^)\s]+)\)/g;

/**
 * What a written line must show. A link typed by hand as `[text](https://…)` is written as typed and shows as a link
 * once saved (AC 8); everything else shows exactly as in the editor.
 */
function expected(l: RichLine) {
  const chars: string[] = [];
  const links: (string | undefined)[] = [];
  const formats: number[] = [];
  const typed: { start: number; end: number; text: string; url: string }[] = [];
  LINK_TYPED.lastIndex = 0;
  for (let m = LINK_TYPED.exec(l.text); m; m = LINK_TYPED.exec(l.text)) {
    let plain = true;
    for (let k = m.index; k < m.index + m[0].length; k++) if (l.links[k]) plain = false;
    if (plain && isWebUrl(m[2])) typed.push({ start: m.index, end: m.index + m[0].length, text: m[1], url: m[2] });
  }
  let t = 0;
  for (let k = 0; k < l.text.length; ) {
    const link = typed[t];
    if (link && link.start === k) {
      for (const c of link.text) {
        chars.push(c);
        links.push(link.url);
        formats.push(-1);
      }
      k = link.end;
      t++;
      continue;
    }
    chars.push(l.text[k]);
    links.push(l.links[k]);
    formats.push(l.links[k] ? -1 : l.formats[k]);
    k++;
  }
  return { chars, links, formats };
}

/** Does the written `out` show what the line shows? (Formats on spaces and on links' text don't count.) */
function showsLine(out: string, lineStart: boolean, want: ReturnType<typeof expected>) {
  const got = showText(out, lineStart);
  const units = got.chars.join('');
  if (units !== want.chars.join('')) return false;
  for (let k = 0; k < got.links.length; k++) {
    if (got.links[k] !== want.links[k]) return false;
    if (want.formats[k] >= 0 && !isBlank(units[k]) && got.formats[k] !== want.formats[k]) return false;
  }
  return true;
}

/** Above this many "*" and "_" typed in one line, the escapes are not trimmed one by one (all stay). */
const TRIM_ESCAPES_UP_TO = 40;

/** The line written with these marks, with the escapes it needs; null when the marks can't show what it shows. */
function writeWith(l: RichLine, lineStart: boolean, italic: '_' | '*', want: ReturnType<typeof expected>, last: boolean) {
  const ps = pieces(l, italic);
  const none = new Set<number>();
  const first = build(ps, none, lineStart);
  if (showsLine(first, lineStart, want)) return first;
  const all = new Set<number>();
  ps.forEach((p, i) => p.kind === 'char' && p.escapable && all.add(i));
  const escaped = build(ps, all, lineStart);
  if (!showsLine(escaped, lineStart, want)) return last ? escaped : null;
  if (all.size > TRIM_ESCAPES_UP_TO) return escaped;
  // Escapes count toward the limit: keep only the ones that are needed (`5 * 3` and `snake_case` need none).
  for (const i of [...all]) {
    all.delete(i);
    if (!showsLine(build(ps, all, lineStart), lineStart, want)) all.add(i);
  }
  return build(ps, all, lineStart);
}

/** A line that is only a list start typed by hand, with nothing after it: "- ", "1. ". */
const BARE_LIST_START = /^\s*(?:[-*•]|\d{1,4}[.)])\s+$/;

function writeContent(l: RichLine, lineStart: boolean): string {
  // Written without its trailing spaces (which show nothing), so it is not a list item and needs no escape. With the
  // escape, a save that trims the text would leave `\-` or `1\.`, which shows its backslash (QA repro on #222).
  if (lineStart && BARE_LIST_START.test(l.text) && !l.formats.some(Boolean)) return l.text.trimEnd();
  const want = expected(l);
  const hasItalic = l.formats.some((f) => f & ITALIC);
  return (hasItalic && writeWith(l, lineStart, '_', want, false)) || (writeWith(l, lineStart, '*', want, true) as string);
}

const written = new WeakMap<RichLine, string>();

/** One line as Markdown. Lines are not changed in place, so each is written once. */
function writeLine(l: RichLine): string {
  const known = written.get(l);
  if (known !== undefined) return known;
  const prefix = l.list === 'bullets' ? '- ' : l.list === 'numbers' ? `${l.n || 1}. ` : '';
  const out = prefix + writeContent(l, l.list === null);
  written.set(l, out);
  return out;
}

/** The editor's text as the stored Markdown. A text with no characters at all (only empty items) is ''. */
export function toMarkdown(doc: RichDoc): string {
  if (doc.every((l) => l.text === '')) return '';
  return doc.map(writeLine).join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// What the field shows

/** The en space after a bullet or number keeps the marker apart from the text, as in the read view. */
export const MARKER_GAP = ' ';

export function prefixOf(l: RichLine): string {
  if (l.list === 'bullets') return '•' + MARKER_GAP;
  if (l.list === 'numbers') return `${l.n || 1}.` + MARKER_GAP;
  return '';
}

/** The field's text: each line with its bullet or number in front, lines joined with "\n". */
export function visibleText(doc: RichDoc): string {
  return doc.map((l) => prefixOf(l) + l.text).join('\n');
}

/** Does the text need styling (any bold, italic, link or list)? Plain text can be shown as a plain value. */
export function isRich(doc: RichDoc): boolean {
  return doc.some((l) => l.list !== null || l.formats.some((f) => f !== 0) || l.links.some((u) => u !== undefined));
}

type Place = { line: number; col: number };

/** The line and column (counted in the field, with the line's marker) of a place in the field's text. */
function placeOf(doc: RichDoc, at: number): Place {
  let start = 0;
  for (let i = 0; i < doc.length; i++) {
    const len = prefixOf(doc[i]).length + doc[i].text.length;
    if (at <= start + len || i === doc.length - 1) return { line: i, col: Math.max(0, Math.min(at - start, len)) };
    start += len + 1;
  }
  return { line: 0, col: 0 };
}

/** The place in the field's text of a line and a column in that line's text (after its marker). */
function offsetOf(doc: RichDoc, lineIndex: number, textCol: number): number {
  let at = 0;
  for (let i = 0; i < lineIndex; i++) at += prefixOf(doc[i]).length + doc[i].text.length + 1;
  return at + prefixOf(doc[lineIndex]).length + textCol;
}

/** A place in the field as a line and a column in that line's text; inside the marker counts as the text's start. */
function textPlace(doc: RichDoc, at: number) {
  const p = placeOf(doc, at);
  const pre = prefixOf(doc[p.line]).length;
  return { line: p.line, col: Math.max(0, p.col - pre), inMarker: p.col < pre };
}

/**
 * Numbers count on from each list's first number: a stored list that starts at 3 keeps starting at 3, a new list
 * (or the rest of a list after an item was taken out of it) starts at 1.
 */
function renumber(doc: RichLine[]): RichLine[] {
  let prev = 0;
  return doc.map((l, i) => {
    if (l.list !== 'numbers') {
      prev = 0;
      return l;
    }
    const inList = i > 0 && doc[i - 1].list === 'numbers';
    const n = inList ? prev + 1 : (l.startsAt ?? 1);
    prev = n;
    return n === l.n ? l : { ...l, n };
  });
}

function slice(l: RichLine, from: number, to = l.text.length) {
  return { text: l.text.slice(from, to), formats: l.formats.slice(from, to), links: l.links.slice(from, to) };
}

function join(list: ListKind | null, n: number, ...parts: ReturnType<typeof slice>[]): RichLine {
  return line(
    list,
    n,
    parts.map((p) => p.text).join(''),
    parts.flatMap((p) => p.formats),
    parts.flatMap((p) => p.links),
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Typing

/** The formats a letter typed at a place gets, unless a tool was pressed there: those of the letter before it. */
export function formatsAt(doc: RichDoc, at: number): number {
  const p = textPlace(doc, at);
  const l = doc[p.line];
  if (p.col > 0) return l.formats[p.col - 1] ?? 0;
  return l.formats[0] ?? 0;
}

/** Where the field's text changed from `prev` to `next`: [start, end) of `prev` replaced by `inserted`. */
export function changeBetween(prev: string, next: string, selected?: Selection) {
  const shortest = Math.min(prev.length, next.length);
  let start = 0;
  while (start < shortest && prev.charCodeAt(start) === next.charCodeAt(start)) start++;
  let tail = 0;
  while (tail < shortest - start && prev.charCodeAt(prev.length - 1 - tail) === next.charCodeAt(next.length - 1 - tail))
    tail++;
  // The same letter typed next to itself could have gone in at either place: the selection says where.
  if (selected) {
    const from = Math.min(selected.start, selected.end);
    const to = Math.max(selected.start, selected.end);
    const fits = from >= 0 && to <= prev.length && next.length >= from + prev.length - to;
    if (fits && from <= start && next.startsWith(prev.slice(0, from)) && next.endsWith(prev.slice(to))) {
      start = from;
      tail = prev.length - to;
    }
  }
  return { start, end: prev.length - tail, inserted: next.slice(start, next.length - tail) };
}

export type Change = { start: number; end: number; inserted: string };
export type Applied = { doc: RichDoc; cursor: number };

/**
 * The editor's text after [start, end) of the field's text was replaced by `inserted` (typing, Return, Backspace, a
 * paste, autocorrect). `typing`: the formats of the inserted letters, when a tool was pressed at that place.
 *
 * Taking out any part of a bullet or number (Backspace at the start of an item) makes the line a normal line and
 * keeps its text. Return in a list starts the next item; Return on an empty item ends the list instead. Letters typed
 * strictly inside a link's text join the link. Pasted text comes in plain: its "*", "_" and list starts are text.
 */
export function applyChange(doc: RichDoc, change: Change, typing?: number): Applied {
  const inserted = change.inserted.replace(/\r\n?/g, '\n');
  const a = textPlace(doc, change.start);
  const b = textPlace(doc, change.end);
  const first = doc[a.line];
  const last = doc[b.line];
  // What a replaced word had (autocorrect): the new letters keep it.
  let format = typing;
  if (format === undefined) {
    if (change.end > change.start && b.line === a.line && b.col > a.col) format = first.formats[a.col] ?? 0;
    else format = formatsAt(doc, change.start);
  }
  // A marker touched by the change is taken out with it: the line becomes a normal line.
  const preA = prefixOf(first).length;
  const colA = placeOf(doc, change.start).col;
  const markerHit = change.end > change.start && colA < preA;
  let list = markerHit ? null : first.list;
  const n = first.n;
  const head = slice(first, 0, a.col);
  const tail = slice(last, b.col);

  // Return on an empty item ends the list.
  if (inserted === '\n' && change.end === change.start && first.list && first.text === '') {
    const out = doc.slice();
    out[a.line] = line(null, 0, '', [], []);
    const fixed = renumber(out);
    return { doc: fixed, cursor: offsetOf(fixed, a.line, 0) };
  }

  // The link the new letters join: only inside a link, with the same link on both sides.
  const left = head.links[head.links.length - 1];
  const link = left !== undefined && tail.links[0] === left ? left : undefined;
  const pieces = inserted.split('\n');
  const made: RichLine[] = [];
  pieces.forEach((p, k) => {
    const add = { text: p, formats: Array<number>(p.length).fill(format & (BOLD | ITALIC)), links: Array<string | undefined>(p.length).fill(link) };
    const isFirst = k === 0;
    const isLast = k === pieces.length - 1;
    const parts = [...(isFirst ? [head] : []), add, ...(isLast ? [tail] : [])];
    // Lines after a Return in a list are items of that list too.
    const line1 = join(list, isFirst ? n : 0, ...parts);
    made.push(isFirst && first.startsAt !== undefined ? { ...line1, startsAt: first.startsAt } : line1);
    if (isFirst && first.list && markerHit) list = null;
  });
  const out = [...doc.slice(0, a.line), ...made, ...doc.slice(b.line + 1)];
  const fixed = renumber(out);
  const endLine = a.line + pieces.length - 1;
  const endCol = (pieces.length === 1 ? a.col : 0) + pieces[pieces.length - 1].length;
  return { doc: fixed, cursor: offsetOf(fixed, endLine, endCol) };
}

// ---------------------------------------------------------------------------------------------------------------
// The toolbar

/** The lines a selection touches. */
function linesOf(doc: RichDoc, sel: Selection) {
  const from = Math.min(sel.start, sel.end);
  const to = Math.max(sel.start, sel.end);
  return { first: placeOf(doc, from).line, last: placeOf(doc, to).line };
}

/** Each character of the selection: line and column in the line's text. */
function* selected(doc: RichDoc, sel: Selection) {
  const from = textPlace(doc, Math.min(sel.start, sel.end));
  const to = textPlace(doc, Math.max(sel.start, sel.end));
  for (let i = from.line; i <= to.line; i++) {
    const start = i === from.line ? from.col : 0;
    const end = i === to.line ? to.col : doc[i].text.length;
    for (let k = start; k < end; k++) yield { line: i, col: k };
  }
}

/** Does every character with ink in the selection have the format? False when nothing with ink is selected. */
function allHave(doc: RichDoc, sel: Selection, bit: number) {
  let ink = false;
  for (const { line: i, col } of selected(doc, sel)) {
    if (isBlank(doc[i].text[col])) continue;
    ink = true;
    if (!(doc[i].formats[col] & bit)) return false;
  }
  return ink;
}

/**
 * Bold or Italic on a selection: on for all of it, or off when all of it has it already. A link is one unit: it
 * takes the format as a whole. Null when the selection has no text with ink (nothing to do). With no selection the
 * caller keeps the format for the next letters instead.
 */
export function toggleFormat(doc: RichDoc, sel: Selection, bit: number): RichDoc | null {
  let ink = false;
  for (const { line: i, col } of selected(doc, sel)) if (!isBlank(doc[i].text[col])) ink = true;
  if (!ink) return null;
  const add = !allHave(doc, sel, bit);
  const formats = doc.map((l) => l.formats.slice());
  const linksHit = new Map<number, Set<string>>();
  for (const { line: i, col } of selected(doc, sel)) {
    formats[i][col] = add ? formats[i][col] | bit : formats[i][col] & ~bit;
    const url = doc[i].links[col];
    if (url) {
      if (!linksHit.has(i)) linksHit.set(i, new Set());
      linksHit.get(i)!.add(url);
    }
  }
  // The rest of a link that was partly selected.
  for (const [i, urls] of linksHit) {
    doc[i].links.forEach((u, col) => {
      if (u && urls.has(u)) formats[i][col] = add ? formats[i][col] | bit : formats[i][col] & ~bit;
    });
  }
  return doc.map((l, i) => (formats[i].every((f, k) => f === l.formats[k]) ? l : { ...l, formats: formats[i] }));
}

/** Bulleted or Numbered list on every line the selection touches; off when all of them are that list already. */
export function toggleListKind(doc: RichDoc, sel: Selection, kind: ListKind): { doc: RichDoc; selection: Selection } {
  const { first, last } = linesOf(doc, sel);
  let all = true;
  for (let i = first; i <= last; i++) if (doc[i].list !== kind) all = false;
  const start = textPlace(doc, sel.start);
  const end = textPlace(doc, sel.end);
  const out = doc.map((l, i) => {
    if (i < first || i > last) return l;
    if (all) return { ...l, list: null, n: 0 };
    if (l.list === kind) return l;
    return { ...l, list: kind, n: 0 };
  });
  const fixed = renumber(out);
  return {
    doc: fixed,
    selection: { start: offsetOf(fixed, start.line, start.col), end: offsetOf(fixed, end.line, end.col) },
  };
}

export type ToolState = { bold: boolean; italic: boolean; bullets: boolean; numbers: boolean };

/**
 * Which tools show on (AC 4): bold and italic when all the selected text has them, or, with no selection, when the
 * next letter typed gets them (`typing`); a list when every selected line is that list.
 */
export function toolState(doc: RichDoc, sel: Selection, typing?: number): ToolState {
  const { first, last } = linesOf(doc, sel);
  let bullets = true;
  let numbers = true;
  for (let i = first; i <= last; i++) {
    if (doc[i].list !== 'bullets') bullets = false;
    if (doc[i].list !== 'numbers') numbers = false;
  }
  if (sel.start === sel.end) {
    const f = typing ?? formatsAt(doc, sel.start);
    return { bold: !!(f & BOLD), italic: !!(f & ITALIC), bullets, numbers };
  }
  return { bold: allHave(doc, sel, BOLD), italic: allHave(doc, sel, ITALIC), bullets, numbers };
}

/**
 * A cursor inside a line's bullet or number (or before it) belongs at the start of the line's text: the marker is not
 * text, so Backspace there takes the marker out (AC 3). Null when the place is not in a marker.
 */
export function outOfMarker(doc: RichDoc, at: number): number | null {
  const p = textPlace(doc, at);
  return p.inMarker ? offsetOf(doc, p.line, 0) : null;
}

/** The same edit with only the first `keep` visible characters of what was inserted (for the limit). */
export function shortened(change: Change, keep: number): Change {
  return { ...change, inserted: cutToLimit(change.inserted, keep, 'visible') };
}

export { EMPTY_LINE };
