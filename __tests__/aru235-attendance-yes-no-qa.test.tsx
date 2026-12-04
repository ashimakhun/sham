// QA ARU-235: gaps in aru235-attendance-yes-no.test.tsx: who gets the question (a mentor listener does; a mentor
// outside the course, a student outside it, the owner and the teacher don't); no answer = no coloured border and no
// faded icon; switching ✓ → ✕ sends once; a second tap while saving sends nothing (AC 6), the history ⋯ disabled too;
// the ⋯ sheet's Cancel and choosing the current answer save nothing (AC 4, AC 8); the attendance screen sorts each
// group by name, hides an empty "Didn't attend", leaves out a removed listener's "no" (AC 12) and follows a changed
// answer live with the count (AC 11, AC 15); and the Russian texts (AC 1, AC 7, AC 8, AC 10).
// Course A owned by mentor M; listeners S1 (student), S3 (student) and M2 (mentor); N a mentor and S2 a student who
// aren't listeners; teacher T.
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import CourseDetailScreen from '@/app/courses/[id]';
import AttendanceScreen from '@/app/courses/[id]/meetings/[meetingId]/attendance';
import { LanguageProvider } from '@/i18n/LanguageProvider';
import { colors, formatDateTime } from '@/lib/theme';
import type { Meeting, MeetingAttendance, User } from '@/lib/types';

import { fakeStore, member, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('expo-localization', () => ({
  getLocales: jest.fn(() => [{ languageTag: 'en-GB', languageCode: 'en' }]),
}));

const HOUR = 3600_000;
const at = (h: number) => new Date(Date.now() + h * HOUR).toISOString();
const meeting = (over: Partial<Meeting> & { id: string }): Meeting => ({
  courseId: 'A',
  startsAt: at(24),
  topic: '',
  status: 'scheduled',
  createdById: 'M',
  createdAt: at(-100),
  ...over,
});
const P = meeting({ id: 'P', startsAt: at(-1) }); // in progress
const C = meeting({ id: 'C', startsAt: at(-20), status: 'completed' }); // homework check
const K = meeting({ id: 'K', startsAt: at(-40), status: 'completed', homeworkCheckedAt: at(-30), homeworkCheckedById: 'T' }); // history
const mark = (meetingId: string, userId: string, attended: boolean): MeetingAttendance => ({ meetingId, userId, markedAt: at(-1), attended });
const members = [member('A', 'S1'), member('A', 'S3'), member('A', 'M2')];
const flat = (s: unknown) => StyleSheet.flatten((typeof s === 'function' ? s({ pressed: false }) : s) as never) ?? {};
const tileStyle = (id: string) => flat(screen.getByTestId(`meeting-${id}`).props.style);
const hidden = { includeHiddenElements: true };

function open(who: keyof typeof users, over: Record<string, unknown> = {}, language: 'en' | 'ru' = 'en') {
  const me: User = { ...users[who], language };
  const store = fakeStore(who, { currentUser: me, courseMembers: members, meetings: [P, C, K], attendance: [], ...over } as never);
  setStore(store);
  return store;
}
const inApp = (ui: React.ReactElement) => <LanguageProvider>{ui}</LanguageProvider>;

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
  delete params.meetingId;
});

describe('who answers (AC 1, roles)', () => {
  it('a mentor listener gets the question, ✓ / ✕ and the history ⋯, and no count', async () => {
    open('M2');
    await render(<CourseDetailScreen />);
    for (const id of ['P', 'C']) expect(screen.getByTestId(`attend-question-${id}`)).toBeTruthy();
    expect(screen.getByTestId('attend-yes-P')).toBeTruthy();
    expect(screen.getByTestId('attend-menu-K')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /^Attended / })).toBeNull();
  });

  it('a student outside the course sees no meetings, so nothing to answer', async () => {
    open('S2');
    await render(<CourseDetailScreen />);
    expect(screen.queryByTestId('meeting-P')).toBeNull();
    expect(screen.queryByText('Did you attend?')).toBeNull();
  });

  it.each(['N', 'M', 'T'] as const)('%s (not a listener) gets no question, no ✓ / ✕ and no ⋯', async (who) => {
    open(who);
    await render(<CourseDetailScreen />);
    expect(screen.queryByText('Did you attend?')).toBeNull();
    for (const id of ['P', 'C']) expect(screen.queryByTestId(`attend-yes-${id}`)).toBeNull();
    expect(screen.queryByTestId('attend-menu-K')).toBeNull();
    // A stored answer of someone else never colours the tile for them.
    expect(tileStyle('P').borderTopColor).toBeUndefined();
  });

  it('staff see answers only as the count: a "no" is not counted as attended (AC 11)', async () => {
    open('N', { attendance: [mark('P', 'S1', true), mark('P', 'M2', false), mark('P', 'S3', false)] });
    await render(<CourseDetailScreen />);
    expect(within(screen.getByTestId('meeting-P')).getByRole('link', { name: 'Attended 1 of 3' })).toBeTruthy();
    expect(tileStyle('P').borderTopColor).toBeUndefined();
  });
});

