// ARU-215 (ARU-195 AC 7, second revision, 7a–7f): an underscore is an italic mark only next to the listed neighbours.
// It starts italic at the start of the line or run, after a space, an opening bracket or quote, or an asterisk; it
// ends italic before a space or the end, with nothing between but closing punctuation; and no underscore inside a
// web or e-mail address typed as text is a mark. One parser: course descriptions, meeting notes and Blog posts.
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';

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
  // ARU-251 (product owner, 6 Dec): `\\_` is an escape and shows `_` without the backslash.
  ['5c', 'C:\\_temp_\\x', 'C:_temp_\\x', []],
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
  it.each(['/', '-', '@', '=', '&', '#', '.', ':', ',', ';', '!', '?', ')', ']', '»', '—', '+', '~', '😀', 'a', 'я', 'қ', '5', '_'])(
    'not after %j',
    (before) => {
      expect(shown(`a ${before}_x_ b`)).toBe(`a ${before}_x_ b`);
    },
  );
  // ARU-251 (product owner, 6 Dec): after a backslash the `_` is escaped. It shows without the backslash and still starts no italic.
  it('not after "\\" (the ARU-251 escape)', () => {
    expect(shown('a \\_x_ b')).toBe('a _x_ b');
    expect(italics(parseInline('a \\_x_ b'))).toEqual([]);
  });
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

// ---------------------------------------------------------------------------------------------------------------
// ARU-218 (AC 7g): underscores and real links. A real link `[text](http/https address)` is read first and is one
// unit: no underscore inside it is a mark, the "address typed as text" run of 7c stops at it, and an underscore right
// before "[" or right after ")" follows 7a and 7b. Rows 15–28 of the criterion; rows 1–14 above are unchanged.

/** The links of one line: [text, address]. */
const links = (nodes: Inline[]): [string, string][] =>
  nodes.flatMap((n) => (n.type === 'link' ? [[n.text, n.url] as [string, string]] : n.type === 'text' ? [] : links(n.children)));
/** The bold runs of one line, as their plain text. */
const bolds = (nodes: Inline[]): string[] =>
  nodes.flatMap((n) => (n.type === 'bold' ? [text(n.children)] : n.type === 'italic' ? bolds(n.children) : []));

// [row, the text, what shows, what is italic, the links as [text, address]]
const LINK_ROWS: [string, string, string, string[], [string, string][]][] = [
  ['15', '_Source: [the site](https://example.com/a_b)_', 'Source: the site', ['Source: the site'], [['the site', 'https://example.com/a_b']]],
  ['16', '_Source: [the site](https://example.com)_.', 'Source: the site.', ['Source: the site'], [['the site', 'https://example.com']]],
  ['17', '_[Docs](https://example.com/docs) are here_', 'Docs are here', ['Docs are here'], [['Docs', 'https://example.com/docs']]],
  ['18', '_see [docs](https://example.com) for more_', 'see docs for more', ['see docs for more'], [['docs', 'https://example.com']]],
  ['19a', '_see [my_file_name](https://example.com) now_', 'see my_file_name now', ['see my_file_name now'], [['my_file_name', 'https://example.com']]],
  ['19b', '[_x_](https://example.com)', '_x_', [], [['_x_', 'https://example.com']]],
  ['20', '_Docs: [api](https://example.com/_x_/y)_', 'Docs: api', ['Docs: api'], [['api', 'https://example.com/_x_/y']]],
  ['21', '_see https://example.com/a_b and [docs](https://example.com/c_d)_', 'see https://example.com/a_b and docs', ['see https://example.com/a_b and docs'], [['docs', 'https://example.com/c_d']]],
  ['22', '[docs](https://example.com/a_b) https://example.com/_next_/static', 'docs https://example.com/_next_/static', [], [['docs', 'https://example.com/a_b']]],
  ['23a', '**[site](https://example.com/a_b)**', 'site', [], [['site', 'https://example.com/a_b']]],
  ['23b', '**_[x](https://e.com)_**', 'x', ['x'], [['x', 'https://e.com']]],
  ['24', '(_[x](https://e.com)_),', '(x),', ['x'], [['x', 'https://e.com']]],
  ['25a', '[x](https://e.com)_y_', 'x_y_', [], [['x', 'https://e.com']]],
  ['25b', '_x_[a](https://e.com)', '_x_a', [], [['a', 'https://e.com']]],
  ['26a', '_see [x](https://e.com) at www.site.kz_', '_see x at www.site.kz_', [], [['x', 'https://e.com']]],
  ['26b', '_see www.site.kz_', '_see www.site.kz_', [], []],
  ['26c', '_https://example.com/a_b_', '_https://example.com/a_b_', [], []],
  ['27', '_see [x](ftp://host/a)_', '_see [x](ftp://host/a)_', [], []],
  ['28a', '_a [x](https://e.com/b_) c', '_a x c', [], [['x', 'https://e.com/b_']]],
  ['28b', '_a [x_](https://e.com) c', '_a x_ c', [], [['x_', 'https://e.com']]],
];

