// ARU-208 (revised ARU-195 AC 7): an underscore inside a word is never a formatting mark, in course descriptions,
// meeting notes and Blog posts alike (one parser). Italic with underscores works only at word edges, and the Italic
// button writes asterisks where underscores would not work.
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';

import { CourseCard } from '@/components/CourseCard';
import { MarkdownEditor } from '@/components/MarkdownEditor';
import { MarkdownText } from '@/components/MarkdownText';
import { font } from '@/lib/fonts';
import { type Inline, markdownToPlainText, parseInline, toggleWrap } from '@/lib/markdown';

import { courseA, fakeStore } from './helpers/fakeStore';
import { fieldText, pieceFont } from './helpers/richField';
import { setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const text = (nodes: Inline[]): string =>
  nodes.map((n) => (n.type === 'text' || n.type === 'link' ? n.text : text(n.children))).join('');
/** The italic runs of one line, as their plain text. */
const italics = (nodes: Inline[]): string[] =>
  nodes.flatMap((n) => (n.type === 'italic' ? [text(n.children)] : n.type === 'bold' ? italics(n.children) : []));
const shown = (source: string) => text(parseInline(source));

describe('underscores inside a word stay as typed and nothing turns italic', () => {
  it.each([
    'Use snake_case_names here',
    'Join https://t.me/sham_school_bot today',
    'Write to maths_club_2026@example.kz',
    'a_b',
    'x_y@z.kz and email_me_at',
    // Russian
    'курс_по_математике',
    'Файл домашнее_задание_№3 и отчёт_за_2026_год',
    // Kazakh letters: ә ғ қ ң ө ұ ү һ і
    'қазақ_тілі_сабағы',
    'әдебиет_және_өнер, ұлттық_ойын_күні',
    // Digits on either side
    'v1_2_3 and 2026_11_29',
    'room_12_b, 7_сынып_2',
    // A letter with a combining accent (и + U+0306) before the underscore is still a letter
    'й_а_б',
    // Next to another underscore
    'Open __init__.py first',
    '__text__',
    'a__b__c and ___',
    // An underscore that could open but has nothing to close it
    'see _private_field_name and my_var',
  ])('"%s"', (source) => {
    expect(shown(source)).toBe(source);
    expect(italics(parseInline(source))).toEqual([]);
    expect(markdownToPlainText(source)).toBe(source);
  });
});

describe('_italic_ at word edges', () => {
  it.each([
    ['_italic_', 'italic', ['italic']],
    ['_italic_ at the start of the line', 'italic at the start of the line', ['italic']],
    ['at the end of the line _italic_', 'at the end of the line italic', ['italic']],
    ['(_italic_), then', '(italic), then', ['italic']],
    ['"_italic_"! and _two_.', '"italic"! and two.', ['italic', 'two']],
    ['_one_ and _two_', 'one and two', ['one', 'two']],
    ['file_name and _it_', 'file_name and it', ['it']],
    ['_snake_case_ here', 'snake_case here', ['snake_case']],
    ['_курсив_, _қазақша_ және _2026_', 'курсив, қазақша және 2026', ['курсив', 'қазақша', '2026']],
    ['**_x_**', 'x', ['x']],
    ['_two words_ ok', 'two words ok', ['two words']],
    // ARU-215 (AC 7, second revision, row 14): an emoji is no longer a word edge, so this shows as typed.
    ['😀_x_😀', '😀_x_😀', []],
  ])('"%s" shows "%s"', (source, plain, expected) => {
    expect(shown(source)).toBe(plain);
    expect(italics(parseInline(source))).toEqual(expected);
    expect(markdownToPlainText(source)).toBe(plain);
  });

  it.each(['_ spaced_', '_spaced _', '_unclosed', 'unclosed_', 'half_ and _half', '_'])(
    'the italic text cannot start or end with a space, and unclosed marks stay: "%s"',
    (source) => {
      expect(shown(source)).toBe(source);
      expect(italics(parseInline(source))).toEqual([]);
    },
  );

  it('asterisks work as before, also inside a word', () => {
    expect(italics(parseInline('*italic* and re*work*ed'))).toEqual(['italic', 'work']);
    expect(shown('re*work*ed')).toBe('reworked');
    expect(parseInline('**bold** in**side**')).toEqual([
      { type: 'bold', children: [{ type: 'text', text: 'bold' }] },
      { type: 'text', text: ' in' },
      { type: 'bold', children: [{ type: 'text', text: 'side' }] },
    ]);
    expect(shown('5 * 3 * 2')).toBe('5 * 3 * 2');
    expect(shown('**bold and _text')).toBe('**bold and _text');
  });
});

describe('the Italic button always gives visible italic', () => {
  const press = (source: string, start: number, end: number) => toggleWrap(source, { start, end }, '_');

  it('on a whole word or several words it writes underscores, as before', () => {
    expect(press('hello world', 6, 11).text).toBe('hello _world_');
    expect(press('hello big world', 6, 15).text).toBe('hello _big world_');
    expect(press('(word)', 1, 5).text).toBe('(_word_)');
    expect(press('привет мир', 7, 10).text).toBe('привет _мир_');
  });

  it.each([
    ['the middle of a word', 'reworked', 2, 6, 're*work*ed', 'work'],
    ['the start of a word', 'reworked', 0, 2, '*re*worked', 're'],
    ['the end of a word', 'reworked', 6, 8, 'rework*ed*', 'ed'],
    ['part of a Russian word', 'переработка', 4, 7, 'пере*раб*отка', 'раб'],
    ['part of a Kazakh word', 'қазақша', 0, 5, '*қазақ*ша', 'қазақ'],
    ['digits inside a number', '2026', 1, 3, '2*02*6', '02'],
    ['a part next to a typed underscore', 'snake_case_names', 6, 10, 'snake_*case*_names', 'case'],
  ])('on %s: italic shows, no underscore is added, and a second press removes it', (_n, source, start, end, marked, it) => {
    const on = press(source, start, end);
    expect(on.text).toBe(marked);
    expect(italics(parseInline(on.text))).toEqual([it]);
    expect(shown(on.text)).toBe(source);
    // The italic part stays selected, so the second press toggles it back.
    expect(on.text.slice(on.selection.start, on.selection.end)).toBe(it);
    expect(toggleWrap(on.text, on.selection, '_').text).toBe(source);
  });

  it('removes italic whichever mark wrote it, selected with or without its marks', () => {
    expect(press('hello _world_', 7, 12).text).toBe('hello world');
    expect(press('hello _world_', 6, 13).text).toBe('hello world');
    expect(press('hello *world*', 7, 12).text).toBe('hello world');
    expect(press('re*work*ed', 2, 8).text).toBe('reworked');
  });

  it('underscores that are not marks are plain text: never removed, never taken for italic', () => {
    // "re_work_ed" from before the fix shows its underscores now. Italic on "work" makes it italic again.
    const on = press('re_work_ed', 3, 7);
    expect(on.text).toBe('re_*work*_ed');
    expect(italics(parseInline(on.text))).toEqual(['work']);
    expect(toggleWrap(on.text, on.selection, '_').text).toBe('re_work_ed');
  });

  it('Italic on bold text adds italic inside or around the bold marks, and does not unwrap them', () => {
    expect(press('**bold**', 2, 6).text).toBe('**_bold_**');
    expect(press('**bold**', 0, 8).text).toBe('_**bold**_');
    expect(italics(parseInline('**_bold_**'))).toEqual(['bold']);
  });

  it('at the cursor: underscores at a word edge with a space, asterisks inside or next to a word', () => {
    expect(press('hi ', 3, 3)).toEqual({ text: 'hi __', selection: { start: 4, end: 4 } });
    expect(press('', 0, 0)).toEqual({ text: '__', selection: { start: 1, end: 1 } });
    expect(press('reworked', 2, 2)).toEqual({ text: 're**worked', selection: { start: 3, end: 3 } });
    expect(press('hi', 2, 2)).toEqual({ text: 'hi**', selection: { start: 3, end: 3 } });
    expect(press('hi', 0, 0)).toEqual({ text: '**hi', selection: { start: 1, end: 1 } });
    // What is typed into the empty pair shows italic.
    expect(italics(parseInline('re*new*worked'))).toEqual(['new']);
    // A second press on the empty pair removes it, for both marks; an empty bold pair is left alone.
    expect(press('hi __', 4, 4).text).toBe('hi ');
    expect(press('re**worked', 3, 3).text).toBe('reworked');
    expect(press('a ****', 4, 4).text).toBe('a **__**');
  });

  // ARU-250: the field shows the words with no marks; the Markdown it writes is checked through `saved`.
  let saved: string;
  function Editor({ start }: { start: string }) {
    const [value, setValue] = useState(start);
    saved = value;
    return <MarkdownEditor value={value} onChange={setValue} testID="editor" />;
  }

  it('in the editor: Italic on part of a word, then again', async () => {
    await render(<Editor start="An unbelievable day" />);
    const field = () => screen.getByTestId('editor');
    // "believ" inside "unbelievable"
    await fireEvent(field(), 'selectionChange', { nativeEvent: { selection: { start: 5, end: 11 } } });
    await fireEvent.press(screen.getByRole('button', { name: 'Italic' }));
    expect(saved).not.toContain('_');
    expect(markdownToPlainText(saved)).toBe('An unbelievable day');
    expect(italics(parseInline(saved))).toEqual(['believ']);
    expect(fieldText(field())).toBe('An unbelievable day');
    expect(pieceFont(field(), 'believ')).toBe(font(300, true).fontFamily);
    await fireEvent.press(screen.getByRole('button', { name: 'Italic' }));
    expect(saved).toBe('An unbelievable day');
  });
});

describe('shown text: notes and Blog posts (MarkdownText) and the course card', () => {
  const SOURCE = 'Bot: https://t.me/sham_school_bot\n- file_name.py and _it_\n1. курс_по_математике (_важно_)';

  it('MarkdownText keeps the inner underscores and drops only the marks of real italic', async () => {
    await render(<MarkdownText source={SOURCE} />);
    const all = screen.getByTestId('markdown');
    expect(all).toHaveTextContent(/https:\/\/t\.me\/sham_school_bot/);
    expect(all).toHaveTextContent(/file_name\.py and it/);
    expect(all).toHaveTextContent(/курс_по_математике \(важно\)/);
    // Italic is drawn with the italic face of the app font.
    for (const word of ['it', 'важно']) expect(JSON.stringify(screen.getByText(word).props.style)).toMatch(/Italic/);
  });

  it('the course card preview shows the same characters, without the outer marks', async () => {
    setStore(fakeStore('S2'));
    await render(<CourseCard course={{ ...courseA, description: SOURCE }} />);
    expect(screen.getByTestId('course-description-preview', { includeHiddenElements: true })).toHaveTextContent(
      'Bot: https://t.me/sham_school_bot file_name.py and it курс_по_математике (важно)',
      { exact: true },
    );
  });
});
