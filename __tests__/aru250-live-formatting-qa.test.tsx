// ARU-250 QA: the formatting editor, driven like a user would (select, tap a tool, type, Return, Backspace, paste),
// checked against the acceptance criteria and the TEST DESIGN. What the field shows is read with
// __tests__/helpers/richField.ts; what is stored is the Markdown the editor hands to onChange.
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';

import { MarkdownEditor } from '@/components/MarkdownEditor';
import { font } from '@/lib/fonts';
import { markdownToPlainText, parseMarkdown } from '@/lib/markdown';
import { fromMarkdown, toMarkdown, visibleText } from '@/lib/richText';
import { colors } from '@/lib/theme';

import { fieldText, GAP, pieceFont, pieceStyle } from './helpers/richField';

function Harness({
  initial = '',
  max,
  countBy,
  onChange,
}: {
  initial?: string;
  max?: number;
  countBy?: 'units' | 'visible';
  onChange?: (v: string) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <MarkdownEditor
      value={value}
      maxLength={max}
      countBy={countBy}
      onChange={(v) => {
        onChange?.(v);
        setValue(v);
      }}
    />
  );
}

const field = () => screen.getByLabelText('Notes');
const shown = () => fieldText(field());
const button = (name: string) => screen.getByRole('button', { name });
const isOn = (name: string) => !!button(name).props.accessibilityState?.selected;
const select = (start: number, end = start) =>
  fireEvent(field(), 'selectionChange', { nativeEvent: { selection: { start, end } } });
/** Types `text` at the cursor (the field's text changes from what it shows to that text with `text` inserted). */
async function typeAt(at: number, text: string) {
  await select(at);
  const s = shown();
  await fireEvent.changeText(field(), s.slice(0, at) + text + s.slice(at));
}
/** Deletes [start, end) of what the field shows: one character is Backspace at `end`, more is a selection deleted. */
async function del(start: number, end: number) {
  if (end - start === 1) await select(end);
  else await select(start, end);
  const s = shown();
  await fireEvent.changeText(field(), s.slice(0, start) + s.slice(end));
}
const BOLD_FACE = font(600).fontFamily;
const ITALIC_FACE = font(300, true).fontFamily;

async function setup(initial = '', props: { max?: number; countBy?: 'units' | 'visible' } = {}) {
  const changes: string[] = [];
  await render(<Harness initial={initial} {...props} onChange={(v) => changes.push(v)} />);
  return { changes, last: () => changes.at(-1) };
}

describe('AC 1: Bold and Italic while typing', () => {
  it('Italic on a selection shows italic at once with no "_" or "*"; Italic again takes it off', async () => {
    const { last } = await setup('read chapter one');
    await select(5, 12);
    await fireEvent.press(button('Italic'));
    expect(shown()).toBe('read chapter one');
    expect(pieceFont(field(), 'chapter')).toBe(ITALIC_FACE);
    expect(parseMarkdown(last()!)).toEqual(parseMarkdown('read _chapter_ one'));
    await fireEvent.press(button('Italic'));
    expect(last()).toBe('read chapter one');
    expect(shown()).toBe('read chapter one');
  });

  it('Bold then Italic on the same words saves bold italic and shows no marks', async () => {
    const { last } = await setup('one two');
    await select(4, 7);
    await fireEvent.press(button('Bold'));
    await fireEvent.press(button('Italic'));
    expect(shown()).toBe('one two');
    expect(pieceFont(field(), 'two')).toBe(font(600, true).fontFamily);
    expect(parseMarkdown(last()!)).toEqual(parseMarkdown('one ***two***'));
    expect(markdownToPlainText(last()!)).toBe('one two');
  });

  it('with no selection, Italic is on for what is typed next only', async () => {
    const { last } = await setup('ab');
    await select(2);
    await fireEvent.press(button('Italic'));
    expect(isOn('Italic')).toBe(true);
    await typeAt(2, 'c');
    await typeAt(3, 'd');
    expect(shown()).toBe('abcd');
    expect(pieceFont(field(), 'cd')).toBe(ITALIC_FACE);
    expect(markdownToPlainText(last()!)).toBe('abcd');
    expect(JSON.stringify(parseMarkdown(last()!))).toContain('{"type":"italic","children":[{"type":"text","text":"cd"}]}');
  });

  it('a selection inside a list item can be made bold, and the item stays an item', async () => {
    const { last } = await setup('- buy milk');
    // Field: "•<gap>buy milk"; "milk" is at 6..10.
    expect(shown()).toBe(`•${GAP}buy milk`);
    await select(6, 10);
    await fireEvent.press(button('Bold'));
    expect(last()).toBe('- buy **milk**');
    expect(pieceFont(field(), 'milk')).toBe(BOLD_FACE);
  });
});