describe('ARU-218, AC 7g: rows 15–28, underscores and real links', () => {
  it.each(LINK_ROWS)('row %s: "%s" shows "%s"', (_row, source, plain, italic, linked) => {
    const nodes = parseInline(source);
    expect(shown(source)).toBe(plain);
    expect(italics(nodes)).toEqual(italic);
    // The link shows its text as typed and opens its address with every character.
    expect(links(nodes)).toEqual(linked);
    // The card preview and its screen reader label: the same text without the marks, the link as its text only.
    expect(markdownToPlainText(source)).toBe(plain);
    // The same after a list marker.
    expect(markdownToPlainText(`- ${source}`)).toBe(plain);
    expect(markdownToPlainText(`1. ${source}`)).toBe(plain);
    const [bullets] = parseMarkdown(`- ${source}`);
    expect(bullets.type === 'bullets' ? bullets.items[0] : null).toEqual(nodes);
    const [numbers] = parseMarkdown(`1. ${source}`);
    expect(numbers.type === 'numbers' ? numbers.items[0].content : null).toEqual(nodes);
  });

  it('row 23: the link is bold, and in the second text bold and italic', () => {
    expect(bolds(parseInline('**[site](https://example.com/a_b)**'))).toEqual(['site']);
    expect(parseInline('**_[x](https://e.com)_**')).toEqual([
      { type: 'bold', children: [{ type: 'italic', children: [{ type: 'link', text: 'x', url: 'https://e.com' }] }] },
    ]);
  });

  it('rows 15, 17, 18 and 23: as on main before ARU-215, the same text with asterisks shows the same', () => {
    for (const [, source, plain, italic, linked] of LINK_ROWS.filter(([row]) => ['15', '17', '18', '23b', '24'].includes(row))) {
      const stars = source.replace(/(^|[*(])_/, '$1*').replace(/_($|[*).])/, '*$1');
      expect(stars).not.toBe(source);
      expect([shown(stars), italics(parseInline(stars)), links(parseInline(stars))]).toEqual([plain, italic, linked]);
    }
  });

  it('a real link is one unit: no underscore in its text or address opens or closes italic', () => {
    // Inside the text, at both edges of the text and of the address.
    expect(parseInline('[_a_ b](https://e.com/_c_)')).toEqual([{ type: 'link', text: '_a_ b', url: 'https://e.com/_c_' }]);
    expect(italics(parseInline('_a [x](https://e.com/_b) c_'))).toEqual(['a x c']);
    expect(italics(parseInline('_a [x_ y](https://e.com) c_'))).toEqual(['a x_ y c']);
    // An underscore inside the link never starts italic that ends outside it.
    expect(shown('[_x](https://e.com) y_')).toBe('_x y_');
    expect(shown('[x](https://e.com/_y) z_')).toBe('x z_');
    // Two links on one line, italic around each and around both.
    expect(italics(parseInline('_[a](https://e.com/a_b)_ and _[c](https://e.com/c_d)_'))).toEqual(['a', 'c']);
    expect(italics(parseInline('_[a](https://e.com/a_b) and [c](https://e.com/c_d)_'))).toEqual(['a and c']);
  });

  it('the run of 7c stops at a real link, on both sides', () => {
    // A typed address right after and right before a link is still an address typed as text.
    expect(shown('[x](https://e.com)www.site.kz/_a_')).toBe('xwww.site.kz/_a_');
    expect(shown('www.site.kz/_a_[x](https://e.com)')).toBe('www.site.kz/_a_x');
    // The link's own "://" does not make the text that touches it an address.
    expect(italics(parseInline('"_[x](https://e.com)_"'))).toEqual(['x']);
    expect(italics(parseInline('_[x](https://e.com)_ _[y](https://e.com)_'))).toEqual(['x', 'y']);
    expect(italics(parseInline('_a_ [x](https://e.com/b_c) _d_'))).toEqual(['a', 'd']);
  });

  it('not a real link: shows as typed, and 7a–7c apply to it as plain text', () => {
    expect(shown('_see [x](ftp://host/a)_')).toBe('_see [x](ftp://host/a)_');
    expect(shown('_see [x](www.site.kz)_')).toBe('_see [x](www.site.kz)_');
    // Link safety (ARU-195 AC 2) is unchanged: nothing is a link, the text keeps every character.
    const unsafe = parseInline('_[x](javascript:alert(1))_');
    expect(links(unsafe)).toEqual([]);
    expect(text(unsafe)).toBe('[x](javascript:alert(1))');
    expect(links(parseInline('_[x](data:text/html,a_b)_'))).toEqual([]);
  });

  it('on screen: italic with the link inside, no underscore, and the link opens the exact address', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const source = LINK_ROWS.filter(([row]) => ['15', '17', '20', '23b'].includes(row))
      .map(([, line]) => line)
      .join('\n');
    await render(<MarkdownText source={source} />);
    const all = screen.getByTestId('markdown');
    for (const line of ['Source: the site', 'Docs are here', 'Docs: api']) expect(all).toHaveTextContent(line, { exact: false });
    expect(JSON.stringify(all)).not.toContain('_Source');
    expect(screen.queryByText(/_/)).toBeNull();
    // Each link stands inside an italic run.
    for (const label of ['the site', 'Docs', 'api', 'x']) {
      expect(JSON.stringify(screen.getByText(label).parent?.props.style)).toMatch(/Italic/);
    }
    for (const [label, url] of [['the site', 'https://example.com/a_b'], ['Docs', 'https://example.com/docs'], ['api', 'https://example.com/_x_/y'], ['x', 'https://e.com']]) {
      await fireEvent.press(screen.getByText(label));
      expect(open).toHaveBeenLastCalledWith(url);
    }
    open.mockRestore();
  });

  it('the course card preview: the text without the marks, the link as its text only', async () => {
    setStore(fakeStore('S2'));
    const rows = LINK_ROWS.filter(([row]) => ['15', '17', '20', '23b', '28a'].includes(row));
    await render(<CourseCard course={{ ...courseA, description: rows.map(([, line]) => line).join('\n') }} />);
    expect(screen.getByTestId('course-description-preview', { includeHiddenElements: true })).toHaveTextContent(
      rows.map(([, , plain]) => plain).join(' '),
      { exact: true },
    );
  });

  it('the Italic button on text that starts or ends with a link: italic shows, the link works, a second press undoes it', () => {
    for (const source of ['Source: [the site](https://example.com)', '[the site](https://example.com)', '[Docs](https://example.com/a_b) are here', 'a [x](https://e.com) b']) {
      const on = toggleWrap(source, { start: 0, end: source.length }, '_');
      expect(italics(parseInline(on.text))).toEqual([shown(source)]);
      expect(shown(on.text)).toBe(shown(source));
      expect(links(parseInline(on.text))).toEqual(links(parseInline(source)));
      expect(toggleWrap(on.text, on.selection, '_').text).toBe(source);
    }
    // Saved text from before (underscores around a link): one press takes the italic away again.
    const saved = '_Source: [the site](https://example.com)_';
    expect(toggleWrap(saved, { start: 1, end: saved.length - 1 }, '_').text).toBe('Source: [the site](https://example.com)');
  });

  it('very long lines still show without a freeze', () => {
    const started = Date.now();
    const brackets = `_a ${'['.repeat(10_000)} b_ ](`;
    expect(shown(brackets)).toBe(`a ${'['.repeat(10_000)} b ](`);
    const many = Array.from({ length: 2_000 }, (_, k) => `_a${k}_ [x_${k}](https://e.com/a_${k}) _`).join(' ');
    const nodes = parseInline(many);
    expect(links(nodes)).toHaveLength(2_000);
    expect(links(nodes)[1999]).toEqual(['x_1999', 'https://e.com/a_1999']);
    expect(italics(nodes)).toHaveLength(2_000);
    const underscores = `${'_a_ '.repeat(5_000)}[x](https://e.com/a_b)_`;
    expect(italics(parseInline(underscores))).toHaveLength(5_000);
    expect(markdownToPlainText(`- ${many}`).startsWith('a0 x_0 _ a1 x_1')).toBe(true);
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});
