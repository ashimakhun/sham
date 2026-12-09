// ARU-209 (revised ARU-195 AC 8): the course description limit counts what the user sees as one character (an emoji,
// a flag, a family emoji, a skin-tone emoji and an accented letter are 1 each). Notes and Share material keep
// counting UTF-16 units. No editor's cut ever splits an emoji. Every test runs twice: with Intl.Segmenter (browsers)
// and without it (the fallback, for Hermes on iOS and Android).
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { type ReactElement, useState } from 'react';

import EditCourseScreen from '@/app/courses/[id]/edit';
import NewCourseScreen from '@/app/courses/new';
import { MarkdownEditor } from '@/components/MarkdownEditor';
import { I18nContext, make } from '@/i18n/context';
import { font } from '@/lib/fonts';
import { cutToLimit, visibleLength } from '@/lib/markdown';
import { colors } from '@/lib/theme';

import { courseA, fakeStore } from './helpers/fakeStore';
import { fieldText, pieceFont } from './helpers/richField';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const SMILE = '😀'; // 2 units
const FLAG = '🇰🇿'; // 4 units
const FAMILY = '👨‍👩‍👧'; // 8 units
const THUMB = '👍🏽'; // 4 units
const ACCENTED = 'й'; // й typed as two code points
const TOO_LONG = 'Description can be at most 10,000 characters.';
const isDisabled = (el: { props: { accessibilityState?: { disabled?: boolean } } }) => !!el.props.accessibilityState?.disabled;
const ru = (ui: ReactElement) => <I18nContext.Provider value={make('ru')}>{ui}</I18nContext.Provider>;
/** True when the text ends with half of a surrogate pair. */
const endsWithHalf = (s: string) => /[\ud800-\udbff]$/.test(s);

const IntlWithSegmenter = Intl as unknown as { Segmenter: unknown };
const realSegmenter = IntlWithSegmenter.Segmenter;

// A mix of everything the fallback has to agree with Intl.Segmenter on.
const MIXED = `Hi ${SMILE}${FLAG}${FLAG} ${FAMILY}${THUMB} ${ACCENTED}é 1️⃣❤️🏴󠁧󠁢󠁥󠁮󠁧󠁿 👩🏽‍💻 қазақ **b**\n- x\r\ny`;
const MIXED_COUNT = [...new (realSegmenter as typeof Intl.Segmenter)(undefined, { granularity: 'grapheme' }).segment(MIXED)].length;

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

it('this test run has Intl.Segmenter, so both paths are really tested', () => {
  expect(typeof realSegmenter).toBe('function');
});

