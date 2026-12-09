// A small Markdown subset for notes (ARU-28; reusable for ARU-30): **bold**, _italic_ (or *italic*), "- " bulleted
// and "1. " numbered lists, and [text](https://…) links. Parsing for display, plus the text edits the formatting
// toolbar makes. Pure functions, so they behave the same on iOS, Android and web.

export const NOTES_MAX = 10_000;
/** The character counter shows from here on (ARU-28 AC 6). */
export const NOTES_COUNTER_FROM = 9_000;
/** ARU-195: a course description is at most this long, checked in the app only (no database limit). */
export const COURSE_DESCRIPTION_MAX = 10_000;

/** Where an editor's "n / max" counter starts showing: 90% of its limit (9,000 of 10,000, as notes: ARU-28 AC 6). */
export const counterFrom = (max: number) => Math.round(max * 0.9);

// ---------------------------------------------------------------------------------------------------------------
// ARU-209: characters as the user sees them. An emoji (also with a skin tone, a flag or a family emoji) and a letter
// with an accent are each one visible character, though they take 2 to 11 UTF-16 units.

/** How an editor measures its text: UTF-16 units (`text.length`, as notes always did) or visible characters. */
export type CountBy = 'units' | 'visible';

type GraphemeSegmenter = { segment(text: string): Iterable<{ index: number; segment: string }> };
let cachedSegmenter: { from: unknown; segmenter: GraphemeSegmenter } | undefined;

/** `Intl.Segmenter` where the engine has it (browsers). Hermes's documented Intl list has no Segmenter: null there. */
function graphemeSegmenter(): GraphemeSegmenter | null {
  const Segmenter = (globalThis as { Intl?: { Segmenter?: unknown } }).Intl?.Segmenter;
  if (typeof Segmenter !== 'function') return null;
  if (cachedSegmenter?.from !== Segmenter) {
    const Ctor = Segmenter as new (locale: undefined, options: { granularity: 'grapheme' }) => GraphemeSegmenter;
    cachedSegmenter = { from: Segmenter, segmenter: new Ctor(undefined, { granularity: 'grapheme' }) };
  }
  return cachedSegmenter.segmenter;
}

// For engines without Intl.Segmenter: what attaches to the character before it. Accents and other combining marks
// (this includes the emoji variation selector and the keycap mark), skin tones, the joiners, and the tag characters
// of flags like England's. The bundled Hermes compiler accepts these property escapes.
const ATTACHES = /^[\p{M}\p{Grapheme_Extend}\p{Emoji_Modifier}\u200c\u200d\u{e0020}-\u{e007f}]$/u;
const FLAG_LETTER = /^\p{Regional_Indicator}$/u;
const PICTURE = /^\p{Extended_Pictographic}$/u;
const ZWJ = '\u200d';

/** Where the visible character that starts at `i` ends, without Intl.Segmenter. */
function visibleCharEnd(text: string, i: number) {
  const first = String.fromCodePoint(text.codePointAt(i)!);
  let j = i + first.length;
  if (first === '\r') return text[j] === '\n' ? j + 1 : j;
  if (first === '\n') return j;
  // A flag is two regional-indicator letters.
  if (FLAG_LETTER.test(first) && j < text.length) {
    const second = String.fromCodePoint(text.codePointAt(j)!);
    if (FLAG_LETTER.test(second)) j += second.length;
  }
  while (j < text.length) {
    const next = String.fromCodePoint(text.codePointAt(j)!);
    // Marks and skin tones attach; so does a picture right after a joiner (a family or profession emoji).
    if (ATTACHES.test(next) || (text[j - 1] === ZWJ && PICTURE.test(next))) j += next.length;
    else break;
  }
  return j;
}

/** Below U+0300 (and with no "\r") every UTF-16 unit is one visible character: the common case, with no scan. */
const ONLY_SIMPLE = /^[^\r\u0300-\uffff]*$/;

/** Calls `visit` with the end offset of each visible character, in order, until it returns false. */
function eachVisibleEnd(text: string, visit: (end: number) => boolean) {
  const segmenter = graphemeSegmenter();
  if (segmenter) {
    for (const s of segmenter.segment(text)) if (!visit(s.index + s.segment.length)) return;
    return;
  }
  for (let i = 0; i < text.length; ) {
    i = visibleCharEnd(text, i);
    if (!visit(i)) return;
  }
}

/** The number of characters as the user sees them: an emoji, a flag or an accented letter counts as 1. */
export function visibleLength(text: string): number {
  if (ONLY_SIMPLE.test(text)) return text.length;
  let n = 0;
  eachVisibleEnd(text, () => {
    n += 1;
    return true;
  });
  return n;
}

/** The length of `text` the way this editor counts it. */
export const countLength = (text: string, by: CountBy = 'units') => (by === 'visible' ? visibleLength(text) : text.length);

/**
 * The start of `text` that fits in `max` (counted in units or in visible characters), always ending with a whole
 * visible character: never half an emoji, and never a flag or family emoji cut in two.
 */
export function cutToLimit(text: string, max: number, by: CountBy = 'units'): string {
  if (max <= 0) return '';
  if (ONLY_SIMPLE.test(text)) return text.slice(0, max);
  if (by === 'units' && text.length <= max) return text;
  let kept = 0;
  let n = 0;
  eachVisibleEnd(text, (end) => {
    n += 1;
    if ((by === 'visible' ? n : end) > max) return false;
    kept = end;
    return true;
  });
  return text.slice(0, kept);
}

/** What `fitEdit` made of a change to the field. */
export type FittedEdit = {
  /** The text the field holds after the change. */
  text: string;
  /** True when something the user typed or pasted was left out. */
  refused: boolean;
  /** When refused: where the cursor belongs, just after the part of the new text that was kept. */
  cursor?: number;
  /** When refused: where the field itself left the cursor, just after everything the user tried to add. */
  attempted?: number;
};

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/**
 * ARU-213: a change of the field from `prev` to `next`, held to `max` characters without ever touching text the user
 * did not edit. A change that fits, or that does not make the text longer, is taken as it is. Otherwise the change is
 * worked out from what the two texts share at the start and at the end: everything before and after the edited place
 * stays exactly as it was, and only as much of the new text as fits is kept there (whole visible characters, never
 * half an emoji). When nothing fits, or the text was already over the limit, the result is `prev` itself.
 *
 * `selected` is the selection in `prev` just before the change, when it is known. Text pasted next to the same text
 * ("ab" pasted before "ab…") looks the same wherever it went in; the selection says where the kept part belongs.
 */
export function fitEdit(
  prev: string,
  next: string,
  max: number,
  by: CountBy = 'units',
  selected?: Selection,
): FittedEdit {
  const nextLength = countLength(next, by);
  const prevLength = countLength(prev, by);
  if (nextLength <= max || nextLength <= prevLength) return { text: next, refused: false };

  // The edited place: after the shared start and before the shared end.
  const shortest = Math.min(prev.length, next.length);
  let start = 0;
  while (start < shortest && prev.charCodeAt(start) === next.charCodeAt(start)) start++;
  // Two different emoji can share their first half; the shared start never ends inside one.
  if (start > 0 && isHighSurrogate(prev.charCodeAt(start - 1))) start--;
  let tail = 0;
  while (tail < shortest - start && prev.charCodeAt(prev.length - 1 - tail) === next.charCodeAt(next.length - 1 - tail))
    tail++;
  if (tail > 0 && isLowSurrogate(prev.charCodeAt(prev.length - tail))) tail--;
  // Where the change was made, from the selection, when the two agree. The field may report the selection before
  // the change (the selection was replaced) or after it (a cursor just behind what was put in).
  if (selected) {
    const from = Math.min(selected.start, selected.end);
    const to = Math.max(selected.start, selected.end);
    const grown = next.length - prev.length;
    const replaced = from >= 0 && to <= prev.length && next.length >= from + prev.length - to;
    if (replaced && next.startsWith(prev.slice(0, from)) && next.endsWith(prev.slice(to))) {
      start = from;
      tail = prev.length - to;
    } else if (from === to && grown > 0 && from >= grown && from <= next.length) {
      const before = from - grown;
      if (next.slice(0, before) === prev.slice(0, before) && next.slice(from) === prev.slice(before)) {
        start = before;
        tail = prev.length - before;
      }
    }
  }

  const attempted = next.length - tail;
  // Over the limit already (an older, longer text): it may only get shorter, so nothing is added.
  if (prevLength > max) return { text: prev, refused: true, cursor: prev.length - tail, attempted };

  const head = prev.slice(0, start);
  const rest = prev.slice(prev.length - tail);
  const added = next.slice(start, attempted);
  // What is left for the new text once the untouched text is counted. Characters can join across the seams (an
  // accent typed after its letter), which only ever makes the total smaller, so the loop below rarely runs twice.
  let room = max - countLength(head + rest, by);
  let kept = '';
  while (room > 0) {
    kept = cutToLimit(added, room, by);
    if (kept === '' || countLength(head + kept + rest, by) <= max) break;
    room = Math.min(room, countLength(kept, by)) - 1;
    kept = '';
  }
  // Nothing of the new text fits: the field keeps its text. (`start` is a place in `prev` too.)
  if (kept === '') return { text: prev, refused: true, cursor: prev.length - tail, attempted };
  return {
    text: head + kept + rest,
    refused: true,
    cursor: start + kept.length,
    attempted,
  };
}

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'bold'; children: Inline[] }
  | { type: 'italic'; children: Inline[] }
  | { type: 'link'; text: string; url: string };

