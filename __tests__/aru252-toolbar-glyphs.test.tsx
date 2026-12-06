// ARU-252: the formatting toolbar's glyphs. Bold «B» (Inter SemiBold) as before; Italic a slanted «A» in Inter Light
// Italic at the same size; the list buttons show bulleted-list and numbered-list icons in the text colour. Labels,
// size, order, behaviour and the disabled state are unchanged, and the letters and icons are not read out.
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { useState } from 'react';

import { MarkdownEditor } from '@/components/MarkdownEditor';
import { I18nContext, make } from '@/i18n/context';
import { colors } from '@/lib/theme';

function Harness({ initial = '', editable = true, onChange }: { initial?: string; editable?: boolean; onChange?: (v: string) => void }) {
  const [v, setV] = useState(initial);
  return (
    <MarkdownEditor
      value={v}
      editable={editable}
      onChange={(next) => {
        setV(next);
        onChange?.(next);
      }}
    />
  );
}

const hidden = { includeHiddenElements: true };
const button = (name: string) => screen.getByRole('button', { name });
const flat = (style: unknown) => StyleSheet.flatten(style as never) as Record<string, unknown>;

describe('ARU-252 toolbar glyphs', () => {
  it('AC 1, 4: «B» is Inter SemiBold and «A» is Inter Light Italic, both 16 pt in the text colour', async () => {
    await render(<Harness />);
    const b = flat(within(button('Bold')).getByText('B', hidden).props.style);
    const a = flat(within(button('Italic')).getByText('A', hidden).props.style);
    expect(b).toMatchObject({ fontFamily: 'Inter_600SemiBold', fontSize: 16, color: colors.text });
    expect(a).toMatchObject({ fontFamily: 'Inter_300Light_Italic', fontSize: 16, color: colors.text });
    expect(a.fontWeight).toBeUndefined();
    // Inter loaded: no extra slant on top of the italic face.
    expect(a.fontStyle).toBeUndefined();
  });

  it('AC 1 edge case: if Inter did not load, «A» asks the system font for italic (still slanted, not bold)', async () => {
    require('expo-font').isLoaded.mockReturnValue(false);
    try {
      await render(<Harness />);
      const a = flat(within(button('Italic')).getByText('A', hidden).props.style);
      expect(a).toMatchObject({ fontStyle: 'italic' });
      expect(a.fontWeight).toBeUndefined();
    } finally {
      require('expo-font').isLoaded.mockReturnValue(true);
    }
  });

  it('AC 2, 3: list icons, 22 pt, in the text colour, coloured from code', async () => {
    await render(<Harness />);
    const bullets = within(button('Bulleted list')).getByTestId('tool-icon-bullets', hidden).props;
    const numbers = within(button('Numbered list')).getByTestId('tool-icon-numbers', hidden).props;
    expect(bullets).toMatchObject({ iconName: 'format-list-bulleted', size: 22, color: colors.text });
    expect(numbers).toMatchObject({ iconName: 'format-list-numbered', size: 22, color: colors.text });
  });

  it('AC 1-3: the old «I», «•» and «1.» are gone from the toolbar', async () => {
    await render(<Harness />);
    const toolbar = screen.getByLabelText('Formatting');
    for (const old of ['I', '•', '1.']) expect(within(toolbar).queryByText(old, hidden)).toBeNull();
  });

  it('AC 5: four buttons in order, at least 44×44, border and radius as before', async () => {
    await render(<Harness />);
    const buttons = within(screen.getByLabelText('Formatting')).getAllByRole('button');
    expect(buttons.map((b) => b.props.accessibilityLabel)).toEqual(['Bold', 'Italic', 'Bulleted list', 'Numbered list']);
    for (const b of buttons)
      expect(b.props.style).toMatchObject({ minWidth: 44, height: 44, borderRadius: 10, borderWidth: 1, borderColor: colors.border });
  });

  it('AC 6: each button still does what it did', async () => {
    const changes: string[] = [];
    await render(<Harness initial="hello" onChange={(v) => changes.push(v)} />);
    const field = screen.getByLabelText('Notes');
    const select = () => fireEvent(field, 'selectionChange', { nativeEvent: { selection: { start: 0, end: 5 } } });
    await select();
    await fireEvent.press(button('Bold'));
    expect(changes.at(-1)).toBe('**hello**');
    await fireEvent.press(button('Bold'));
    expect(changes.at(-1)).toBe('hello');
    await select();
    await fireEvent.press(button('Italic'));
    expect(changes.at(-1)).toBe('_hello_');
    await fireEvent.press(button('Italic'));
    await fireEvent.press(button('Bulleted list'));
    expect(changes.at(-1)).toBe('- hello');
    await fireEvent.press(button('Numbered list'));
    expect(changes.at(-1)).toBe('1. hello');
  });

  it('AC 7: only the labels are read; the letters and icons are hidden from screen readers', async () => {
    await render(<Harness />);
    const toolbar = screen.getByLabelText('Formatting');
    expect(within(toolbar).queryByText('A')).toBeNull();
    expect(within(toolbar).queryByText('B')).toBeNull();
    expect(within(toolbar).queryByTestId('tool-icon-bullets')).toBeNull();
    expect(within(toolbar).queryByTestId('tool-icon-numbers')).toBeNull();
  });

  it('AC 8: while saving all four are dimmed and do nothing', async () => {
    const onChange = jest.fn();
    await render(<Harness initial="hello" editable={false} onChange={onChange} />);
    for (const name of ['Bold', 'Italic', 'Bulleted list', 'Numbered list']) {
      const b = button(name);
      expect(b.props.style).toMatchObject({ opacity: 0.5 });
      expect(b.props.accessibilityState).toMatchObject({ disabled: true });
      await fireEvent.press(b);
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it('AC 9: same glyphs in Russian, labels translated', async () => {
    await render(
      <I18nContext.Provider value={make('ru')}>
        <Harness />
      </I18nContext.Provider>,
    );
    expect(within(button('Курсив')).getByText('A', hidden)).toBeTruthy();
    expect(within(button('Жирный')).getByText('B', hidden)).toBeTruthy();
    expect(within(button('Маркированный список')).getByTestId('tool-icon-bullets', hidden)).toBeTruthy();
    expect(within(button('Нумерованный список')).getByTestId('tool-icon-numbers', hidden)).toBeTruthy();
  });
});