describe.each(['Intl.Segmenter', 'the fallback without Intl.Segmenter'])('counting with %s', (mode) => {
  beforeAll(() => {
    if (mode !== 'Intl.Segmenter') IntlWithSegmenter.Segmenter = undefined;
  });
  afterAll(() => {
    IntlWithSegmenter.Segmenter = realSegmenter;
  });

  it('uses the path this block is about', () => {
    expect(typeof IntlWithSegmenter.Segmenter).toBe(mode === 'Intl.Segmenter' ? 'function' : 'undefined');
  });

  describe('visibleLength', () => {
    it.each([
      ['an emoji', SMILE, 1],
      ['a flag', FLAG, 1],
      ['two flags', FLAG + FLAG, 2],
      ['a family emoji', FAMILY, 1],
      ['a skin-tone emoji', THUMB, 1],
      ['a profession emoji with a skin tone', '👩🏽‍💻', 1],
      ['й as two code points', ACCENTED, 1],
      ['é as two code points', 'é', 1],
      ['a keycap', '1️⃣', 1],
      ['a heart with a variation selector', '❤️', 1],
      ['the flag of England (tag characters)', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', 1],
      ['letters around an emoji', `a${SMILE}b`, 3],
      ['Russian and Kazakh letters', 'қазақша және по-русски', 22],
      ['marks, spaces and line breaks', '**b** _i_\n- x\n1. y', 18],
      ['empty', '', 0],
    ])('%s', (_name, text, n) => {
      expect(visibleLength(text)).toBe(n);
    });

    it('plain text counts exactly as text.length', () => {
      const plain = 'Plain ASCII, with **marks**, [a link](https://example.com)\n- and lists\n\n1. too';
      expect(visibleLength(plain)).toBe(plain.length);
      expect(visibleLength('я'.repeat(10_000))).toBe(10_000);
    });

    it('agrees with Intl.Segmenter on a mixed text', () => {
      expect(visibleLength(MIXED)).toBe(MIXED_COUNT);
    });
  });

  describe('cutToLimit', () => {
    it('by visible characters: 10,050 emoji keep exactly 10,000, the last one whole', () => {
      const kept = cutToLimit(SMILE.repeat(10_050), 10_000, 'visible');
      expect(kept).toBe(SMILE.repeat(10_000));
    });

    it('by visible characters: flags, families and accents are kept or dropped whole', () => {
      expect(cutToLimit(`ab${FAMILY}${FLAG}cd`, 3, 'visible')).toBe(`ab${FAMILY}`);
      expect(cutToLimit(`${FLAG}${FLAG}${FLAG}`, 2, 'visible')).toBe(FLAG + FLAG);
      expect(cutToLimit(`${ACCENTED}${ACCENTED}`, 1, 'visible')).toBe(ACCENTED);
      expect(cutToLimit('short', 10, 'visible')).toBe('short');
      expect(cutToLimit('anything', 0, 'visible')).toBe('');
    });

    it('by units (notes, Share material): the same as slice for plain text', () => {
      expect(cutToLimit('abcdef', 4)).toBe('abcd');
      expect(cutToLimit('abc', 4)).toBe('abc');
      expect(cutToLimit('я'.repeat(12), 10)).toBe('я'.repeat(10));
    });

    it('by units: never ends with half an emoji, and never cuts a flag or a family in two', () => {
      // slice(0, 10) would keep a lone surrogate here.
      expect(`${'a'.repeat(9)}${SMILE}`.slice(0, 10)).toMatch(/[\ud800-\udbff]$/);
      expect(cutToLimit(`${'a'.repeat(9)}${SMILE}`, 10)).toBe('a'.repeat(9));
      expect(cutToLimit(`${'a'.repeat(8)}${SMILE}b`, 10)).toBe(`${'a'.repeat(8)}${SMILE}`);
      expect(cutToLimit(`aa${FLAG}`, 4)).toBe('aa');
      expect(cutToLimit(`aa${FAMILY}`, 7)).toBe('aa');
      expect(cutToLimit(`aa${FAMILY}`, 10)).toBe(`aa${FAMILY}`);
      for (let max = 0; max <= MIXED.length; max++) {
        const kept = cutToLimit(MIXED, max);
        expect(kept.length).toBeLessThanOrEqual(max);
        expect(MIXED.startsWith(kept)).toBe(true);
        expect(endsWithHalf(kept)).toBe(false);
        expect(kept.endsWith('‍')).toBe(false);
      }
    });
  });

  describe('New course: the description limit counts visible characters', () => {
    const field = () => screen.getByTestId('new-course-description');
    const create = () => screen.getByRole('button', { name: 'Create course' });
    async function open(wrap: (ui: ReactElement) => ReactElement = (ui) => ui) {
      const s = fakeStore('M');
      setStore(s);
      await render(wrap(<NewCourseScreen />));
      return s;
    }

    it('has no native limit: it would count an emoji as 2 and refuse it without a message', async () => {
      await open();
      expect(field().props.maxLength).toBeUndefined();
    });

    it('9,999 emoji, one more fits and the counter is red at 10,000 / 10,000; another is refused with the message', async () => {
      await open();
      await fireEvent.changeText(field(), SMILE.repeat(9_999));
      expect(screen.getByText('9,999 / 10,000')).toBeTruthy();
      expect(screen.getByText('9,999 / 10,000').props.style).not.toContainEqual(expect.objectContaining({ color: colors.danger }));
      await fireEvent.changeText(field(), SMILE.repeat(10_000));
      expect(field().props.value).toBe(SMILE.repeat(10_000));
      expect(field().props.value).toHaveLength(20_000);
      const counter = screen.getByText('10,000 / 10,000');
      expect(counter.props.style).toContainEqual(expect.objectContaining({ color: colors.danger }));
      expect(counter.props.accessibilityLabel).toMatch(/10,?000/);
      expect(screen.queryByText(TOO_LONG)).toBeNull();
      await fireEvent.changeText(field(), SMILE.repeat(10_001));
      expect(field().props.value).toBe(SMILE.repeat(10_000));
      expect(screen.getByText(TOO_LONG)).toBeTruthy();
      expect(screen.queryByText(/Notes can be at most/)).toBeNull();
    });

    it('the refused emoji shows the message in Russian too', async () => {
      await open(ru);
      await fireEvent.changeText(field(), SMILE.repeat(10_000));
      expect(screen.getByText(/^10\s000 \/ 10\s000$/)).toBeTruthy();
      await fireEvent.changeText(field(), SMILE.repeat(10_000) + SMILE);
      expect(field().props.value).toBe(SMILE.repeat(10_000));
      expect(screen.getByText(/^Описание может быть не длиннее 10\s000 символов\.$/)).toBeTruthy();
    });

    it.each([
      ['an emoji', SMILE],
      ['a flag', FLAG],
      ['a family emoji', FAMILY],
      ['a skin-tone emoji', THUMB],
      ['й typed as two code points', ACCENTED],
      ['a letter', 'я'],
      ['a line break', '\n'],
    ])('%s moves the counter by 1', async (_name, one) => {
      await open();
      await fireEvent.changeText(field(), 'a'.repeat(9_000));
      expect(screen.getByText('9,000 / 10,000')).toBeTruthy();
      await fireEvent.changeText(field(), 'a'.repeat(9_000) + one);
      expect(screen.getByText('9,001 / 10,000')).toBeTruthy();
    });

    it('a paste of 10,050 emoji into the empty field keeps exactly 10,000 whole ones and shows the message', async () => {
      await open();
      await fireEvent.changeText(field(), SMILE.repeat(10_050));
      expect(field().props.value).toBe(SMILE.repeat(10_000));
      expect(screen.getByText('10,000 / 10,000')).toBeTruthy();
      expect(screen.getByText(TOO_LONG)).toBeTruthy();
    });

    it('9,998 letters then a paste of three emoji: two are kept, both whole', async () => {
      await open();
      await fireEvent.changeText(field(), 'a'.repeat(9_998));
      await fireEvent.changeText(field(), 'a'.repeat(9_998) + SMILE.repeat(3));
      expect(field().props.value).toBe('a'.repeat(9_998) + SMILE.repeat(2));
      expect(screen.getByText(TOO_LONG)).toBeTruthy();
      // A family emoji that does not fit is dropped whole, never cut to some of its people.
      await fireEvent.changeText(field(), 'a'.repeat(9_999));
      await fireEvent.changeText(field(), 'a'.repeat(9_999) + FAMILY + FLAG);
      expect(field().props.value).toBe('a'.repeat(9_999) + FAMILY);
    });

    it('the toolbar counts the same way: Bold (+4) works at 9,996 with emoji and is refused at 9,997', async () => {
      await open();
      const select = { nativeEvent: { selection: { start: 0, end: 4 } } };
      const at9996 = 'word' + SMILE.repeat(9_992);
      await fireEvent.changeText(field(), at9996);
      await fireEvent(field(), 'selectionChange', select);
      await fireEvent.press(screen.getByRole('button', { name: 'Bold' }));
      // ARU-250: the field shows "word" bold with no marks; the saved text is "**word**" + 9,992 emoji = 10,000.
      expect(fieldText(field())).toBe(at9996);
      expect(pieceFont(field(), 'word')).toBe(font(600).fontFamily);
      expect(screen.getByText('10,000 / 10,000')).toBeTruthy();
      expect(screen.queryByText(TOO_LONG)).toBeNull();

      // A fresh form (the field now shows bold, so typing into it would keep the bold).
      await open();
      const at9997 = 'word' + SMILE.repeat(9_993);
      await fireEvent.changeText(field(), at9997);
      await fireEvent(field(), 'selectionChange', select);
      await fireEvent.press(screen.getByRole('button', { name: 'Bold' }));
      expect(field().props.value).toBe(at9997);
      expect(pieceFont(field(), 'word')).toBeUndefined();
      expect(screen.getByText(TOO_LONG)).toBeTruthy();
    });

    it('Create is enabled at exactly 10,000 emoji (20,000 units) and saves them whole', async () => {
      const s = await open();
      await fireEvent.changeText(screen.getByPlaceholderText('e.g. Algebra — Grade 7'), 'Geo');
      await fireEvent.changeText(field(), SMILE.repeat(10_000));
      expect(isDisabled(create())).toBe(false);
      await fireEvent.press(create());
      await waitFor(() =>
        expect(s.addCourse).toHaveBeenCalledWith(expect.objectContaining({ description: SMILE.repeat(10_000) })),
      );
    });

    it('plain text gives the same numbers as before', async () => {
      await open();
      await fireEvent.changeText(field(), 'a'.repeat(8_999));
      expect(screen.queryByText(/\/ 10,000/)).toBeNull();
      await fireEvent.changeText(field(), `${'a'.repeat(9_990)}${'P'.repeat(30)}`);
      expect(field().props.value).toBe(`${'a'.repeat(9_990)}${'P'.repeat(10)}`);
      expect(screen.getByText(TOO_LONG)).toBeTruthy();
    });
  });

  describe('Edit course', () => {
    const field = () => screen.getByTestId('edit-course-description');
    const save = () => screen.getByRole('button', { name: 'Save' });

    it('Save is enabled at exactly 10,000 emoji and stores them whole', async () => {
      const s = fakeStore('M', { courses: [{ ...courseA, description: 'Old' }] });
      setStore(s);
      await render(<EditCourseScreen />);
      expect(field().props.maxLength).toBeUndefined();
      await fireEvent.changeText(field(), SMILE.repeat(10_000));
      expect(isDisabled(save())).toBe(false);
      await fireEvent.press(save());
      await waitFor(() => expect(s.setCourseDescription).toHaveBeenCalledWith('A', SMILE.repeat(10_000)));
    });

    it('a description over 10,000 visible characters opens whole, can only shrink, and Save waits until it fits', async () => {
      setStore(fakeStore('M', { courses: [{ ...courseA, description: SMILE.repeat(10_500) }] }));
      await render(<EditCourseScreen />);
      expect(field().props.value).toBe(SMILE.repeat(10_500));
      expect(screen.getByText('10,500 / 10,000').props.style).toContainEqual(expect.objectContaining({ color: colors.danger }));
      await fireEvent.changeText(field(), SMILE.repeat(10_501));
      expect(field().props.value).toBe(SMILE.repeat(10_500));
      expect(screen.getByText(TOO_LONG)).toBeTruthy();
      await fireEvent.changeText(field(), SMILE.repeat(10_200));
      expect(field().props.value).toBe(SMILE.repeat(10_200));
      expect(isDisabled(save())).toBe(true);
      await fireEvent.changeText(field(), SMILE.repeat(10_000));
      expect(isDisabled(save())).toBe(false);
    });

    it('6,000 emoji (12,000 units) is not over the limit: nothing is red and Save works', async () => {
      const s = fakeStore('M', { courses: [{ ...courseA, description: 'Old' }] });
      setStore(s);
      await render(<EditCourseScreen />);
      await fireEvent.changeText(field(), SMILE.repeat(6_000));
      expect(screen.queryByText(/\/ 10,000/)).toBeNull();
      expect(isDisabled(save())).toBe(false);
    });
  });

  describe('notes and Share material (the default editor) keep counting units', () => {
    function Editor({ start }: { start: string }) {
      const [value, setValue] = useState(start);
      return <MarkdownEditor value={value} onChange={setValue} testID="editor" />;
    }
    const field = () => screen.getByTestId('editor');

    it('an emoji still counts as 2, the native limit stays 10,000, and the notes message shows', async () => {
      await render(<Editor start={'a'.repeat(9_000)} />);
      expect(field().props.maxLength).toBe(10_000);
      await fireEvent.changeText(field(), 'a'.repeat(9_000) + SMILE);
      expect(screen.getByText('9,002 / 10,000')).toBeTruthy();
      await fireEvent.changeText(field(), 'a'.repeat(9_000) + FLAG + FAMILY);
      expect(screen.getByText('9,012 / 10,000')).toBeTruthy();
      await fireEvent.changeText(field(), 'a'.repeat(10_001));
      expect(field().props.value).toHaveLength(10_000);
      expect(screen.getByText('Notes can be at most 10,000 characters.')).toBeTruthy();
      expect(screen.getByText('10,000 / 10,000')).toBeTruthy();
    });

    it('reaching 10,000 exactly still shows the notes message, as before', async () => {
      await render(<Editor start={'a'.repeat(9_999)} />);
      await fireEvent.changeText(field(), 'a'.repeat(10_000));
      expect(field().props.value).toHaveLength(10_000);
      expect(screen.getByText('Notes can be at most 10,000 characters.')).toBeTruthy();
    });

    it('a cut at 10,000 units never keeps half an emoji', async () => {
      await render(<Editor start={'a'.repeat(9_999)} />);
      // The emoji would straddle the limit: units 10,000 and 10,001.
      await fireEvent.changeText(field(), 'a'.repeat(9_999) + SMILE.repeat(5));
      expect(field().props.value).toBe('a'.repeat(9_999));
      expect(endsWithHalf(field().props.value)).toBe(false);
      expect(screen.getByText('Notes can be at most 10,000 characters.')).toBeTruthy();
      // 5,000 emoji fit exactly (10,000 units); the paste of 5,010 keeps 5,000 whole ones.
      await fireEvent.changeText(field(), '');
      await fireEvent.changeText(field(), SMILE.repeat(5_010));
      expect(field().props.value).toBe(SMILE.repeat(5_000));
    });

    it('an over-limit value is never cut by the native field and can only shrink (ARU-142)', async () => {
      await render(<Editor start={'a'.repeat(10_500)} />);
      expect(field().props.maxLength).toBe(10_500);
      await fireEvent.changeText(field(), 'a'.repeat(10_501));
      expect(field().props.value).toHaveLength(10_500);
      await fireEvent.changeText(field(), 'a'.repeat(10_400));
      expect(field().props.value).toHaveLength(10_400);
    });
  });
});
