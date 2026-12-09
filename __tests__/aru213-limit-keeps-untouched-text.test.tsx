// ARU-213 (ARU-195 AC 8): at the 10,000 limit, text that does not fit is left out where it was typed or pasted. The
// text before and after that place is never cut or changed: typing in the middle, pasting in the middle, replacing a
// selection, autocorrect replacing a word, the toolbar, and a description that is already too long. Every test runs
// twice: with Intl.Segmenter (browsers) and without it (the fallback, for Hermes on iOS and Android).
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';

import EditCourseScreen from '@/app/courses/[id]/edit';
import NewCourseScreen from '@/app/courses/new';
import { MarkdownEditor } from '@/components/MarkdownEditor';
import { type CountBy, fitEdit, visibleLength } from '@/lib/markdown';

import { courseA, fakeStore } from './helpers/fakeStore';
import { fieldText } from './helpers/richField';
import { params, setStore } from './helpers/mocks';
import { seeded } from './helpers/seeded';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const SMILE = '😀';
const GRIN = '😁'; // shares its first half (\ud83d) with SMILE
const FLAG = '🇰🇿';
const FAMILY = '👨‍👩‍👧';
const ACCENT = '́';
const TOO_LONG = 'Description can be at most 10,000 characters.';
const NOTES_TOO_LONG = 'Notes can be at most 10,000 characters.';
const MAX = 10_000;
const full = 'a'.repeat(9_990) + 'TAILTAIL..';
/** No half of an emoji anywhere. */
const whole = (s: string) => !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s);
const put = (text: string, at: number, added: string, removed = 0) => text.slice(0, at) + added + text.slice(at + removed);