export type Block =
  | { type: 'paragraph'; lines: Inline[][] }
  | { type: 'bullets'; items: Inline[][] }
  | { type: 'numbers'; items: { n: number; content: Inline[] }[] };

export type Selection = { start: number; end: number };
export type Edit = { text: string; selection: Selection };

const BULLET = /^(\s*)[-*•] (.*)$/;
const NUMBER = /^(\s*)(\d{1,4})[.)] (.*)$/;
const LIST_PREFIX = /^\s*(?:[-*•]|\d{1,4}[.)]) /;
/** ARU-250: the list rules of the parser, for the editor that reads and writes this Markdown. */
export const LIST_RULES = { bullet: BULLET, number: NUMBER, prefix: LIST_PREFIX } as const;

// ARU-251: a backslash escape. `\*` and `\_` anywhere in a line are a plain "*" / "_", never a mark; `\\` right before
// "*" or "_" is a plain "\" and the mark after it is read as usual (a run of backslashes before a mark is read left to
// right in pairs, so `\\\*` is "\" and a plain "*"). At the start of a line (after any spaces), `\- `, `\* `, `\• `,
// `N\. ` and `N\) ` are a plain line, not a list item. Every other backslash shows as typed.
//
// The parser reads a stand-in of each line (`escapeScan`), the same length, so every offset stays the offset in the
// stored text: the backslash that only escapes becomes DROPPED (not shown), an escaped "*" / "_" becomes ESCAPED
// (plain text to every rule that looks for marks), and a "\" shown from `\\` before a mark becomes PAIRED_BACKSLASH
// (which, like an opening bracket, may stand right before an opening underscore). What is shown comes from the text.

const DROPPED = '\uE000';
const PAIRED_BACKSLASH = '\uE001';
const ESCAPED = '\uE002';
/** These private-use characters typed by someone stand in for themselves as a fourth one, so they keep no meaning. */
const STAND_INS = /[\uE000-\uE002]/g;
/** An escaped list start: `\- `, `\* `, `\• ` (the backslash at group 1's end) or `N\. `, `N\) `. */
const ESCAPED_LIST_START = /^(\s*)(?:\\[-*•]|(\d{1,4})\\[.)]) /;

/** The stand-in of a line (or of a list item's text when `lineStart` is false) that the parser reads. */
function escapeScan(text: string, lineStart: boolean): string {
  const hasStandIns = STAND_INS.test(text);
  STAND_INS.lastIndex = 0;
  if (!text.includes('\\') && !hasStandIns) return text;
  const out = (hasStandIns ? text.replace(STAND_INS, '\uE003') : text).split('');
  if (lineStart) {
    const m = ESCAPED_LIST_START.exec(text);
    if (m) out[m[1].length + (m[2]?.length ?? 0)] = DROPPED;
  }
  let i = text.indexOf('\\');
  while (i >= 0) {
    let end = i;
    while (text[end] === '\\') end++;
    const next = text[end];
    if (next === '*' || next === '_') {
      for (let k = i; k + 1 < end; k += 2) {
        out[k] = DROPPED;
        out[k + 1] = PAIRED_BACKSLASH;
      }
      if ((end - i) % 2 === 1) {
        out[end - 1] = DROPPED;
        out[end] = ESCAPED;
      }
    }
    i = text.indexOf('\\', end);
  }
  return out.join('');
}

/** The text of `text` as shown: without the backslashes that only escape (`scan` is its `escapeScan`). */
function unescaped(text: string, scan: string) {
  if (scan === text) return text;
  let out = '';
  for (let k = 0; k < text.length; k++) if (scan[k] !== DROPPED) out += text[k];
  return out;
}

/** Only web links open (same rule as a meeting's location). */
export function isWebUrl(url: string | undefined): url is string {
  return !!url && /^https?:\/\/\S+$/i.test(url.trim());
}

// ARU-214: asterisks are paired by a single pass over the line, so three in a row read as bold and italic together
// (`***both***`, `**bo*ld***`, `*a***b**`), which the Italic and Bold buttons write next to each other.

type StarPair = { close: number; len: 1 | 2 };
/** `tight`: text follows the marks at once. `lone`: a single asterisk has come after them. */
type OpenStar = { kind: 'b' | 'i' | 'both'; pos: number; tight: boolean; lone?: boolean };
const LINK_AT = /\[([^\]\n]+)\]\(([^)\s]+)\)/y;

/** The web link that starts at `i`, if one does. */
function linkAt(text: string, i: number, lastMiddle: number) {
  // No "](" after this "[": not a link, and no need to read on to the end of the line to find that out.
  if (i >= lastMiddle) return null;
  LINK_AT.lastIndex = i;
  const m = LINK_AT.exec(text);
  return m && isWebUrl(m[2]) ? m : null;
}

/**
 * The asterisk pairs of one line: the offset of each opening "*" (italic) or "**" (bold) with its closing one.
 * Italic can't start before a space or end after one (so `5 * 3 * 2` stays as typed); bold takes any text. A run of
 * three closes or opens both, the inner format first. Asterisks left without a partner are plain text.
 */