describe('current meetings (AC 3, AC 4, AC 6)', () => {
  it('not answered: no coloured border, neither icon chosen or faded', async () => {
    open('S1');
    await render(<CourseDetailScreen />);
    expect(tileStyle('P').borderTopColor).toBeUndefined();
    expect(tileStyle('P').borderLeftColor).toBeDefined();
    for (const key of ['yes', 'no']) {
      const icon = screen.getByTestId(`attend-${key}-P`);
      expect(icon.props.accessibilityState).toMatchObject({ selected: false, disabled: false });
      expect(flat(icon.props.style).opacity).toBe(1);
    }
  });

  it('AC 4: switching ✓ → ✕ sends "didn\'t attend" once', async () => {
    const store = open('S1', { attendance: [mark('P', 'S1', true)] });
    await render(<CourseDetailScreen />);
    await fireEvent.press(screen.getByTestId('attend-no-P'));
    expect(store.setAttendance).toHaveBeenCalledTimes(1);
    expect(store.setAttendance).toHaveBeenCalledWith('P', false);
  });

  it('AC 6: a second tap while the first answer saves sends nothing; enabled again once it is saved', async () => {
    let done: () => void = () => {};
    const store = open('S1', { setAttendance: jest.fn(() => new Promise<void>((resolve) => (done = resolve))) });
    await render(<CourseDetailScreen />);
    await fireEvent.press(screen.getByTestId('attend-yes-P'));
    await fireEvent.press(screen.getByTestId('attend-no-P'));
    await fireEvent.press(screen.getByTestId('attend-yes-C'));
    expect(store.setAttendance).toHaveBeenCalledTimes(1);
    await act(async () => done());
    expect(screen.getByTestId('attend-no-P').props.accessibilityState).toMatchObject({ disabled: false });
  });

  it('AC 6: while a history answer saves, its ⋯ is disabled', async () => {
    let done: () => void = () => {};
    open('S1', { setAttendance: jest.fn(() => new Promise<void>((resolve) => (done = resolve))) });
    await render(<CourseDetailScreen />);
    await fireEvent.press(screen.getByTestId('attend-menu-K'));
    await fireEvent.press(screen.getByTestId('action-attend-yes', hidden));
    expect(screen.getByTestId('attend-menu-K').props.accessibilityState).toMatchObject({ disabled: true });
    await act(async () => done());
    expect(screen.getByTestId('attend-menu-K').props.accessibilityState).toMatchObject({ disabled: false });
  });
});

describe('history ⋯ sheet (AC 8)', () => {
  it('Cancel closes the sheet and saves nothing', async () => {
    const store = open('S1', { attendance: [mark('K', 'S1', true)] });
    await render(<CourseDetailScreen />);
    await fireEvent.press(screen.getByTestId('attend-menu-K'));
    await fireEvent.press(within(screen.getByTestId('action-menu', hidden)).getByRole('button', { name: 'Cancel', ...hidden }));
    expect(screen.queryByTestId('action-menu')).toBeNull();
    expect(store.setAttendance).not.toHaveBeenCalled();
  });

  it('choosing the current answer saves nothing (AC 4); the green border stays', async () => {
    const store = open('S1', { attendance: [mark('K', 'S1', true)] });
    await render(<CourseDetailScreen />);
    expect(tileStyle('K').borderTopColor).toBe(colors.success);
    await fireEvent.press(screen.getByTestId('attend-menu-K'));
    expect(screen.getByTestId('action-attend-yes', hidden).props.accessibilityState).toEqual({ selected: true });
    expect(screen.getByTestId('action-attend-no', hidden).props.accessibilityState).toEqual({ selected: false });
    await fireEvent.press(screen.getByTestId('action-attend-yes', hidden));
    expect(store.setAttendance).not.toHaveBeenCalled();
  });

  it('the answer chosen in the sheet shows on the border at once', async () => {
    open('S1', { setAttendance: jest.fn(() => new Promise<void>(() => {})) });
    await render(<CourseDetailScreen />);
    await fireEvent.press(screen.getByTestId('attend-menu-K'));
    await fireEvent.press(screen.getByTestId('action-attend-no', hidden));
    expect(tileStyle('K').borderTopColor).toBe(colors.dangerBorder);
  });
});

