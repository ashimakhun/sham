// ARU-225: the theme colour is yellow instead of indigo and the warning colour is a warm brick. Yellow can't carry
// text on white, so the theme has separate tokens: a yellow fill with dark text on it, a dark amber for text and icons,
// a deeper yellow for the switch and stars, and a gold for the sign-in logo. The sign-in "Sham" title is thin (200).
import { render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { StyleSheet, Switch, type SwitchProps } from 'react-native';

import SignInScreen from '@/app/index';
import { Button, ThemedSwitch, UnreadBadge, styles } from '@/components/ui';
import { font, INTER_FONTS } from '@/lib/fonts';
import { colors, roleColor } from '@/lib/theme';

import { fakeStore } from './helpers/fakeStore';
import { setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

type Fs = {
  readFileSync: (file: string, encoding: 'utf8') => string;
  readdirSync: (dir: string) => string[];
  statSync: (file: string) => { isDirectory: () => boolean };
};
const fs = jest.requireActual<Fs>('fs');
const path = jest.requireActual<{ join: (...parts: string[]) => string }>('path');

const hidden = { includeHiddenElements: true };
const buttonStyle = (name: string) => StyleSheet.flatten(screen.getByRole('button', { name, ...hidden }).props.style);
const textColor = (text: string) => StyleSheet.flatten(screen.getByText(text, hidden).props.style).color;

/** WCAG 2 contrast ratio of two `#RRGGBB` colours. */
function contrast(a: string, b: string) {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name);
    return fs.statSync(file).isDirectory() ? sourceFiles(file) : [file];
  });
}

beforeEach(() => jest.clearAllMocks());

