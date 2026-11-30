// ARU-195 QA round 2, after the ARU-208 (revised AC 7) and ARU-209 (revised AC 8) fixes.
// Passing: the underscore rule on the real notes and Blog screens, links whose URL holds underscores, and the
// description limit with both counting paths. Failing (reproductions, see the two "Bug:" blocks at the end):
//   - text typed or pasted in the middle of a description at the limit pushes the end of the description out;
//   - italic written with asterisks next to bold marks shows stray asterisks and no italic.
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';

import MaterialsScreen from '@/app/(tabs)/materials';
import EditCourseScreen from '@/app/courses/[id]/edit';
import MeetingNotesScreen from '@/app/courses/[id]/meetings/[meetingId]/notes';
import NewCourseScreen from '@/app/courses/new';
import MaterialDetailScreen from '@/app/materials/[id]';
import { MarkdownText } from '@/components/MarkdownText';
import { type Edit, type Inline, parseInline, type Selection, toggleWrap, visibleLength } from '@/lib/markdown';
import type { Material, Meeting, MeetingListenerNote } from '@/lib/types';

import { courseA, fakeStore, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const HOUR = 60 * 60 * 1000;
const at = (h: number) => new Date(Date.now() + h * HOUR).toISOString();
const TEXT = [
  'Use snake_case_names here',
  'Join https://t.me/sham_school_bot today',
  'Open __init__.py first and __text__',
  'Write to maths_club_2026@example.kz',
  'курс_по_математике и қазақ_тілі_сабағы, код_2026_а',
  '_italic_ (_paren_), _snake_case_ here, _қазақша_.',
  '[bot](https://t.me/sham_school_bot?start=a_b_c)',
].join('\n');
const SHOWN = [
  'Use snake_case_names here',
  'Join https://t.me/sham_school_bot today',
  'Open __init__.py first and __text__',
  'Write to maths_club_2026@example.kz',
  'курс_по_математике и қазақ_тілі_сабағы, код_2026_а',
  'italic (paren), snake_case here, қазақша.',
  'bot',
];

const plain = (nodes: Inline[]): string =>
  nodes.map((n) => (n.type === 'text' || n.type === 'link' ? n.text : plain(n.children))).join('');
const italics = (nodes: Inline[]): string[] =>
  nodes.flatMap((n) => (n.type === 'italic' ? [plain(n.children)] : n.type === 'bold' ? italics(n.children) : []));

beforeEach(() => {
  jest.clearAllMocks();
  for (const k of Object.keys(params) as (keyof typeof params)[]) delete params[k];
});

function expectShown() {
  const all = screen.getAllByTestId('markdown')[0];
  for (const line of SHOWN) expect(all).toHaveTextContent(line, { exact: false });
  for (const word of ['italic', 'paren', 'snake_case', 'қазақша'])
    expect(JSON.stringify(screen.getByText(word).props.style)).toMatch(/Italic/);
  expect(JSON.stringify(screen.getByText(/snake_case_names/).props.style ?? '')).not.toMatch(/Italic/);
}

describe('ARU-208: the same rule on the screens that share the parser', () => {
  it('a meeting note keeps underscores inside words and draws edge italics', async () => {
    const C: Meeting = { id: 'C', courseId: 'A', startsAt: at(-20), topic: 'Done', status: 'completed', createdById: 'M', createdAt: at(-100) };
    const note: MeetingListenerNote = { id: 'n1', meetingId: 'C', courseId: 'A', authorId: 'M', body: TEXT, createdAt: at(-1), updatedAt: at(-1), isPublic: true };
    Object.assign(params, { id: 'A', meetingId: 'C' });
    setStore(fakeStore('S1', { courseMembers: [member('A', 'S1')], meetings: [C], meetingListenerNotes: [note] }));
    await render(<MeetingNotesScreen />);
    expectShown();
  });

  const post: Material = { id: 'A', teacherId: 'T', title: 'Post A', body: TEXT, createdAt: '2026-10-20T10:00:00.000Z' };

  it('a Blog post in the list does the same', async () => {
    setStore(fakeStore('S1', { materials: [post], materialLikes: [] }));
    await render(<MaterialsScreen />);
    expectShown();
  });

  it('a Blog post on its own screen does the same', async () => {
    params.id = 'A';
    setStore(fakeStore('S1', { materials: [post], materialLikes: [] }));
    await render(<MaterialDetailScreen />);
    expectShown();
  });

  it('a link whose URL holds underscores opens the exact URL', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
    await render(<MarkdownText source={'[bot](https://t.me/sham_school_bot?start=a_b_c) and [p](https://e.com/_x_/y_z_)'} />);
    await fireEvent.press(screen.getByRole('link', { name: 'bot' }));
    await fireEvent.press(screen.getByRole('link', { name: 'p' }));
    expect(open.mock.calls.map((c) => c[0])).toEqual(['https://t.me/sham_school_bot?start=a_b_c', 'https://e.com/_x_/y_z_']);
    open.mockRestore();
  });
});

const IntlWithSegmenter = Intl as unknown as { Segmenter: unknown };
const realSegmenter = IntlWithSegmenter.Segmenter;
const FAMILY = '👨‍👩‍👧‍👦';
const KEYCAP = '1️⃣';
const TOO_LONG = 'Description can be at most 10,000 characters.';