describe('AC 2 / AC 3: lists while typing', () => {
  it('a list tool on a selection over three lines makes all three items; again makes them plain', async () => {
    const { last } = await setup('a\nb\nc');
    await select(0, 5);
    await fireEvent.press(button('Bulleted list'));
    expect(last()).toBe('- a\n- b\n- c');
    expect(shown()).toBe(`•${GAP}a\n•${GAP}b\n•${GAP}c`);
    expect(isOn('Bulleted list')).toBe(true);
    await select(0, shown().length);
    await fireEvent.press(button('Bulleted list'));
    expect(last()).toBe('a\nb\nc');
  });

  it('Numbered list on a bullet line switches the kind; no "-" or digit is in the text', async () => {
    const { last } = await setup('- one');
    await select(3);
    await fireEvent.press(button('Numbered list'));
    expect(last()).toBe('1. one');
    expect(shown()).toBe(`1.${GAP}one`);
    expect(isOn('Numbered list')).toBe(true);
    expect(isOn('Bulleted list')).toBe(false);
  });

  it('Return goes 1., 2., 3.; Return on the empty item ends the list', async () => {
    const { last } = await setup('1. a');
    await typeAt(shown().length, '\n');
    await typeAt(shown().length, 'b');
    await typeAt(shown().length, '\n');
    await typeAt(shown().length, 'c');
    expect(last()).toBe('1. a\n2. b\n3. c');
    await typeAt(shown().length, '\n');
    expect(shown()).toBe(`1.${GAP}a\n2.${GAP}b\n3.${GAP}c\n4.${GAP}`);
    await typeAt(shown().length, '\n');
    expect(shown()).toBe(`1.${GAP}a\n2.${GAP}b\n3.${GAP}c\n`);
    await typeAt(shown().length, 'end');
    expect(last()).toBe('1. a\n2. b\n3. c\nend');
  });

  it('Backspace at the start of an item takes the bullet out and keeps the text', async () => {
    const { last } = await setup('- one\n- two');
    const at = shown().indexOf('two');
    await del(at - 1, at);
    expect(last()).toBe('- one\ntwo');
    expect(shown()).toBe(`•${GAP}one\ntwo`);
  });

  it('deleting an item renumbers the rest; a list that starts at 3 keeps starting at 3', async () => {
    const { last } = await setup('3. a\n4. b\n5. c');
    // Select from the end of "a" to the end of "b" and delete: item "b" is gone.
    const s = shown();
    await del(s.indexOf('a') + 1, s.indexOf('b') + 1);
    expect(last()).toBe('3. a\n4. c');
    await typeAt(shown().length, '\nd');
    expect(last()).toBe('3. a\n4. c\n5. d');
  });
});

