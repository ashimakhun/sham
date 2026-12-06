// ARU-251: a backslash escape. `\*` and `\_` anywhere in a line show a plain "*" / "_"; `\\` right before "*" or "_"
// shows "\" and the mark after it is read as usual; at the start of a line `\- `, `\* `, `\• `, `N\. `, `N\) ` are a
// plain line, not a list item. Every other backslash shows as typed. Read views, previews and today's editor.
import { render, screen } from '@testing-library/react-native';

import { CourseCard } from '@/components/CourseCard';
import { MarkdownText } from '@/components/MarkdownText';
import {
  type Inline,
  markdownToPlainText,
  parseInline,
  parseMarkdown,
  showLine,
  toggleList,
  toggleWrap,
} from '@/lib/markdown';

import { courseA, fakeStore } from './helpers/fakeStore';
import { setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const text = (nodes: Inline[]): string =>
  nodes.map((n) => (n.type === 'text' || n.type === 'link' ? n.text : text(n.children))).join('');
const runs = (nodes: Inline[], kind: 'bold' | 'italic'): string[] =>
  nodes.flatMap((n) =>
    n.type === kind ? [text(n.children)] : n.type === 'bold' || n.type === 'italic' ? runs(n.children, kind) : [],
  );
const shown = (source: string) => text(parseInline(source));
const bold = (source: string) => runs(parseInline(source), 'bold');
const italic = (source: string) => runs(parseInline(source), 'italic');

describe('AC 1: escaped star', () => {
  it.each([
    ['\\*\\*не жирный\\*\\*', '**не жирный**'],
    ['\\*тоже не курсив\\*', '*тоже не курсив*'],
    ['\\*', '*'],
    ['5 \\* 3', '5 * 3'],
  ])('%j shows %j as plain text', (source, plain) => {
    expect(shown(source)).toBe(plain);
    expect(bold(source)).toEqual([]);
    expect(italic(source)).toEqual([]);
    expect(markdownToPlainText(source)).toBe(plain);
  });
  it('unescaped marks still format', () => {
    expect(bold('**жирный**')).toEqual(['жирный']);
    expect(italic('*курсив*')).toEqual(['курсив']);
  });
});

describe('AC 2: escaped underscore', () => {
  it.each([
    ['\\_не курсив\\_', '_не курсив_'],
    ['\\_init\\_.py', '_init_.py'],
    // Decided 6 Dec: `\_` is always an escape.
    ['C:\\_temp_\\x', 'C:_temp_\\x'],
    ['a \\_x_ b', 'a _x_ b'],
  ])('%j shows %j as plain text', (source, plain) => {
    expect(shown(source)).toBe(plain);
    expect(italic(source)).toEqual([]);
    expect(markdownToPlainText(source)).toBe(plain);
  });
  it('unescaped italic still formats', () => {
    expect(italic('_курсив_')).toEqual(['курсив']);
  });
});

describe('AC 3: escapes inside formatting', () => {
  it('an escaped star does not close bold', () => {
    expect(bold('**жирный \\* звёздочка**')).toEqual(['жирный * звёздочка']);
    expect(shown('**жирный \\* звёздочка**')).toBe('жирный * звёздочка');
    expect(bold('**a \\** b**')).toEqual(['a ** b']);
  });
  it('an escaped underscore does not close italic', () => {
    expect(italic('_курсив \\_ знак_')).toEqual(['курсив _ знак']);
    expect(shown('_курсив \\_ знак_')).toBe('курсив _ знак');
  });
});

describe('AC 4: a real backslash before a mark', () => {
  it('`\\\\**жирный**` is "\\" and bold', () => {
    expect(shown('\\\\**жирный**')).toBe('\\жирный');
    expect(bold('\\\\**жирный**')).toEqual(['жирный']);
  });
  it('`\\\\_курсив_` is "\\" and italic', () => {
    expect(shown('\\\\_курсив_')).toBe('\\курсив');
    expect(italic('\\\\_курсив_')).toEqual(['курсив']);
  });
  it('`\\\\*к*` is "\\" and italic', () => {
    expect(shown('\\\\*к*')).toBe('\\к');
    expect(italic('\\\\*к*')).toEqual(['к']);
  });
  it('read left to right: `\\\\\\*` is "\\*" as plain text', () => {
    expect(shown('\\\\\\*')).toBe('\\*');
    expect(italic('\\\\\\*x*')).toEqual([]);
  });
  it('read left to right: `\\\\\\\\**x**` is "\\\\" and bold', () => {
    expect(shown('\\\\\\\\**x**')).toBe('\\\\x');
    expect(bold('\\\\\\\\**x**')).toEqual(['x']);
  });
  it('an escaped underscore next to a real one is plain and does not open italic: `\\__x_`', () => {
    // Recorded choice (analysis note 3): the plain "_" is not an allowed neighbour before an opening underscore.
    expect(shown('\\__x_')).toBe('__x_');
    expect(italic('\\__x_')).toEqual([]);
  });
});

describe('AC 5: escaped list starts', () => {
  it.each([
    ['\\- пункт', '- пункт'],
    ['\\* пункт', '* пункт'],
    ['\\• пункт', '• пункт'],
    ['1\\. пункт', '1. пункт'],
    ['2\\) пункт', '2) пункт'],
    ['  \\- пункт', '  - пункт'],
    ['   12\\. пункт', '   12. пункт'],
  ])('%j is a plain line %j', (source, plain) => {
    const blocks = parseMarkdown(source);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe('paragraph');
    expect(blocks[0].type === 'paragraph' && text(blocks[0].lines[0])).toBe(plain);
  });

  it('several escaped lines in a row stay one paragraph with line breaks', () => {
    const blocks = parseMarkdown('\\- один\n\\- два\n1\\. три');
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type === 'paragraph' && blocks[0].lines.map(text)).toEqual(['- один', '- два', '1. три']);
  });

  it('a real list item next to them stays a list item', () => {
    const blocks = parseMarkdown('- реальный\n\\- не пункт\n- реальный');
    expect(blocks.map((b) => b.type)).toEqual(['bullets', 'paragraph', 'bullets']);
    const numbered = parseMarkdown('1\\. пункт\n2. пункт');
    expect(numbered.map((b) => b.type)).toEqual(['paragraph', 'numbers']);
    expect(numbered[1].type === 'numbers' && numbered[1].items[0].n).toBe(2);
  });

  it('inline formatting after an escaped start still works', () => {
    const [block] = parseMarkdown('\\- **жирный**');
    expect(block.type === 'paragraph' && text(block.lines[0])).toBe('- жирный');
    expect(block.type === 'paragraph' && runs(block.lines[0], 'bold')).toEqual(['жирный']);
  });

  it('inside a list item an escaped start is not at the start of a line: `- \\- пункт` keeps its backslash', () => {
    const [block] = parseMarkdown('- \\- пункт');
    expect(block.type).toBe('bullets');
    expect(block.type === 'bullets' && text(block.items[0])).toBe('\\- пункт');
  });
});