function starPairs(text: string): Map<number, StarPair> {
  const pairs = new Map<number, StarPair>();
  if (!text.includes('*')) return pairs;
  const lastDouble = text.lastIndexOf('**');
  const lastMiddle = text.lastIndexOf('](');
  // What is open, the outer one first. Never two of a kind; 'both' is "***" before we know which one is inside.
  const open: OpenStar[] = [];
  const find = (kind: 'b' | 'i') => {
    for (let j = open.length - 1; j >= 0; j--) if (open[j].kind === kind || open[j].kind === 'both') return j;
    return -1;
  };
  const closeItalic = (j: number, at: number) => {
    const o = open[j];
    open.length = j;
    if (o.kind === 'both') {
      pairs.set(o.pos + 2, { close: at, len: 1 });
      open.push({ ...o, kind: 'b' });
    } else pairs.set(o.pos, { close: at, len: 1 });
  };
  const closeBold = (j: number, at: number) => {
    const o = open[j];
    open.length = j;
    if (o.kind === 'both') {
      pairs.set(o.pos + 1, { close: at, len: 2 });
      open.push({ ...o, kind: 'i' });
    } else pairs.set(o.pos, { close: at, len: 2 });
  };

  let i = 0;
  while (i < text.length) {
    if (text[i] === '[') {
      const link = linkAt(text, i, lastMiddle);
      i += link ? link[0].length : 1;
      continue;
    }
    if (text[i] !== '*') {
      i += 1;
      continue;
    }
    let end = i;
    while (text[end] === '*') end++;
    const afterText = i > 0 && text[i - 1] !== ' ';
    const beforeText = end < text.length && text[end] !== ' ';
    let at = i;
    // First close what is open, the inner format first.
    while (at < end) {
      const left = end - at;
      const italic = find('i');
      const bold = find('b');
      const italicCloses = italic >= 0 && (at > i || afterText);
      if (left === 1) {
        const top = open[open.length - 1];
        if (italicCloses) {
          closeItalic(italic, at);
          at += 1;
        } else if (italic >= 0) {
          // "*a *b*": this one can't close, so the earlier one was never a mark. What opened after it stays open.
          const o = open[italic];
          if (o.kind === 'both') open[italic] = { ...o, kind: 'b', pos: o.pos + 1 };
          else open.splice(italic, 1);
        } else if (afterText && top?.kind === 'b' && top.tight && !top.lone && lastDouble < at) {
          // "**a*" with no "**" after it: the second asterisk and this one are italic marks, as they always were.
          open.length -= 1;
          pairs.set(top.pos + 1, { close: at, len: 1 });
          at += 1;
        }
        for (const o of open) o.lone = true;
        break;
      }
      if (left === 2) {
        // Two never close italic: inside italic they open bold.
        if (bold < 0) break;
        closeBold(bold, at);
        at += 2;
      } else if (italicCloses && (bold < 0 || italic >= bold)) {
        closeItalic(italic, at);
        at += 1;
      } else if (bold >= 0) {
        closeBold(bold, at);
        at += 2;
      } else break;
    }
    // Then open with what is left; the marks are the asterisks nearest the text.
    const left = end - at;
    const italicOpen = find('i') >= 0;
    const boldOpen = find('b') >= 0;
    if (left >= 3 && !italicOpen && !boldOpen && beforeText) open.push({ kind: 'both', pos: end - 3, tight: true });
    else if (left >= 2 && !boldOpen) open.push({ kind: 'b', pos: end - 2, tight: beforeText });
    else if (left >= 1 && !italicOpen && beforeText) open.push({ kind: 'i', pos: end - 1, tight: true });
    i = end;
  }
  return pairs;
}

const BOLD = 1;
const ITALIC = 2;
export const SHOWN_BOLD = BOLD;
export const SHOWN_ITALIC = ITALIC;

/** One bold or italic run: where its marks are in the line. `len` is the length of each mark. */
export type Span = { format: number; open: number; close: number; len: number };
/** What a line shows: every shown character with its place in the line, its formats and its link. */
export type Shown = {
  chars: string[];
  at: number[];
  formats: number[];
  links: (string | undefined)[];
  spans: Span[];
};

/** Bold and italic inside each other more than this deep show as typed. Real text has two or three levels. */
const DEEPEST = 12;

/** `scan` is `escapeScan` of the whole line, cut like `text` (ARU-251): marks are looked for in it, text shown from `text`. */
function parseAt(text: string, scan: string, base: number, formats: number, shown?: Shown, depth = 0): Inline[] {
  const out: Inline[] = [];
  let plain = '';
  const flush = () => {
    if (plain) out.push({ type: 'text', text: plain });
    plain = '';
  };
  const show = (c: string, at: number, link?: string) => {
    if (!shown) return;
    shown.chars.push(c);
    shown.at.push(at);
    shown.formats.push(formats);
    shown.links.push(link);
  };
  if (depth >= DEEPEST) {
    // Thousands of marks nested in each other would take long to read, and deeper than the phone can go.
    for (let k = 0; k < text.length; k++) if (scan[k] !== DROPPED) show(text[k], base + k);
    const plainText = unescaped(text, scan);
    return plainText ? [{ type: 'text', text: plainText }] : [];
  }
  const stars = starPairs(scan);
  const lastMiddle = scan.lastIndexOf('](');
  // From here on no underscore closes italic: an opening one need not look for its partner again.
  let noCloserFrom = Infinity;
  let i = 0;
  while (i < text.length) {
    const c = scan[i];
    if (c === DROPPED) {
      // ARU-251: the backslash of an escape is not shown.
      i += 1;
      continue;
    }
    let close = -1;
    let len = 1;
    if (c === '*') {
      const pair = stars.get(i);
      if (pair) ({ close, len } = pair);
    } else if (c === '_') {
      // ARU-208, ARU-215: an underscore is a mark only at the edge of a word; "snake_case_names" keeps its own.
      if (i + 1 < noCloserFrom && underscoreOpens(scan, i)) {
        close = findSingle(scan, i + 1);
        if (close === -1) noCloserFrom = i + 1;
      }
      if (close <= i + 1) close = -1;
    } else if (c === '[') {
      const m = linkAt(scan, i, lastMiddle);
      if (m) {
        flush();
        // ARU-251: escapes in the link text are read too (`[a\*b](…)` shows "a*b"); the address stays as typed.
        const from = i + 1;
        const to = from + m[1].length;
        const url = text.slice(to + 2, i + m[0].length - 1);
        out.push({ type: 'link', text: unescaped(text.slice(from, to), scan.slice(from, to)), url });
        for (let k = from; k < to; k++) if (scan[k] !== DROPPED) show(text[k], base + k, url);
        i += m[0].length;
        continue;
      }
    }
    if (close >= 0) {
      flush();
      const format = len === 2 ? BOLD : ITALIC;
      const children = parseAt(
        text.slice(i + len, close),
        scan.slice(i + len, close),
        base + i + len,
        formats | format,
        shown,
        depth + 1,
      );
      out.push({ type: len === 2 ? 'bold' : 'italic', children });
      shown?.spans.push({ format, open: base + i, close: base + close, len });
      i = close + len;
      continue;
    }
    plain += text[i];
    show(text[i], base + i);
    i += 1;
  }
  flush();
  return out;
}

/** Inline formatting of one line. Unclosed markers stay as plain text. */
export function parseInline(text: string): Inline[] {
  return parseAt(text, escapeScan(text, false), 0, 0);
}

/** A paragraph line: as `parseInline`, and an escaped list start (`\- `, `1\. ` …) shows without its backslash. */
function parseLine(line: string): Inline[] {
  return parseAt(line, escapeScan(line, true), 0, 0);
}

/**
 * What one line (without its list marker) shows: each shown character with its offset in the line, its formats
 * (`SHOWN_BOLD`, `SHOWN_ITALIC`) and its link. The toolbar edits are checked against this.
 */
export function showLine(text: string): Shown {
  return showText(text, false);
}

/**
 * ARU-250: as `showLine`, for a list item's text (`lineStart` false) or a whole paragraph line (`lineStart` true: an
 * escaped list start, `\- ` or `1\. `, shows without its backslash).
 */
export function showText(text: string, lineStart: boolean): Shown {
  const shown: Shown = { chars: [], at: [], formats: [], links: [], spans: [] };
  parseAt(text, escapeScan(text, lineStart), 0, 0, shown);
  return shown;
}

// ARU-215 (AC 7, second revision): where an underscore is an italic mark. The first rule (ARU-208) took every
// character that is not a letter or digit as a word edge, so `_init_.py` and `https://example.com/_next_/static`
// lost their underscores. Now the neighbours are listed.

/** What may stand right before an opening underscore, besides the start of the line or run and a space. */
// ARU-251: and a "\" shown from `\\` (`\\_курсив_` is "\" and italic).
const BEFORE_OPENING = new Set(['(', '[', '{', '"', "'", '«', '“', '„', '‘', '*', PAIRED_BACKSLASH]);
/** What may stand between a closing underscore and the space or line end that must follow. */
const AFTER_CLOSING = new Set(['.', ',', ';', ':', '!', '?', '…', ')', ']', '}', '"', "'", '»', '”', '’', '*']);

const blankOrEnd = (c: string | undefined) => c === undefined || /\s/.test(c);

