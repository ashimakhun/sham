// QA ARU-236: gaps in aru236-names-by-role.test.tsx, which checks the colours and the components on their own (and the
// attendance screen). Here the real screens of AC 4 are rendered and each name's colour is read: chat (course and
// general; a deleted author grey, the Owner badge kept, no role badge), meeting notes, the Blog list, a post page with
// its likers and comments, the Homework tab and a homework, Reports, the accountant's payments page, the course page's
// owner line (only the name part), the Profile name and badge for each role (AC 9). Also AC 2 in Russian, AC 3 (a role
// change recolours without a restart), AC 7 (a sentence keeps its colour, only the name part is coloured) and that no
// stray hex colour was added.
import { act, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import HomeworkScreen from '@/app/(tabs)/homework';
import MaterialsScreen from '@/app/(tabs)/materials';
import ProfileScreen from '@/app/(tabs)/profile';
import AccountantCourseScreen from '@/app/accountant/[id]';
import CourseDetailScreen from '@/app/courses/[id]';
import CourseChatScreen from '@/app/courses/[id]/chat';
import MeetingNotesScreen from '@/app/courses/[id]/meetings/[meetingId]/notes';
import GeneralChatScreen from '@/app/general-chat';
import HomeworkDetailScreen from '@/app/homework/[id]';
import MaterialDetailScreen from '@/app/materials/[id]';
import ReportsScreen from '@/app/reports';
import RolesScreen from '@/app/roles';
import { LanguageProvider } from '@/i18n/LanguageProvider';
import { localMonth } from '@/lib/billing';
import { colors, roleColor } from '@/lib/theme';
import type {
  ContentReport,
  CourseBilling,
  CourseMessage,
  GeneralMessage,
  Material,
  MaterialComment,
  MaterialLike,
  Meeting,
  MeetingListenerNote,
  User,
} from '@/lib/types';

import { courseA, fakeStore, hw, member, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('expo-localization', () => ({
  getLocales: jest.fn(() => [{ languageTag: 'en-GB', languageCode: 'en' }]),
}));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  requestMediaLibraryPermissionsAsync: jest.fn(),
}));

const fs = jest.requireActual<{ readFileSync: (file: string, encoding: 'utf8') => string }>('fs');
const MENTOR = roleColor.mentor;
const STUDENT = roleColor.student;
const TEACHER = colors.text;
const flat = (s: unknown) => StyleSheet.flatten(s as never) ?? {};
const hidden = { includeHiddenElements: true };
/** The colour of every Text whose own text is exactly `name` (a nested name inside a line counts). */
const colorsOf = (name: string) =>
  screen.getAllByText(name, { exact: true, ...hidden }).map((t) => flat(t.props.style).color as string | undefined);
const colorOf = (name: string) => {
  const all = colorsOf(name);
  expect(new Set(all).size).toBe(1);
  return all[0];
};
const flush = () => act(async () => {});
const inApp = (ui: React.ReactElement) => <LanguageProvider>{ui}</LanguageProvider>;

beforeEach(() => {
  jest.clearAllMocks();
  for (const k of Object.keys(params)) delete (params as Record<string, unknown>)[k];
});

describe('chat (AC 1, AC 5)', () => {
  const msg = (id: string, authorId: string | null, body: string, minute: number): CourseMessage => ({
    id,
    courseId: 'A',
    authorId: authorId as string,
    body,
    createdAt: `2026-11-01T10:0${minute}:00.000Z`,
  });

  it('course chat: mentor, student and teacher names coloured; a deleted author grey; no role badge; Owner kept', async () => {
    params.id = 'A';
    const page = [msg('m4', null, 'Gone', 4), msg('m3', 'T', 'From Tess', 3), msg('m2', 'S1', 'From Sam', 2), msg('m1', 'M', 'From Max', 1)];
    setStore(fakeStore('S1', { courseMembers: [member('A', 'S1')], loadMessages: jest.fn(async () => ({ messages: page, hasMore: false })) }));
    await render(<CourseChatScreen />);
    await screen.findByText('From Max');
    const author = (id: string) => screen.getByTestId(`chat-author-${id}`);
    expect(['m1', 'm2', 'm3', 'm4'].map((id) => flat(author(id).props.style).color)).toEqual([MENTOR, STUDENT, TEACHER, colors.muted]);
    expect(author('m4').props.accessibilityLabel).toBe('Deleted account');
    for (const role of ['Mentor', 'Student', 'Teacher']) expect(screen.queryByText(role)).toBeNull();
    expect(within(screen.getByTestId('chat-message-meta-m1')).getByText('Owner')).toBeTruthy();
    expect(within(screen.getByTestId('chat-message-meta-m2')).queryByText('Owner')).toBeNull();
  });

  it('general chat in Russian: the role is read in Russian after the name; no badge', async () => {
    const page: GeneralMessage[] = [{ id: 'g1', authorId: 'M2', body: 'Привет', createdAt: '2026-11-01T10:00:00.000Z' } as GeneralMessage];
    const me: User = { ...users.S1, language: 'ru' };
    setStore(fakeStore('S1', { currentUser: me, loadGeneralMessages: jest.fn(async () => ({ messages: page, hasMore: false })) }));
    await render(inApp(<GeneralChatScreen />));
    await screen.findByText('Привет');
    expect(screen.getByTestId('chat-author-g1').props.accessibilityLabel).toBe('Mentor Mo, ментор');
    expect(screen.queryByText('Ментор')).toBeNull();
  });
});

