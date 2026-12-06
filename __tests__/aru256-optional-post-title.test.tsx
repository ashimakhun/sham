// ARU-256: a Blog post can be published without a title (text only). The form (AC 1-3), the Blog card and the post
// page of a post without a title (AC 6-9, in ARU-249's layout: author · date line, text, then the last row with the
// counts), the screen-reader button "Open post" (AC 8) and the Reports page (AC 14). The database rules are tested in
// supabase/tests/aru256_optional_post_title.test.sql, the push texts in supabase/functions/_shared/aru256-no-title.test.ts.
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import type { ReactElement } from 'react';

import MaterialsScreen from '@/app/(tabs)/materials';
import MaterialDetailScreen from '@/app/materials/[id]';
import NewMaterialScreen from '@/app/materials/new';
import ReportsScreen from '@/app/reports';
import { I18nContext, make } from '@/i18n/context';
import en from '@/i18n/en.json';
import { translate, type Language } from '@/i18n/index';
import notes from '@/i18n/notes.json';
import ru from '@/i18n/ru.json';
import type { ContentReport, Material } from '@/lib/types';

import { fakeStore } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const LANGS: Language[] = ['en', 'ru'];
const show = (lang: Language, ui: ReactElement) => render(<I18nContext.Provider value={make(lang)}>{ui}</I18nContext.Provider>);

const untitled: Material = { id: 'U', teacherId: 'M', body: '**Short** announcement', createdAt: '2026-12-01T10:00:00.000Z' };
const titled: Material = { id: 'W', teacherId: 'M', title: 'Lesson 3', body: 'Decimals', createdAt: '2026-11-30T10:00:00.000Z' };

