// ARU-195 QA round 3, after the ARU-213 (limit), ARU-214 (Bold / Italic marks) and ARU-215 (AC 7, second revision)
// fixes. QA's own checks, written without the dev's helpers for what a line shows: the oracle here is `parseInline`
// (what MarkdownText draws) and the real `Intl.Segmenter`, never the toolbar's own `showLine`.
//   - ARU-213: random edits at a limit never change text outside the edited place, with both counting paths;
//   - ARU-214: Bold / Italic pressed on random text, once and twice, on a selection and at the cursor;
//   - ARU-215: the 14 example rows as drawn, as the card's plain text, and a link's exact address.
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Linking } from 'react-native';

import { MarkdownEditor } from '@/components/MarkdownEditor';
import { MarkdownText } from '@/components/MarkdownText';
import { fitEdit, type Inline, markdownToPlainText, parseInline, toggleWrap } from '@/lib/markdown';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

// ---------------------------------------------------------------------------------------------------------------
// Helpers (QA's own)

/** mulberry32: the same seed gives the same cases. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T,>(r: () => number, list: T[]) => list[Math.floor(r() * list.length)];

type SegmenterCtor = new (l: undefined, o: { granularity: 'grapheme' }) => {
  segment(t: string): Iterable<{ index: number; segment: string }>;
};
const IntlWithSegmenter = Intl as unknown as { Segmenter: SegmenterCtor | undefined };
const RealSegmenter = IntlWithSegmenter.Segmenter as SegmenterCtor;
const graphemes = new RealSegmenter(undefined, { granularity: 'grapheme' });
/** What the user sees as characters, counted by the browser's own rule (not by the app). */
const seen = (text: string) => [...graphemes.segment(text)].length;
/** Places between visible characters. */
const edges = (text: string) => [...[...graphemes.segment(text)].map((g) => g.index), text.length];
const brokenEmoji = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

const LIST_MARKER = /^(\s*)(?:[-*•]|\d{1,4}[.)]) /;
type Cell = { c: string; f: number; url?: string };
/** One line as drawn: every UTF-16 unit with bold (1) / italic (2) and its link. Spaces carry no format. */
function drawn(line: string): Cell[] {
  const out: Cell[] = [];
  const walk = (nodes: Inline[], f: number) => {
    for (const n of nodes) {
      if (n.type === 'text' || n.type === 'link')
        for (let i = 0; i < n.text.length; i++)
          out.push({ c: n.text[i], f: /\s/.test(n.text[i]) ? 0 : f, url: n.type === 'link' ? n.url : undefined });
      else walk(n.children, f | (n.type === 'bold' ? 1 : 2));
    }
  };
  walk(parseInline(line.replace(LIST_MARKER, '')), 0);
  return out;
}
const picture = (text: string) =>
  text
    .split('\n')
    .map((line) =>
      drawn(line)
        .map((x) => `${x.c}${x.f || ''}${x.url ? `<${x.url}>` : ''}`)
        .join('·'),
    )
    .join(' ⏎ ');
const italics = (nodes: Inline[], found: string[] = []): string[] => {
  const text = (list: Inline[]): string =>
    list.map((n) => (n.type === 'text' || n.type === 'link' ? n.text : text(n.children))).join('');
  for (const n of nodes) {
    if (n.type === 'italic') found.push(text(n.children));
    if (n.type === 'bold' || n.type === 'italic') italics(n.children, found);
  }
  return found;
};

// ---------------------------------------------------------------------------------------------------------------
// ARU-213