describe('AC 3: a role change recolours without a restart', () => {
  it('Roles and chat: a student made a mentor turns blue on the next store update', async () => {
    const roles = (s1: User) => {
      const all = Object.values({ ...users, S1: s1 });
      setStore({ ...fakeStore('T'), users: all, getUser: (id?: string) => all.find((u) => u.id === id) });
    };
    roles(users.S1);
    const view = await render(<RolesScreen />);
    await flush();
    expect(colorOf('Student Sam')).toBe(STUDENT);
    roles({ ...users.S1, role: 'mentor' });
    await view.rerender(<RolesScreen />);
    expect(colorOf('Student Sam')).toBe(MENTOR);
  });
});

describe('content authors (AC 4)', () => {
  it('meeting notes: each author coloured, a deleted account grey', async () => {
    Object.assign(params, { id: 'A', meetingId: 'C' });
    const C: Meeting = { id: 'C', courseId: 'A', startsAt: '2026-11-01T10:00:00.000Z', topic: '', status: 'completed', createdById: 'M', createdAt: '2026-10-30T10:00:00.000Z' };
    const note = (id: string, authorId: string | null): MeetingListenerNote => ({
      id,
      meetingId: 'C',
      courseId: 'A',
      authorId,
      body: `Note ${id}`,
      createdAt: '2026-11-01T12:00:00.000Z',
      updatedAt: '2026-11-01T12:00:00.000Z',
      isPublic: true,
    });
    setStore(fakeStore('T', { courseMembers: [member('A', 'S1'), member('A', 'M2')], meetings: [C], meetingListenerNotes: [note('a', 'M'), note('b', 'S1'), note('c', 'T'), note('d', null)] }));
    await render(<MeetingNotesScreen />);
    expect(colorOf('Mentor Max')).toBe(MENTOR);
    expect(colorOf('Student Sam')).toBe(STUDENT);
    expect(colorOf('Teacher Tess')).toBe(TEACHER);
    expect(colorOf('Deleted account')).toBe(colors.muted);
  });

  const postT: Material = { id: 'P1', teacherId: 'T', title: 'Post by Tess', body: 'x', createdAt: '2026-10-20T10:00:00.000Z' };
  const postM: Material = { id: 'P2', teacherId: 'M', title: 'Post by Max', body: 'y', createdAt: '2026-10-21T10:00:00.000Z' };

  it('Blog list: the author part of "author · date" is coloured, the date keeps the line colour', async () => {
    setStore(fakeStore('S1', { materials: [postT, postM] }));
    await render(<MaterialsScreen />);
    expect(colorOf('Mentor Max')).toBe(MENTOR);
    expect(colorOf('Teacher Tess')).toBe(TEACHER);
    const line = screen.getByText(/^Mentor Max · /);
    expect(flat(line.props.style).color).not.toBe(MENTOR);
  });

  it('post page: author and comment authors coloured; likers are not named (ARU-249)', async () => {
    params.id = 'P2';
    const likes: MaterialLike[] = [
      { materialId: 'P2', userId: 'S1', createdAt: '2026-10-25T10:00:00.000Z' },
      { materialId: 'P2', userId: 'N', createdAt: '2026-10-25T10:01:00.000Z' },
    ];
    const comments: MaterialComment[] = [
      { id: 'k1', materialId: 'P2', authorId: 'S2', body: 'Nice', createdAt: '2026-10-26T10:00:00.000Z', updatedAt: '2026-10-26T10:00:00.000Z' },
      { id: 'k2', materialId: 'P2', authorId: null, body: 'Old', createdAt: '2026-10-26T11:00:00.000Z', updatedAt: '2026-10-26T11:00:00.000Z' },
    ];
    setStore(fakeStore('T', { materials: [postT, postM], materialLikes: likes, materialComments: comments }));
    await render(<MaterialDetailScreen />);
    await flush();
    expect(colorOf('Mentor Max')).toBe(MENTOR);
    // ARU-249 AC 2 / AC 8: the likers (Student Sam, Mentor Nina) are no longer listed.
    expect(screen.queryByText('Student Sam')).toBeNull();
    expect(screen.queryByText('Mentor Nina')).toBeNull();
    expect(colorOf('Student Sue')).toBe(STUDENT);
    expect(colorOf('Deleted account')).toBe(colors.muted);
  });

  it('Homework tab and a homework: the student\'s name is coloured', async () => {
    const h = hw({ id: 'h1', courseId: 'A', studentId: 'S1', title: 'Fractions sheet' });
    const s = fakeStore('M', { courses: [courseA], courseMembers: [member('A', 'S1')], visibleHomework: [h] });
    setStore(s);
    const tab = await render(<HomeworkScreen />);
    await flush();
    expect(colorOf('Student Sam')).toBe(STUDENT);
    await tab.unmount();
    params.id = 'h1';
    await render(<HomeworkDetailScreen />);
    await flush();
    expect(colorOf('Student Sam')).toBe(STUDENT);
  });

  it('Reports: the author and the reporter coloured; a deleted reporter grey', async () => {
    const report = (over: Partial<ContentReport> & { id: string }): ContentReport => ({
      reporterId: 'S2',
      kind: 'course_message',
      contentId: `c-${over.id}`,
      authorId: 'M2',
      text: 'Rude words',
      courseId: 'A',
      courseTitle: 'Algebra',
      reason: 'offensive',
      status: 'open',
      createdAt: '2026-11-18T10:00:00.000Z',
      resolvedById: null,
      ...over,
    });
    setStore(fakeStore('T', { contentReports: [report({ id: 'r1' }), report({ id: 'r2', authorId: 'S1', reporterId: null })] } as never));
    await render(<ReportsScreen />);
    await flush();
    expect(colorOf('Mentor Mo')).toBe(MENTOR);
    expect(colorOf('Student Sue')).toBe(STUDENT);
    expect(colorOf('Student Sam')).toBe(STUDENT);
    expect(colorsOf('Deleted account')).toContain(colors.muted);
  });

  it('accountant payments page: listener names coloured', async () => {
    params.id = 'A';
    const billing: CourseBilling = { courseId: 'A', startDay: 1, endDay: 28, selectedById: 'N', selectedAt: '2026-11-01T10:00:00.000Z' };
    const me: User = { ...users.N, isAccountant: true };
    const all = Object.values({ ...users, N: me });
    setStore({
      ...fakeStore('N', {
        courseBilling: [billing],
        courseMembers: [member('A', 'S1'), member('A', 'M2')],
        coursePayments: [{ courseId: 'A', userId: 'S1', month: localMonth(), markedById: 'N', markedAt: '2026-11-02T10:00:00.000Z' }],
      } as never),
      currentUser: me,
      users: all,
      getUser: (id?: string) => all.find((u) => u.id === id),
    });
    await render(<AccountantCourseScreen />);
    await flush();
    expect(colorOf('Student Sam')).toBe(STUDENT);
    expect(colorOf('Mentor Mo')).toBe(MENTOR);
  });
});