// A web address or an e-mail address typed as text: a run without spaces that holds "://" or "www.", or an "@"
// between a name and a letter or digit. The name starts with a letter or digit and may end with an underscore
// (`_user_@example.com`), so `_@x_` is not an address.
const ADDRESS = /:\/\/|www\.|[\p{L}\p{N}][\p{L}\p{N}_.+-]*@[\p{L}\p{N}]/iu;
let lastRun: { text: string; start: number; end: number; address: boolean } | undefined;

// ARU-218 (AC 7g): a real link, `[text](http/https address)`, is read first and is one unit. No underscore inside it
// is a mark, and its address is not "an address typed as text": the run of 7c stops at a real link as at a space.
const NO_LINKS: number[] = [];
const LINKS_KEPT = 32;
const linksOf = new Map<string, number[]>();

/**
 * Where the real links of a text are: start, end, start, end, … in order. They are found as the parser finds them,
 * from the left, each "[" tried once. The last few texts are remembered: a line is asked about once per underscore.
 */
function realLinks(text: string) {
  let found = linksOf.get(text);
  if (found) return found;
  found = NO_LINKS;
  const lastMiddle = text.lastIndexOf('](');
  if (lastMiddle > 0) {
    found = [];
    let i = text.indexOf('[');
    while (i >= 0 && i < lastMiddle) {
      const link = linkAt(text, i, lastMiddle);
      if (link) found.push(i, i + link[0].length);
      i = text.indexOf('[', link ? i + link[0].length : i + 1);
    }
  }
  if (linksOf.size >= LINKS_KEPT) linksOf.delete(linksOf.keys().next().value as string);
  linksOf.set(text, found);
  return found;
}

/** How many of the links start at or before `i` (so the last of them may hold `i`). */
function linksUpTo(links: number[], i: number) {
  let lo = 0;
  let hi = links.length / 2;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (links[2 * mid] <= i) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Is the character at `i` inside a web or e-mail address typed as text, or inside a real link? No underscore in
 * either is a mark. The run of characters around `i` ends at a space and at a real link (ARU-218).
 */
function inAddress(text: string, i: number) {
  if (!lastRun || lastRun.text !== text || i < lastRun.start || i >= lastRun.end) {
    const links = realLinks(text);
    const n = links.length ? linksUpTo(links, i) : 0;
    const floor = n > 0 ? links[2 * n - 1] : 0;
    if (floor > i) {
      // Inside a real link: the whole link is one unit.
      lastRun = { text, start: links[2 * n - 2], end: floor, address: true };
      return true;
    }
    const ceiling = 2 * n < links.length ? links[2 * n] : text.length;
    let start = i;
    while (start > floor && !/\s/.test(text[start - 1])) start--;
    let end = i;
    while (end < ceiling && !/\s/.test(text[end])) end++;
    lastRun = {
      text,
      start,
      end,
      address: ADDRESS.test(text.slice(start, end)),
    };
  }
  return lastRun.address;
}

/**
 * Can the "_" at `i` start italic? Only at the start of the line (or of a bold or italic run), after a space, after
 * an opening bracket or quote, or after an asterisk. Never next to another "_", before a space, in an address
 * typed as text, or inside a real link. Right before the "[" of a real link it can (ARU-218).
 */
export function underscoreOpens(text: string, i: number) {
  if (text[i - 1] === '_' || text[i + 1] === '_' || blankOrEnd(text[i + 1])) return false;
  if (i > 0 && !/\s/.test(text[i - 1]) && !BEFORE_OPENING.has(text[i - 1])) return false;
  return !inAddress(text, i);
}

/**
 * Can the "_" at `i` end italic? Only before the end of the line (or run) or a space, with nothing between but
 * closing punctuation: `_italic_.` and `(_italic_),` end italic, `_init_.py` does not. Never next to another "_",
 * after a space, in an address typed as text, or inside a real link. Right after the ")" of a real link it can
 * (ARU-218).
 */
export function underscoreCloses(text: string, i: number) {
  if (i === 0 || text[i - 1] === '_' || text[i + 1] === '_' || blankOrEnd(text[i - 1])) return false;
  let j = i + 1;
  while (j < text.length && AFTER_CLOSING.has(text[j])) j++;
  return blankOrEnd(text[j]) && !inAddress(text, i);
}

/** Next underscore at or after `from` that can close italic, or -1. `_snake_case_ here` is one italic run. */
function findSingle(text: string, from: number) {
  // ARU-218: real links are stepped over, as starPairs() does: an underscore inside one never ends italic.
  const links = realLinks(text);
  let next = links.length ? Math.max(0, 2 * linksUpTo(links, from) - 2) : 0;
  for (let j = from; j < text.length; j++) {
    while (next < links.length && links[next + 1] <= j) next += 2;
    if (next < links.length && links[next] <= j) {
      j = links[next + 1] - 1;
      continue;
    }
    if (text[j] === '_' && underscoreCloses(text, j)) return j;
  }
  return -1;
}

/** Splits notes into paragraphs and lists. Blank lines separate blocks. */
export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  for (const line of source.replace(/\r\n?/g, '\n').split('\n')) {
    const last = blocks[blocks.length - 1];
    const bullet = BULLET.exec(line);
    const number = NUMBER.exec(line);
    if (bullet) {
      const content = parseInline(bullet[2]);
      if (last?.type === 'bullets') last.items.push(content);
      else blocks.push({ type: 'bullets', items: [content] });
    } else if (number) {
      const item = { n: Number(number[2]), content: parseInline(number[3]) };
      if (last?.type === 'numbers') last.items.push(item);
      else blocks.push({ type: 'numbers', items: [item] });
    } else if (line.trim() === '') {
      if (last && !(last.type === 'paragraph' && last.lines.length === 0))
        blocks.push({ type: 'paragraph', lines: [] });
    } else if (last?.type === 'paragraph' && last.lines.length > 0) {
      last.lines.push(parseLine(line));
    } else {
      if (last?.type === 'paragraph') blocks.pop();
      blocks.push({ type: 'paragraph', lines: [parseLine(line)] });
    }
  }
  // Drop the empty separator blocks; they only split lists and paragraphs.
  return blocks.filter((b) => !(b.type === 'paragraph' && b.lines.length === 0));
}

function inlineText(nodes: Inline[]): string {
  return nodes
    .map((n) => (n.type === 'text' || n.type === 'link' ? n.text : inlineText(n.children)))
    .join('');
}

/**
 * The text of Markdown without its symbols, for one-line previews (ARU-38): bold and italic become plain text, a link
 * becomes its text, list markers are dropped, and lines, list items and paragraphs are joined with single spaces.
 * Unclosed markers and non-web links stay literal, as `parseInline` leaves them.
 */
export function markdownToPlainText(source: string): string {
  const pieces: string[] = [];
  for (const b of parseMarkdown(source)) {
    if (b.type === 'paragraph') pieces.push(...b.lines.map(inlineText));
    else if (b.type === 'bullets') pieces.push(...b.items.map(inlineText));
    else pieces.push(...b.items.map((item) => inlineText(item.content)));
  }
  return pieces.join(' ').replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------------------------------------------
// Toolbar edits

/** Start and end offsets of each line touched by the selection. */
function touchedLines(text: string, sel: Selection) {
  const lines: { start: number; end: number }[] = [];
  let start = text.lastIndexOf('\n', sel.start - 1) + 1;
  for (;;) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = text.length;
    lines.push({ start, end });
    if (end >= sel.end || end === text.length) break;
    start = end + 1;
  }
  return lines;
}

function normalize(sel: Selection): Selection {
  return sel.start <= sel.end ? sel : { start: sel.end, end: sel.start };
}

/** Where the text the parser reads starts in a line: after a list marker, if the line has one. */
function contentStart(line: string) {
  const bullet = BULLET.exec(line);
  if (bullet) return bullet[1].length + 2;
  const number = NUMBER.exec(line);
  return number ? number[1].length + number[2].length + 2 : 0;
}

const isBlank = (c: string) => /\s/.test(c);

/**
 * [start, end) made wider so that it holds whole visible characters only: a mark is never written inside an emoji.
 * (A real selection can't end inside one; this guards the edit all the same.)
 */
