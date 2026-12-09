// ARU-250: the formatting editor shows bold, italic, bullets and numbers while typing, with no `**`, `_`, `- ` or
// `1. ` in the field, and still reads and writes the same Markdown (plus the ARU-251 escapes for characters typed by
// hand). The model (src/lib/richText.ts) is tested on its own, then the editor (src/components/MarkdownEditor.tsx).
import { fireEvent, render, screen } from '@testing-library/react-native';
import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';

import { MarkdownEditor } from '@/components/MarkdownEditor';
import { font } from '@/lib/fonts';
import { markdownToPlainText, parseMarkdown } from '@/lib/markdown';
import {
  applyChange,
  BOLD,
  changeBetween,
  fromMarkdown,
  ITALIC,
  type RichDoc,
  toggleFormat,
  toggleListKind,
  toMarkdown,
  toolState,
  visibleText,
} from '@/lib/richText';
import { colors } from '@/lib/theme';

const GAP = '\u2002';

/** What the user typed into an empty editor, written as Markdown. */
const typed = (text: string) => toMarkdown(applyChange(fromMarkdown(''), { start: 0, end: 0, inserted: text }).doc);
/** The doc after the field's text changed from what it shows to `next` (cursor given). */
const edit = (doc: RichDoc, next: string, at?: number) =>
  applyChange(doc, changeBetween(visibleText(doc), next, at === undefined ? undefined : { start: at, end: at })).doc;
const shownOf = (md: string) => visibleText(fromMarkdown(md));
const strip = (doc: RichDoc) => doc.map((l) => [l.list, l.n, l.text, l.formats.join(','), l.links.join(',')]);