describe('owner line and Profile (AC 4, AC 9)', () => {
  it('course page: only the owner\'s name is coloured, not the "Owner:" label or the date', async () => {
    params.id = 'A';
    setStore(fakeStore('T', { courses: [courseA], courseMembers: [member('A', 'S1')] }));
    await render(<CourseDetailScreen />);
    const name = screen.getByTestId('owner-name');
    expect(flat(name.props.style).color).toBe(MENTOR);
    const line = name.parent!.parent!;
    expect(flat(line.props.style).color).toBe(colors.muted);
    expect(line.props.accessibilityLabel).toMatch(/^Owner: Mentor Max, mentor · /);
  });

  it.each([
    ['T', TEACHER, colors.mutedSoft],
    ['M', MENTOR, `${MENTOR}1A`],
    // ARU-246 (agreed with the product owner, 4 Dec): the student badge uses an 8 % tint for 4.5:1.
    ['S1', STUDENT, `${STUDENT}14`],
  ] as const)('Profile (%s): own name coloured; the role badge text in the same colour on its tint', async (who, color, bg) => {
    setStore(fakeStore(who));
    await render(<ProfileScreen />);
    expect(colorOf(users[who].name)).toBe(color);
    const badge = screen.getByText(users[who].role === 'teacher' ? 'Teacher' : users[who].role === 'mentor' ? 'Mentor' : 'Student');
    expect(flat(badge.props.style).color).toBe(color);
    let bgOf: string | undefined;
    for (let e: typeof badge | null = badge; e && !bgOf; e = e.parent) bgOf = flat(e.props.style).backgroundColor as string | undefined;
    expect(bgOf).toBe(bg);
  });

  // QA ARU-246: the badge on the real Profile card, read as shown: its tint laid over the solid background behind it
  // (the card), and the text at least 4.5:1 on that (11 pt text, so not the 3:1 large-text minimum). The old 10 % student
  // tint gave 4.46:1 and fails here.
  it.each(['T', 'M', 'S1'] as const)('QA ARU-246 Profile (%s): the role badge text is at least 4.5:1 on its tint over the card', async (who) => {
    setStore(fakeStore(who));
    await render(<ProfileScreen />);
    const badge = screen.getByText(users[who].role === 'teacher' ? 'Teacher' : users[who].role === 'mentor' ? 'Mentor' : 'Student');
    const bgs: string[] = [];
    for (let e: typeof badge | null = badge; e; e = e.parent) {
      const b = flat(e.props.style).backgroundColor;
      if (typeof b === 'string') bgs.push(b);
    }
    const solid = bgs.find((b) => b.length === 7) ?? colors.card;
    const rgb = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16);
    const tint = bgs[0];
    const a = tint.length === 9 ? rgb(tint, 7) / 255 : 1;
    const shown = [1, 3, 5].map((i) => Math.round(rgb(tint, i) * a + rgb(solid, i) * (1 - a)));
    const lum = (c: number[]) =>
      c
        .map((v) => v / 255)
        .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const text = flat(badge.props.style).color as string;
    const [hi, lo] = [lum([1, 3, 5].map((i) => rgb(text, i))), lum(shown)].sort((x, y) => y - x);
    expect((hi + 0.05) / (lo + 0.05)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('AC 7 and tokens', () => {
  it('a catalog sentence with a name ("Author: {name}") keeps its own colour; only the name part is coloured', async () => {
    const r = {
      id: 'r1',
      reporterId: 'S2',
      kind: 'course_message',
      contentId: 'c-r1',
      authorId: 'M2',
      text: 'Rude words',
      courseId: 'A',
      courseTitle: 'Algebra',
      reason: 'offensive',
      status: 'open',
      createdAt: '2026-11-18T10:00:00.000Z',
      resolvedById: null,
    } as ContentReport;
    setStore(fakeStore('T', { contentReports: [r] } as never));
    await render(<ReportsScreen />);
    await flush();
    const name = screen.getByText('Mentor Mo', { exact: true });
    expect(flat(name.props.style).color).toBe(MENTOR);
    let line = name.parent;
    while (line && typeof line.props.accessibilityLabel !== 'string') line = line.parent;
    expect(line!.props.accessibilityLabel).toBe('Author: Mentor Mo, mentor');
    expect(flat(line!.props.style).color).not.toBe(MENTOR);
  });

  it('the two name colours live only in the theme (no stray hex in screens or components)', () => {
    const files = [
      'components/PersonName.tsx',
      'components/ListGroup.tsx',
      'components/ChatView.tsx',
      'components/ui.tsx',
      'app/reports.tsx',
      'app/roles.tsx',
    ];
    for (const f of files) {
      const src = fs.readFileSync(`src/${f}`, 'utf8');
      expect({ f, hex: /#1E3A8A|#8B6914/i.test(src) }).toEqual({ f, hex: false });
    }
    expect(fs.readFileSync('src/lib/theme.ts', 'utf8')).toMatch(/mentor: '#1E3A8A'[\s\S]*student: '#8B6914'/);
  });
});
