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
const LINK = /^\[([^\]\n]+)\]\(([^)\s]+)\)/;

/** Only web links open (same rule as a meeting's location). */
export function isWebUrl(url: string | undefined): url is string {
  return !!url && /^https?:\/\/\S+$/i.test(url.trim());
}

/** Inline formatting of one line. Unclosed markers stay as plain text. */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let plain = '';
  const flush = () => {
    if (plain) out.push({ type: 'text', text: plain });
    plain = '';
  };
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    if (rest.startsWith('**')) {
      const close = text.indexOf('**', i + 2);
      if (close > i + 2) {
        flush();
        out.push({ type: 'bold', children: parseInline(text.slice(i + 2, close)) });
        i = close + 2;
        continue;
      }
    } else if (rest[0] === '_' || rest[0] === '*') {
      const marker = rest[0];
      // ARU-208: an underscore inside a word is never a mark, so "snake_case_names" keeps its underscores.
      const close = marker === '*' || underscoreOpens(text, i) ? findSingle(text, marker, i + 1) : -1;
      if (close > i + 1 && text[i + 1] !== ' ' && text[close - 1] !== ' ') {
        flush();
        out.push({ type: 'italic', children: parseInline(text.slice(i + 1, close)) });
        i = close + 1;
        continue;
      }
    } else if (rest[0] === '[') {
      const m = LINK.exec(rest);
      if (m && isWebUrl(m[2])) {
        flush();
        out.push({ type: 'link', text: m[1], url: m[2] });
        i += m[0].length;
        continue;
      }
    }
    plain += text[i];
    i += 1;
  }
  flush();
  return out;
}

// ARU-208: letters, digits and their accents in any language (Russian and Kazakh included). The bundled Hermes
// compiler accepts these Unicode property escapes.
const WORD_CHAR = /[\p{L}\p{N}]/u;
const MARK_CHAR = /\p{M}/u;

/** The whole character (never half of a surrogate pair) that ends just before `i`, or ''. */
function charBefore(text: string, i: number) {
  if (i <= 0) return '';
  const low = text.charCodeAt(i - 1);
  if (i >= 2 && low >= 0xdc00 && low <= 0xdfff) {
    const high = text.charCodeAt(i - 2);
    if (high >= 0xd800 && high <= 0xdbff) return text.slice(i - 2, i);
  }
  return text[i - 1];
}

/** Is the character before `i` a letter or digit? Accents and other marks belong to the character they sit on. */
function wordBefore(text: string, i: number) {
  let j = i;
  for (;;) {
    const c = charBefore(text, j);
    if (c === '') return false;
    if (!MARK_CHAR.test(c)) return WORD_CHAR.test(c);
    j -= c.length;
  }
}

function wordAt(text: string, i: number) {
  const code = text.codePointAt(i);
  return code !== undefined && WORD_CHAR.test(String.fromCodePoint(code));
}

const blankOrEnd = (c: string | undefined) => c === undefined || /\s/.test(c);

/**
 * ARU-208: can the "_" at `i` start italic? Only when no letter or digit comes before it, it is not next to another
 * "_", and the italic text does not start with a space.
 */
export function underscoreOpens(text: string, i: number) {
  return text[i - 1] !== '_' && text[i + 1] !== '_' && !blankOrEnd(text[i + 1]) && !wordBefore(text, i);
}

/** ARU-208: can the "_" at `i` end italic? The mirror of `underscoreOpens`: no letter or digit after it. */
export function underscoreCloses(text: string, i: number) {
  return text[i - 1] !== '_' && text[i + 1] !== '_' && i > 0 && !blankOrEnd(text[i - 1]) && !wordAt(text, i + 1);
}

/** Can the "*" at `i` be one side of `*italic*`? Not when it is part of "**". */
const singleStar = (text: string, i: number) => text[i] === '*' && text[i - 1] !== '*' && text[i + 1] !== '*';

/**
 * Next single marker at or after `from` that can close italic, or -1: a "*" that is not part of "**", or (ARU-208) a
 * "_" with no letter or digit after it, so `_snake_case_` is one italic run.
 */