function wholeCharacters(text: string, start: number, end: number) {
  if (ONLY_SIMPLE.test(text)) return { start, end };
  let from = start;
  let to = end;
  let previous = 0;
  eachVisibleEnd(text, (next) => {
    if (previous < start && start < next) from = previous;
    if (previous < end && end < next) to = next;
    previous = next;
    return next < end;
  });
  return { start: from, end: to };
}

type Change = { at: number; remove: number; insert: string };

/** `text` with the changes made. Changes at one place keep their order. */
function withChanges(text: string, changes: Change[]) {
  // At one place, what is added goes in before what is taken out.
  const sorted = changes
    .map((c, order) => ({ ...c, order }))
    .sort((x, y) => x.at - y.at || Number(x.remove > 0) - Number(y.remove > 0) || x.order - y.order);
  let out = '';
  let from = 0;
  for (const c of sorted) {
    if (c.at < from) return null; // two changes to the same characters: not a text we can make
    out += text.slice(from, c.at) + c.insert;
    from = c.at + c.remove;
  }
  return out + text.slice(from);
}

/** Where a place in the old text is after the changes. Marks added at the place itself come before it or after it. */
function moved(place: number, changes: Change[], addedBefore: boolean) {
  let delta = 0;
  for (const c of changes) {
    if (c.at < place || (c.at === place && addedBefore && c.remove === 0)) delta += c.insert.length;
    if (c.at < place) delta -= Math.min(c.remove, place - c.at);
  }
  return place + delta;
}

/** Do two lines show the same characters, with the same bold, italic and links? Formats on spaces don't show. */
function showsSame(a: Shown, chars: string[], formats: number[], links: (string | undefined)[]) {
  if (a.chars.length !== chars.length) return false;
  for (let k = 0; k < chars.length; k++) {
    if (a.chars[k] !== chars[k] || a.links[k] !== links[k]) return false;
    if (a.formats[k] !== formats[k] && !isBlank(chars[k])) return false;
  }
  return true;
}

/** The line that holds the place `at`: where it starts and ends, its text after any list marker, and `at` in that. */
function lineAround(text: string, at: number) {
  const lineStart = text.lastIndexOf('\n', at - 1) + 1;
  let lineEnd = text.indexOf('\n', at);
  if (lineEnd === -1) lineEnd = text.length;
  const from = contentStart(text.slice(lineStart, lineEnd));
  return { lineStart, lineEnd, from, content: text.slice(lineStart + from, lineEnd), c: at - lineStart - from };
}

/** The characters of a line that are text for sure (no space, "*" or "_"), each with its formats and its link. */
function inkOf(shown: Shown, skip = -1) {
  const ink: { c: string; f: number; link: string | undefined }[] = [];
  for (let k = 0; k < shown.chars.length; k++) {
    const c = shown.chars[k];
    if (k !== skip && c !== '*' && c !== '_' && !isBlank(c)) ink.push({ c, f: shown.formats[k], link: shown.links[k] });
  }
  return ink;
}

/**
 * ARU-219: how the text of line `a` differs from the text of line `b` in what it shows. 'other': not the same
 * characters or links. 'more': some text has a format in `a` that it lacks in `b`. Else 'same' or 'less'.
 */
function inkAgainst(a: ReturnType<typeof inkOf>, b: ReturnType<typeof inkOf>) {
  if (a.length !== b.length) return 'other';
  let answer: 'same' | 'less' | 'more' = 'same';
  for (let k = 0; k < a.length; k++) {
    if (a[k].c !== b[k].c || a[k].link !== b[k].link) return 'other';
    if (a[k].f & ~b[k].f) answer = 'more';
    else if (a[k].f !== b[k].f && answer === 'same') answer = 'less';
  }
  return answer;
}

/**
 * ARU-219: are the marks around the cursor an empty pair, which a press may take out? Not when they give text its
 * format today: in `*|*one** two` the two asterisks are the bold mark of "one", and without them "one" is not bold.
 */
function pairIsEmpty(text: string, at: number, emptied: string, emptiedAt: number) {
  const withPair = inkOf(showLine(lineAround(text, at).content));
  const against = inkAgainst(withPair, inkOf(showLine(lineAround(emptied, emptiedAt).content)));
  return against === 'same' || against === 'less';
}

/**
 * ARU-219: a press at the cursor never damages the marks that are there. It may move the cursor, write marks again so
 * that the line shows just what it showed, or put marks at the cursor for the next typed letter. It is made only if:
 * no character of the text is added or lost, and no "*" or "_" that shows as typed is taken out; with a letter typed at the new cursor, that letter has the format
 * switched and all other text shows as it does now; and, with nothing typed, no text gets a format it lacks now (the
 * new marks are not read as the marks of text next to them). Otherwise nothing changes.
 */
function leavesLineAsShown(text: string, at: number, edit: Edit, format: number) {
  const cursor = edit.selection.start;
  if (edit.text === text && cursor === at) return true;
  const strip = (t: string) => t.replace(/[*_]/g, '');
  if (strip(edit.text) !== strip(text)) return false;
  const before = lineAround(text, at);
  const after = lineAround(edit.text, cursor);
  if (before.lineStart !== after.lineStart || before.from !== after.from || after.c < 0 || before.c < 0) return false;
  if (text.slice(before.lineEnd) !== edit.text.slice(after.lineEnd)) return false;
  const was = showLine(before.content);
  // Asterisks and underscores that show as typed ("2 ** 3") are text: where the line was changed, none is taken out.
  let same = 0;
  const shortest = Math.min(before.content.length, after.content.length);
  while (same < shortest && before.content[same] === after.content[same]) same++;
  let tail = 0;
  while (
    tail < shortest - same &&
    before.content[before.content.length - 1 - tail] === after.content[after.content.length - 1 - tail]
  )
    tail++;
  const written = after.content.slice(same, after.content.length - tail);
  for (const mark of ['*', '_']) {
    let typed = 0;
    for (let k = 0; k < was.chars.length; k++)
      if (was.chars[k] === mark && was.at[k] >= same && was.at[k] < before.content.length - tail) typed++;
    if (typed > written.split(mark).length - 1) return false;
  }
  const ink = inkOf(was);
  const against = inkAgainst(inkOf(showLine(after.content)), ink);
  if (against === 'more' || against === 'other') return false;
  // With the next letter typed.
  // What a letter typed at the old cursor shows today, when typing it there leaves the other text as it is (between
  // the two asterisks of a mark it does not). Else: the formats of the runs the cursor is inside.
  let here = 0;
  const plain = showLine(before.content.slice(0, before.c) + 'x' + before.content.slice(before.c));
  const plainLetter = plain.at.indexOf(before.c);
  if (plainLetter >= 0 && plain.links[plainLetter] === undefined && inkAgainst(inkOf(plain, plainLetter), ink) === 'same')
    here = plain.formats[plainLetter];
  else for (const sp of was.spans) if (sp.open + sp.len <= before.c && before.c <= sp.close) here |= sp.format;
  const typed = showLine(after.content.slice(0, after.c) + 'x' + after.content.slice(after.c));
  const letter = typed.at.indexOf(after.c);
  if (letter < 0 || typed.links[letter] !== undefined) return false;
  if (((typed.formats[letter] & format) !== 0) === ((here & format) !== 0)) return false;
  return inkAgainst(inkOf(typed, letter), ink) === 'same';
}

/** The first and last shown character inside [start, end), or null when no character with ink is in there. */
function shownRange(shown: Shown, start: number, end: number) {
  let first = -1;
  let last = -1;
  let ink = false;
  for (let k = 0; k < shown.at.length; k++) {
    if (shown.at[k] < start) continue;
    if (shown.at[k] >= end) break;
    if (first < 0) first = k;
    last = k;
    if (!isBlank(shown.chars[k])) ink = true;
  }
  return ink ? { first, last } : null;
}

/** Does every character with ink in the range already have the format? */
function allFormatted(shown: Shown, range: { first: number; last: number }, format: number) {
  for (let k = range.first; k <= range.last; k++)
    if (!isBlank(shown.chars[k]) && !(shown.formats[k] & format)) return false;
  return true;
}