describe.each(['Intl.Segmenter', 'the fallback without Intl.Segmenter'])('ARU-209 on the description field, counting with %s', (mode) => {
  beforeAll(() => {
    if (mode !== 'Intl.Segmenter') IntlWithSegmenter.Segmenter = undefined;
  });
  afterAll(() => {
    IntlWithSegmenter.Segmenter = realSegmenter;
  });
  const field = () => screen.getByTestId('new-course-description');
  async function open() {
    setStore(fakeStore('M'));
    await render(<NewCourseScreen />);
  }

  it('a keycap, a four-person family and Kazakh letters count as 1 each', async () => {
    expect(visibleLength(`${KEYCAP}${FAMILY}әғқңөұүһі`)).toBe(11);
    await open();
    await fireEvent.changeText(field(), 'қ'.repeat(9_000) + KEYCAP + FAMILY);
    expect(screen.getByText('9,002 / 10,000')).toBeTruthy();
  });

  it('a paste that crosses the limit inside a family emoji keeps whole characters only', async () => {
    await open();
    await fireEvent.changeText(field(), 'я'.repeat(9_999));
    await fireEvent.changeText(field(), 'я'.repeat(9_999) + FAMILY + FAMILY);
    expect(field().props.value).toBe('я'.repeat(9_999) + FAMILY);
    expect(visibleLength(field().props.value)).toBe(10_000);
    expect(screen.getByText(TOO_LONG)).toBeTruthy();
  });

  // Bug (found in QA round 2): the description field has no native limit now, and the app cuts the END of the new
  // text. Text added before the end at the limit therefore stays, and the end of the description is lost. Notes and
  // Share material still refuse the typed text (native maxLength).
  describe('Bug: text added in the middle at the limit must not push the end of the description out', () => {
    const full = 'a'.repeat(9_990) + 'TAILTAIL..';
    /** The two ends and the length of a long text, so a failure prints a short diff. */
    const ends = (text: string) => ({ start: text.slice(0, 3), end: text.slice(-10), characters: visibleLength(text) });

    it('a letter typed at the start of a full description is refused; the description stays as it was', async () => {
      await open();
      await fireEvent.changeText(field(), full);
      await fireEvent.changeText(field(), 'X' + full);
      expect(screen.getByText(TOO_LONG)).toBeTruthy();
      expect(ends(field().props.value)).toEqual({ start: 'aaa', end: 'TAILTAIL..', characters: 10_000 });
    });

    it('a paste in the middle of a full description never removes the text after it', async () => {
      await open();
      await fireEvent.changeText(field(), full);
      await fireEvent.changeText(field(), full.slice(0, 5) + 'PASTED-20-CHARS-HERE' + full.slice(5));
      expect(ends(field().props.value)).toMatchObject({ end: 'TAILTAIL..', characters: 10_000 });
    });

    it('Edit course: an emoji typed at the start of a full description does not remove its last character', async () => {
      params.id = 'A';
      setStore(fakeStore('M', { courses: [{ ...courseA, description: full }] }));
      await render(<EditCourseScreen />);
      const edit = () => screen.getByTestId('edit-course-description');
      await fireEvent.changeText(edit(), '😀' + full);
      expect(ends(edit().props.value)).toEqual({ start: 'aaa', end: 'TAILTAIL..', characters: 10_000 });
    });
  });
});

// Bug (found in QA round 2): since ARU-208 the Italic button writes asterisks inside or next to a word. Next to the
// "**" of bold the parser reads the three asterisks wrongly: no italic shows and stray asterisks do. Before the fix
// these cases were written with underscores and showed bold italic.
describe('Bug: Italic on part of a word next to bold marks gives visible italic and no stray marks', () => {
  const press = (edit: Edit | { text: string; selection: Selection }, marker: '**' | '_') => toggleWrap(edit.text, edit.selection, marker);
  const shown = (source: string) => plain(parseInline(source));

  it('Italic, then Bold, on part of a word: the part is bold and italic', () => {
    const italic = press({ text: 'reworked', selection: { start: 2, end: 6 } }, '_');
    const both = press(italic, '**');
    expect(shown(both.text)).toBe('reworked');
    expect(italics(parseInline(both.text))).toEqual(['work']);
  });

  it('Italic on the end of a word that ends a bold run, and a second press removes it', () => {
    const on = press({ text: '**bold**', selection: { start: 4, end: 6 } }, '_');
    expect(shown(on.text)).toBe('bold');
    expect(italics(parseInline(on.text))).toEqual(['ld']);
    expect(press(on, '_').text).toBe('**bold**');
  });

  it('Italic on the start of a word that starts a bold run: a second press removes it', () => {
    const on = press({ text: '**bold**', selection: { start: 2, end: 4 } }, '_');
    expect(italics(parseInline(on.text))).toEqual(['bo']);
    expect(press(on, '_').text).toBe('**bold**');
  });

  it('Italic at the cursor after the last word inside bold, then typing: the typed text is italic', () => {
    const pair = press({ text: '**bold**', selection: { start: 6, end: 6 } }, '_');
    const at = pair.selection.start;
    const typed = pair.text.slice(0, at) + 'x' + pair.text.slice(at);
    expect(shown(typed)).toBe('boldx');
    expect(italics(parseInline(typed))).toEqual(['x']);
  });
});