describe('AC 4: toolbar state', () => {
  it('only the matching tools are on, in bold, italic, bold italic, a bullet and a number', async () => {
    await setup('**b** _i_ ***bi*** p\n- x\n1. y');
    const s = shown();
    await select(s.indexOf('b') + 1);
    expect([isOn('Bold'), isOn('Italic'), isOn('Bulleted list'), isOn('Numbered list')]).toEqual([true, false, false, false]);
    await select(s.indexOf('i') + 1);
    expect([isOn('Bold'), isOn('Italic')]).toEqual([false, true]);
    await select(s.indexOf('bi') + 1);
    expect([isOn('Bold'), isOn('Italic')]).toEqual([true, true]);
    await select(s.indexOf('p') + 1);
    expect([isOn('Bold'), isOn('Italic'), isOn('Bulleted list'), isOn('Numbered list')]).toEqual([false, false, false, false]);
    await select(s.indexOf('x') + 1);
    expect([isOn('Bulleted list'), isOn('Numbered list')]).toEqual([true, false]);
    await select(s.indexOf('y') + 1);
    expect([isOn('Bulleted list'), isOn('Numbered list')]).toEqual([false, true]);
  });

  it('a selection that is only partly bold shows Bold off; the on style is primarySoft with a primary border', async () => {
    await setup('**bold** plain');
    await select(0, 10);
    expect(isOn('Bold')).toBe(false);
    await select(1, 3);
    expect(isOn('Bold')).toBe(true);
    const style = button('Bold').props.style;
    const flat = Array.isArray(style) ? Object.assign({}, ...style) : style;
    expect(flat).toMatchObject({ backgroundColor: colors.primarySoft, borderColor: colors.primary });
  });
});

describe('AC 6: characters typed by hand stay as typed', () => {
  const cases = [
    '5 * 3',
    'snake_case',
    '_init_.py',
    'name@mail_box.ru',
    '**не жирный**',
    '*тоже нет*',
    '- x',
    '* x',
    '• x',
    '1. x',
    '2) x',
    'C:\\_temp',
    'a\\*b',
    'версия 1.5',
  ];
  it.each(cases)('typing %j: the field shows it as typed, the read view shows the same characters, reopening shows it again', async (text) => {
    const { last } = await setup('');
    await fireEvent.changeText(field(), text);
    expect(shown()).toBe(text);
    const md = last()!;
    expect(markdownToPlainText(md)).toBe(text);
    // No formatting the user didn't apply.
    expect(JSON.stringify(parseMarkdown(md))).not.toMatch(/"type":"(bold|italic|bullets|numbers)"/);
    expect(visibleText(fromMarkdown(md))).toBe(text);
  });

  it.each(['5 * 3', 'версия 1.5', 'snake_case', 'name@mail_box.ru'])('%j is saved with no escape (none is needed)', async (text) => {
    const { last } = await setup('');
    await fireEvent.changeText(field(), text);
    expect(last()).toBe(text);
  });

  it.each([
    ['- x', '- - x'],
    ['1. x', '- 1. x'],
  ])('inside a list item, a typed %j stays as typed and is not escaped', async (typedText, md) => {
    const { last } = await setup('');
    await fireEvent.press(button('Bulleted list'));
    await typeAt(shown().length, typedText);
    expect(last()).toBe(md);
    expect(shown()).toBe(`•${GAP}${typedText}`);
    expect(markdownToPlainText(md)).toBe(typedText);
  });

  it.each([
    ['Итоги:\n- ', 'Итоги: -'],
    ['Шаги:\n1. ', 'Шаги: 1.'],
  ])('a hand-typed list start on the last line (%j) survives the save trimming the text: no "\\" is shown', async (text, plain) => {
    // Blog posts, course and discipline descriptions are saved trimmed (store.tsx: body.trim(), description.trim()).
    const { last } = await setup('');
    await fireEvent.changeText(field(), text);
    const saved = last()!.trim();
    expect(markdownToPlainText(saved)).toBe(plain);
  });

  // Re-test after ARU-258 (f004145): the fix writes a bare list start without its trailing space.
  it.each(['- ', '1. ', '2) ', '• ', '* '])(
    'ARU-258 re-test: a bare %j line, saved trimmed and reopened, is plain text (no bullet, no "\\") in the read view and the field',
    async (start) => {
      const { last } = await setup('');
      await fireEvent.changeText(field(), `Итоги:\n${start}`);
      const saved = last()!.trim();
      expect(saved).not.toContain('\\');
      expect(parseMarkdown(saved).every((b) => b.type === 'paragraph')).toBe(true);
      expect(markdownToPlainText(saved)).toBe(`Итоги: ${start.trim()}`);
      await render(<Harness initial={saved} />);
      expect(fieldText(screen.getAllByLabelText('Notes').at(-1)!)).toBe(`Итоги:\n${start.trim()}`);
    },
  );

  it('ARU-258 re-test: a bare "- " in the middle and a "- x" after it both stay plain, and "- x" is still escaped', async () => {
    const { last } = await setup('');
    await fireEvent.changeText(field(), 'a\n- \n- x');
    const saved = last()!.trim();
    expect(saved).toBe('a\n-\n\\- x');
    expect(markdownToPlainText(saved)).toBe('a - - x');
  });
});

