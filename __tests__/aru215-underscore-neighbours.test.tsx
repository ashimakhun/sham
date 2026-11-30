// ARU-215 (ARU-195 AC 7, second revision, 7a–7f): an underscore is an italic mark only next to the listed neighbours.
// It starts italic at the start of the line or run, after a space, an opening bracket or quote, or an asterisk; it
// ends italic before a space or the end, with nothing between but closing punctuation; and no underscore inside a
// web or e-mail address typed as text is a mark. One parser: course descriptions, meeting notes and Blog posts.
import { render, screen } from '@testing-library/react-native';

import { CourseCard } from '@/components/CourseCard';
import { MarkdownText } from '@/components/MarkdownText';
import { type Inline, markdownToPlainText, parseInline, parseMarkdown, toggleWrap } from '@/lib/markdown';

import { courseA, fakeStore } from './helpers/fakeStore';
import { setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const text = (nodes: Inline[]): string =>
  nodes.map((n) => (n.type === 'text' || n.type === 'link' ? n.text : text(n.children))).join('');
/** The italic runs of one line, as their plain text. */
const italics = (nodes: Inline[]): string[] =>
  nodes.flatMap((n) => (n.type === 'italic' ? [text(n.children)] : n.type === 'bold' ? italics(n.children) : []));
const shown = (source: string) => text(parseInline(source));

// The 14 rows of the criterion's table: [row, the text, what shows, what is italic].
const ROWS: [string, string, string, string[]][] = [
  ['1', 'Docs: https://example.com/_next_/static', 'Docs: https://example.com/_next_/static', []],
  ['2', 'Open _init_.py first', 'Open _init_.py first', []],
  ['3', 'Folder path/_private_/x', 'Folder path/_private_/x', []],
  ['4', 'Write to _user_@example.com today_', 'Write to _user_@example.com today_', []],
  ['5a', 'key=_value_&x', 'key=_value_&x', []],
  ['5b', '#_tag_', '#_tag_', []],
  ['5c', 'C:\\_temp_\\x', 'C:\\_temp_\\x', []],
  ['5d', 'a-_b_-c', 'a-_b_-c', []],
  ['5e', 'v1._beta_', 'v1._beta_', []],
  ['6', '_https://example.com/a_b_', '_https://example.com/a_b_', []],
  ['7a', '_italic_.', 'italic.', ['italic']],
  ['7b', '(_italic_),', '(italic),', ['italic']],
  ['7c', '«_курсив_»!', '«курсив»!', ['курсив']],
  ['7d', '"_x_"?', '"x"?', ['x']],
  ['7e', '_note_: read', 'note: read', ['note']],
  ['8', 'Read _this_, then _that_; ok', 'Read this, then that; ok', ['this', 'that']],
  ['9', '_see https://t.me/sham_school_bot now_', 'see https://t.me/sham_school_bot now', ['see https://t.me/sham_school_bot now']],
  ['10', 'see _private_name and my_var_', 'see private_name and my_var', ['private_name and my_var']],
  ['11a', '**_x_**', 'x', ['x']],
  ['11b', '**bold**_x_', 'boldx', ['x']],
  ['11c', '_i **b** i_', 'i b i', ['i b i']],
  ['12a', '__init__.py', '__init__.py', []],
  ['12b', 'snake_case_names', 'snake_case_names', []],
  ['12c', 'maths_club_2026@example.kz', 'maths_club_2026@example.kz', []],
  ['12d', '_a_b', '_a_b', []],
  ['12e', '_unclosed', '_unclosed', []],
  ['13a', '*init*.py', 'init.py', ['init']],
  ['13b', '5 * 3 * 2', '5 * 3 * 2', []],
  ['14', '😀_x_😀', '😀_x_😀', []],
];

describe('the 14 rows of the criterion', () => {
  it.each(ROWS)('row %s: "%s" shows "%s"', (_row, source, plain, italic) => {
    expect(shown(source)).toBe(plain);
    expect(italics(parseInline(source))).toEqual(italic);
    // The card preview and its screen reader label drop only the underscores that are marks.
    expect(markdownToPlainText(source)).toBe(plain);
    // The same after a list marker.
    expect(markdownToPlainText(`- ${source}`)).toBe(plain);
    expect(markdownToPlainText(`1. ${source}`)).toBe(plain);
  });

  it('row 14: with spaces, or with asterisks, the text between the emoji is italic', () => {
    expect(italics(parseInline('😀 _x_ 😀'))).toEqual(['x']);
    expect(italics(parseInline('😀*x*😀'))).toEqual(['x']);
  });
});

describe('7a: where an underscore can start italic', () => {
  it.each(['(', '[', '{', '"', "'", '«', '“', '„', '‘', '*', ' ', '\t'])('after %j', (before) => {
    expect(italics(parseInline(`a${before}_x_ b`))).toEqual(['x']);
  });
  it('at the start of the line, of a list item and of a bold run', () => {
    expect(italics(parseInline('_x_'))).toEqual(['x']);
    expect(markdownToPlainText('- _item_')).toBe('item');
    expect(italics(parseInline('**_x_ y**'))).toEqual(['x']);
  });
  it.each(['/', '\\', '-', '@', '=', '&', '#', '.', ':', ',', ';', '!', '?', ')', ']', '»', '—', '+', '~', '😀', 'a', 'я', 'қ', '5', '_'])(
    'not after %j',
    (before) => {
      expect(shown(`a ${before}_x_ b`)).toBe(`a ${before}_x_ b`);
    },
  );
  it('not before a space', () => {
    expect(shown('_ x_ and _ _ and _')).toBe('_ x_ and _ _ and _');
  });
});

describe('7b: where an underscore can end italic', () => {
  it.each(['.', ',', ';', ':', '!', '?', '…', ')', ']', '}', '"', "'", '»', '”', '’', '*', '?!', ').', '"),', '...'])(
    'before %j and then a space or the end',
    (after) => {
      expect(italics(parseInline(`a _x_${after} b`))).toEqual(['x']);
      expect(italics(parseInline(`a _x_${after}`))).toEqual(['x']);
    },
  );
  it.each(['.py', ':8080', ',b', ')b', '/', '\\', '-', '@', '=', '&', '#', '(', '[', '«', '—', '😀', 'a', 'я', '5', '.5', '_'])(
    'not before %j',
    (after) => {
      expect(shown(`a _x_${after} b`)).toBe(`a _x_${after} b`);
    },
  );
  it('an opening underscore looks on for one that can close: `_init_.py is here_`', () => {
    expect(shown('_init_.py is here_')).toBe('init_.py is here');
    expect(shown('_x _y_')).toBe('x _y');
  });
});

describe('7c: no underscore inside a web or e-mail address typed as text is a mark', () => {
  it.each([
    'https://example.com/_next_/static',
    'see (https://e.com/_a_) now',
    'http://e.com/?q=_a_ ok',
    'www.example.com/_a_',
    'WWW.example.com/_a_',
    '_www.example.com_',
    'ftp://host/_a_',
    'mail _user_@example.kz now',
    '_a.b@example.kz_',
    'курс_по_математике@пример.кз',
  ])('"%s" as typed', (source) => {
    expect(shown(source)).toBe(source);
    expect(italics(parseInline(source))).toEqual([]);
  });
  it('an address does not stop italic around it or next to it', () => {
    expect(italics(parseInline('_see https://e.com/a_b now_'))).toEqual(['see https://e.com/a_b now']);
    expect(italics(parseInline('https://e.com/a_b _x_'))).toEqual(['x']);
    expect(italics(parseInline('_x_ me@example.kz _y_'))).toEqual(['x', 'y']);
    // "@" without a name before it, or without a letter after it, is not an address.
    expect(italics(parseInline('_@x_ and _x@_'))).toEqual(['@x', 'x@']);
  });
  it('a link keeps every underscore of its address and of its text', () => {
    expect(parseInline('[a_b_c](https://e.com/_x_/y_z_)')).toEqual([{ type: 'link', text: 'a_b_c', url: 'https://e.com/_x_/y_z_' }]);
  });
});

describe('7d: nothing vanishes', () => {
  it.each(['_', '_ _', '__', '___', '_a', 'a_', '_a_b_c', 'a_b_c_', '_a_.b', 'x _a_/b', '_ a _'])('"%s" as typed', (source) => {
    expect(shown(source)).toBe(source);
  });
  it('doubled underscores inside italic stay', () => {
    expect(shown('_a__b_')).toBe('a__b');
  });
  it('several lines: each line on its own', () => {
    expect(markdownToPlainText('_one\ntwo_')).toBe('_one two_');
    expect(parseMarkdown('_one_\n- _init_.py\n1. https://e.com/_next_/x').length).toBe(3);
    expect(markdownToPlainText('_one_\n- _init_.py\n1. https://e.com/_next_/x')).toBe('one _init_.py https://e.com/_next_/x');
  });
});

describe('7e: the same on every screen', () => {
  const SOURCE = ROWS.filter(([row]) => ['1', '2', '4', '7b', '8', '14'].includes(row))
    .map(([, source]) => source)
    .join('\n');
  const PLAIN = ROWS.filter(([row]) => ['1', '2', '4', '7b', '8', '14'].includes(row)).map(([, , plain]) => plain);

  it('formatted text (Course details, the pop-up, notes, Blog posts)', async () => {
    await render(<MarkdownText source={SOURCE} />);
    const all = screen.getByTestId('markdown');
    for (const line of PLAIN) expect(all).toHaveTextContent(line, { exact: false });
    for (const word of ['italic', 'this', 'that']) expect(JSON.stringify(screen.getByText(word).props.style)).toMatch(/Italic/);
    expect(screen.queryByText('next')).toBeNull();
    expect(screen.queryByText('init')).toBeNull();
  });

  it('the course card preview', async () => {
    setStore(fakeStore('S2'));
    await render(<CourseCard course={{ ...courseA, description: SOURCE }} />);
    expect(screen.getByTestId('course-description-preview', { includeHiddenElements: true })).toHaveTextContent(PLAIN.join(' '), {
      exact: true,
    });
  });
});

describe('7f: the Italic button writes underscores only where they are read as marks', () => {
  const press = (source: string, start: number, end: number) => toggleWrap(source, { start, end }, '_');
  // [what, text, start, end, what is written]
  it.each([
    ['a whole word after a space', 'a word b', 2, 6, 'a _word_ b'],
    ['a word in brackets', '(word)', 1, 5, '(_word_)'],
    ['a word in quotes before a comma', '«word», b', 1, 5, '«_word_», b'],
    ['a word before a full stop', 'a word.', 2, 6, 'a _word_.'],
    ['a word after a slash', 'a/word b', 2, 6, 'a/*word* b'],
    ['a word before a slash', 'a word/b', 2, 6, 'a *word*/b'],
    ['a word after an emoji', '😀word b', 2, 6, '😀*word* b'],
    ['a word before an emoji', 'a word😀', 2, 6, 'a *word*😀'],
    ['a file name before its ending', 'Open init.py', 5, 9, 'Open *init*.py'],
    ['a word after a hyphen', 'well-known b', 5, 10, 'well-*known* b'],
    ['part of a web address typed as text', 'see https://e.com/next/x', 18, 22, 'see https://e.com/*next*/x'],
    ['a whole web address typed as text', 'see https://e.com/a_b now', 4, 21, 'see *https://e.com/a_b* now'],
    ['the name of an e-mail address', 'to user@example.kz', 3, 7, 'to *user*@example.kz'],
    ['a word before a colon and a port', 'host:8080', 0, 4, '*host*:8080'],
  ])('%s', (_what, source, start, end, written) => {
    const on = press(source, start, end);
    expect(on.text).toBe(written);
    // Italic shows on the selected text, and no mark shows.
    expect(italics(parseInline(on.text))).toEqual([source.slice(start, end)]);
    expect(shown(on.text)).toBe(source);
    // A second press removes it.
    expect(toggleWrap(on.text, on.selection, '_').text).toBe(source);
  });

  it('an address keeps its own underscores when part of it is made italic', () => {
    const on = press('https://t.me/sham_school_bot', 13, 17);
    expect(on.text).toBe('https://t.me/*sham*_school_bot');
    expect(shown(on.text)).toBe('https://t.me/sham_school_bot');
  });

  it('at the cursor: underscores after a space or a bracket, asterisks after a slash, an emoji or a letter', () => {
    expect(press('a ', 2, 2).text).toBe('a __');
    expect(press('a (', 3, 3).text).toBe('a (__');
    expect(press('a/', 2, 2).text).toBe('a/**');
    expect(press('😀', 2, 2).text).toBe('😀**');
    expect(press('https://e.com/', 14, 14).text).toBe('https://e.com/**');
    for (const [source, at] of [['a ', 2], ['a (', 3], ['a/', 2], ['😀', 2], ['https://e.com/', 14]] as const) {
      const on = press(source, at, at);
      const typed = on.text.slice(0, on.selection.start) + 'new' + on.text.slice(on.selection.start);
      expect(italics(parseInline(typed))).toEqual(['new']);
      expect(shown(typed)).toBe(`${source}new`);
      expect(toggleWrap(on.text, on.selection, '_').text).toBe(source);
    }
  });

  it("ARU-214's cases next to bold marks still work", () => {
    expect(press('**bold**', 4, 6).text).toBe('**bo*ld***');
    expect(press('**bold**', 2, 6).text).toBe('**_bold_**');
    expect(press('re**work**ed', 4, 8).text).toBe('re**_work_**ed');
  });
});
