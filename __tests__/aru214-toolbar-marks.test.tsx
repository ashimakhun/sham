// ARU-214: Bold and Italic from the toolbar always write marks that show as intended, and a second press takes them
// away again. Three asterisks in a row read as bold and italic together. The edits are checked against what the
// parser shows, in named cases and for random texts and selections.
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { useState } from 'react';

import { MarkdownEditor } from '@/components/MarkdownEditor';
import { MarkdownText } from '@/components/MarkdownText';
import { font } from '@/lib/fonts';
import {
  type Inline,
  markdownToPlainText,
  parseInline,
  type Selection,
  SHOWN_BOLD,
  SHOWN_ITALIC,
  showLine,
  toggleWrap,
} from '@/lib/markdown';

import { fieldText, pieceFont } from './helpers/richField';
import { seeded } from './helpers/seeded';
import { afterPress, markerLength, picture, shownChars } from './helpers/shown';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const text = (nodes: Inline[]): string =>
  nodes.map((n) => (n.type === 'text' || n.type === 'link' ? n.text : text(n.children))).join('');
const shown = (source: string) => text(parseInline(source));
/**
 * "b" bold, "i" italic, "bi" both, "" plain: one entry per run of equally formatted text. A space shows no format,
 * so it is counted with the run before it.
 */
function runs(source: string): [string, string][] {
  const out: [string, string][] = [];
  for (const x of shownChars(source)) {
    const f = `${x.f & SHOWN_BOLD ? 'b' : ''}${x.f & SHOWN_ITALIC ? 'i' : ''}`;
    const last = out[out.length - 1];
    if (last && (last[1] === f || /^\s+$/.test(x.c))) last[0] += x.c;
    else out.push([x.c, f]);
  }
  return out;
}
const italic = (source: string, start: number, end: number) => toggleWrap(source, { start, end }, '_');
const bold = (source: string, start: number, end: number) => toggleWrap(source, { start, end }, '**');
const again = (edit: { text: string; selection: Selection }, marker: '**' | '_') => toggleWrap(edit.text, edit.selection, marker);