describe.each(['Intl.Segmenter', 'the fallback without Intl.Segmenter'])(
  'ARU-213: an edit at the limit never changes text the user did not touch (%s)',
  (mode) => {
    beforeAll(() => {
      if (mode !== 'Intl.Segmenter') IntlWithSegmenter.Segmenter = undefined;
    });
    afterAll(() => {
      IntlWithSegmenter.Segmenter = RealSegmenter;
    });

    const PIECES = ['a', 'b', 'я', 'қ', ' ', '\n', '😀', '😁', '🇰🇿', '👨‍👩‍👧', '👍🏽', 'e\u0301', '**', '_', '- ', '1️⃣'];
    const text = (r: () => number, visible: number) => {
      let s = '';
      while (seen(s) < visible) s += pick(r, PIECES);
      // Cut back to exactly `visible` characters, on a whole character.
      return s.slice(0, edges(s)[visible]);
    };

    it.each([
      ['visible', 20261130],
      ['units', 20261201],
    ] as const)('4,000 random inserts and replacements, counted by %s characters', (by, seed) => {
      const r = random(seed);
      const size = (s: string) => (by === 'visible' ? seen(s) : s.length);
      let refusedSome = 0;
      for (let i = 0; i < 4000; i++) {
        const max = 30 + Math.floor(r() * 30);
        // From a little under the limit to a little over it (an old, longer text).
        const prev = text(r, max - 4 + Math.floor(r() * 8));
        const places = edges(prev);
        const a = pick(r, places);
        const b = r() < 0.6 ? a : pick(r, places);
        const [from, to] = [Math.min(a, b), Math.max(a, b)];
        const added = text(r, Math.floor(r() * 9));
        const next = prev.slice(0, from) + added + prev.slice(to);
        // The field reports the selection before the change, after it, or (some phones) not in time.
        const selection = pick(r, [{ start: from, end: to }, { start: from + added.length, end: from + added.length }, undefined]);
        const fitted = fitEdit(prev, next, max, by, selection);
        const context = JSON.stringify({ prev, from, to, added, max, selection, got: fitted });

        if (size(next) <= max || size(next) <= size(prev)) {
          // It fits, or it does not make the text longer: taken as it is.
          expect(`${fitted.text}|${fitted.refused}|${context}`).toBe(`${next}|false|${context}`);
          continue;
        }
        refusedSome++;
        expect(`${fitted.refused}|${context}`).toBe(`true|${context}`);
        // Never longer than before unless it fits; never past the limit when the text was within it.
        if (size(prev) > max) expect(`${fitted.text}|${context}`).toBe(`${prev}|${context}`);
        else expect(`${size(fitted.text) <= max}|${context}`).toBe(`true|${context}`);
        // Text before and after the edited place is untouched: the result is prev with [from, to) replaced by a
        // start of what was added (or prev itself when nothing fits).
        // (The same change can be read at more than one place, "-" put in before "-": any reading will do.)
        let untouched = fitted.text === prev;
        for (let p = 0; !untouched && p + (to - from) <= prev.length; p++) {
          const q = p + (to - from);
          if (prev.slice(0, p) + next.slice(p, next.length - (prev.length - q)) + prev.slice(q) !== next) continue;
          const put = next.slice(p, next.length - (prev.length - q));
          const kept = fitted.text.slice(p, fitted.text.length - (prev.length - q));
          untouched = fitted.text === prev.slice(0, p) + kept + prev.slice(q) && put.startsWith(kept);
        }
        expect(`${untouched}|${context}`).toBe(`true|${context}`);
        // Never half an emoji, and the cursor is a real place in the text.
        expect(`${brokenEmoji.test(fitted.text)}|${context}`).toBe(`false|${context}`);
        expect(fitted.cursor).toBeGreaterThanOrEqual(0);
        expect(fitted.cursor).toBeLessThanOrEqual(fitted.text.length);
      }
      expect(refusedSome).toBeGreaterThan(500);
    });

    it('the editor: typing, pasting, replacing a selection and autocorrect at the limit leave the rest whole', async () => {
      const MAX = 60;
      const changes: string[] = [];
      function Harness({ start }: { start: string }) {
        const [value, setValue] = useState(start);
        return (
          <MarkdownEditor
            testID="field"
            value={value}
            maxLength={MAX}
            countBy="visible"
            limitMessage="TOO LONG"
            onChange={(t) => {
              changes.push(t);
              setValue(t);
            }}
          />
        );
      }
      const base = 'HEAD-' + 'a'.repeat(20) + '|MID|' + '😀'.repeat(20) + 'TAILTAIL..'; // 60 visible, 80 units
      expect(seen(base)).toBe(MAX);
      const field = () => screen.getByTestId('field');
      const select = (start: number, end = start) =>
        fireEvent(field(), 'selectionChange', { nativeEvent: { selection: { start, end } } });
      const change = (next: string) => fireEvent.changeText(field(), next);
      const put = (at: number, added: string, removed = 0) => base.slice(0, at) + added + base.slice(at + removed);
      await render(<Harness start={base} />);

      // Typing a letter, an emoji and a line break at five places: refused, message shown.
      for (const at of [0, 5, 27, 70, base.length])
        for (const typed of ['X', '😁', '\n', ' ']) {
          await select(at);
          await change(put(at, typed));
          expect(field().props.value).toBe(base);
          expect(screen.getByText('TOO LONG')).toBeTruthy();
          expect(field().props.selection).toEqual({ start: at, end: at });
        }
      // A paste in the middle: refused whole when nothing fits.
      await select(27);
      await change(put(27, 'PASTED-20-CHARS-HERE'));
      expect(field().props.value).toBe(base);
      // A paste over the 5 selected characters of "|MID|": 5 pasted characters take their place.
      await select(25, 30);
      await change(put(25, 'PASTED-20-CHARS-HERE', 5));
      expect(field().props.value).toBe(put(25, 'PASTE', 5));
      expect(screen.getByText('TOO LONG')).toBeTruthy();
      // Autocorrect swaps a word for a longer one: the text around the word stays whole.
      const withWord = put(25, ' cant', 5);
      await change(withWord);
      expect(field().props.value).toBe(withWord);
      expect(screen.queryByText('TOO LONG')).toBeNull();
      await select(26, 30);
      await change(withWord.slice(0, 26) + "can't" + withWord.slice(30));
      expect(field().props.value.slice(0, 26)).toBe(withWord.slice(0, 26));
      expect(field().props.value.slice(-50)).toBe(withWord.slice(-50));
      expect(seen(field().props.value)).toBe(MAX);
      // The toolbar at the limit changes nothing.
      const before = field().props.value;
      await select(0, 4);
      await fireEvent.press(screen.getByLabelText('Bold'));
      await fireEvent.press(screen.getByLabelText('Italic'));
      await fireEvent.press(screen.getByLabelText('Bulleted list'));
      expect(field().props.value).toBe(before);
      expect(screen.getByText('TOO LONG')).toBeTruthy();
      // Nothing the editor ever passed on was over the limit or held half an emoji.
      for (const t of changes) {
        expect(seen(t)).toBeLessThanOrEqual(MAX);
        expect(brokenEmoji.test(t)).toBe(false);
      }
    });

    it('the editor: a text already over the limit opens whole and can only get shorter', async () => {
      const MAX = 40;
      function Harness() {
        const [value, setValue] = useState('😀'.repeat(30) + 'b'.repeat(20)); // 50 visible
        return <MarkdownEditor testID="field" value={value} maxLength={MAX} countBy="visible" limitMessage="TOO LONG" onChange={setValue} />;
      }
      await render(<Harness />);
      const field = () => screen.getByTestId('field');
      const start = field().props.value as string;
      expect(seen(start)).toBe(50);
      expect(field().props.maxLength).toBeUndefined();
      await fireEvent.changeText(field(), start.slice(0, 10) + 'X' + start.slice(10));
      expect(field().props.value).toBe(start);
      expect(screen.getByText('TOO LONG')).toBeTruthy();
      // The same length (one character replaced) and shorter both work.
      await fireEvent.changeText(field(), 'Z' + start.slice(2));
      expect(field().props.value).toBe('Z' + start.slice(2));
      await fireEvent.changeText(field(), start.slice(0, 70));
      expect(field().props.value).toBe(start.slice(0, 70));
      expect(seen(field().props.value)).toBe(MAX);
    });
  },
);