describe('tokens (colour mapping)', () => {
  it('theme colour: yellow fill with dark text, pale yellow soft fill, dark amber text, deeper yellow accent', () => {
    expect(colors.primaryFill).toBe('#FFD34D');
    expect(colors.onPrimary).toBe('#1B1E28');
    expect(colors.primarySoft).toBe('#FFF6D1');
    expect(colors.primary).toBe('#7A5B00');
    expect(colors.accent).toBe('#F2B705');
    expect(colors.logo).toBe('#C28F00');
    // ARU-236 changed the role colours: the student's is a dark yellow-brown, a little off the theme colour.
    expect(roleColor.student).toBe('#8B6914');
  });

  it('warning colour: brick text, peach soft fill, thin border', () => {
    expect(colors.danger).toBe('#A8401C');
    expect(colors.dangerSoft).toBe('#FBE9DD');
    expect(colors.dangerBorder).toBe('#C8643C');
  });

  it('AC 9: everything else is as before', () => {
    expect(colors).toMatchObject({
      bg: '#F6F7FB',
      card: '#FFFFFF',
      text: '#1B1E28',
      muted: '#6B7280',
      border: '#E5E7EB',
      success: '#059669',
      successSoft: '#ECFDF5',
      warning: '#B45309',
      warningSoft: '#FFFBEB',
      mutedSoft: '#F3F4F6',
    });
    // ARU-236: the teacher in the normal text colour, the mentor dark blue.
    expect(roleColor.teacher).toBe(colors.text);
    expect(roleColor.mentor).toBe('#1E3A8A');
  });

  it('AC 10: every text / background pair is at least 4.5:1', () => {
    const pairs: [string, string][] = [
      [colors.onPrimary, colors.primaryFill],
      [colors.primary, colors.card],
      [colors.primary, colors.bg],
      [colors.primary, colors.primarySoft],
      [colors.danger, colors.card],
      [colors.danger, colors.bg],
      [colors.danger, colors.dangerSoft],
    ];
    for (const [fg, bg] of pairs) expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it('AC 8: no old indigo or red value is left anywhere in src/', () => {
    const old = /#(4F46E5|EEF2FF|6A66EE|C7D2FE|DC2626|FEF2F2)/i;
    const files = sourceFiles('src');
    expect(files.length).toBeGreaterThan(50);
    expect(files.filter((file) => old.test(fs.readFileSync(file, 'utf8')))).toEqual([]);
  });
});

describe('buttons (AC 1, AC 2, AC 5, AC 11)', () => {
  it('the main button is yellow with dark text, never white', async () => {
    await render(<Button title="Save" onPress={() => {}} />);
    expect(buttonStyle('Save').backgroundColor).toBe('#FFD34D');
    expect(textColor('Save')).toBe('#1B1E28');
  });

  it('a disabled main button keeps the 0.4 opacity and the dark text on yellow', async () => {
    await render(<Button title="Save" onPress={() => {}} />);
    expect(buttonStyle('Save').opacity).toBeUndefined();
    await render(<Button title="Send" onPress={() => {}} disabled />);
    expect(buttonStyle('Send')).toMatchObject({ backgroundColor: '#FFD34D', opacity: 0.4 });
    expect(textColor('Send')).toBe('#1B1E28');
  });

  it('the second button is pale yellow with dark amber text', async () => {
    await render(<Button title="Cancel" variant="secondary" onPress={() => {}} />);
    expect(buttonStyle('Cancel').backgroundColor).toBe('#FFF6D1');
    expect(textColor('Cancel')).toBe('#7A5B00');
  });

  it('the danger button is peach with brick text', async () => {
    await render(<Button title="Delete" variant="danger" onPress={() => {}} />);
    expect(buttonStyle('Delete').backgroundColor).toBe('#FBE9DD');
    expect(textColor('Delete')).toBe('#A8401C');
  });
});

describe('unread counter (AC 1, edge case: white ring)', () => {
  it('is yellow with a dark number', async () => {
    await render(<UnreadBadge count={7} />);
    const badge = screen.getByTestId('unread-badge', hidden);
    expect(StyleSheet.flatten(badge.props.style).backgroundColor).toBe('#FFD34D');
    expect(textColor('7')).toBe('#1B1E28');
  });

  it('keeps its white ring, so it stays visible on a pale yellow button', async () => {
    await render(<UnreadBadge count={3} ring />);
    const style = StyleSheet.flatten(screen.getByTestId('unread-badge', hidden).props.style);
    expect(style).toMatchObject({ backgroundColor: '#FFD34D', borderWidth: 2, borderColor: '#FFFFFF' });
  });
});

describe('switch and stars (AC 4)', () => {
  it('the switch ON track is the deeper yellow with a white knob; OFF is left to the platform', () => {
    const el = ThemedSwitch({ value: true }) as ReactElement<SwitchProps>;
    expect(el.type).toBe(Switch);
    expect(el.props.trackColor).toEqual({ true: '#F2B705' });
    expect(el.props.thumbColor).toBe('#FFFFFF');
  });

  it('filled stars are the deeper yellow and empty stars light grey', () => {
    expect(colors.star).toBe('#F2B705');
    expect(colors.starEmpty).toBe('#E5E7EB');
  });
});

describe('sign-in screen (AC 7)', () => {
  it('the candle logo is tinted gold from the theme token, same size and position', async () => {
    setStore(fakeStore(null));
    await render(<SignInScreen />);
    const logo = screen.getByTestId('app-logo', hidden);
    expect(logo.props.tintColor).toBe(colors.logo);
    expect(logo.props.tintColor).toBe('#C28F00');
    const style = StyleSheet.flatten(logo.props.style);
    expect(style).toEqual({ width: 72, height: 76, marginBottom: 12, alignSelf: 'center' });
    expect(style.backgroundColor).toBeUndefined();
  });

  it('the "Sham" title is thin (200) in the normal text colour, same size', async () => {
    setStore(fakeStore(null));
    await render(<SignInScreen />);
    const title = StyleSheet.flatten(screen.getByTestId('app-title').props.style);
    expect(title.fontFamily).toBe('Inter_200ExtraLight');
    expect(title.color).toBe(colors.text);
    expect(title.fontSize).toBe(26);
    expect(title.textAlign).toBe('center');
    expect(screen.getByTestId('app-title')).toHaveTextContent('Sham');
  });

  it('the thin face is bundled, and no other title changes weight', () => {
    expect(font(200)).toEqual({ fontFamily: 'Inter_200ExtraLight' });
    expect(INTER_FONTS.Inter_200ExtraLight).toBeDefined();
    expect(StyleSheet.flatten(styles.h1)?.fontFamily).toBe('Inter_600SemiBold');
    // The 200 face is used on the sign-in screen only.
    const files = sourceFiles('src').filter((file) => /font\(200/.test(fs.readFileSync(file, 'utf8')));
    expect(files.map((file) => file.replace(/\\/g, '/'))).toEqual(['src/app/index.tsx']);
  });
});