function findSingle(text: string, marker: string, from: number) {
  for (let j = from; j < text.length; j++) {
    if (text[j] !== marker) continue;
    if (marker === '*' ? !singleStar(text, j) : !underscoreCloses(text, j)) continue;
    return j;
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
      last.lines.push(parseInline(line));
    } else {
      if (last?.type === 'paragraph') blocks.pop();
      blocks.push({ type: 'paragraph', lines: [parseInline(line)] });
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

/**
 * Bold (`**`) or italic (`_`). With only a cursor, inserts an empty pair with the cursor inside, or removes an empty
 * pair around the cursor. With a selection, wraps the selected text on each line (outside any list prefix and
 * surrounding spaces); if every selected part is already wrapped (inside or just outside the selection), unwraps.
 *
 * ARU-208: an underscore next to a letter or digit is not a mark, so italic that starts or ends inside a word is
 * written with asterisks (`re*work*ed`), which do work there. Underscores that are not marks count as plain text:
 * they never make a part "already italic", and they are never removed.
 */
export function toggleWrap(text: string, selection: Selection, marker: '**' | '_'): Edit {
  const sel = normalize(selection);
  const m = marker.length;
  const italic = marker === '_';
  if (sel.start === sel.end) {
    const at = sel.start;
    const emptyPair = (mark: string) => text.slice(at - m, at) === mark && text.slice(at, at + m) === mark;
    // "*|*" is an empty italic pair, but "**|**" is an empty bold pair: Italic there adds its own pair inside.
    const emptyStars = italic && emptyPair('*') && text[at - 2] !== '*' && text[at + 1] !== '*';
    if (emptyPair(marker) || emptyStars) {
      return { text: text.slice(0, at - m) + text.slice(at + m), selection: { start: at - m, end: at - m } };
    }
    const besideWord = wordBefore(text, at) || wordAt(text, at) || text[at - 1] === '_' || text[at] === '_';
    const mark = italic && besideWord ? '*' : marker;
    return { text: text.slice(0, at) + mark + mark + text.slice(at), selection: { start: at + m, end: at + m } };
  }

  // The selected part of each touched line, trimmed of spaces and (at the line start) of a list prefix.
  const parts = touchedLines(text, sel)
    .map((line) => {
      let start = Math.max(line.start, sel.start);
      let end = Math.min(line.end, sel.end);
      if (start === line.start) {
        const prefix = LIST_PREFIX.exec(text.slice(line.start, line.end));
        if (prefix) start = Math.min(end, line.start + prefix[0].length);
      }
      while (start < end && /\s/.test(text[start])) start++;
      while (end > start && /\s/.test(text[end - 1])) end--;
      return { start, end };
    })
    .filter((p) => p.end > p.start);
  if (parts.length === 0) return { text, selection: sel };

  type Part = { start: number; end: number };
  // Do the characters at `open` and `close` wrap the text between them in this format?
  const isPair = (open: number, close: number) => {
    if (!italic) return text.slice(open, open + m) === marker && text.slice(close, close + m) === marker;
    if (text[open] === '_') return text[close] === '_' && underscoreOpens(text, open) && underscoreCloses(text, close);
    return singleStar(text, open) && singleStar(text, close);
  };
  const wrappedInside = (p: Part) => p.end - p.start >= 2 * m + 1 && isPair(p.start, p.end - m);
  const wrappedOutside = (p: Part) => p.start >= m && isPair(p.start - m, p.end);
  // Italic uses "_" where the parser reads it as a mark: at word edges, and not next to another underscore.
  const markFor = (p: Part) => {
    if (!italic) return marker;
    const atEdges = !wordBefore(text, p.start) && !wordAt(text, p.end);
    const besideUnderscore = [p.start - 1, p.start, p.end - 1, p.end].some((i) => text[i] === '_');
    return atEdges && !besideUnderscore ? '_' : '*';
  };

  const unwrap = parts.every((p) => wrappedInside(p) || wrappedOutside(p));
  let out = '';
  let cursor = 0;
  let delta = 0;
  let firstStart = sel.start;
  let lastEnd = sel.end;
  for (const [idx, p] of parts.entries()) {
    if (unwrap && wrappedInside(p)) {
      out += text.slice(cursor, p.start) + text.slice(p.start + m, p.end - m);
      cursor = p.end;
      if (idx === 0) firstStart = p.start + delta;
      lastEnd = p.end + delta - 2 * m;
      delta -= 2 * m;
    } else if (unwrap) {
      out += text.slice(cursor, p.start - m) + text.slice(p.start, p.end);
      cursor = p.end + m;
      if (idx === 0) firstStart = p.start - m + delta;
      lastEnd = p.end + delta - m;
      delta -= 2 * m;
    } else {
      const mark = markFor(p);
      out += text.slice(cursor, p.start) + mark + text.slice(p.start, p.end) + mark;
      cursor = p.end;
      if (idx === 0) firstStart = p.start + delta + m;
      lastEnd = p.end + delta + m;
      delta += 2 * m;
    }
  }
  out += text.slice(cursor);
  // Keep the formatted text selected, so a second tap toggles it back.
  return { text: out, selection: { start: firstStart, end: Math.max(firstStart, lastEnd) } };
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
