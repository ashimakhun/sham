// ARU-211: a homework PDF with a long file name always shows its size. The name is shortened in the middle
// (shortFileName: at most 40 characters, the last 12 kept) and the "name · size" text has no line limit, so the size
// can't be cut off, on the Send homework form (ARU-192 AC 3) and in Homework details (AC 6), in English and Russian.
// Jest can't see pixels: the 320 px check is in headless Chrome (see the FIX READY comment on ARU-211).
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import type { ReactElement } from 'react';

import HomeworkDetailScreen from '@/app/homework/[id]';
import NewHomeworkScreen from '@/app/homework/new';
import { translate, type Language } from '@/i18n';
import { I18nContext, make } from '@/i18n/context';
import { FILE_NAME_SHOWN_MAX, formatSize, shortFileName } from '@/lib/files';
import type { HomeworkAssignment } from '@/lib/types';

import { fakeStore, hw, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' },
}));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

const docs = DocumentPicker as jest.Mocked<typeof DocumentPicker>;
const MB = 1024 * 1024;
const members = [member('A', 'S1')];
const assignment: HomeworkAssignment = {
  id: 'a1',
  courseId: 'A',
  meetingId: 'C1',
  title: 'Fractions',
  description: '',
  createdById: 'M',
  createdAt: '2026-10-20T10:00:00.000Z',
};
const count = (s: string) => [...s].length;
const inLang = (lang: Language, ui: ReactElement) => <I18nContext.Provider value={make(lang)}>{ui}</I18nContext.Provider>;

/** [what, the picked or stored name, what the row shows]. */
const NAMES: [string, string, string][] = [
  ['a Latin name of 48 characters (the one in the bug)', 'Essay about the novel War and Peace part one.pdf', 'Essay about the novel War a…part one.pdf'],
  ['a Cyrillic name', 'Сочинение по роману Война и мир часть первая том второй.pdf', 'Сочинение по роману Война и…м второй.pdf'],
  ['a name without spaces', `${'a'.repeat(120)}.pdf`, `${'a'.repeat(27)}…${'a'.repeat(8)}.pdf`],
  ['a Cyrillic name without spaces', `${'Ж'.repeat(196)}.pdf`, `${'Ж'.repeat(27)}…${'Ж'.repeat(8)}.pdf`],
  ['a very long extension', `essay.${'x'.repeat(80)}`, `essay.${'x'.repeat(21)}…${'x'.repeat(12)}`],
  ['a name of 200 characters (the longest stored)', `${'Long name '.repeat(19)}123456.pdf`, 'Long name Long name Long na…e 123456.pdf'],
];

beforeEach(() => {
  jest.clearAllMocks();
  docs.getDocumentAsync.mockReset();
});

describe('shortFileName', () => {
  it.each(['Essay.pdf', 'a.pdf', '', 'Доклад.pdf', `${'n'.repeat(36)}.pdf`])('leaves a name of up to 40 characters as it is: "%s"', (name) => {
    expect(count(name)).toBeLessThanOrEqual(FILE_NAME_SHOWN_MAX);
    expect(shortFileName(name)).toBe(name);
  });

  it.each(NAMES)('%s is cut in the middle to at most 40 characters, keeping its start and its end', (_what, name, shown) => {
    expect(shortFileName(name)).toBe(shown);
    expect(count(shown)).toBeLessThanOrEqual(FILE_NAME_SHOWN_MAX);
    expect(shown).toContain('…');
  });

  it('41 characters is the first length that is shortened', () => {
    expect(shortFileName(`${'n'.repeat(37)}.pdf`)).toBe(`${'n'.repeat(27)}…${'n'.repeat(8)}.pdf`);
  });

  it('counts an emoji as one character and never splits it', () => {
    const shown = shortFileName(`${'📎'.repeat(60)}.pdf`);
    expect(shown).toBe(`${'📎'.repeat(27)}…${'📎'.repeat(8)}.pdf`);
    expect(count(shown)).toBe(40);
  });

  it('a smaller limit still keeps both ends', () => {
    expect(shortFileName('abcdefghijklmnopqrstuvwxyz.pdf', 11)).toBe('abcde…z.pdf');
    expect(shortFileName('abcdef', 3)).toBe('a…f');
  });
});

describe.each<Language>(['en', 'ru'])('language %s', (lang) => {
  const size = formatSize(1.2 * MB, lang);

  it('the size text is the expected one', () => {
    expect(size).toBe(lang === 'ru' ? '1,2 МБ' : '1.2 MB');
  });

  it.each(NAMES)('Homework details, %s: the short name and the full size, with no line limit', async (_what, name, shown) => {
    params.id = 'hp';
    const store = fakeStore('S1', {
      courseMembers: members,
      visibleHomework: [hw({ id: 'hp', courseId: 'A', title: 'Essay', pdf: { path: 'S1/hp/file.pdf', name, size: 1.2 * MB, url: 'https://signed/hp' } })],
    });
    setStore(store);
    await render(inLang(lang, <HomeworkDetailScreen />));
    const text = screen.getByTestId('homework-pdf-name-size');
    expect(text).toHaveTextContent(`📎 ${shown} · ${size}`, { exact: true });
    // No line limit: a limit is what cut the size off.
    expect(text.props.numberOfLines).toBeUndefined();
    // Screen readers still get the full name.
    expect(screen.getByRole('button', { name: translate(lang, 'homework.openPdfNamed', { name }) })).toBeTruthy();
  });

  it.each(NAMES)('Send homework form, %s: the short name and the full size, with no line limit; the full name is sent', async (_what, name, shown) => {
    params.assignmentId = 'a1';
    const store = fakeStore('S1', { courseMembers: members, assignments: [assignment] });
    setStore(store);
    docs.getDocumentAsync.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///long.pdf', name, size: 1.2 * MB, mimeType: 'application/pdf', lastModified: 0 }],
    } as never);
    await render(inLang(lang, <NewHomeworkScreen />));
    await fireEvent.press(screen.getByRole('button', { name: translate(lang, 'homework.attachPdf') }));
    await waitFor(() => expect(screen.getByTestId('homework-pdf-name-size')).toBeTruthy());
    const text = screen.getByTestId('homework-pdf-name-size');
    expect(text).toHaveTextContent(`${shown} · ${size}`, { exact: true });
    expect(text.props.numberOfLines).toBeUndefined();
    // ✕ and Change PDF stay (AC 3).
    expect(screen.getByRole('button', { name: translate(lang, 'homework.removePdf') })).toBeTruthy();
    expect(screen.getByRole('button', { name: translate(lang, 'homework.changePdf') })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: translate(lang, 'homework.sendToMentor') }));
    expect(store.addHomework).toHaveBeenCalledWith(expect.objectContaining({ pdf: expect.objectContaining({ name }) }));
  });
});

describe('a short name (ARU-192 AC 3, AC 6) is unchanged', () => {
  it('Homework details shows "📎 Essay.pdf · 1.2 MB"', async () => {
    params.id = 'hp';
    setStore(
      fakeStore('S1', {
        courseMembers: members,
        visibleHomework: [hw({ id: 'hp', courseId: 'A', title: 'Essay', pdf: { path: 'S1/hp/file.pdf', name: 'Essay.pdf', size: 1.2 * MB, url: 'https://signed/hp' } })],
      }),
    );
    await render(<HomeworkDetailScreen />);
    expect(screen.getByText('📎 Essay.pdf · 1.2 MB')).toBeTruthy();
  });
});