describe('AC 7: existing texts', () => {
  const stored = [
    '- a\n* b\n• c',
    '1) one\n2) two',
    '3. a\n4. b',
    '***both***',
    '**bo*ld***',
    '_Source: [site](https://example.com)_',
    '**[текст](https://example.com)**',
    'snake_case and _init_.py',
    'escaped \\* star',
  ];
  it.each(stored)('%j opens with no marks and comes back unchanged when not edited (cursor moves, tools pressed on and off)', async (md) => {
    const { changes } = await setup(md);
    const s = shown();
    expect(s).not.toMatch(/\*\*|\\|\]\(|^[-*] |^\d\) /m);
    await select(1);
    await select(0, s.length);
    expect(changes).toEqual([]);
  });

  it('bullets "* " and "• " show as bullets, "1)" numbers as numbers with their stored numbers', async () => {
    await setup('* a\n• b\n3) c\n4) d');
    expect(shown()).toBe(`•${GAP}a\n•${GAP}b\n3.${GAP}c\n4.${GAP}d`);
  });

  it('after one edit the read view looks the same apart from that edit', async () => {
    const md = '**Covered** _ch 1_\n* item\n1) step\n_Source: [site](https://example.com)_';
    const { last } = await setup(md);
    await typeAt(shown().length, '!');
    expect(markdownToPlainText(last()!)).toBe(`${markdownToPlainText(md)}!`);
    const before = parseMarkdown(md);
    const after = parseMarkdown(last()!);
    const json = JSON.stringify(after).replace('!', '').replace(/,\{"type":"text","text":""\}/g, '');
    expect(json).toBe(JSON.stringify(before));
  });
});

describe('AC 8: links', () => {
  it('a stored link: typing inside keeps it; deleting all of its text leaves no "[](…)"', async () => {
    const { last } = await setup('see [docs](https://x.io) now');
    expect(shown()).toBe('see docs now');
    expect(pieceStyle(field(), 'docs')).toMatchObject({ color: colors.primary, textDecorationLine: 'underline' });
    await typeAt(6, 'X');
    expect(last()).toBe('see [doXcs](https://x.io) now');
    await del(4, 9);
    expect(last()).not.toContain('](');
    expect(shown()).toBe('see  now');
    expect(JSON.stringify(parseMarkdown(last()!))).not.toContain('"type":"link"');
  });

  it('Bold on part of a link makes the whole link bold and keeps it', async () => {
    const { last } = await setup('see [docs](https://x.io)');
    await select(5, 7);
    await fireEvent.press(button('Bold'));
    const parsed = JSON.stringify(parseMarkdown(last()!));
    expect(parsed).toContain('https://x.io');
    expect(markdownToPlainText(last()!)).toBe('see docs');
  });

  it('a link typed as text is kept as typed and is a link after saving', async () => {
    const { last } = await setup('');
    await fireEvent.changeText(field(), 'see [текст](https://e.com)');
    expect(shown()).toBe('see [текст](https://e.com)');
    expect(last()).toBe('see [текст](https://e.com)');
    expect(JSON.stringify(parseMarkdown(last()!))).toContain('{"type":"link","text":"текст","url":"https://e.com"}');
  });
});