/** One mark to write: the places it may go (the best first) and which stretch of formatted text it belongs to. */
type MarkToWrite = { places: number[]; stretch: number };

/** Each choice of one item per list, the first of every list first. Stops after `limit` choices. */
function* choices<T>(lists: T[][], limit: number): Generator<T[]> {
  const total = lists.reduce((n, l) => Math.min(limit, n * l.length), 1);
  for (let n = 0; n < total; n++) {
    let rest = n;
    yield lists.map((l) => {
      const item = l[rest % l.length];
      rest = Math.floor(rest / l.length);
      return item;
    });
  }
}

/**
 * ARU-214: gives the part [start, end) of one line (the text after any list marker) the format, or takes it away,
 * and returns the new line with the part's new place. Null when the part shows nothing, or when no marks can do it.
 *
 * It works from what the line shows, not from the marks around the selection. The marks of this format on the part
 * and on formatted text that touches it are taken out, and written again around each stretch that should have the
 * format: joined to the text before or after when that has the format too, ended before the part and started again
 * after it when the format is taken away, and cut in two where a run of the other format begins or ends inside it
 * (marks have to nest). Italic is written with underscores where the parser reads them as marks, else asterisks.
 *
 * It never trusts a guess: each candidate text is read back with the parser, and it is taken only if it shows exactly
 * the old characters with the format changed on the part and on nothing else. So no mark is ever left showing as
 * text, and whatever was bold or italic around the part stays that way.
 */
function formatPart(
  line: string,
  start: number,
  end: number,
  format: number,
  add: boolean,
  accept?: (line: string, start: number) => boolean,
) {
  const shown = showLine(line);
  const range = shownRange(shown, start, end);
  if (!range) return null;
  const { first, last } = range;
  if (add && allFormatted(shown, range, format)) return accept ? null : { line, start, end };
  const { at, chars } = shown;
  const count = chars.length;

  const wanted = shown.formats.slice();
  for (let k = first; k <= last; k++) wanted[k] = add ? wanted[k] | format : wanted[k] & ~format;

  // The first and last shown character inside each run.
  const holds = (sp: Span) => {
    let from = 0;
    while (from < count && at[from] < sp.open) from++;
    let to = count - 1;
    while (to >= 0 && at[to] > sp.close) to--;
    return { from, to };
  };
  const insideMark = (place: number) =>
    shown.spans.some(
      (sp) => (place > sp.open && place < sp.open + sp.len) || (place > sp.close && place < sp.close + sp.len),
    );

  /**
   * One way to do it. `join`: formatted text that touches the part is written again together with it (always when
   * taking the format away). `swapped`: italic runs of the kept kind whose marks change kind, because a bold mark
   * that made their underscores readable goes away, or the other way round.
   */
  const attempt = (join: 0 | 1 | 2, cutAll: boolean, swapped: Span[]) => {
    const want = wanted.slice();
    let lo = first;
    let hi = last;
    if (join) {
      while (lo > 0 && shown.formats[lo - 1] & format) lo--;
      while (hi < count - 1 && shown.formats[hi + 1] & format) hi++;
    }
    if (join === 2) {
      // Also across spaces: "**a** b" with bold wanted on "b" becomes "**a b**". Bold or italic on a space shows
      // nothing, and this is the only way when the part starts or ends with an asterisk that is plain text.
      let j = lo;
      while (j > 0 && isBlank(chars[j - 1])) j--;
      if (j < lo && j > 0 && shown.formats[j - 1] & format) {
        for (let k = j; k < lo; k++) want[k] |= format;
        lo = j - 1;
        while (lo > 0 && shown.formats[lo - 1] & format) lo--;
      }
      j = hi;
      while (j < count - 1 && isBlank(chars[j + 1])) j++;
      if (j > hi && j < count - 1 && shown.formats[j + 1] & format) {
        for (let k = hi + 1; k <= j; k++) want[k] |= format;
        hi = j + 1;
        while (hi < count - 1 && shown.formats[hi + 1] & format) hi++;
      }
    }

    const dropped: Change[] = [];
    const kept: Span[] = [];
    for (const sp of shown.spans) {
      // A run of this format that lies on the rewritten stretch, or holds nothing but marks next to it.
      const from = lo > 0 ? at[lo - 1] : -1;
      const to = hi < count - 1 ? at[hi + 1] : line.length;
      if (sp.format === format && sp.open > from && sp.close < to) {
        dropped.push({ at: sp.open, remove: sp.len, insert: '' }, { at: sp.close, remove: sp.len, insert: '' });
      } else if (sp.format === format && sp.open < at[hi] && sp.close > at[lo]) {
        dropped.push({ at: sp.open, remove: sp.len, insert: '' }, { at: sp.close, remove: sp.len, insert: '' });
      } else kept.push(sp);
    }
    const droppedAt = (place: number) => dropped.find((d) => d.at === place);
    for (const sp of swapped) {
      const other = line[sp.open] === '_' ? '*' : '_';
      dropped.push({ at: sp.open, remove: 1, insert: other }, { at: sp.close, remove: 1, insert: other });
    }

    // The stretches to wrap: each run of characters that should have the format, cut where a kept run starts or ends
    // inside it with its other end outside, and without spaces at its ends.
    const stretches: {
      from: number;
      to: number;
      minOpen: number;
      maxClose: number;
    }[] = [];
    const addStretch = (from: number, to: number, minOpen: number, maxClose: number) => {
      while (from <= to && isBlank(chars[from])) from++;
      while (to >= from && isBlank(chars[to])) to--;
      if (from <= to) stretches.push({ from, to, minOpen, maxClose });
    };
    for (let k = lo; k <= hi; k++) {
      if (!(want[k] & format)) continue;
      let runEnd = k;
      while (runEnd < hi && want[runEnd + 1] & format) runEnd++;
      const cuts: { at: number; len: number }[] = [];
      for (const sp of kept) {
        const h = holds(sp);
        if (cutAll) {
          // Every run that starts or ends inside gets its own stretch on each side.
          if (sp.open > at[k] && sp.open < at[runEnd]) cuts.push({ at: sp.open, len: sp.len });
          if (sp.close > at[k] && sp.close < at[runEnd]) cuts.push({ at: sp.close, len: sp.len });
        } else if (h.from > k && h.from <= runEnd && h.to > runEnd) cuts.push({ at: sp.open, len: sp.len });
        else if (h.from < k && h.to >= k && h.to < runEnd) cuts.push({ at: sp.close, len: sp.len });
      }
      cuts.sort((x, y) => x.at - y.at);
      let from = k;
      let minOpen = 0;
      for (const cut of cuts) {
        let to = from - 1;
        while (to < runEnd && at[to + 1] < cut.at) to++;
        addStretch(from, to, minOpen, cut.at);
        from = to + 1;
        minOpen = cut.at + cut.len;
      }
      addStretch(from, runEnd, minOpen, line.length);
      k = runEnd;
    }

    // Where each stretch's two marks may go: anywhere in the gap of marks before its first character and after its
    // last one. Best first: where the selection starts or ends, then where a mark was, then next to the text.
    const order = (places: number[], best: number[]) => {
      const firstChoice = best.find((b) => places.includes(b)) ?? places[0];
      return [...places].sort((x, y) => Math.abs(x - firstChoice) - Math.abs(y - firstChoice));
    };
    const toWrite: MarkToWrite[] = [];
    for (const [n, st] of stretches.entries()) {
      const openFrom = Math.max(st.from > 0 ? at[st.from - 1] + 1 : 0, st.minOpen);
      const openTo = at[st.from];
      const closeFrom = at[st.to] + 1;
      const closeTo = Math.min(st.to < count - 1 ? at[st.to + 1] : line.length, st.maxClose);
      const opens: number[] = [];
      for (let place = openFrom; place <= openTo; place++) if (!insideMark(place)) opens.push(place);
      const closes: number[] = [];
      for (let place = closeFrom; place <= closeTo; place++) if (!insideMark(place)) closes.push(place);
      if (opens.length === 0 || closes.length === 0) return null;
      const wasOpen = opens.filter((place) => droppedAt(place));
      const wasClose = closes.filter((place) => droppedAt(place)).reverse();
      const startHere = st.from === first ? [Math.min(openTo, Math.max(openFrom, start))] : [];
      const endHere = st.to === last ? [Math.min(closeTo, Math.max(closeFrom, end))] : [];
      toWrite.push({
        places: order(opens, [...startHere, ...wasOpen, openTo]),
        stretch: n,
      });
      toWrite.push({
        places: order(closes, [...endHere, ...wasClose, closeFrom]),
        stretch: n,
      });
    }

    // Which kind of mark each stretch gets. Bold has one. Italic: underscores, then asterisks, then every mix (for
    // a few stretches).
    const kinds: string[][] = [];
    const addKinds = (k: string[]) => {
      if (!kinds.some((have) => have.join() === k.join())) kinds.push(k);
    };
    if (format === BOLD) addKinds(stretches.map(() => '**'));
    else {
      addKinds(stretches.map(() => '_'));
      addKinds(stretches.map(() => '*'));
      if (stretches.length <= 4)
        for (const mix of choices(
          stretches.map(() => ['_', '*']),
          16,
        ))
          addKinds(mix);
    }
    // Which places: the best of each; then all outermost or all innermost; then one mark moved at a time; then, for a
    // few marks, every combination.
    const placings: number[][] = [toWrite.map((w) => w.places[0])];
    const outer = (inner: boolean) =>
      toWrite.map((w, j) => ((j % 2 === 0) === inner ? Math.max(...w.places) : Math.min(...w.places)));
    placings.push(outer(false), outer(true));
    for (const [j, w] of toWrite.entries())
      for (const place of w.places.slice(1))
        placings.push(toWrite.map((other, i) => (i === j ? place : other.places[0])));
    if (toWrite.length <= 4)
      for (const combo of choices(
        toWrite.map((w) => w.places),
        200,
      ))
        placings.push(combo);

    const tried = new Set<string>();
    for (const kind of kinds) {
      for (const placing of placings) {
        const changes = dropped.slice();
        for (const [j, w] of toWrite.entries()) changes.push({ at: placing[j], remove: 0, insert: kind[w.stretch] });
        const text = withChanges(line, changes);
        if (text === null || text === line || tried.has(text)) continue;
        tried.add(text);
        if (!showsSame(showLine(text), chars, wanted, shown.links)) continue;
        const newStart = moved(start, changes, true);
        if (accept && !accept(text, newStart)) continue;
        return {
          line: text,
          start: newStart,
          end: Math.max(newStart, moved(end, changes, false)),
        };
      }
    }
    return null;
  };

  // The ways to try, the plainest first. When the format is added: joined with formatted text that touches the part,
  // then on its own, then joined across spaces. Then the same with a stretch for each side of every other run.
  const ways = (swapped: Span[]) => {
    for (const cutAll of [false, true]) {
      for (const join of add ? ([1, 0, 2] as const) : ([1] as const)) {
        const done = attempt(join, cutAll, swapped);
        if (done) return done;
      }
    }
    return null;
  };
  const plain = ways([]);
  if (plain || format !== BOLD) return plain;
  // Bold only: the italic runs on or next to the part, each with the other kind of mark, then all of them.
  const near = shown.spans.filter((sp) => {
    if (sp.format !== ITALIC) return false;
    const h = holds(sp);
    return h.to >= first - 1 && h.from <= last + 1;
  });
  for (const swapped of [...near.slice(0, 4).map((sp) => [sp]), near]) {
    const done = ways(swapped);
    if (done) return done;
  }
  return null;
}