describe('the parser reads asterisks next to each other', () => {
  it.each([
    ['***both***', [['both', 'bi']]],
    ['re***work***ed', [['re', ''], ['work', 'bi'], ['ed', '']]],
    ['**bo*ld***', [['bo', 'b'], ['ld', 'bi']]],
    ['***bo*ld**', [['bo', 'bi'], ['ld', 'b']]],
    ['**bold*x***', [['bold', 'b'], ['x', 'bi']]],
    ['*re**work***', [['re', 'i'], ['work', 'bi']]],
    ['***wo**rk*', [['wo', 'bi'], ['rk', 'i']]],
    ['*a***b**', [['a', 'i'], ['b', 'b']]],
    ['**a***b*', [['a', 'b'], ['b', 'i']]],
    ['**a**b**c**', [['a', 'b'], ['b', ''], ['c', 'b']]],
    ['**bo****ld**', [['bold', 'b']]],
    ['*a*b*c*', [['a', 'i'], ['b', ''], ['c', 'i']]],
    ['**_x_**', [['x', 'bi']]],
    ['_i **b** i_', [['i ', 'i'], ['b ', 'bi'], ['i', 'i']]],
    ['*i **b** i*', [['i ', 'i'], ['b ', 'bi'], ['i', 'i']]],
    ['**b *i* b**', [['b ', 'b'], ['i ', 'bi'], ['b', 'b']]],
  ] as [string, [string, string][]][])('%s', (source, expected) => {
    expect(runs(source)).toEqual(expected);
    expect(shown(source)).not.toMatch(/[*_]/);
  });

  it.each([
    '5 * 3 * 2',
    '2 ** 3',
    '* not a list*',
    'a * b* c',
    '**unclosed',
    '*unclosed',
    'unclosed*',
    '***',
    '****',
    '*****',
    'a*',
    '*',
    '**',
  ])('"%s" stays as typed', (source) => {
    expect(shown(source)).toBe(source);
    expect(markdownToPlainText(`x ${source}`)).toBe(`x ${source}`);
  });

  it('what showed before still shows the same', () => {
    expect(runs('*italic* and **bold**')).toEqual([['italic ', 'i'], ['and ', ''], ['bold', 'b']]);
    expect(runs('**a *b* c**')).toEqual([['a ', 'b'], ['b ', 'bi'], ['c', 'b']]);
    expect(parseInline('** **')).toEqual([{ type: 'bold', children: [{ type: 'text', text: ' ' }] }]);
    expect(shown('*a *b*')).toBe('*a b');
    expect(shown('**a*')).toBe('*a');
    expect(shown('**a* b**')).toBe('a* b');
    expect(shown('*a**b*')).toBe('a**b');
    expect(shown('**a*b**')).toBe('a*b');
    expect(shown('[te*xt](https://e.com/a*b) *i*')).toBe('te*xt i');
  });

  it('very long runs of marks are read quickly and stay as typed', () => {
    const started = Date.now();
    for (const source of ['*'.repeat(10_000), '_'.repeat(10_000), '['.repeat(10_000), '_a '.repeat(3_333), '* a'.repeat(3_333)])
      expect(shown(source)).toBe(source);
    expect(shown('*a* '.repeat(2_500))).toBe('a '.repeat(2_500));
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe('marks nested very deep', () => {
  it('thousands of marks inside each other are read quickly, and nothing is lost', () => {
    let spent = 0;
    for (const [open, close] of [['**_', '_**'], ['_**', '**_'], ['*_', '_*'], ['(_', '_)'], ['"_', '_"'], ['_"', '"_']]) {
      const source = `${open.repeat(1_600)}x${close.repeat(1_600)}`;
      const started = Date.now();
      const plain = shown(source);
      spent += Date.now() - started;
      expect(plain).toContain('x');
      // Every character that shows was typed, in the same order.
      let from = 0;
      let typed = true;
      for (const c of plain) {
        from = source.indexOf(c, from) + 1;
        if (from === 0) typed = false;
      }
      expect(typed).toBe(true);
    }
    // About 0.1 s here; the old course-description QA test allows 2 s for one such text.
    expect(spent).toBeLessThan(1_500);
  });

  it('a few levels work; past twelve levels the inner marks show as typed', () => {
    expect(runs('**_a *b* c_**')).toEqual([['a b c', 'bi']]);
    // Italic in quotes in italic in quotes…: each level is one more run inside the last.
    const deep = (levels: number) => `${'_"'.repeat(levels)}x${'"_'.repeat(levels)}`;
    const quotes = (n: number) => '"'.repeat(n);
    expect(shown(deep(3))).toBe(`${quotes(3)}x${quotes(3)}`);
    expect(shown(deep(12))).toBe(`${quotes(12)}x${quotes(12)}`);
    expect(shown(deep(14))).toBe(`${quotes(12)}_"_"x"_"_${quotes(12)}`);
  });
});

describe('Italic and Bold at every place', () => {
  // [what, text, start, end, marker, the text written, what shows]
  const CASES: [string, string, number, number, '**' | '_', string, [string, string][]][] = [
    ['italic inside a word', 'reworked', 2, 6, '_', 're*work*ed', [['re', ''], ['work', 'i'], ['ed', '']]],
    ['italic at the start of a word', 'reworked', 0, 2, '_', '*re*worked', [['re', 'i'], ['worked', '']]],
    ['italic at the end of a word', 'reworked', 6, 8, '_', 'rework*ed*', [['rework', ''], ['ed', 'i']]],
    ['italic on a whole word', 'a word b', 2, 6, '_', 'a _word_ b', [['a ', ''], ['word ', 'i'], ['b', '']]],
    ['bold inside a word', 'reworked', 2, 6, '**', 're**work**ed', [['re', ''], ['work', 'b'], ['ed', '']]],
    ['italic on the end of a bold word', '**bold**', 4, 6, '_', '**bo*ld***', [['bo', 'b'], ['ld', 'bi']]],
    ['italic on the start of a bold word', '**bold**', 2, 4, '_', '***bo*ld**', [['bo', 'bi'], ['ld', 'b']]],
    ['italic in the middle of a bold word', '**bolder**', 4, 6, '_', '**bo*ld*er**', [['bo', 'b'], ['ld', 'bi'], ['er', 'b']]],
    ['italic on a whole bold word', '**bold**', 2, 6, '_', '**_bold_**', [['bold', 'bi']]],
    ['italic around bold marks', '**bold**', 0, 8, '_', '_**bold**_', [['bold', 'bi']]],
    ['italic around bold inside a word', 're**work**ed', 2, 10, '_', 're**_work_**ed', [['re', ''], ['work', 'bi'], ['ed', '']]],
    ['bold on italic inside a word', 're*work*ed', 3, 7, '**', 're***work***ed', [['re', ''], ['work', 'bi'], ['ed', '']]],
    ['bold on part of italic', '_italic_', 1, 3, '**', '_**it**alic_', [['it', 'bi'], ['alic', 'i']]],
    ['bold on the end of italic', 'an _italic_', 6, 10, '**', 'an _it**alic**_', [['an ', ''], ['it', 'i'], ['alic', 'bi']]],
    ['italic right after an italic part', '*re*worked', 4, 8, '_', '*rework*ed', [['rework', 'i'], ['ed', '']]],
    ['italic right before an italic part', 're*work*ed', 0, 2, '_', '*rework*ed', [['rework', 'i'], ['ed', '']]],
    ['italic joining the whole word', '*rework*ed', 8, 10, '_', '_reworked_', [['reworked', 'i']]],
    ['bold right after a bold part', '**re**worked', 6, 10, '**', '**rework**ed', [['rework', 'b'], ['ed', '']]],
    ['italic right after a bold part', '**re**worked', 6, 10, '_', '**re***work*ed', [['re', 'b'], ['work', 'i'], ['ed', '']]],
    ['bold right after an italic part', '*re*worked', 4, 8, '**', '*re***work**ed', [['re', 'i'], ['work', 'b'], ['ed', '']]],
    ['italic next to a typed underscore', 'snake_case', 6, 10, '_', 'snake_*case*', [['snake_', ''], ['case', 'i']]],
    ['italic over text that holds a bold word', 'a **b** c', 0, 9, '_', '_a **b** c_', [['a ', 'i'], ['b ', 'bi'], ['c', 'i']]],
    ['bold over text that holds italic words', '_a_ b _c_', 0, 9, '**', '**_a_ b _c_**', [['a ', 'bi'], ['b ', 'b'], ['c', 'bi']]],
    ['italic over text that holds an italic word', 'a _b_ c', 0, 7, '_', '_a b c_', [['a b c', 'i']]],
    ['bold from inside italic to outside it', '_ab_ cd', 2, 6, '**', '_a**b**_ **c**d', [['a', 'i'], ['b ', 'bi'], ['c', 'b'], ['d', '']]],
    ['italic from inside bold to outside it', '**ab** cd', 3, 8, '_', '**a*b*** *c*d', [['a', 'b'], ['b ', 'bi'], ['c', 'i'], ['d', '']]],
    // ARU-218 (AC 7g): an underscore that touches a real link is a mark again, so underscores are written here.
    ['italic on a link with its text', 'see [docs](https://e.com/a_b) now', 4, 29, '_', 'see _[docs](https://e.com/a_b)_ now', [['see ', ''], ['docs ', 'i'], ['now', '']]],
    ['bold on Russian and Kazakh text', 'курс қазақша', 5, 12, '**', 'курс **қазақша**', [['курс ', ''], ['қазақша', 'b']]],
    ['italic on an emoji inside a word', 'a👨‍👩‍👧b', 1, 9, '_', 'a*👨‍👩‍👧*b', [['a', ''], ['👨‍👩‍👧', 'i'], ['b', '']]],
    ['italic in a list item', '- one two', 2, 5, '_', '- _one_ two', [['one ', 'i'], ['two', '']]],
    ['bold with the list marker selected', '1. one', 0, 6, '**', '1. **one**', [['one', 'b']]],
  ];

  it.each(CASES)('%s', (_what, source, start, end, marker, written, expected) => {
    const on = toggleWrap(source, { start, end }, marker);
    expect(on.text).toBe(written);
    expect(runs(on.text)).toEqual(expected);
    // Nothing shows that did not show before: no mark is left as text.
    expect(shownChars(on.text).map((x) => x.c).join('')).toBe(shownChars(source).map((x) => x.c).join(''));
    // The second press takes the format away again: the selected text shows without it.
    const format = marker === '**' ? SHOWN_BOLD : SHOWN_ITALIC;
    const off = again(on, marker);
    const selected = shownChars(on.text).filter((x) => x.at >= on.selection.start && x.at < on.selection.end);
    const after = shownChars(off.text).filter((x) => x.at >= off.selection.start && x.at < off.selection.end);
    expect(after.map((x) => x.c).join('')).toBe(selected.map((x) => x.c).join(''));
    expect(after.some((x) => x.f & format)).toBe(false);
    expect(shownChars(off.text).map((x) => x.c).join('')).toBe(shownChars(source).map((x) => x.c).join(''));
  });

  it.each(CASES.filter(([what]) => !/joining|right after an italic|right before an italic|right after a bold part$|holds an italic/.test(what)))(
    '%s: the second press gives the very same text back',
    (_what, source, start, end, marker) => {
      expect(again(toggleWrap(source, { start, end }, marker), marker).text).toBe(source);
    },
  );

  it('the four steps of the bug report', () => {
    // 1. Italic, then Bold, on part of a word.
    const one = again(italic('reworked', 2, 6), '**');
    expect(one.text).toBe('re***work***ed');
    expect(runs(one.text)).toEqual([['re', ''], ['work', 'bi'], ['ed', '']]);
    expect(again(one, '**').text).toBe('re*work*ed');
    expect(again(one, '_').text).toBe('re**work**ed');
    // 2 and 3. Italic on the end and on the start of a bold word, and again.
    for (const [start, end] of [[4, 6], [2, 4]]) {
      const on = italic('**bold**', start, end);
      expect(shown(on.text)).toBe('bold');
      expect(again(on, '_').text).toBe('**bold**');
    }
    // 4. Italic at the cursor after the last letter of a bold word, then typing.
    const pair = italic('**bold**', 6, 6);
    expect(pair).toEqual({ text: '**bold****', selection: { start: 7, end: 7 } });
    expect(runs('**bold*x***')).toEqual([['bold', 'b'], ['x', 'bi']]);
    expect(again(pair, '_')).toEqual({ text: '**bold**', selection: { start: 6, end: 6 } });
  });

  it('taking a format off part of a run ends the run before the part and starts it again after', () => {
    expect(bold('**abc**', 3, 4).text).toBe('**a**b**c**');
    expect(italic('_abc_', 2, 3).text).toBe('*a*b*c*');
    expect(italic('_one two three_', 5, 8).text).toBe('_one_ two _three_');
    expect(bold('**one two**', 2, 5).text).toBe('one **two**');
    expect(italic('_one two_', 5, 8).text).toBe('_one_ two');
    expect(runs('*a*b*c*')).toEqual([['a', 'i'], ['b', ''], ['c', 'i']]);
    expect(italic('*a*b*c*', 3, 4).text).toBe('_abc_');
  });

  it('never writes marks that would show: when no marks can do it, the text stays as it is', () => {
    // Half of a link's text; text between asterisks that are plain text.
    for (const [source, start, end, marker] of [
      ['[docs](https://e.com)', 1, 3, '_'],
      ['[docs](https://e.com)', 3, 12, '**'],
      ['a*b', 0, 2, '_'],
    ] as const) {
      const on = toggleWrap(source, { start, end }, marker);
      expect(on).toEqual({ text: source, selection: { start, end } });
    }
    // An asterisk that is plain text inside the selection is fine when the marks can go around it.
    expect(italic('5 * 3', 0, 5).text).toBe('_5 * 3_');
    expect(bold('5 * 3', 0, 5).text).toBe('**5 * 3**');
    expect(shown('**5 * 3**')).toBe('5 * 3');
  });

  it('several lines: each line gets its own marks, and the second press removes them all', () => {
    const source = 'one\n- two\n\n3. three four';
    for (const marker of ['_', '**'] as const) {
      const m = marker;
      const on = toggleWrap(source, { start: 0, end: source.length }, marker);
      expect(on.text).toBe(`${m}one${m}\n- ${m}two${m}\n\n3. ${m}three four${m}`);
      expect(again(on, marker).text).toBe(source);
    }
    // One line already italic: Italic adds it to the others; then all are italic, and it comes off them all.
    const mixed = toggleWrap('_one_\ntwo', { start: 0, end: 9 }, '_');
    expect(mixed.text).toBe('_one_\n_two_');
    expect(again(mixed, '_').text).toBe('one\ntwo');
  });

  it('a selection that ends inside an emoji is widened to the whole emoji', () => {
    const on = italic('a 👨‍👩‍👧 b', 2, 5);
    expect(on.text).toBe('a _👨‍👩‍👧_ b');
    expect(bold('😀😀', 1, 3).text).toBe('**😀😀**');
  });
});

describe('at the cursor', () => {
  // [what, text, cursor, marker, text written, cursor after]
  const CASES: [string, string, number, '**' | '_', string, number][] = [
    ['italic after a space', 'hi ', 3, '_', 'hi __', 4],
    ['italic in an empty field', '', 0, '_', '__', 1],
    ['bold in an empty field', '', 0, '**', '****', 2],
    ['italic inside a word', 'reworked', 2, '_', 're**worked', 3],
    ['italic after a word', 'hi', 2, '_', 'hi**', 3],
    ['italic before a word', 'hi', 0, '_', '**hi', 1],
    ['bold inside a word', 'reworked', 2, '**', 're****worked', 4],
    ['italic in an empty bold pair', '****', 2, '_', '**__**', 3],
    ['italic after the last letter of a bold word', '**bold**', 6, '_', '**bold****', 7],
    ['italic before the first letter of a bold word', '**bold**', 2, '_', '****bold**', 3],
    ['italic in the middle of a bold word', '**bold**', 4, '_', '**bo**ld**', 5],
    ['bold in an empty italic pair inside a word', 're**worked', 3, '**', 're******worked', 5],
    ['bold in an empty italic pair after a space', 'a __', 3, '**', 'a _****_', 5],
    ['italic in a list item', '- ', 2, '_', '- __', 3],
  ];

  it.each(CASES)('%s: what is typed next has the format, and a second press takes the empty pair away', (_w, source, at, marker, written, cursor) => {
    const format = marker === '**' ? SHOWN_BOLD : SHOWN_ITALIC;
    const on = toggleWrap(source, { start: at, end: at }, marker);
    expect(on).toEqual({ text: written, selection: { start: cursor, end: cursor } });
    const typed = shownChars(on.text.slice(0, cursor) + 'я' + on.text.slice(cursor));
    const before = shownChars(source.slice(0, at) + 'я' + source.slice(at));
    expect(picture(typed)).toBe(picture(before.map((x) => (x.c === 'я' ? { ...x, f: x.f | format } : x))));
    expect(toggleWrap(on.text, on.selection, marker)).toEqual({ text: source, selection: { start: at, end: at } });
  });

  it('inside formatted text, the press turns the format off for what is typed next', () => {
    // In the middle of a bold run: the run ends before the cursor and starts again after it.
    const off = bold('**bold**', 4, 4);
    expect(off).toEqual({ text: '**bo****ld**', selection: { start: 6, end: 6 } });
    expect(runs('**bo**x**ld**')).toEqual([['bo', 'b'], ['x', ''], ['ld', 'b']]);
    // At the end of a run, the cursor only steps over the closing mark.
    expect(bold('**bold**', 6, 6)).toEqual({ text: '**bold**', selection: { start: 8, end: 8 } });
    expect(italic('a _word_', 7, 7)).toEqual({ text: 'a *word*', selection: { start: 8, end: 8 } });
    expect(runs('a *word*x')).toEqual([['a ', ''], ['word', 'i'], ['x', '']]);
    // Right after a closing mark, Italic steps back inside: what is typed next is italic.
    expect(italic('a _word_', 8, 8)).toEqual({ text: 'a _word_', selection: { start: 7, end: 7 } });
  });
});

describe('random texts and selections', () => {
  const WORDS = ['re', 'work', 'ed', 'курс', 'қазақ', '2026', 'a', 'b', 'é', '😀', '👨‍👩‍👧'];
  const BETWEEN = [' ', ' ', ' ', '.', ',', '!', '(', ')', '/', '-', '@', ':', '"', '«', '»', '=', '#', ''];
  const HOSTILE = ['_', '*', '**', 'snake_case', 'https://t.me/a_b', '5 * 3', '[t](https://e.com/a_b)', '__init__.py', '_x_', '*y*'];
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const cuts = (t: string) => [0, ...[...segmenter.segment(t)].map((g) => g.index + g.segment.length)];

  function make(random: () => number, pieces: string[]) {
    const pick = <T,>(list: T[]) => list[Math.floor(random() * list.length)];
    const n = 1 + Math.floor(random() * 7);
    let t = '';
    for (let k = 0; k < n; k++) t += pick(pieces) + (pieces === WORDS ? pick(BETWEEN) : '');
    // A text that starts like a list item is fine too, but keep the marker out of the way of the checks below.
    return markerLength(t) ? `x${t}` : t;
  }
  function select(random: () => number, t: string): Selection {
    const places = cuts(t);
    const a = places[Math.floor(random() * places.length)];
    const b = places[Math.floor(random() * places.length)];
    return { start: Math.min(a, b), end: Math.max(a, b) };
  }

  /** Checks one press on a selection. Returns what happened. */
  function pressOnce(t: string, sel: Selection, marker: '**' | '_') {
    const format = marker === '**' ? SHOWN_BOLD : SHOWN_ITALIC;
    const before = shownChars(t);
    const want = afterPress(before, sel.start, sel.end, format);
    const on = toggleWrap(t, sel, marker);
    const where = JSON.stringify([t, sel, marker, on.text]);
    if (on.text === t) {
      expect([on.selection, where]).toEqual([sel, where]);
      return { changed: false, on, want };
    }
    // The selected text has the format (or lost it), nothing else changed, and no mark shows as text.
    expect([picture(shownChars(on.text)), where]).toEqual([picture(want ?? before), where]);
    return { changed: true, on, want };
  }

  it('plain text: one press always formats the selection, a second gives the same text back (4,000 cases)', () => {
    const random = seeded(214);
    for (let n = 0; n < 4_000; n++) {
      const t = make(random, WORDS);
      const sel = select(random, t);
      const marker = random() < 0.5 ? '**' : '_';
      if (sel.start === sel.end) continue;
      const { changed, on, want } = pressOnce(t, sel, marker);
      const where = JSON.stringify([t, sel, marker, on.text]);
      // Something with ink selected: the press never does nothing.
      expect([changed, where]).toEqual([want !== null, where]);
      if (!changed) continue;
      expect(on.text).not.toMatch(/\*{4}|_{2}/);
      const off = toggleWrap(on.text, on.selection, marker);
      expect([off.text, where]).toEqual([t, where]);
    }
  }, 60_000);

  it('plain text, at the cursor: the next letter has the format, a second press gives the text back (3,000 cases)', () => {
    const random = seeded(2140);
    for (let n = 0; n < 3_000; n++) {
      const t = make(random, WORDS);
      const at = select(random, t).start;
      const marker = random() < 0.5 ? '**' : '_';
      const format = marker === '**' ? SHOWN_BOLD : SHOWN_ITALIC;
      const on = toggleWrap(t, { start: at, end: at }, marker);
      const where = JSON.stringify([t, at, marker, on]);
      expect([on.text !== t, where]).toEqual([true, where]);
      const c = on.selection.start;
      const typed = shownChars(on.text.slice(0, c) + 'x' + on.text.slice(c));
      const plainTyped = shownChars(t.slice(0, at) + 'x' + t.slice(at));
      const k = plainTyped.findIndex((x) => x.at === at);
      expect([picture(typed), where]).toEqual([picture(plainTyped.map((x, i) => (i === k ? { ...x, f: format } : x))), where]);
      expect([toggleWrap(on.text, on.selection, marker), where]).toEqual([{ text: t, selection: { start: at, end: at } }, where]);
    }
  }, 60_000);

  it('text that already has marks from earlier presses: a press shows right or changes nothing (4,000 cases)', () => {
    const random = seeded(2141);
    let unchanged = 0;
    let pressed = 0;
    for (let n = 0; n < 4_000; n++) {
      let t = make(random, WORDS);
      for (let k = 0; k < 3; k++) {
        const s = select(random, t);
        if (s.start !== s.end) t = toggleWrap(t, s, random() < 0.5 ? '**' : '_').text;
      }
      const sel = select(random, t);
      const marker = random() < 0.5 ? '**' : '_';
      const format = marker === '**' ? SHOWN_BOLD : SHOWN_ITALIC;
      if (sel.start === sel.end) continue;
      const before = shownChars(t);
      const { changed, on, want } = pressOnce(t, sel, marker);
      if (!want) continue;
      pressed++;
      if (!changed) {
        unchanged++;
        continue;
      }
      // A second press on a selection that was all with or all without the format shows the line as it was.
      const selected = before.filter((x) => x.at >= sel.start && x.at < sel.end && !/\s/.test(x.c));
      if (!selected.every((x) => x.f & format) && selected.some((x) => x.f & format)) continue;
      const off = toggleWrap(on.text, on.selection, marker);
      const where = JSON.stringify([t, sel, marker, on.text, on.selection, off.text]);
      expect([picture(shownChars(off.text)), where]).toEqual([picture(before), where]);
    }
    // Marks so tangled that no pair of marks can do it are rare, and then the text is left alone.
    expect(unchanged / pressed).toBeLessThan(0.01);
  }, 60_000);

  it('any text, also with asterisks and underscores typed by hand: a press shows right or changes nothing (4,000 cases)', () => {
    const random = seeded(2142);
    for (let n = 0; n < 4_000; n++) {
      let t = make(random, [...WORDS, ...BETWEEN, ...HOSTILE]);
      if (random() < 0.5) {
        const s = select(random, t);
        if (s.start !== s.end) t = toggleWrap(t, s, random() < 0.5 ? '**' : '_').text;
      }
      const sel = select(random, t);
      const marker = random() < 0.5 ? '**' : '_';
      if (sel.start !== sel.end) {
        pressOnce(t, sel, marker);
        continue;
      }
      // At the cursor: the typed letter gets the format switched, and the rest shows as before or as it would have
      // with the letter typed there anyway.
      const format = marker === '**' ? SHOWN_BOLD : SHOWN_ITALIC;
      const at = sel.start;
      const on = toggleWrap(t, sel, marker);
      if (on.text === t && on.selection.start === at) continue;
      const where = JSON.stringify([t, at, marker, on]);
      const c = on.selection.start;
      const typed = picture(shownChars(on.text.slice(0, c) + 'x' + on.text.slice(c)));
      const withLetter = shownChars(t.slice(0, at) + 'x' + t.slice(at));
      const k = withLetter.findIndex((x) => x.at === at);
      const asTyped = picture(withLetter.map((x, i) => (i === k ? { ...x, f: x.f ^ format } : x)));
      const now = showLine(t);
      let here = 0;
      for (const sp of now.spans) if (sp.open + sp.len <= at && at <= sp.close) here |= sp.format;
      let index = 0;
      while (index < now.at.length && now.at[index] < at) index++;
      const asNow = shownChars(t);
      const asShown = picture([...asNow.slice(0, index), { c: 'x', f: here ^ format }, ...asNow.slice(index)]);
      expect([[asTyped, asShown].includes(typed), where]).toEqual([true, where]);
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------------------------
// ARU-219: a press with the cursor, or an edge of the selection, inside a mark (between the two asterisks of "**", or
// between a mark and its text) never damages the marks that are there. It applies cleanly or it changes nothing, and
// a second press takes the first one back.
describe('ARU-219: the cursor or a selection edge inside a mark', () => {
  const strip = (t: string) => t.replace(/[*_]/g, '');
  /** The text of a line for sure (no space, "*" or "_"), each character with its formats and link. */
  const ink = (chars: { c: string; f: number; l?: string }[]) => picture(chars.filter((x) => !/[*_\s]/.test(x.c)));
  /** What a line shows with "Ω" typed at `at`: the letter's formats, and the rest of the text. */
  const withLetter = (t: string, at: number) => {
    const chars = shownChars(t.slice(0, at) + 'Ω' + t.slice(at));
    const letter = chars.find((x) => x.at === at && x.c === 'Ω' && !x.l);
    return { letter, rest: ink(chars.filter((x) => x !== letter)) };
  };
  /**
   * The format a letter typed at `at` has today: what it shows when typing it leaves the other text as it is (between
   * the two asterisks of a mark it does not), else the formats of the runs the cursor is inside.
   */
  const formatAt = (t: string, at: number) => {
    const typed = withLetter(t, at);
    if (typed.letter && typed.rest === ink(shownChars(t))) return typed.letter.f;
    let here = 0;
    for (const sp of showLine(t).spans) if (sp.open + sp.len <= at && at <= sp.close) here |= sp.format;
    return here;
  };

  it('the reproduction from the bug: Italic with the cursor inside a bold mark deletes nothing', () => {
    for (const [text, at] of [['**one** two', 1], ['2 ** 3', 3]] as const) {
      const edit = toggleWrap(text, { start: at, end: at }, '_');
      expect(edit.text.replace(/[*_]/g, '')).toBe(text.replace(/[*_]/g, ''));
      expect(edit.text).toContain('**');
    }
  });

  it('Italic between the two asterisks of a bold mark: the next letter is italic, the bold text stays bold, and a second press undoes it', () => {
    for (const source of ['**one** two', '**one** _two_ **three**']) {
      const on = italic(source, 1, 1);
      expect(on).toEqual({ text: `**${source}`, selection: { start: 1, end: 1 } });
      const typed = `*x*${source}`;
      expect(runs(typed).slice(0, 2)).toEqual([['x', 'i'], ['one ', 'b']]);
      expect(runs(typed).slice(1)).toEqual(runs(source));
      expect(again(on, '_').text).toBe(source);
    }
    // What the press used to write: "one** two" (no bold), and with three runs the bold moved to the wrong words.
    expect(italic('**one** two', 1, 1).text).not.toBe('one** two');
  });

  it('asterisks that are not an empty pair of this button are left alone', () => {
    // "2 ** 3": the Italic button writes "__" here, so "**" was typed by hand.
    expect(italic('2 ** 3', 3, 3)).toEqual({ text: '2 ** 3', selection: { start: 3, end: 3 } });
    expect(italic('2  3', 2, 2).text).toBe('2 __ 3');
    expect(italic('2 __ 3', 3, 3).text).toBe('2  3');
    // An empty pair that would be read as the bold mark of the word after it is not written.
    expect(italic('one** two', 0, 0)).toEqual({ text: 'one** two', selection: { start: 0, end: 0 } });
    expect(runs('one** two')).toEqual([['one** two', '']]);
    // Nor one that would pair with an asterisk typed later in the line.
    expect(italic('one two*', 0, 0).text).toBe('one two*');
  });

  it('every place in "**one** _two_ **three**", Bold and Italic: nothing is lost, text keeps its formats, a second press undoes', () => {
    const source = '**one** _two_ **three**';
    for (const marker of ['**', '_'] as const) {
      const format = marker === '**' ? SHOWN_BOLD : SHOWN_ITALIC;
      for (let at = 0; at <= source.length; at++) {
        const on = toggleWrap(source, { start: at, end: at }, marker);
        const where = JSON.stringify([at, marker, on]);
        expect([strip(on.text), where]).toEqual([strip(source), where]);
        if (on.text === source && on.selection.start === at) continue;
        const typed = withLetter(on.text, on.selection.start);
        expect([typed.rest, where]).toEqual([ink(shownChars(source)), where]);
        expect([Boolean(typed.letter && typed.letter.f & format), where]).toEqual([!(formatAt(source, at) & format), where]);
        const off = toggleWrap(on.text, on.selection, marker);
        expect([off.text !== on.text || off.selection.start !== on.selection.start, where]).toEqual([true, where]);
        expect([ink(shownChars(off.text)), where]).toEqual([ink(shownChars(source)), where]);
      }
    }
  });

  const WORDS = ['re', 'work', 'ed', 'курс', 'қазақ', '2026', 'a', 'b', 'é', '😀', 'one', 'two'];
  const BETWEEN = [' ', ' ', ' ', '.', ',', '(', ')', '/', '-', ''];
  /** Plain text with one to three presses on random selections: text with marks as the buttons write them. */
  function marked(random: () => number) {
    const pick = <T,>(list: T[]) => list[Math.floor(random() * list.length)];
    let t = '';
    const n = 1 + Math.floor(random() * 5);
    for (let k = 0; k < n; k++) t += pick(WORDS) + pick(BETWEEN);
    if (markerLength(t)) t = `x${t}`;
    const presses = 1 + Math.floor(random() * 3);
    for (let k = 0; k < presses; k++) {
      const a = Math.floor(random() * (t.length + 1));
      const b = Math.floor(random() * (t.length + 1));
      if (a !== b) t = toggleWrap(t, { start: Math.min(a, b), end: Math.max(a, b) }, random() < 0.5 ? '**' : '_').text;
    }
    return t;
  }
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  /** The places between visible characters: a selection never ends inside an emoji. */
  const cuts = (t: string) => [0, ...[...segmenter.segment(t)].map((g) => g.index + g.segment.length)];
  /** The places inside a mark or next to one: between two mark characters, or between a mark and the text. */
  const insideMarks = (t: string) =>
    Array.from({ length: t.length + 1 }, (_, p) => p).filter((p) => /[*_]/.test(t[p - 1] ?? '') || /[*_]/.test(t[p] ?? ''));

  it('the cursor inside a mark, pressed twice (12,000 cases): the press applies cleanly or changes nothing, and the second press undoes it', () => {
    const random = seeded(219);
    let cases = 0;
    let applied = 0;
    let notUndone = 0;
    for (let n = 0; n < 12_000; n++) {
      const t = marked(random);
      const places = insideMarks(t);
      if (places.length === 0) continue;
      const at = places[Math.floor(random() * places.length)];
      const marker = random() < 0.5 ? '**' : '_';
      const format = marker === '**' ? SHOWN_BOLD : SHOWN_ITALIC;
      cases++;
      const on = toggleWrap(t, { start: at, end: at }, marker);
      const where = JSON.stringify([t, at, marker, on]);
      // No character of the text is ever added or lost.
      expect([strip(on.text), where]).toEqual([strip(t), where]);
      if (on.text === t && on.selection.start === at) continue;
      applied++;
      const before = ink(shownChars(t));
      // With nothing typed, no text has a format it did not have: the new marks are not read as marks of other text.
      const now = shownChars(on.text).filter((x) => !/[*_\s]/.test(x.c));
      const was = shownChars(t).filter((x) => !/[*_\s]/.test(x.c));
      expect([now.every((x, k) => !(x.f & ~was[k].f)), where]).toEqual([true, where]);
      // With a letter typed: it has the format switched, and all other text shows exactly as before the press.
      const typed = withLetter(on.text, on.selection.start);
      const here = formatAt(t, at);
      expect([typed.rest, where]).toEqual([before, where]);
      expect([Boolean(typed.letter && typed.letter.f & format), where]).toEqual([!(here & format), where]);
      // The second press does something, loses nothing, and takes the first one back: the text as it was, or the
      // same text shown the same way with the next letter as it was before.
      const off = toggleWrap(on.text, on.selection, marker);
      const back = JSON.stringify([t, at, marker, on, off]);
      expect([off.text !== on.text || off.selection.start !== on.selection.start, back]).toEqual([true, back]);
      expect([strip(off.text), back]).toEqual([strip(t), back]);
      if (off.text === t) continue;
      const again = withLetter(off.text, off.selection.start);
      if (again.rest !== before || !again.letter || Boolean(again.letter.f & format) !== Boolean(here & format)) notUndone++;
    }
    expect(cases).toBeGreaterThan(9_000);
    expect(applied).toBeGreaterThan(3_000);
    // Marks packed so tight that the second press leaves the next letter with the format: one case in thousands.
    expect(notUndone / applied).toBeLessThan(0.001);
  }, 120_000);

  it('a selection edge inside a mark, pressed twice (8,000 cases): the selection gets the format and nothing else changes, or nothing changes', () => {
    const random = seeded(2190);
    let cases = 0;
    let changedCases = 0;
    for (let n = 0; n < 8_000; n++) {
      const t = marked(random);
      const places = insideMarks(t);
      if (places.length === 0) continue;
      const a = places[Math.floor(random() * places.length)];
      const whole = cuts(t);
      const b = random() < 0.5 ? places[Math.floor(random() * places.length)] : whole[Math.floor(random() * whole.length)];
      if (a === b) continue;
      const sel = { start: Math.min(a, b), end: Math.max(a, b) };
      const marker = random() < 0.5 ? '**' : '_';
      const format = marker === '**' ? SHOWN_BOLD : SHOWN_ITALIC;
      cases++;
      const before = shownChars(t);
      const want = afterPress(before, sel.start, sel.end, format);
      const on = toggleWrap(t, sel, marker);
      const where = JSON.stringify([t, sel, marker, on]);
      expect([strip(on.text), where]).toEqual([strip(t), where]);
      if (on.text === t) {
        expect([on.selection, where]).toEqual([sel, where]);
        continue;
      }
      changedCases++;
      // Exactly the selected text has the format (or lost it); every other character and format is as before.
      expect([picture(shownChars(on.text)), where]).toEqual([picture(want ?? before), where]);
      // A second press on a selection that was all with or all without the format shows the line as it was.
      const selected = before.filter((x) => x.at >= sel.start && x.at < sel.end && !/\s/.test(x.c));
      if (!selected.every((x) => x.f & format) && selected.some((x) => x.f & format)) continue;
      const off = toggleWrap(on.text, on.selection, marker);
      const back = JSON.stringify([t, sel, marker, on, off]);
      expect([strip(off.text), back]).toEqual([strip(t), back]);
      expect([picture(shownChars(off.text)), back]).toEqual([picture(before), back]);
    }
    expect(cases).toBeGreaterThan(6_000);
    expect(changedCases).toBeGreaterThan(4_000);
  }, 120_000);
});

describe('with the real toolbar', () => {
  // ARU-250: the field shows the text with no marks (offsets below are in the shown text), and the Markdown the
  // editor writes is checked through `saved` and the read view.
  let saved: string;
  function Editor({ start }: { start: string }) {
    const [value, setValue] = useState(start);
    saved = value;
    return (
      <>
        <MarkdownEditor value={value} onChange={setValue} testID="editor" />
        <MarkdownText source={value} />
      </>
    );
  }
  const field = () => screen.getByTestId('editor');
  const select = (start: number, end: number) => fireEvent(field(), 'selectionChange', { nativeEvent: { selection: { start, end } } });
  const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
  const boldItalicFace = font(600, true).fontFamily;
  const boldFace = font(600).fontFamily;

  it('ARU-219: Italic with the cursor between the two asterisks of a bold mark keeps the bold text; pressed again, the text is as it was', async () => {
    // ARU-250: there are no asterisks in the field; the cursor before the bold word is the place the mark started.
    await render(<Editor start="**one** _two_ **three**" />);
    expect(fieldText(field())).toBe('one two three');
    await select(0, 0);
    await press('Italic');
    expect(saved).toBe('**one** _two_ **three**');
    expect(fieldText(field())).toBe('one two three');
    await fireEvent.changeText(field(), 'xone two three');
    expect(screen.getByTestId('markdown')).toHaveTextContent('xone two three', { exact: true });
    expect(runs(saved)[0][0]).toBe('x');
    expect(runs(saved)[0][1]).toContain('i');
    expect(runs(saved).slice(-3)).toEqual([['one ', 'b'], ['two ', 'i'], ['three', 'b']]);
    // Pressed twice with no typing, nothing changes.
    await render(<Editor start="**one** _two_ **three**" />);
    await select(0, 0);
    await press('Italic');
    await press('Italic');
    await fireEvent.changeText(field(), 'yone two three');
    expect(runs(saved)).toEqual([['yone ', 'b'], ['two ', 'i'], ['three', 'b']]);
  });

  it('Italic then Bold on part of a word shows bold italic and no asterisk; each button takes its own format off', async () => {
    await render(<Editor start="reworked" />);
    await select(2, 6);
    await press('Italic');
    await press('Bold');
    expect(runs(saved)).toEqual([['re', ''], ['work', 'bi'], ['ed', '']]);
    expect(fieldText(field())).toBe('reworked');
    expect(pieceFont(field(), 'work')).toBe(boldItalicFace);
    expect(screen.getByTestId('markdown')).toHaveTextContent('reworked', { exact: true });
    expect(JSON.stringify(within(screen.getByTestId('markdown')).getByText('work').props.style)).toMatch(/Italic/);
    await press('Italic');
    expect(runs(saved)).toEqual([['re', ''], ['work', 'b'], ['ed', '']]);
    expect(pieceFont(field(), 'work')).toBe(boldFace);
    await press('Bold');
    expect(saved).toBe('reworked');
  });

  it('Italic on the end of a bold word, twice', async () => {
    await render(<Editor start="**bold**" />);
    await select(2, 4);
    await press('Italic');
    expect(runs(saved)).toEqual([['bo', 'b'], ['ld', 'bi']]);
    expect(screen.getByTestId('markdown')).toHaveTextContent('bold', { exact: true });
    expect(pieceFont(field(), 'ld')).toBe(boldItalicFace);
    await press('Italic');
    expect(runs(saved)).toEqual([['bold', 'b']]);
  });

  it('Italic at the cursor in a bold word, then typing', async () => {
    await render(<Editor start="**bold**" />);
    await select(4, 4);
    await press('Italic');
    expect(saved).toBe('**bold**');
    await fireEvent.changeText(field(), 'boldx');
    expect(screen.getByTestId('markdown')).toHaveTextContent('boldx', { exact: true });
    expect(runs(saved)).toEqual([['bold', 'b'], ['x', 'bi']]);
    expect(JSON.stringify(within(screen.getByTestId('markdown')).getByText('x').props.style)).toMatch(/Italic/);
    expect(pieceFont(field(), 'x')).toBe(boldItalicFace);
  });
});
