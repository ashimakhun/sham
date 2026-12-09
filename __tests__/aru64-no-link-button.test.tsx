// ARU-64: the formatting toolbar offers only Bold, Italic, Bulleted list and Numbered list; Link and its URL field
// are gone. Saved or hand-typed `[text](url)` links still render through MarkdownText.
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { useState } from 'react';
import { Linking } from 'react-native';

import { MarkdownEditor } from '@/components/MarkdownEditor';
import { MarkdownText } from '@/components/MarkdownText';
import { font } from '@/lib/fonts';
import { colors } from '@/lib/theme';

import { fieldText, pieceFont, pieceStyle } from './helpers/richField';

function Harness({ initial = '', onChange }: { initial?: string; onChange?: (v: string) => void }) {
  const [v, setV] = useState(initial);
  return (
    <MarkdownEditor
      value={v}
      onChange={(next) => {
        onChange?.(next);
        setV(next);
      }}
    />
  );
}

const FOUR = ['Bold', 'Italic', 'Bulleted list', 'Numbered list'];

describe('ARU-64 formatting toolbar', () => {
  it('has exactly four buttons in order, each at least 44 pt, and no Link', async () => {
    await render(<Harness />);
    const toolbar = screen.getByLabelText('Formatting');
    const buttons = within(toolbar).getAllByRole('button');
    expect(buttons.map((b) => b.props.accessibilityLabel)).toEqual(FOUR);
    for (const b of buttons) expect(b.props.style).toMatchObject({ minWidth: 44, height: 44 });
    expect(screen.queryByRole('button', { name: 'Link' })).toBeNull();
  });

  it('pressing every tool never shows the Link URL field or Add link / Cancel', async () => {
    await render(<Harness initial="hello" />);
    const notes = screen.getByLabelText('Notes');
    for (const name of FOUR) {
      await fireEvent(notes, 'selectionChange', { nativeEvent: { selection: { start: 0, end: 5 } } });
      await fireEvent.press(screen.getByRole('button', { name }));
      expect(screen.queryByLabelText('Link URL')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Add link' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Cancel link' })).toBeNull();
    }
  });

  it('Bold still wraps the selection', async () => {
    // ARU-250 AC 1: the field shows the word bold with no marks; the Markdown handed back still wraps it.
    const onChange = jest.fn();
    await render(<Harness initial="hello" onChange={onChange} />);
    const notes = screen.getByLabelText('Notes');
    await fireEvent(notes, 'selectionChange', { nativeEvent: { selection: { start: 0, end: 5 } } });
    await fireEvent.press(screen.getByRole('button', { name: 'Bold' }));
    expect(onChange).toHaveBeenLastCalledWith('**hello**');
    expect(fieldText(screen.getByLabelText('Notes'))).toBe('hello');
    expect(pieceFont(screen.getByLabelText('Notes'), 'hello')).toBe(font(600).fontFamily);
  });

  it('keeps an existing link: shown as link text in the field, and handed back unchanged', async () => {
    // ARU-250 AC 8 replaces "raw link markup in the field": the link text shows underlined in primary, and the link
    // is kept in the stored text.
    const onChange = jest.fn();
    await render(<Harness initial="see [docs](https://x.io)" onChange={onChange} />);
    const notes = screen.getByLabelText('Notes');
    expect(fieldText(notes)).toBe('see docs');
    expect(pieceStyle(notes, 'docs')).toMatchObject({ color: colors.primary, textDecorationLine: 'underline' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('saved links still render and open', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
    await render(<MarkdownText source="see [docs](https://x.io)" />);
    await fireEvent.press(screen.getByText('docs'));
    expect(open).toHaveBeenCalledWith('https://x.io');
  });
});