describe('the model', () => {
  it('AC 6: characters typed by hand stay as typed, escaped only where needed', () => {
    const cases: [string, string][] = [
      ['5 * 3', '5 * 3'],
      ['snake_case', 'snake_case'],
      ['_init_.py', '_init_.py'],
      ['name@mail_box.ru', 'name@mail_box.ru'],
      ['версия 1.5', 'версия 1.5'],
      ['**не жирный**', '**не жирный\\*\\*'],
      ['*тоже нет*', '*тоже нет\\*'],
      ['- x', '\\- x'],
      ['* x', '\\* x'],
      ['• x', '\\• x'],
      ['1. x', '1\\. x'],
      ['2) x', '2\\) x'],
      ['C:\\_temp', 'C:\\\\_temp'],
      ['a\\*b', 'a\\\\*b'],
    ];
    for (const [text, md] of cases) {
      expect(typed(text)).toBe(md);
      // The read view and the card previews show exactly what was typed; reopening shows it as typed again.
      expect(markdownToPlainText(md)).toBe(text);
      expect(shownOf(md)).toBe(text);
    }
  });

  it('AC 6: inside a list item, "- x" and "1. x" are not escaped', () => {
    let doc = toggleListKind(fromMarkdown(''), { start: 0, end: 0 }, 'bullets').doc;
    doc = edit(doc, `•${GAP}- x`, 2);
    expect(toMarkdown(doc)).toBe('- - x');
    expect(parseMarkdown('- - x')).toEqual([{ type: 'bullets', items: [[{ type: 'text', text: '- x' }]] }]);
  });

  it('AC 7: stored texts open as the read view shows them, and write back what they show', () => {
    const stored = [
      '***both***',
      '**bo*ld***',
      '_Source: [site](https://example.com)_',
      '**[текст](https://example.com)**',
      'snake_case',
      '_init_.py',
      '3. a\n4. b',
      '* a\n• b\n1) c',
      'a **b** _c_ d',
      'C:\\_temp and \\*',
    ];
    for (const md of stored) {
      const doc = fromMarkdown(md);
      expect(strip(fromMarkdown(toMarkdown(doc)))).toEqual(strip(doc));
    }
    expect(shownOf('* a\n• b\n1) c\n3. d')).toBe(`•${GAP}a\n•${GAP}b\n1.${GAP}c\n3.${GAP}d`);
    const both = fromMarkdown('***both***')[0];
    expect(both.text).toBe('both');
    expect(both.formats.every((f) => f === (BOLD | ITALIC))).toBe(true);
  });

  it('AC 1: Bold and Italic on a selection, and off again', () => {
    let doc = fromMarkdown('hello world');
    doc = toggleFormat(doc, { start: 6, end: 11 }, BOLD)!;
    expect(toMarkdown(doc)).toBe('hello **world**');
    doc = toggleFormat(doc, { start: 0, end: 5 }, ITALIC)!;
    expect(toMarkdown(doc)).toBe('_hello_ **world**');
    doc = toggleFormat(doc, { start: 6, end: 11 }, BOLD)!;
    expect(toMarkdown(doc)).toBe('_hello_ world');
    // Bold and italic together save as bold italic.
    doc = toggleFormat(toggleFormat(fromMarkdown('ab'), { start: 0, end: 2 }, BOLD)!, { start: 0, end: 2 }, ITALIC)!;
    expect(parseMarkdown(toMarkdown(doc))).toEqual(parseMarkdown('***ab***'));
    // Part of a word.
    doc = toggleFormat(fromMarkdown('unbelievable'), { start: 2, end: 8 }, ITALIC)!;
    expect(markdownToPlainText(toMarkdown(doc))).toBe('unbelievable');
    expect(strip(fromMarkdown(toMarkdown(doc)))).toEqual(strip(doc));
  });

  it('AC 2 / 3: lists: on, off, switched; Return, Return on an empty item, Backspace, renumbering', () => {
    let doc = fromMarkdown('intro\nloops\nrecap');
    doc = toggleListKind(doc, { start: 0, end: 15 }, 'numbers').doc;
    expect(toMarkdown(doc)).toBe('1. intro\n2. loops\n3. recap');
    expect(visibleText(doc)).toBe(`1.${GAP}intro\n2.${GAP}loops\n3.${GAP}recap`);
    doc = toggleListKind(doc, { start: 0, end: 0 }, 'bullets').doc;
    expect(toMarkdown(doc)).toBe('- intro\n1. loops\n2. recap');
    doc = toggleListKind(doc, { start: 0, end: 0 }, 'bullets').doc;
    expect(toMarkdown(doc)).toBe('intro\n1. loops\n2. recap');

    // Return at the end of an item starts the next one; numbers go on.
    doc = fromMarkdown('1. a\n2. b');
    let shown = visibleText(doc);
    doc = edit(doc, shown + '\n', shown.length);
    expect(visibleText(doc)).toBe(`1.${GAP}a\n2.${GAP}b\n3.${GAP}`);
    let res = applyChange(doc, { start: visibleText(doc).length, end: visibleText(doc).length, inserted: 'c' });
    expect(toMarkdown(res.doc)).toBe('1. a\n2. b\n3. c');
    // Return on an empty item ends the list.
    shown = visibleText(doc);
    res = applyChange(doc, { start: shown.length, end: shown.length, inserted: '\n' });
    expect(visibleText(res.doc)).toBe(`1.${GAP}a\n2.${GAP}b\n`);
    // Backspace at the start of an item takes its number out and keeps the text; the rest renumber.
    doc = fromMarkdown('1. a\n2. b\n3. c');
    shown = visibleText(doc);
    const b = shown.indexOf('b');
    doc = applyChange(doc, { start: b - 1, end: b, inserted: '' }).doc;
    expect(toMarkdown(doc)).toBe('1. a\nb\n1. c');
    // Removing an item renumbers the others; a list that starts at 3 keeps starting at 3.
    doc = fromMarkdown('1. a\n2. b\n3. c');
    shown = visibleText(doc);
    doc = applyChange(doc, { start: shown.indexOf('\n'), end: shown.indexOf('\n', shown.indexOf('\n') + 1), inserted: '' }).doc;
    expect(toMarkdown(doc)).toBe('1. a\n2. c');
    doc = fromMarkdown('3. a\n4. b');
    shown = visibleText(doc);
    doc = applyChange(doc, { start: shown.length, end: shown.length, inserted: '\nc' }).doc;
    expect(toMarkdown(doc)).toBe('3. a\n4. b\n5. c');
  });

  it('AC 8: typing inside a link keeps it; deleting all of its text removes it; a typed link is kept as typed', () => {
    let doc = fromMarkdown('see [docs](https://x.io) now');
    expect(visibleText(doc)).toBe('see docs now');
    doc = applyChange(doc, { start: 6, end: 6, inserted: 'X' }).doc;
    expect(toMarkdown(doc)).toBe('see [doXcs](https://x.io) now');
    doc = applyChange(doc, { start: 4, end: 9, inserted: '' }).doc;
    expect(toMarkdown(doc)).toBe('see  now');
    expect(typed('[текст](https://e.com)')).toBe('[текст](https://e.com)');
  });

  it('AC 9: pasted text is plain: its marks are characters, its line breaks are kept', () => {
    const md = typed('**Bold** from the web\r\n- not a list');
    expect(markdownToPlainText(md)).toBe('**Bold** from the web - not a list');
    expect(shownOf(md)).toBe('**Bold** from the web\n- not a list');
  });

  it('a text of only empty items or turned-on formats is empty', () => {
    expect(toMarkdown(toggleListKind(fromMarkdown(''), { start: 0, end: 0 }, 'bullets').doc)).toBe('');
  });

  it('AC 4: tool state follows the cursor and the selection', () => {
    const doc = fromMarkdown('**bold** plain\n1. item');
    expect(toolState(doc, { start: 2, end: 2 })).toEqual({ bold: true, italic: false, bullets: false, numbers: false });
    expect(toolState(doc, { start: 11, end: 11 }).bold).toBe(false);
    expect(toolState(doc, { start: 0, end: 10 }).bold).toBe(false);
    expect(toolState(doc, { start: 0, end: 4 }).bold).toBe(true);
    expect(toolState(doc, { start: 19, end: 19 }).numbers).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------

function Harness({ initial = '', max, onChange }: { initial?: string; max?: number; onChange?: (v: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <MarkdownEditor
      value={value}
      maxLength={max}
      onChange={(v) => {
        onChange?.(v);
        setValue(v);
      }}
    />
  );
}

const field = () => screen.getByLabelText('Notes');
const button = (name: string) => screen.getByRole('button', { name });
const select = (start: number, end = start) => fireEvent(field(), 'selectionChange', { nativeEvent: { selection: { start, end } } });

/** The text the field shows: its value, or the text of its styled pieces. */
function fieldText(): string {
  const f = field();
  if (f.props.value !== undefined) return f.props.value;
  const walk = (n: ReactNode): string => {
    if (typeof n === 'string') return n;
    if (Array.isArray(n)) return n.map(walk).join('');
    if (n && typeof n === 'object' && 'props' in n) return walk((n.props as { children?: ReactNode }).children);
    return '';
  };
  return walk(f.props.children);
}

/** The font of the piece of the field that shows `text`. */
function faceOfPiece(text: string): string | undefined {
  let found: string | undefined;
  const walk = (n: ReactNode) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (n && typeof n === 'object' && 'props' in n) {
      const props = n.props as { children?: ReactNode; style?: object };
      if (props.children === text) found = (StyleSheet.flatten(props.style as object) as { fontFamily?: string } | undefined)?.fontFamily;
      walk(props.children);
    }
  };
  walk(field().props.children);
  return found;
}

describe('the editor', () => {
  it('AC 1: a selection made bold shows bold at once, with no asterisks; Bold again takes it off', async () => {
    const changes: string[] = [];
    await render(<Harness initial="read chapter one" onChange={(v) => changes.push(v)} />);
    await select(5, 12);
    await fireEvent.press(button('Bold'));
    expect(changes.at(-1)).toBe('read **chapter** one');
    expect(fieldText()).toBe('read chapter one');
    expect(faceOfPiece('chapter')).toBe(font(600).fontFamily);
    expect(button('Bold').props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(button('Bold'));
    expect(changes.at(-1)).toBe('read chapter one');
    expect(field().props.value).toBe('read chapter one');
  });

  it('AC 1: with no selection, Bold is for what is typed next; in a bold word it turns bold off', async () => {
    const changes: string[] = [];
    await render(<Harness initial="ab" onChange={(v) => changes.push(v)} />);
    await select(2);
    await fireEvent.press(button('Bold'));
    expect(changes).toEqual([]);
    expect(button('Bold').props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.changeText(field(), 'abcd');
    expect(changes.at(-1)).toBe('ab**cd**');
    await select(4);
    await fireEvent.press(button('Bold'));
    expect(button('Bold').props.accessibilityState).toMatchObject({ selected: false });
    await fireEvent.changeText(field(), 'abcdef');
    expect(changes.at(-1)).toBe('ab**cd**ef');
  });

  it('AC 2 / 3: a list shows bullets in the field; Return adds the next number', async () => {
    const changes: string[] = [];
    await render(<Harness initial="one" onChange={(v) => changes.push(v)} />);
    await select(3);
    await fireEvent.press(button('Numbered list'));
    expect(changes.at(-1)).toBe('1. one');
    expect(fieldText()).toBe(`1.${GAP}one`);
    expect(button('Numbered list').props.accessibilityState).toMatchObject({ selected: true });
    await select(fieldText().length);
    await fireEvent.changeText(field(), `1.${GAP}one\n`);
    expect(fieldText()).toBe(`1.${GAP}one\n2.${GAP}`);
    expect(field().props.selection).toEqual({ start: fieldText().length, end: fieldText().length });
    await fireEvent.press(button('Bulleted list'));
    expect(changes.at(-1)).toBe('1. one\n- ');
    expect(fieldText()).toBe(`1.${GAP}one\n•${GAP}`);
  });

  it('AC 7: a stored text opens formatted, and comes back unchanged when not edited', async () => {
    const stored = '**Covered** _ch 1_\n* item\n1) step';
    const onChange = jest.fn();
    await render(<Harness initial={stored} onChange={onChange} />);
    expect(fieldText()).toBe(`Covered ch 1\n•${GAP}item\n1.${GAP}step`);
    expect(faceOfPiece('Covered')).toBe(font(600).fontFamily);
    expect(faceOfPiece('ch 1')).toBe(font(300, true).fontFamily);
    await select(3);
    await fireEvent.press(button('Bulleted list'));
    await fireEvent.press(button('Bulleted list'));
    // A tool pressed on and off changes nothing the user sees; the text is written in the editor's own form.
    expect(markdownToPlainText(onChange.mock.calls.at(-1)[0])).toBe(markdownToPlainText(stored));
  });

  it('AC 7: opening and leaving without an edit hands nothing back', async () => {
    const onChange = jest.fn();
    await render(<Harness initial={'_Source: [site](https://example.com)_'} onChange={onChange} />);
    await select(2);
    await fireEvent.press(button('Italic'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('AC 8: a stored link shows underlined in primary', async () => {
    await render(<Harness initial="see [docs](https://x.io)" />);
    expect(fieldText()).toBe('see docs');
    let link: object | undefined;
    const walk = (n: ReactNode) => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (n && typeof n === 'object' && 'props' in n) {
        const p = n.props as { children?: ReactNode; style?: object };
        if (p.children === 'docs') link = StyleSheet.flatten(p.style as object) ?? undefined;
        walk(p.children);
      }
    };
    walk(field().props.children);
    expect(link).toMatchObject({ color: colors.primary, textDecorationLine: 'underline' });
  });

  it('AC 10: at the limit, Bold, a list tool and Return in a list change nothing and show the message', async () => {
    const changes: string[] = [];
    await render(<Harness initial={'a'.repeat(9_998)} onChange={(v) => changes.push(v)} />);
    await select(0, 5);
    await fireEvent.press(button('Bold'));
    expect(screen.getByText('Notes can be at most 10,000 characters.')).toBeTruthy();
    expect(changes).toEqual([]);
    await select(9_998);
    await fireEvent.press(button('Bold'));
    expect(button('Bold').props.accessibilityState).toMatchObject({ selected: false });
    await fireEvent.press(button('Bulleted list'));
    expect(changes.at(-1)).toBe('- ' + 'a'.repeat(9_998));
    await fireEvent.changeText(field(), `•${GAP}${'a'.repeat(9_998)}\n`);
    expect(changes.at(-1)).toBe('- ' + 'a'.repeat(9_998));
    expect(screen.getByText('Notes can be at most 10,000 characters.')).toBeTruthy();
  });

  it('the parent can replace the value (a comment sent, then one loaded for editing)', async () => {
    function Parent() {
      const [value, setValue] = useState('');
      return (
        <>
          <MarkdownEditor value={value} onChange={setValue} />
          <Pressable accessibilityRole="button" accessibilityLabel="Send" onPress={() => setValue('')} />
          <Pressable accessibilityRole="button" accessibilityLabel="Edit" onPress={() => setValue('**x** y')} />
        </>
      );
    }
    await render(<Parent />);
    await fireEvent.changeText(field(), 'hello');
    await fireEvent.press(button('Send'));
    expect(field().props.value).toBe('');
    await fireEvent.press(button('Edit'));
    expect(fieldText()).toBe('x y');
    expect(faceOfPiece('x')).toBe(font(600).fontFamily);
  });

  it('AC 11: while saving the field and every tool are disabled', async () => {
    await render(<MarkdownEditor value="a" onChange={() => {}} editable={false} />);
    expect(field().props.editable).toBe(false);
    for (const name of ['Bold', 'Italic', 'Bulleted list', 'Numbered list'])
      expect(button(name).props.accessibilityState).toMatchObject({ disabled: true });
  });
});