/**
 * Bold or italic from the toolbar (`marker` says which: "**" or "_"). With a selection, the selected text on each
 * line (outside any list marker and surrounding spaces) gets the format; if all of it has the format already, the
 * format is taken away. With only a cursor, an empty pair of marks is put there with the cursor inside, so what is
 * typed next has the format; pressing again takes the empty pair away. Inside a run of the format, the cursor case
 * ends the run there and starts it again after, so what is typed next is without it.
 *
 * ARU-214: every edit is checked with the parser before it is made (see `formatPart`). The text never gets marks
 * that would show as typed, such as three asterisks the parser can't read, and a second press takes the format away
 * again. When no marks can give the wanted result (say, half of a link's text), the text stays as it is.
 *
 * ARU-208: an underscore next to a letter or digit is not a mark, so italic that starts or ends inside a word is
 * written with asterisks (`re*work*ed`). Underscores that are not marks are plain text and are never removed.
 */
export function toggleWrap(text: string, selection: Selection, marker: '**' | '_'): Edit {
  return pressFormat(text, selection, marker, 0);
}

/** `nested` counts the presses tried inside a press (see the empty pair below), so they can't go on for ever. */
function pressFormat(text: string, selection: Selection, marker: '**' | '_', nested: number): Edit {
  const sel = normalize(selection);
  const format = marker === '**' ? BOLD : ITALIC;

  if (sel.start === sel.end) {
    // ARU-219: with the cursor inside a mark (between the two asterisks of "**", or between a mark and its text) the
    // press is made only if it leaves every existing mark doing what it does. Else nothing changes.
    const unchanged = { text, selection: sel };
    const clean = (from: string, at: number, to: Edit & { emptied?: boolean }) =>
      to.emptied || leavesLineAsShown(from, at, to, format);
    const edit = pressAtCursor(text, sel, marker, nested);
    if (!clean(text, sel.start, edit)) return unchanged;
    const made = { text: edit.text, selection: edit.selection };
    if (nested > 0 || (made.text === text && made.selection.start === sel.start)) return made;
    // And a second press must be able to take the first one back: if it could do nothing, the first is not made.
    const back = pressAtCursor(made.text, made.selection, marker, 1);
    const undone =
      clean(made.text, made.selection.start, back) &&
      (back.text !== made.text || back.selection.start !== made.selection.start);
    return undone ? made : unchanged;
  }
  return pressOnSelection(text, sel, format);
}