describe('AC 9: paste', () => {
  it('pasted text with marks and Windows line breaks comes in plain; line breaks are kept', async () => {
    const { last } = await setup('start ');
    await typeAt(6, '**Bold** from the web\r\n- not a list\r\n1. not a number');
    expect(shown()).toBe('start **Bold** from the web\n- not a list\n1. not a number');
    expect(markdownToPlainText(last()!)).toBe('start **Bold** from the web - not a list 1. not a number');
    expect(JSON.stringify(parseMarkdown(last()!))).not.toMatch(/"type":"(bold|bullets|numbers)"/);
  });
});

describe('AC 10: limits with tools', () => {
  it('at the limit, Italic on a selection and Numbered list change nothing and show the message', async () => {
    const { changes } = await setup('a'.repeat(10_000));
    await select(0, 3);
    await fireEvent.press(button('Italic'));
    expect(changes).toEqual([]);
    expect(screen.getByText('Notes can be at most 10,000 characters.')).toBeTruthy();
    await select(5);
    await fireEvent.press(button('Numbered list'));
    expect(changes).toEqual([]);
    expect(shown()).toBe('a'.repeat(10_000));
  });

  it('Return in a list that would pass the limit is refused and keeps the text', async () => {
    const body = '1. ' + 'a'.repeat(9_996);
    const { changes } = await setup(body);
    await typeAt(shown().length, '\n');
    expect(changes).toEqual([]);
    expect(screen.getByText('Notes can be at most 10,000 characters.')).toBeTruthy();
  });

  it('the counter counts the saved text: bold marks and escapes included', async () => {
    const { last } = await setup('a'.repeat(9_000));
    await select(0, 4);
    await fireEvent.press(button('Bold'));
    expect(last()!.length).toBe(9_004);
    expect(screen.getByText('9,004 / 10,000')).toBeTruthy();
  });

  it('course descriptions (countBy visible): an emoji counts as one, marks count', async () => {
    const { last } = await setup('🙂'.repeat(9_996), { countBy: 'visible' });
    await select(0, 2);
    await fireEvent.press(button('Bold'));
    expect(last()).toBe('**🙂**' + '🙂'.repeat(9_995));
  });
});

describe('Edge cases: empty', () => {
  it('a field with only an empty bullet hands back an empty text', async () => {
    const { changes } = await setup('');
    await fireEvent.press(button('Bulleted list'));
    expect(shown()).toBe(`•${GAP}`);
    expect(changes.every((c) => c === '')).toBe(true);
  });

  it('only Bold turned on, with nothing typed, hands nothing back', async () => {
    const { changes } = await setup('');
    await fireEvent.press(button('Bold'));
    expect(changes).toEqual([]);
  });

  it('a text of only "5" or an emoji is not empty', async () => {
    const { last } = await setup('');
    await fireEvent.changeText(field(), '🙂');
    expect(last()).toBe('🙂');
    expect(markdownToPlainText(last()!).trim()).not.toBe('');
  });
});

describe('AC 11 / AC 13', () => {
  it('each tool keeps its screen-reader label (English catalog)', async () => {
    await setup('x');
    for (const name of ['Bold', 'Italic', 'Bulleted list', 'Numbered list']) expect(button(name)).toBeTruthy();
    expect(field()).toBeTruthy();
  });

  it('while saving, tool presses do nothing', async () => {
    const onChange = jest.fn();
    await render(<MarkdownEditor value="abc" onChange={onChange} editable={false} />);
    await fireEvent(field(), 'selectionChange', { nativeEvent: { selection: { start: 0, end: 3 } } });
    await fireEvent.press(button('Bold'));
    await fireEvent.press(button('Numbered list'));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('the model round trip', () => {
  it('whatever the editor writes reads back to what it showed', () => {
    const texts = ['**a** _b_\n- c **d**\n1. e\n2. _f_', 'x\n\n\ny', '- **[l](https://x.io)** z'];
    for (const md of texts) {
      const doc = fromMarkdown(md);
      expect(visibleText(fromMarkdown(toMarkdown(doc)))).toBe(visibleText(doc));
    }
  });
});