const IntlWithSegmenter = Intl as unknown as { Segmenter: unknown };
const realSegmenter = IntlWithSegmenter.Segmenter;

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe.each(['Intl.Segmenter', 'the fallback without Intl.Segmenter'])('counting with %s', (mode) => {
  beforeAll(() => {
    if (mode !== 'Intl.Segmenter') IntlWithSegmenter.Segmenter = undefined;
  });
  afterAll(() => {
    IntlWithSegmenter.Segmenter = realSegmenter;
  });

  describe('fitEdit: what the field holds after a change', () => {
    const fit = (prev: string, next: string, max = MAX, by: CountBy = 'visible') => fitEdit(prev, next, max, by);

    it('a change that fits, or that makes the text no longer, is taken as it is', () => {
      expect(fit('abc', 'abXc')).toEqual({ text: 'abXc', refused: false });
      expect(fit(full, full.slice(1))).toEqual({ text: full.slice(1), refused: false });
      // At the limit, one character replaced by another one.
      expect(fit(full, put(full, 3, SMILE, 1))).toEqual({ text: put(full, 3, SMILE, 1), refused: false });
      // An accent added to a letter is not a new character.
      expect(fit(full, put(full, 1, ACCENT)).refused).toBe(false);
    });

    it.each([
      ['at the start', 0],
      ['after the 5th character', 5],
      ['in the middle', 5_000],
      ['before the last character', 9_999],
      ['at the end', 10_000],
    ])('typing %s of a full text is refused: the text stays, the cursor goes back', (_where, at) => {
      for (const typed of ['X', SMILE, FLAG, FAMILY, '\n', ' ']) {
        expect(fit(full, put(full, at, typed))).toEqual({ text: full, refused: true, cursor: at, attempted: at + typed.length });
      }
    });

    it('a paste in the middle keeps what fits at that place, and the text after it stays', () => {
      const prev = 'a'.repeat(9_980) + 'TAILTAIL..'; // 10 free
      const pasted = 'PASTED-20-CHARS-HERE';
      const got = fit(prev, put(prev, 5, pasted));
      expect(got).toEqual({ text: put(prev, 5, 'PASTED-20-'), refused: true, cursor: 15, attempted: 25 });
      expect(visibleLength(got.text)).toBe(MAX);
      // No room at all: nothing is added, nothing is lost.
      expect(fit(full, put(full, 5, pasted)).text).toBe(full);
    });

    it('a paste is never cut inside an emoji', () => {
      const prev = 'я'.repeat(9_990) + 'TAIL'; // 6 free
      const got = fit(prev, put(prev, 100, FAMILY.repeat(4) + FLAG.repeat(4)));
      expect(got.text).toBe(put(prev, 100, FAMILY.repeat(4) + FLAG.repeat(2)));
      expect(got.cursor).toBe(100 + (FAMILY.repeat(4) + FLAG.repeat(2)).length);
      expect(visibleLength(got.text)).toBe(MAX);
      expect(whole(got.text)).toBe(true);
      // Counting UTF-16 units (notes): a flag that only half fits is left out whole.
      const units = fitEdit('ab', 'a' + FLAG + FLAG + 'b', 9, 'units');
      expect(units.text).toBe('a' + FLAG + 'b');
    });

    it('a paste over a selection keeps what fits in place of the selection', () => {
      // 5 characters selected in a full text, 20 pasted: 5 fit.
      const got = fit(full, put(full, 10, 'PASTED-20-CHARS-HERE', 5));
      expect(got.text).toBe(put(full, 10, 'PASTE', 5));
      expect(got.text.slice(-10)).toBe('TAILTAIL..');
      expect(got.cursor).toBe(15);
      // The whole text selected and a longer one pasted.
      expect(fit(full, 'b'.repeat(10_500)).text).toBe('b'.repeat(MAX));
    });

    it('autocorrect replacing a word with a longer one at the limit keeps the text around the word', () => {
      const prev = 'I cant go. ' + 'a'.repeat(9_979) + 'TAILTAIL..';
      expect(visibleLength(prev)).toBe(MAX);
      const got = fit(prev, prev.replace('cant', "can't"));
      expect(got.refused).toBe(true);
      expect(got.text.slice(0, 2)).toBe('I ');
      expect(got.text.slice(6)).toBe(prev.slice(6));
      expect(visibleLength(got.text)).toBe(MAX);
    });

    it('two emoji that share their first half: the text never holds half of one', () => {
      const prev = SMILE.repeat(MAX);
      const got = fit(prev, put(prev, 2, GRIN + GRIN, 2)); // the second 😀 replaced by 😁😁
      expect(got.text).toBe(put(prev, 2, GRIN, 2));
      expect(whole(got.text)).toBe(true);
      expect(fit(prev, put(prev, 2, GRIN)).text).toBe(prev);
    });

    it('the same letter typed into a run of that letter: the cursor goes back to where it was', () => {
      const prev = 'a'.repeat(MAX);
      const typed = 'a'.repeat(MAX + 1);
      // The selection as it was before the change, or the cursor just behind the typed letter.
      expect(fitEdit(prev, typed, MAX, 'visible', { start: 7, end: 7 })).toMatchObject({ text: prev, cursor: 7 });
      const hello = 'hel' + 'lo'.padEnd(MAX - 3, '.');
      expect(fitEdit(hello, put(hello, 3, 'l'), MAX, 'visible', { start: 3, end: 3 })).toMatchObject({ text: hello, cursor: 3 });
      expect(fitEdit(hello, put(hello, 3, 'X'), MAX, 'visible', { start: 4, end: 4 })).toMatchObject({ text: hello, cursor: 3 });
      // "l" typed between two "l" with only the later report cannot be told from "l" typed after them: the text is
      // the same either way, and the cursor is then one place further on.
      expect(fitEdit(hello, put(hello, 3, 'l'), MAX, 'visible', { start: 4, end: 4 })).toMatchObject({ text: hello, cursor: 4 });
      // A selection that does not match the change is not used.
      expect(fitEdit(hello, put(hello, 3, 'X'), MAX, 'visible', { start: 900, end: 950 })).toMatchObject({ text: hello, cursor: 3 });
    });

    it('a text already over the limit can only get shorter', () => {
      const over = 'a'.repeat(10_490) + 'TAILTAIL..';
      expect(fit(over, put(over, 5, 'X'))).toEqual({ text: over, refused: true, cursor: 5, attempted: 6 });
      expect(fit(over, put(over, 5, 'PASTE', 2)).text).toBe(over);
      expect(fit(over, put(over, 5, SMILE)).text).toBe(over);
      // Shorter, or the same length: taken, also while still over the limit.
      expect(fit(over, put(over, 5, '', 1)).text).toBe(put(over, 5, '', 1));
      expect(fit(over, put(over, 5, 'X', 1)).text).toBe(put(over, 5, 'X', 1));
      expect(fit(over, put(over, 5, 'X', 3)).refused).toBe(false);
    });

    it('random edits: the text before and after the edited place is never changed', () => {
      const random = seeded(213);
      const pieces = ['a', 'b', 'я', 'қ', ' ', '\n', SMILE, GRIN, FLAG, FAMILY, 'e' + ACCENT, '*', '_'];
      const some = (n: number) => Array.from({ length: n }, () => pieces[Math.floor(random() * pieces.length)]);
      for (let n = 0; n < 3_000; n++) {
        const by: CountBy = random() < 0.7 ? 'visible' : 'units';
        const max = 6 + Math.floor(random() * 10);
        const count = (s: string) => (by === 'visible' ? visibleLength(s) : s.length);
        const before = some(Math.floor(random() * 5));
        const removed = some(Math.floor(random() * 3));
        const after = some(Math.floor(random() * 5));
        // Fill the text up to (or a little over) the limit.
        while (count(before.join('') + removed.join('') + after.join('')) < max - Math.floor(random() * 3)) after.push('z');
        const added = some(Math.floor(random() * 6)).join('');
        const prev = before.join('') + removed.join('') + after.join('');
        const next = before.join('') + added + after.join('');
        // Half the time the selection before the change is known, as it is in the editor.
        const known = random() < 0.5;
        const at = before.join('').length;
        const got = fitEdit(prev, next, max, by, known ? { start: at, end: at + removed.join('').length } : undefined);
        const where = JSON.stringify([prev, next, max, by, known, got]);
        if (!got.refused) {
          expect([got.text, where]).toEqual([next, where]);
          expect([count(next) <= max || count(next) <= count(prev), where]).toEqual([true, where]);
          continue;
        }
        // Never longer than allowed, unless it was too long already; then it is unchanged.
        if (count(prev) > max) expect([got.text, where]).toEqual([prev, where]);
        else expect([count(got.text) <= max, where]).toEqual([true, where]);
        expect([whole(got.text) || !whole(prev) || !whole(next), where]).toEqual([true, where]);
        if (got.text !== prev && known) {
          // The old text before and after the selection, with the start of the added text between them.
          const start = got.text.startsWith(before.join(''));
          const end = got.text.endsWith(after.join(''));
          const middle = got.text.slice(at, got.text.length - after.join('').length);
          expect([start && end && added.startsWith(middle), where]).toEqual([true, where]);
          expect([got.cursor, where]).toEqual([at + middle.length, where]);
        } else if (got.text !== prev) {
          // Without the selection the place can be ambiguous ("ab" added next to "ab"), but it is always the old
          // text with a piece of the new text put in at one place, in exchange for no more than was taken out.
          let found = false;
          for (let i = 0; i <= prev.length && !found; i++) {
            for (let j = i; j <= Math.min(prev.length, i + removed.join('').length) && !found; j++) {
              if (got.text.length < i + prev.length - j) continue;
              const middle = got.text.slice(i, got.text.length - (prev.length - j));
              found = got.text.startsWith(prev.slice(0, i)) && got.text.endsWith(prev.slice(j)) && next.includes(middle);
            }
          }
          expect([found, where]).toEqual([true, where]);
        }
        expect([got.cursor !== undefined && got.cursor <= got.text.length, where]).toEqual([true, where]);
      }
    }, 60_000);
  });

  describe('New course', () => {
    const field = () => screen.getByTestId('new-course-description');
    async function open(start: string) {
      setStore(fakeStore('M'));
      await render(<NewCourseScreen />);
      await fireEvent.changeText(field(), start);
    }

    it('typing in the middle of a full description: refused, the message shows, the cursor stays where it was', async () => {
      await open(full);
      expect(screen.queryByText(TOO_LONG)).toBeNull();
      await fireEvent.changeText(field(), put(full, 5, 'X'));
      expect(field().props.value).toBe(full);
      expect(screen.getByText(TOO_LONG)).toBeTruthy();
      expect(field().props.selection).toEqual({ start: 5, end: 5 });
      // Again and again: nothing is pushed out at the end.
      for (const typed of ['Y', SMILE, '\n']) await fireEvent.changeText(field(), put(full, 5, typed));
      expect(field().props.value).toBe(full);
      // Deleting works, and the message goes.
      await fireEvent.changeText(field(), put(full, 5, '', 1));
      expect(field().props.value).toBe(put(full, 5, '', 1));
      expect(screen.queryByText(TOO_LONG)).toBeNull();
      expect(field().props.selection).toBeUndefined();
    });

    it('a paste in the middle with 10 characters free keeps 10 of them there, with the cursor after them', async () => {
      const start = 'a'.repeat(9_980) + 'TAILTAIL..';
      await open(start);
      await fireEvent.changeText(field(), put(start, 5, 'PASTED-20-CHARS-HERE'));
      expect(field().props.value).toBe(put(start, 5, 'PASTED-20-'));
      expect(field().props.selection).toEqual({ start: 15, end: 15 });
      expect(screen.getByText(TOO_LONG)).toBeTruthy();
      expect(screen.getByText('10,000 / 10,000')).toBeTruthy();
    });

    it('a paste at the end still keeps what fits (as before)', async () => {
      await open('я'.repeat(9_998));
      await fireEvent.changeText(field(), 'я'.repeat(9_998) + FAMILY + FLAG + SMILE);
      expect(field().props.value).toBe('я'.repeat(9_998) + FAMILY + FLAG);
      expect(screen.getByText(TOO_LONG)).toBeTruthy();
    });

    it('the description field still has no native limit, and reaching the limit exactly shows no message', async () => {
      await open('a'.repeat(9_999));
      expect(field().props.maxLength).toBeUndefined();
      await fireEvent.changeText(field(), put('a'.repeat(9_999), 4, SMILE));
      expect(visibleLength(field().props.value)).toBe(MAX);
      expect(screen.queryByText(TOO_LONG)).toBeNull();
    });

    it('a toolbar button at the limit changes nothing and shows the message', async () => {
      await open(full);
      await fireEvent(field(), 'selectionChange', { nativeEvent: { selection: { start: 2, end: 6 } } });
      for (const name of ['Bold', 'Italic', 'Bulleted list', 'Numbered list']) {
        await fireEvent.press(screen.getByRole('button', { name }));
        expect(field().props.value).toBe(full);
        expect(screen.getByText(TOO_LONG)).toBeTruthy();
      }
    });
  });

  describe('Edit course', () => {
    const field = () => screen.getByTestId('edit-course-description');
    async function open(description: string) {
      setStore(fakeStore('M', { courses: [{ ...courseA, description }] }));
      await render(<EditCourseScreen />);
    }

    it('a paste over a selection in a full description keeps the text after the selection', async () => {
      await open(full);
      await fireEvent.changeText(field(), put(full, 10, 'PASTED-20-CHARS-HERE', 5));
      expect(field().props.value).toBe(put(full, 10, 'PASTE', 5));
      expect(field().props.selection).toEqual({ start: 15, end: 15 });
    });

    it('a description already over the limit: adding in the middle is refused, shortening works', async () => {
      const over = 'a'.repeat(10_490) + 'TAILTAIL..';
      await open(over);
      await fireEvent.changeText(field(), put(over, 5, 'X'));
      expect(field().props.value).toBe(over);
      expect(field().props.selection).toEqual({ start: 5, end: 5 });
      expect(screen.getByText(TOO_LONG)).toBeTruthy();
      await fireEvent.changeText(field(), put(over, 5, 'PASTE', 2));
      expect(field().props.value).toBe(over);
      await fireEvent.changeText(field(), put(over, 5, '', 100));
      expect(field().props.value).toBe(put(over, 5, '', 100));
      expect(screen.queryByText(TOO_LONG)).toBeNull();
    });
  });

  describe('the editor after a refused edit', () => {
    function Editor({ start, countBy }: { start: string; countBy: CountBy }) {
      const [value, setValue] = useState(start);
      return <MarkdownEditor value={value} onChange={setValue} maxLength={12} countBy={countBy} testID="editor" />;
    }
    const field = () => screen.getByTestId('editor');
    const cursorAt = (at: number) => fireEvent(field(), 'selectionChange', { nativeEvent: { selection: { start: at, end: at } } });

    // ARU-250: Bold or Italic with no selection no longer writes an empty pair of marks (it turns the format on for
    // what is typed next), so where the toolbar acts is checked through its state (AC 4): the cursor is put back
    // inside a bold word, and the refused text would have left it in plain text.
    const boldOn = () => screen.getByRole('button', { name: 'Bold' }).props.accessibilityState?.selected;

    it('the toolbar acts where the cursor was put back, not where the refused text left it', async () => {
      await render(<Editor start="ab**cd**efgh" countBy="visible" />);
      expect(fieldText(field())).toBe('abcdefgh');
      await cursorAt(3);
      expect(boldOn()).toBe(true);
      await fireEvent.changeText(field(), 'abcXXXdefgh');
      expect(fieldText(field())).toBe('abcdefgh');
      expect(field().props.selection).toEqual({ start: 3, end: 3 });
      // The field reports the cursor behind the refused text once (in the plain "efgh"); that report is not where the
      // cursor is.
      await cursorAt(6);
      expect(boldOn()).toBe(true);
    });

    it('a real move of the cursor after a refused edit is followed', async () => {
      await render(<Editor start="ab**cd**efgh" countBy="visible" />);
      await cursorAt(3);
      await fireEvent.changeText(field(), 'abcXdefgh');
      await cursorAt(7); // the user taps somewhere else
      expect(field().props.selection).toBeUndefined();
      expect(boldOn()).toBe(false);
    });
  });

  describe('notes and Share material keep their own limit', () => {
    function Notes({ start }: { start: string }) {
      const [value, setValue] = useState(start);
      return <MarkdownEditor value={value} onChange={setValue} testID="notes" />;
    }
    const field = () => screen.getByTestId('notes');

    it('the native limit of 10,000 units is still set, and an emoji still counts as 2', async () => {
      await render(<Notes start={SMILE.repeat(4_600)} />);
      expect(field().props.maxLength).toBe(MAX);
      expect(screen.getByText('9,200 / 10,000')).toBeTruthy();
    });

    it('where the field itself does not stop the text, text added in the middle no longer pushes the end out', async () => {
      await render(<Notes start={full} />);
      await fireEvent.changeText(field(), put(full, 5, 'X'));
      expect(field().props.value).toBe(full);
      expect(screen.getByText(NOTES_TOO_LONG)).toBeTruthy();
      await fireEvent.changeText(field(), full + 'X');
      expect(field().props.value).toBe(full);
    });

    it('reaching the limit exactly still shows the notes message (the field has cut the rest)', async () => {
      await render(<Notes start={'a'.repeat(9_999)} />);
      await fireEvent.changeText(field(), 'a'.repeat(MAX));
      expect(field().props.value).toBe('a'.repeat(MAX));
      expect(screen.getByText(NOTES_TOO_LONG)).toBeTruthy();
    });
  });
});