/** A press with only a cursor. `emptied`: the press took out the empty pair that the press before it wrote. */
function pressAtCursor(text: string, sel: Selection, marker: '**' | '_', nested: number): Edit & { emptied?: boolean } {
  const format = marker === '**' ? BOLD : ITALIC;
  {
    // Work on a stand-in for the next typed letter, then take it out again: the cursor is left where it was.
    const at = wholeCharacters(text, sel.start, sel.start).end;
    const probe = text.slice(0, at) + 'x' + text.slice(at);
    const lineStart = probe.lastIndexOf('\n', at - 1) + 1;
    let lineEnd = probe.indexOf('\n', at);
    if (lineEnd === -1) lineEnd = probe.length;
    const line = probe.slice(lineStart, lineEnd);
    const from = contentStart(line);
    const inLine = at - lineStart;
    if (inLine < from) return { text, selection: sel };
    const content = line.slice(from);
    const shown = showLine(content);
    const range = shownRange(shown, inLine - from, inLine - from + 1);
    if (!range) return { text, selection: sel };
    // An empty pair of marks around the cursor: the second press takes it out again, when the pair is just what
    // the first press writes here. (Marks that look like an empty pair can be the marks of the text around them.)
    for (const mark of format === BOLD ? ['**'] : ['_', '*']) {
      const m = mark.length;
      if (nested >= 3 || at < m || text.slice(at - m, at) !== mark || text.slice(at, at + m) !== mark) continue;
      const emptied = text.slice(0, at - m) + text.slice(at + m);
      // ARU-219: not when the "pair" is the mark of text next to it.
      if (!pairIsEmpty(text, at, emptied, at - m)) continue;
      const first = pressFormat(emptied, { start: at - m, end: at - m }, marker, nested + 1);
      if (first.text === text && first.selection.start === at)
        return { text: emptied, selection: { start: at - m, end: at - m }, emptied: true };
    }
    const c = inLine - from;
    const before = content.slice(0, c) + content.slice(c + 1);
    const now = showLine(before);
    const result = (made: { line: string; start: number }) => {
      const cursor = lineStart + from + made.start;
      const newLine = made.line.slice(0, made.start) + made.line.slice(made.start + 1);
      return {
        text: probe.slice(0, lineStart + from) + newLine + probe.slice(lineEnd),
        selection: { start: cursor, end: cursor },
      };
    };
    const direct = () => {
      const done = formatPart(content, c, c + 1, format, !allFormatted(shown, range, format));
      return done && done.line[done.start] === 'x' ? result(done) : null;
    };
    // The usual case: a letter typed here leaves the rest of the line showing as it does.
    const letterOnly = <T>(list: T[]) => [...list.slice(0, range.first), ...list.slice(range.first + 1)];
    const usual = showsSame(now, letterOnly(shown.chars), letterOnly(shown.formats), letterOnly(shown.links));
    const made = usual ? direct() : null;
    if (made) return made;

    // A letter typed right here would itself change what the line shows (a letter next to an underscore mark stops
    // it being one), or no marks did it. Then the aim is the line as it shows now, plus the typed letter with the
    // format switched. The cursor may step over the marks next to it, and the marks are worked out with a quote
    // standing in for the letter (a quote may stand next to an underscore mark), then checked with the letter.
    if (contentStart(line.slice(0, inLine) + line.slice(inLine + 1)) !== from)
      return direct() ?? { text, selection: sel };
    let index = 0;
    while (index < now.at.length && now.at[index] < c) index++;
    let here = 0;
    for (const sp of now.spans) if (sp.open + sp.len <= c && c <= sp.close) here |= sp.format;
    const must = {
      chars: [...now.chars.slice(0, index), 'x', ...now.chars.slice(index)],
      formats: [...now.formats.slice(0, index), here ^ format, ...now.formats.slice(index)],
      links: [...now.links.slice(0, index), undefined, ...now.links.slice(index)],
    };
    const gapFrom = index > 0 ? now.at[index - 1] + 1 : 0;
    const gapTo = index < now.at.length ? now.at[index] : before.length;
    const places: number[] = [];
    for (let place = gapFrom; place <= gapTo; place++) places.push(place);
    places.sort((x, y) => Math.abs(x - c) - Math.abs(y - c));
    const typed = (into: string, place: number, letter: string) => into.slice(0, place) + letter + into.slice(place);
    const rightWithLetter = (made: string, place: number) =>
      made[place] === "'" &&
      showsSame(
        showLine(typed(made.slice(0, place) + made.slice(place + 1), place, 'x')),
        must.chars,
        must.formats,
        must.links,
      );
    for (const place of places) {
      // Moving the cursor over a mark is enough.
      if (place !== c && showsSame(showLine(typed(before, place, 'x')), must.chars, must.formats, must.links))
        return { text, selection: { start: lineStart + from + place, end: lineStart + from + place } };
    }
    for (const place of places) {
      const stood = formatPart(typed(before, place, "'"), place, place + 1, format, !(here & format), rightWithLetter);
      if (stood) return result(stood);
    }
    // Last, the letter as it would show when typed here, with the format switched.
    return (usual ? null : direct()) ?? { text, selection: sel };
  }
}

/** A press with text selected. Every edit is one that `formatPart` read back with the parser. */
function pressOnSelection(text: string, sel: Selection, format: number): Edit {
  // The selected part of each touched line, trimmed of spaces and of a list marker.
  const parts = touchedLines(text, sel)
    .map((line) => {
      const from = line.start + contentStart(text.slice(line.start, line.end));
      let start = Math.max(from, sel.start);
      let end = Math.max(start, Math.min(line.end, sel.end));
      while (start < end && isBlank(text[start])) start++;
      while (end > start && isBlank(text[end - 1])) end--;
      const content = text.slice(from, line.end);
      const whole = wholeCharacters(content, start - from, end - from);
      start = from + whole.start;
      end = from + whole.end;
      const range = end > start ? shownRange(showLine(content), start - from, end - from) : null;
      return { from, lineEnd: line.end, start, end, content, range };
    })
    .filter((p) => p.range);
  if (parts.length === 0) return { text, selection: sel };

  // Take the format away only when everything selected has it.
  const add = !parts.every((p) => allFormatted(showLine(p.content), p.range!, format));
  let out = '';
  let cursor = 0;
  let firstStart = sel.start;
  let lastEnd = sel.end;
  let changed = false;
  for (const [idx, p] of parts.entries()) {
    const done = formatPart(p.content, p.start - p.from, p.end - p.from, format, add) ?? {
      line: p.content,
      start: p.start - p.from,
      end: p.end - p.from,
    };
    if (done.line !== p.content) changed = true;
    out += text.slice(cursor, p.from) + done.line;
    const lineFrom = out.length - done.line.length;
    if (idx === 0) firstStart = lineFrom + done.start;
    lastEnd = lineFrom + done.end;
    cursor = p.lineEnd;
  }
  if (!changed) return { text, selection: sel };
  out += text.slice(cursor);
  // Keep the formatted text selected, so a second tap toggles it back.
  return {
    text: out,
    selection: { start: firstStart, end: Math.max(firstStart, lastEnd) },
  };
}

/**
 * Bulleted ("- ") or numbered ("1. ", "2. ", …) list on every line the selection touches. If all of them (ignoring
 * blank lines in a multi-line selection) already are that kind of list, the prefixes are removed; otherwise any other
 * list prefix is replaced.
 */
export function toggleList(text: string, selection: Selection, kind: 'bullets' | 'numbers'): Edit {
  const sel = normalize(selection);
  const lines = touchedLines(text, sel);
  const multi = lines.length > 1;
  const target = lines.filter((l) => !multi || text.slice(l.start, l.end).trim() !== '');
  if (target.length === 0) return { text, selection: sel };
  const re = kind === 'bullets' ? BULLET : NUMBER;
  const remove = target.every((l) => re.test(text.slice(l.start, l.end)));

  let out = text.slice(0, lines[0].start);
  let n = 0;
  let delta = 0;
  for (const [idx, l] of lines.entries()) {
    const line = text.slice(l.start, l.end);
    let next = line;
    if (target.includes(l)) {
      const stripped = line.replace(LIST_PREFIX, '');
      next = remove ? stripped : (kind === 'bullets' ? '- ' : `${++n}. `) + stripped;
    }
    delta += next.length - line.length;
    out += next + (idx < lines.length - 1 ? '\n' : '');
  }
  out += text.slice(lines[lines.length - 1].end);
  // One line: the cursor moves with the text (never before the line start). Several: select the changed block.
  const lineStart = lines[0].start;
  const selStart = multi ? lineStart : Math.max(lineStart, sel.start + delta);
  const selEnd = multi ? lines[lines.length - 1].end + delta : Math.max(lineStart, sel.end + delta);
  return { text: out, selection: { start: selStart, end: Math.max(selStart, selEnd) } };
}

/**
 * Turns the selection into a link: `[selection](url)`; with only a cursor, inserts `[url](url)`. The URL must be
 * http/https; returns an error message otherwise (the text is unchanged).
 */
export function insertLink(text: string, selection: Selection, url: string): Edit | { error: string } {
  const href = url.trim();
  if (!isWebUrl(href)) return { error: 'Enter a web link starting with http:// or https://' };
  const sel = normalize(selection);
  const selected = text.slice(sel.start, sel.end).trim();
  if (selected.includes('\n')) return { error: 'Select text on one line to make a link' };
  const label = (selected || href).replace(/[[\]]/g, '');
  const link = `[${label}](${href})`;
  const out = text.slice(0, sel.start) + link + text.slice(sel.end);
  const end = sel.start + link.length;
  return { text: out, selection: { start: end, end } };
}

/** "9,250 / 10,000" once the notes reach NOTES_COUNTER_FROM characters, otherwise null. */
export function notesCounter(length: number) {
  if (length < NOTES_COUNTER_FROM) return null;
  const fmt = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${fmt(length)} / ${fmt(NOTES_MAX)}`;
}