describe('attendance screen (AC 10, AC 12, AC 15)', () => {
  beforeEach(() => {
    params.meetingId = 'P';
  });
  const names = () => screen.getAllByText(/Mentor Mo|Student Sam|Abby Student|Student Sue/).map((t) => t.props.children);

  it('each group sorted by name: Attended, then Didn\'t attend, then Not marked', async () => {
    open('T', { attendance: [mark('P', 'S3', false), mark('P', 'M2', false)] });
    await render(<AttendanceScreen />);
    expect(screen.queryByRole('header', { name: 'Attended' })).toBeNull();
    expect(screen.getAllByRole('header').map((h) => h.props.children)).toEqual(["Didn't attend", 'Not marked']);
    expect(names()).toEqual(['Abby Student', 'Mentor Mo', 'Student Sam']);
  });

  it('an empty "Didn\'t attend" is hidden', async () => {
    open('T', { attendance: [mark('P', 'S1', true)] });
    await render(<AttendanceScreen />);
    expect(screen.queryByRole('header', { name: "Didn't attend" })).toBeNull();
    expect(screen.getAllByRole('header').map((h) => h.props.children)).toEqual(['Attended', 'Not marked']);
  });

  it('AC 12: a removed listener\'s "no" is not shown and not counted', async () => {
    open('T', { attendance: [mark('P', 'S2', false), mark('P', 'S1', true)] });
    await render(<AttendanceScreen />);
    expect(screen.queryByText('Student Sue')).toBeNull();
    expect(screen.queryByRole('header', { name: "Didn't attend" })).toBeNull();
  });

  it('AC 15: a changed answer moves the listener live; the tile count follows', async () => {
    open('M', { attendance: [mark('P', 'S1', true)] });
    const view = await render(<AttendanceScreen />);
    expect(screen.getAllByRole('header').map((h) => h.props.children)).toEqual(['Attended', 'Not marked']);
    open('M', { attendance: [mark('P', 'S1', false)] });
    await view.rerender(<AttendanceScreen />);
    expect(screen.queryByRole('header', { name: 'Attended' })).toBeNull();
    expect(screen.getAllByRole('header').map((h) => h.props.children)).toEqual(["Didn't attend", 'Not marked']);
    await view.unmount();
    await render(<CourseDetailScreen />);
    expect(within(screen.getByTestId('meeting-P')).getByRole('link', { name: 'Attended 0 of 3' })).toBeTruthy();
  });
});

describe('Russian', () => {
  it('AC 1 / AC 7 / AC 8: the question, the icon labels, the ⋯ label and the sheet', async () => {
    open('S1', { attendance: [mark('K', 'S1', false)] }, 'ru');
    await render(inApp(<CourseDetailScreen />));
    await act(async () => {});
    expect(screen.getByTestId('attend-question-P').props.children).toBe('Вы были на встрече?');
    expect(screen.getByTestId('attend-yes-P').props.accessibilityLabel).toBe('Был(а) на встрече');
    expect(screen.getByTestId('attend-no-P').props.accessibilityLabel).toBe('Не был(а) на встрече');
    const more = screen.getByTestId('attend-menu-K');
    expect(more.props.accessibilityLabel).toBe(`Ответ о посещении, ${formatDateTime(K.startsAt)}`);
    await fireEvent.press(more);
    const sheet = within(screen.getByTestId('action-menu', hidden));
    for (const text of ['Был(а) на встрече', 'Не был(а) на встрече', 'Отмена']) expect(sheet.getByText(text, hidden)).toBeTruthy();
  });

  it('AC 10: «Присутствовали», «Не присутствовали», «Не отметились»', async () => {
    params.meetingId = 'P';
    open('T', { attendance: [mark('P', 'S1', true), mark('P', 'S3', false)] }, 'ru');
    await render(inApp(<AttendanceScreen />));
    await act(async () => {});
    expect(screen.getAllByRole('header').map((h) => h.props.children)).toEqual(
      expect.arrayContaining(['Присутствовали', 'Не присутствовали', 'Не отметились']),
    );
  });
});