describe('AC 6: a backslash elsewhere shows as typed', () => {
  it.each(['C:\\Users\\docs', 'a\\-b', 'версия 1\\.5', '\\n', 'конец строки \\', 'a \\\\ b', 'snake_case', 'name@mail_box.ru', '_init_.py'])(
    '%j',
    (source) => {
      expect(shown(source)).toBe(source);
      expect(markdownToPlainText(source)).toBe(source);
    },
  );
  it('`\\[текст](https://…)` is a "\\" and a working link', () => {
    expect(parseInline('\\[текст](https://example.com)')).toEqual([
      { type: 'text', text: '\\' },
      { type: 'link', text: 'текст', url: 'https://example.com' },
    ]);
  });
  it('escapes in a link text are read; the address stays as typed', () => {
    expect(parseInline('[a\\*b](https://e.com/a\\*b)')).toEqual([{ type: 'link', text: 'a*b', url: 'https://e.com/a\\*b' }]);
  });
});

describe('AC 7: read views', () => {
  const SOURCE = ['\\*\\*не жирный\\*\\*', '\\_init\\_.py', '**жирный \\* звёздочка**', '\\- пункт', '1\\. пункт'].join('\n');

  it('MarkdownText shows no escaping backslash', async () => {
    await render(<MarkdownText source={SOURCE} />);
    const all = screen.getByTestId('markdown');
    for (const line of ['**не жирный**', '_init_.py', '- пункт', '1. пункт']) expect(all).toHaveTextContent(line, { exact: false });
    expect(all).not.toHaveTextContent('\\', { exact: false });
    expect(JSON.stringify(screen.getByText('жирный * звёздочка').props.style)).toMatch(/Bold|bold|700/);
  });
});

describe('AC 8: one-line previews', () => {
  it('markdownToPlainText', () => {
    expect(markdownToPlainText('\\- шаг 1')).toBe('- шаг 1');
    expect(markdownToPlainText('\\*\\*a\\*\\*\n1\\. b')).toBe('**a** 1. b');
  });
  it('the course card preview', async () => {
    setStore(fakeStore('S2'));
    await render(<CourseCard course={{ ...courseA, description: '\\- шаг 1\n\\_init\\_.py' }} />);
    expect(screen.getByTestId('course-description-preview', { includeHiddenElements: true })).toHaveTextContent('- шаг 1 _init_.py', {
      exact: true,
    });
  });
});

describe('AC 9: today\'s editor', () => {
  it('the editor offsets point at the escaped character, never at the backslash', () => {
    const s = showLine('a \\* b');
    expect(s.chars.join('')).toBe('a * b');
    expect(s.at).toEqual([0, 1, 3, 4, 5]);
  });

  it('Bold on a selection containing an escape keeps the escape inside the marks', () => {
    const source = 'x \\* y';
    const edit = toggleWrap(source, { start: 0, end: source.length }, '**');
    expect(edit.text).toContain('\\*');
    expect(bold(edit.text)).toEqual(['x * y']);
  });

  it.each([
    ['cursor between the backslash and the star', 'a \\*b', 3],
    ['cursor right after an escaped star', 'a \\*b', 4],
    ['cursor between the backslash and the underscore', 'a \\_b', 3],
  ])('Bold and Italic with the %s never split or remove the escape', (_what, source, at) => {
    for (const marker of ['**', '_'] as const) {
      const edit = toggleWrap(source, { start: at, end: at }, marker);
      expect(edit.text).toContain(source.slice(2, 4));
      expect(edit.text.replace(/\*\*|_|\*/g, '')).toBe(source.replace(/\*|_/g, ''));
    }
  });

  it('a selection that starts or ends inside an escape does not split it', () => {
    const source = 'a \\*b\\* c';
    for (const [start, end] of [
      [3, 8],
      [2, 5],
    ]) {
      const edit = toggleWrap(source, { start, end }, '**');
      expect(edit.text).toContain('\\*b');
      expect(edit.text).not.toMatch(/\\\*\*[^*]/);
    }
  });

  it('list tools do not treat an escaped start as a list item', () => {
    expect(toggleList('\\- пункт', { start: 0, end: 0 }, 'bullets').text).toBe('- \\- пункт');
    expect(toggleList('1\\. пункт', { start: 0, end: 0 }, 'numbers').text).toBe('1. 1\\. пункт');
    // Pressing again removes only the real prefix.
    expect(toggleList('- \\- пункт', { start: 4, end: 4 }, 'bullets').text).toBe('\\- пункт');
  });
});