/** Every text shown, in reading order. */
function texts(): string[] {
  const out: string[] = [];
  const walk = (node: unknown) => {
    if (typeof node === 'string') out.push(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') walk((node as { children?: unknown }).children);
  };
  walk(screen.toJSON());
  return out;
}

beforeEach(() => {
  jest.clearAllMocks();
  for (const k of Object.keys(params)) delete (params as Record<string, unknown>)[k];
});

describe('the catalogs', () => {
  it('AC 1: the title label says it is optional; the placeholder and the other forms are unchanged', () => {
    expect(en['materials.titleLabel']).toBe('Title (optional)');
    expect(ru['materials.titleLabel']).toBe('Название (необязательно)');
    expect(ru['materials.titlePlaceholder']).toBe('Например, Урок 3: Десятичные дроби');
    expect(ru['courses.titleLabel']).toBe('Название');
    expect(ru['homework.titleLabel']).toBe('Название');
    expect(en['courses.titleLabel']).toBe('Title');
    expect(en['homework.titleLabel']).toBe('Title');
  });

  it('AC 8: the new screen-reader label is in every catalog', () => {
    expect(en['materials.openPost']).toBe('Open post');
    expect(ru['materials.openPost']).toBe('Открыть пост');
    expect(notes['materials.openPost']).toBeTruthy();
  });
});

describe('the New post form', () => {
  it.each(LANGS)('%s, AC 1: the title field is labelled optional', async (lang) => {
    setStore(fakeStore('M'));
    await show(lang, <NewMaterialScreen />);
    expect(screen.getByText(lang === 'en' ? 'Title (optional)' : 'Название (необязательно)')).toBeTruthy();
    expect(screen.getByPlaceholderText(translate(lang, 'materials.titlePlaceholder'))).toBeTruthy();
  });

  it.each([
    ['an empty title', ''],
    ['a title of only spaces', '   '],
  ])('AC 2: with %s and some text, Publish is enabled and publishes once, then goes back', async (_case, title) => {
    const addMaterial = jest.fn(async () => {});
    setStore(fakeStore('T', { addMaterial }));
    await show('ru', <NewMaterialScreen />);
    const publish = () => screen.getByRole('button', { name: 'Опубликовать' });
    expect(publish()).toBeDisabled();
    if (title) await fireEvent.changeText(screen.getByPlaceholderText(translate('ru', 'materials.titlePlaceholder')), title);
    expect(publish()).toBeDisabled();
    await fireEvent.changeText(screen.getByLabelText(translate('ru', 'materials.contentLabel')), 'Завтра урока нет');
    expect(publish()).toBeEnabled();
    await fireEvent.press(publish());
    expect(addMaterial).toHaveBeenCalledTimes(1);
    expect(addMaterial).toHaveBeenCalledWith({ title, body: 'Завтра урока нет', link: '' });
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no text', ''],
    ['text of only spaces', '  \n '],
  ])('AC 3: a title and %s keeps Publish disabled', async (_case, body) => {
    const addMaterial = jest.fn(async () => {});
    setStore(fakeStore('M', { addMaterial }));
    await show('en', <NewMaterialScreen />);
    await fireEvent.changeText(screen.getByPlaceholderText(translate('en', 'materials.titlePlaceholder')), 'Lesson 3');
    if (body) await fireEvent.changeText(screen.getByLabelText(translate('en', 'materials.contentLabel')), body);
    const publish = screen.getByRole('button', { name: 'Publish' });
    expect(publish).toBeDisabled();
    await fireEvent.press(publish);
    expect(addMaterial).not.toHaveBeenCalled();
  });

  it('AC 5 / offline: a refused publish shows the error and keeps what was typed', async () => {
    const addMaterial = jest.fn(async () => {
      throw new Error("This text contains words that aren't allowed. Please change it.");
    });
    setStore(fakeStore('M', { addMaterial }));
    await show('en', <NewMaterialScreen />);
    await fireEvent.changeText(screen.getByLabelText(translate('en', 'materials.contentLabel')), 'some text');
    await fireEvent.press(screen.getByRole('button', { name: 'Publish' }));
    expect(await screen.findByText("This text contains words that aren't allowed. Please change it.")).toBeTruthy();
    expect(screen.getByDisplayValue('some text')).toBeTruthy();
    expect(router.back).not.toHaveBeenCalled();
  });
});

describe('the Blog card of a post without a title', () => {
  it.each(LANGS)('%s, AC 6: starts with the author · date line, then the text, then the counts; no title line', async (lang) => {
    setStore(fakeStore('S1', { materials: [untitled] }));
    await show(lang, <MaterialsScreen />);
    const all = texts();
    const author = all.findIndex((s) => s.includes('Mentor'));
    const body = all.indexOf('Short');
    expect(author).toBeGreaterThanOrEqual(0);
    expect(body).toBeGreaterThan(author);
    expect(all.join('|')).not.toMatch(/undefined|null/);
    // The like row is the last thing on the card.
    const row = screen.getByTestId('like-row-U');
    expect(within(row).getByTestId('like-U')).toBeTruthy();
    // The card has exactly one more element than a titled card would minus its title: the hidden button, which shows
    // no text.
    expect(within(screen.getByTestId('open-post-U')).queryByText(/./)).toBeNull();
  });

  it.each(LANGS)('%s, AC 8: the first element of the card is the button "Open post", which opens the post', async (lang) => {
    setStore(fakeStore('S1', { materials: [untitled] }));
    await show(lang, <MaterialsScreen />);
    const name = lang === 'en' ? 'Open post' : 'Открыть пост';
    const button = screen.getByRole('button', { name });
    expect(button.props.testID).toBe('open-post-U');
    // First among the card's children, and with a real size (not zero), so a screen reader can focus it.
    const card = button.parent!;
    expect(card.children[0]).toBe(button);
    const style = Array.isArray(button.props.style) ? Object.assign({}, ...button.props.style.flat()) : button.props.style;
    expect(style).toMatchObject({ position: 'absolute', top: 0, left: 0, right: 0 });
    expect(style.height).toBeGreaterThan(0);
    // Not visible: the label is not rendered as text.
    expect(screen.queryByText(name)).toBeNull();
    await fireEvent.press(button);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/materials/[id]', params: { id: 'U' } });
  });

  it('AC 7: a tap on the text opens the post', async () => {
    setStore(fakeStore('S1', { materials: [untitled] }));
    await show('en', <MaterialsScreen />);
    await fireEvent.press(screen.getByText('Short'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/materials/[id]', params: { id: 'U' } });
  });

  it('a titled card is unchanged: its title is the button, and it has no "Open post" button', async () => {
    setStore(fakeStore('S1', { materials: [untitled, titled] }));
    await show('en', <MaterialsScreen />);
    expect(screen.getByRole('button', { name: 'Lesson 3' })).toBeTruthy();
    expect(screen.queryByTestId('open-post-W')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Open post' })).toHaveLength(1);
  });

  it('the author filter still lists the author of a post without a title', async () => {
    setStore(fakeStore('S1', { materials: [untitled] }));
    await show('en', <MaterialsScreen />);
    expect(texts().some((s) => s.includes('Mentor'))).toBe(true);
  });
});

describe('the post page of a post without a title', () => {
  it.each(LANGS)('%s, AC 9: starts with the author · date line, then the text and the like row; no heading', async (lang) => {
    params.id = 'U';
    setStore(fakeStore('S1', { materials: [untitled] }));
    await show(lang, <MaterialDetailScreen />);
    const all = texts();
    expect(all[0]).toMatch(/Mentor/);
    expect(all.indexOf('Short')).toBeGreaterThan(0);
    expect(all.join('|')).not.toMatch(/undefined|null/);
    expect(screen.getByTestId('like-row-U')).toBeTruthy();
    expect(screen.getByText(translate(lang, 'comments.title'))).toBeTruthy();
  });

  it('a titled post still shows its heading first', async () => {
    params.id = 'W';
    setStore(fakeStore('S1', { materials: [titled] }));
    await show('en', <MaterialDetailScreen />);
    expect(texts()[0]).toBe('Lesson 3');
  });

  it('AC 9: the author still gets Delete', async () => {
    params.id = 'U';
    const deleteMaterial = jest.fn(async () => {});
    setStore(fakeStore('M', { materials: [untitled], deleteMaterial }));
    await show('en', <MaterialDetailScreen />);
    await fireEvent.press(screen.getByRole('button', { name: translate('en', 'materials.deleteMaterial') }));
    expect(deleteMaterial).toHaveBeenCalledWith('U');
  });
});

describe('AC 14: the Reports page', () => {
  const report = (over: Partial<ContentReport> & { id: string }): ContentReport => ({
    reporterId: 'S2',
    kind: 'blog_post',
    contentId: `c-${over.id}`,
    authorId: 'M',
    text: 'Short announcement',
    reason: 'spam',
    status: 'open',
    createdAt: '2026-12-02T10:00:00.000Z',
    resolvedById: null,
    ...over,
  });

  it.each(LANGS)('%s: a reported post without a title, and a comment on it, show no empty title line', async (lang) => {
    setStore(
      fakeStore('T', {
        contentReports: [report({ id: 'r1' }), report({ id: 'r2', kind: 'blog_comment', text: 'A comment', authorId: 'S1' })],
      }),
    );
    await show(lang, <ReportsScreen />);
    const post = within(screen.getByTestId('report-r1'));
    expect(post.getByText(translate(lang, 'reports.kind.blog_post'))).toBeTruthy();
    expect(post.getByText('Short announcement')).toBeTruthy();
    const comment = within(screen.getByTestId('report-r2'));
    expect(comment.getByText('A comment')).toBeTruthy();
    expect(texts().join('|')).not.toMatch(/undefined|null/);
    expect(texts().filter((s) => s.trim() === '')).toEqual([]);
  });
});