// ---------------------------------------------------------------------------------------------------------------
// ARU-214

describe('ARU-214: Bold and Italic write marks that draw as meant, and a second press takes them away', () => {
  const WORDS = [
    'a', 'ab', 'word', 're', 'курс', 'қазақ', 'x1', '2026', 'init.py', 'e.com', 'a/b', '(q)', '«ж»', '😀', '👍🏽',
    'it’s', '—', 'user@x.kz', 'www.s.kz', 'https://e.com/a', 'C#', 'a-b', '.', ',', '!', '?', ':', ';', '"q"',
  ]; // prettier-ignore
  function plain(r: () => number, lines: boolean) {
    let s = '';
    const n = 1 + Math.floor(r() * 6);
    for (let i = 0; i < n; i++) {
      s += pick(r, WORDS);
      const k = r();
      if (i < n - 1)
        s += k < 0.6 ? ' ' : k < 0.75 ? '' : k < 0.85 && lines ? '\n' : k < 0.9 && lines ? '\n- ' : k < 0.93 && lines ? '\n1. ' : '  ';
    }
    return lines && r() < 0.15 ? `- ${s}` : s;
  }
  /** Offsets of each line's text after its list marker. */
  const lineStarts = (text: string) => {
    const out: { from: number; line: string }[] = [];
    let at = 0;
    for (const line of text.split('\n')) {
      out.push({ from: at + (LIST_MARKER.exec(line)?.[0].length ?? 0), line });
      at += line.length + 1;
    }
    return out;
  };
  /** What plain text (no marks in it) must show after a press on [s, e): the format on the ink selected, only. */
  function wantedOnPlain(text: string, s: number, e: number, format: number) {
    return lineStarts(text)
      .map(({ from, line }) => {
        const body = line.replace(LIST_MARKER, '');
        const ink: number[] = [];
        for (let k = 0; k < body.length; k++) if (from + k >= s && from + k < e && !/\s/.test(body[k])) ink.push(k);
        return [...body]
          .join('')
          .split('')
          .map((c, k) => `${c}${!/\s/.test(c) && ink.length && k >= ink[0] && k <= ink[ink.length - 1] ? format : ''}`)
          .join('·');
      })
      .join(' ⏎ ');
  }

  it('6,000 plain texts with a random selection: the selection gets the format, nothing else changes, no mark shows, and a second press gives the same text back', () => {
    const r = random(20261130);
    let pressed = 0;
    for (let i = 0; i < 6000; i++) {
      const text = plain(r, i % 3 === 0);
      const places = edges(text);
      const a = pick(r, places);
      const b = pick(r, places);
      if (a === b) continue;
      const [s, e] = [Math.min(a, b), Math.max(a, b)];
      const marker = r() < 0.5 ? '**' : '_';
      const format = marker === '**' ? 1 : 2;
      const hasInk = lineStarts(text).some(({ from, line }) =>
        [...line.replace(LIST_MARKER, '')].join('').split('').some((c, k) => from + k >= s && from + k < e && !/\s/.test(c)),
      );
      const first = toggleWrap(text, { start: s, end: e }, marker);
      const context = JSON.stringify({ text, s, e, marker, first });
      if (!hasInk) {
        expect(`${first.text}|${context}`).toBe(`${text}|${context}`);
        continue;
      }
      pressed++;
      expect(`${picture(first.text)}|${context}`).toBe(`${wantedOnPlain(text, s, e, format)}|${context}`);
      const second = toggleWrap(first.text, first.selection, marker);
      expect(`${second.text}|${context}`).toBe(`${text}|${context}`);
    }
    expect(pressed).toBeGreaterThan(4000);
  });

  it('4,000 plain texts at the cursor: the next typed letter has the format and nothing else changes; pressed twice, the text is as it was', () => {
    const r = random(77);
    let pressed = 0;
    for (let i = 0; i < 4000; i++) {
      const text = plain(r, i % 4 === 0);
      const at = pick(r, edges(text));
      const marker = r() < 0.5 ? '**' : '_';
      const format = marker === '**' ? 1 : 2;
      const line = lineStarts(text).filter((l) => l.from - (LIST_MARKER.exec(l.line)?.[0].length ?? 0) <= at).pop()!;
      // Inside a list marker a typed letter ends the list item; not this test.
      if (at < line.from) continue;
      pressed++;
      const first = toggleWrap(text, { start: at, end: at }, marker);
      const context = JSON.stringify({ text, at, marker, first });
      expect(first.selection.start).toBe(first.selection.end);
      const typed = first.text.slice(0, first.selection.start) + 'Z' + first.text.slice(first.selection.start);
      const wanted = wantedOnPlain(text.slice(0, at) + 'Z' + text.slice(at), at, at + 1, format);
      expect(`${picture(typed)}|${context}`).toBe(`${wanted}|${context}`);
      const second = toggleWrap(first.text, first.selection, marker);
      expect(`${second.text}|${context}`).toBe(`${text}|${context}`);
    }
    expect(pressed).toBeGreaterThan(3500);
  });

  it('5,000 chains of up to five presses on text that already holds marks: every press draws right or changes nothing, and never adds or drops a character', () => {
    const r = random(4242);
    let presses = 0;
    let nothing = 0;
    let undone = 0;
    for (let i = 0; i < 5000; i++) {
      let text = plain(r, false);
      for (let step = 0; step < 5; step++) {
        const places = edges(text);
        const a = pick(r, places);
        const b = pick(r, places);
        if (a === b) continue;
        const [s, e] = [Math.min(a, b), Math.max(a, b)];
        const marker = r() < 0.5 ? '**' : '_';
        const before = picture(text);
        const next = toggleWrap(text, { start: s, end: e }, marker);
        const context = JSON.stringify({ text, s, e, marker, next });
        if (next.text === text) {
          // Only marks or spaces selected: there is nothing to format.
          if (/[^\s*_]/.test(text.slice(s, e))) {
            presses++;
            nothing++;
          }
          continue;
        }
        presses++;
        // The same characters in the same order: no mark became visible and none of the text went missing.
        expect(`${drawn(next.text).map((x) => x.c).join('')}|${context}`).toBe(`${drawn(text).map((x) => x.c).join('')}|${context}`);
        // And the press did change what is drawn.
        expect(`${picture(next.text) !== before}|${context}`).toBe(`true|${context}`);
        // A second press on the selection it left draws the line as it was, when the first press was a plain
        // "all on" or "all off".
        const format = marker === '**' ? 1 : 2;
        const cells = drawn(text);
        const after = drawn(next.text);
        const changed = cells.map((x, k) => (x.f !== after[k].f ? k : -1)).filter((k) => k >= 0);
        const gained = changed.every((k) => (after[k].f & format) !== 0 && (cells[k].f & format) === 0);
        const lost = changed.every((k) => (after[k].f & format) === 0 && (cells[k].f & format) !== 0);
        // One press only ever puts the format on, or only ever takes it off.
        expect(`${gained || lost}|${context}`).toBe(`true|${context}`);
        // A second press on the selection it left: what the first press changed is drawn as it was before.
        const back = toggleWrap(next.text, next.selection, marker);
        if (back.text !== next.text) {
          const again = drawn(back.text);
          expect(`${again.map((x) => x.c).join('')}|${context}`).toBe(`${cells.map((x) => x.c).join('')}|${context}`);
          expect(`${changed.every((k) => again[k].f === cells[k].f)}|${context}|${back.text}`).toBe(`true|${context}|${back.text}`);
        } else undone++;
        text = next.text;
      }
    }
    expect(presses).toBeGreaterThan(15000);
    // Presses that do nothing (the selection cuts through marks packed tight) stay rare.
    expect(nothing / presses).toBeLessThan(0.01);
    // A second press that does nothing is rare too.
    expect(undone / presses).toBeLessThan(0.01);
  });

  // ARU-219 (added with the fix; the tests above are unchanged): the same random texts, with the cursor and the
  // selection edges put inside marks. Oracle: `parseInline` only.
  it('ARU-219: 8,000 texts that hold marks, the cursor inside a mark: no character is lost, text keeps its formats, the next letter has the format switched, and a second press takes it back', () => {
    const r = random(219);
    const strip = (t: string) => t.replace(/[*_]/g, '');
    const ink = (cells: Cell[]) => cells.filter((x) => !/[*_\s]/.test(x.c)).map((x) => `${x.c}${x.f || ''}${x.url ? `<${x.url}>` : ''}`).join('·');
    /** The line with "Ω" typed at `at`: the letter's cell and the rest of the text. No word above holds "Ω". */
    const typedAt = (t: string, at: number) => {
      const cells = drawn(t.slice(0, at) + 'Ω' + t.slice(at));
      const letter = cells.find((x) => x.c === 'Ω');
      return { letter, rest: ink(cells.filter((x) => x !== letter)) };
    };
    let pressed = 0;
    let applied = 0;
    let known = 0;
    let notBack = 0;
    for (let i = 0; i < 8000; i++) {
      let text = plain(r, false);
      for (let step = 0; step < 3; step++) {
        const a = pick(r, edges(text));
        const b = pick(r, edges(text));
        if (a !== b) text = toggleWrap(text, { start: Math.min(a, b), end: Math.max(a, b) }, r() < 0.5 ? '**' : '_').text;
      }
      const inside = edges(text).filter((p) => /[*_]/.test(text[p - 1] ?? '') || /[*_]/.test(text[p] ?? ''));
      if (inside.length === 0) continue;
      const at = pick(r, inside);
      const marker = r() < 0.5 ? '**' : '_';
      const format = marker === '**' ? 1 : 2;
      pressed++;
      const before = ink(drawn(text));
      const first = toggleWrap(text, { start: at, end: at }, marker);
      const context = JSON.stringify({ text, at, marker, first });
      expect(first.selection.start).toBe(first.selection.end);
      // Nothing but marks is ever added or taken out.
      expect(`${strip(first.text)}|${context}`).toBe(`${strip(text)}|${context}`);
      if (first.text === text && first.selection.start === at) continue;
      applied++;
      // As saved right now (nothing typed): no text has a format it did not have before the press.
      const was = drawn(text).filter((x) => !/[*_\s]/.test(x.c));
      const now = drawn(first.text).filter((x) => !/[*_\s]/.test(x.c));
      expect(`${now.map((x) => x.c).join('')}|${context}`).toBe(`${was.map((x) => x.c).join('')}|${context}`);
      expect(`${now.every((x, k) => (x.f & ~was[k].f) === 0)}|${context}`).toBe(`true|${context}`);
      // With the next letter typed: all other text is drawn exactly as before the press.
      const typed = typedAt(first.text, first.selection.start);
      expect(`${typed.rest}|${context}`).toBe(`${before}|${context}`);
      // Where a letter typed at the old cursor leaves the text as it is, the press switched that letter's format.
      const plainLetter = typedAt(text, at);
      const here = plainLetter.rest === before && plainLetter.letter ? plainLetter.letter.f : null;
      if (here !== null) {
        known++;
        expect(`${((typed.letter?.f ?? 0) & format) !== 0}|${context}`).toBe(`${(here & format) === 0}|${context}`);
      }
      // The second press does something, loses nothing, and gives the text back or draws it as it was.
      const second = toggleWrap(first.text, first.selection, marker);
      const both = JSON.stringify({ text, at, marker, first, second });
      expect(`${second.text !== first.text || second.selection.start !== first.selection.start}|${both}`).toBe(`true|${both}`);
      expect(`${strip(second.text)}|${both}`).toBe(`${strip(text)}|${both}`);
      if (second.text === text) continue;
      const again = typedAt(second.text, second.selection.start);
      if (again.rest !== before || (here !== null && ((again.letter?.f ?? 0) & format) !== (here & format))) notBack++;
    }
    expect(pressed).toBeGreaterThan(6000);
    expect(applied).toBeGreaterThan(2000);
    expect(known).toBeGreaterThan(1000);
    expect(notBack / applied).toBeLessThan(0.001);
  });

  it('ARU-219: 6,000 texts that hold marks, a selection edge inside a mark: the press draws right or changes nothing, never adds or drops a character, and a second press draws the line as it was', () => {
    const r = random(2190);
    let pressed = 0;
    let changedCount = 0;
    for (let i = 0; i < 6000; i++) {
      let text = plain(r, false);
      for (let step = 0; step < 2; step++) {
        const a = pick(r, edges(text));
        const b = pick(r, edges(text));
        if (a !== b) text = toggleWrap(text, { start: Math.min(a, b), end: Math.max(a, b) }, r() < 0.5 ? '**' : '_').text;
      }
      const inside = edges(text).filter((p) => /[*_]/.test(text[p - 1] ?? '') || /[*_]/.test(text[p] ?? ''));
      if (inside.length === 0) continue;
      const a = pick(r, inside);
      const b = r() < 0.5 ? pick(r, inside) : pick(r, edges(text));
      if (a === b) continue;
      const [s, e] = [Math.min(a, b), Math.max(a, b)];
      const marker = r() < 0.5 ? '**' : '_';
      const format = marker === '**' ? 1 : 2;
      pressed++;
      const cells = drawn(text);
      const next = toggleWrap(text, { start: s, end: e }, marker);
      const context = JSON.stringify({ text, s, e, marker, next });
      expect(`${next.text.replace(/[*_]/g, '')}|${context}`).toBe(`${text.replace(/[*_]/g, '')}|${context}`);
      if (next.text === text) continue;
      changedCount++;
      const after = drawn(next.text);
      // The same characters in the same order: no mark became visible and none of the text went missing.
      expect(`${after.map((x) => x.c).join('')}|${context}`).toBe(`${cells.map((x) => x.c).join('')}|${context}`);
      // Only the pressed format changed, and only one way: all on, or all off.
      const changed = cells.map((x, k) => (x.f !== after[k].f ? k : -1)).filter((k) => k >= 0);
      expect(`${changed.length > 0}|${context}`).toBe(`true|${context}`);
      expect(`${changed.every((k) => (cells[k].f ^ after[k].f) === format)}|${context}`).toBe(`true|${context}`);
      const gained = changed.every((k) => (after[k].f & format) !== 0);
      const lost = changed.every((k) => (after[k].f & format) === 0);
      expect(`${gained || lost}|${context}`).toBe(`true|${context}`);
      // A second press on the selection it left: what the first press changed is drawn as it was before.
      const back = toggleWrap(next.text, next.selection, marker);
      if (back.text === next.text) continue;
      const again = drawn(back.text);
      expect(`${again.map((x) => x.c).join('')}|${context}`).toBe(`${cells.map((x) => x.c).join('')}|${context}`);
      expect(`${changed.every((k) => again[k].f === cells[k].f)}|${context}|${back.text}`).toBe(`true|${context}|${back.text}`);
    }
    expect(pressed).toBeGreaterThan(4000);
    expect(changedCount).toBeGreaterThan(3000);
  });

  it.each([
    // [text, selection, button presses, what shows after each press]
    ['reworked', [2, 6], '_ ** _ **', ['r·e·w2·o2·r2·k2·e·d', 'r·e·w3·o3·r3·k3·e·d', 'r·e·w1·o1·r1·k1·e·d', 'r·e·w·o·r·k·e·d']],
    ['**bold**', [4, 6], '_ _', ['b1·o1·l3·d3', 'b1·o1·l1·d1']],
    ['**bold**', [2, 4], '_ _', ['b3·o3·l1·d1', 'b1·o1·l1·d1']],
    ['*a*b', [3, 4], '_ _', ['a2·b2', 'a2·b']],
    ['**a**b', [5, 6], '** **', ['a1·b1', 'a1·b']],
    ['_a_ b', [4, 5], '_ _', ['a2· ·b2', 'a2· ·b']],
    ['x **bold** y', [0, 12], '_ _', ['x2· ·b3·o3·l3·d3· ·y2', 'x· ·b1·o1·l1·d1· ·y']],
    ['a **b** _c_ d', [0, 13], '_ _', ['a2· ·b3· ·c2· ·d2', 'a· ·b1· ·c· ·d']],
    ['a **b** _c_ d', [0, 13], '** **', ['a1· ·b1· ·c3· ·d1', 'a· ·b· ·c2· ·d']],
    ['one two\nthree four', [0, 18], '_ _', ['o2·n2·e2· ·t2·w2·o2 ⏎ t2·h2·r2·e2·e2· ·f2·o2·u2·r2', 'o·n·e· ·t·w·o ⏎ t·h·r·e·e· ·f·o·u·r']],
    ['- item one\n- item two', [2, 21], '** **', ['i1·t1·e1·m1· ·o1·n1·e1 ⏎ i1·t1·e1·m1· ·t1·w1·o1', 'i·t·e·m· ·o·n·e ⏎ i·t·e·m· ·t·w·o']],
  ] as const)('"%s" %j pressed %s', (text, [s, e], buttons, shows) => {
    let edit = { text: text as string, selection: { start: s as number, end: e as number } };
    buttons.split(' ').forEach((marker, k) => {
      edit = toggleWrap(edit.text, edit.selection, marker as '**' | '_');
      expect(picture(edit.text)).toBe(shows[k]);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// ARU-215

describe('ARU-215 (AC 7, second revision): the 14 example rows', () => {
  const ROWS: [number, string, string, string[]][] = [
    [1, 'Docs: https://example.com/_next_/static', 'Docs: https://example.com/_next_/static', []],
    [2, 'Open _init_.py first', 'Open _init_.py first', []],
    [3, 'Folder path/_private_/x', 'Folder path/_private_/x', []],
    [4, 'Write to _user_@example.com today_', 'Write to _user_@example.com today_', []],
    [5, 'key=_value_&x', 'key=_value_&x', []],
    [5, '#_tag_', '#_tag_', []],
    // ARU-251 (product owner, 6 Dec): `\\_` is an escape and shows `_` without the backslash.
    [5, 'C:\\_temp_\\x', 'C:_temp_\\x', []],
    [5, 'a-_b_-c', 'a-_b_-c', []],
    [5, 'v1._beta_', 'v1._beta_', []],
    [6, '_https://example.com/a_b_', '_https://example.com/a_b_', []],
    [7, '_italic_.', 'italic.', ['italic']],
    [7, '(_italic_),', '(italic),', ['italic']],
    [7, '«_курсив_»!', '«курсив»!', ['курсив']],
    [7, '"_x_"?', '"x"?', ['x']],
    [7, '_note_: read', 'note: read', ['note']],
    [8, 'Read _this_, then _that_; ok', 'Read this, then that; ok', ['this', 'that']],
    [9, '_see https://t.me/sham_school_bot now_', 'see https://t.me/sham_school_bot now', ['see https://t.me/sham_school_bot now']],
    [10, 'see _private_name and my_var_', 'see private_name and my_var', ['private_name and my_var']],
    [11, '**_x_**', 'x', ['x']],
    [11, '**bold**_x_', 'boldx', ['x']],
    [11, '_i **b** i_', 'i b i', ['i b i']],
    [12, '__init__.py', '__init__.py', []],
    [12, 'snake_case_names', 'snake_case_names', []],
    [12, 'maths_club_2026@example.kz', 'maths_club_2026@example.kz', []],
    [12, '_a_b', '_a_b', []],
    [12, '_unclosed', '_unclosed', []],
    [13, '*init*.py', 'init.py', ['init']],
    [13, '5 * 3 * 2', '5 * 3 * 2', []],
    [14, '😀_x_😀', '😀_x_😀', []],
  ];

  it.each(ROWS)('row %i: "%s" shows "%s"', (_row, source, shown, italic) => {
    expect(drawn(source).map((x) => x.c).join('')).toBe(shown);
    expect(italics(parseInline(source))).toEqual(italic);
    // The card preview and its screen reader label use this text.
    expect(markdownToPlainText(source)).toBe(shown);
    // After a list marker the rule is the same.
    expect(markdownToPlainText(`- ${source}`)).toBe(shown);
  });

  it('all rows drawn together by MarkdownText: every character that must stay is there', async () => {
    await render(<MarkdownText source={ROWS.map((r) => r[1]).join('\n')} />);
    const text = (node: unknown): string => {
      if (typeof node === 'string') return node;
      if (Array.isArray(node)) return node.map(text).join('');
      const children = (node as { children?: unknown[] } | null)?.children;
      return children ? children.map(text).join('') : '';
    };
    const all = text(screen.toJSON());
    for (const [, , shown] of ROWS) expect(all).toContain(shown);
  });

  it('a real link still opens its exact address, underscores included, and an address typed as text is not a link', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await render(<MarkdownText source={'[p](https://e.com/_x_/y_z_) and https://example.com/_next_/static'} />);
    expect(screen.getAllByRole('link')).toHaveLength(1);
    await fireEvent.press(screen.getByRole('link'));
    expect(open).toHaveBeenCalledWith('https://e.com/_x_/y_z_');
    open.mockRestore();
  });

  it('the Italic button writes underscores only where they are read as marks, and a second press removes them', () => {
    for (const [text, s, e, written] of [
      ['a word b', 2, 6, 'a _word_ b'],
      ['(word)', 1, 5, '(_word_)'],
      ['a/word b', 2, 6, 'a/*word* b'],
      ['😀word', 2, 6, '😀*word*'],
      ['Open init.py', 5, 9, 'Open *init*.py'],
      ['see https://e.com/next/x', 18, 22, 'see https://e.com/*next*/x'],
    ] as const) {
      const first = toggleWrap(text, { start: s, end: e }, '_');
      expect(first.text).toBe(written);
      expect(toggleWrap(first.text, first.selection, '_').text).toBe(text);
    }
  });
});
