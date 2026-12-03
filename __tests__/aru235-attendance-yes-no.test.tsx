// ARU-235: listeners answer "attended" / "didn't attend" with ✓ / ✕ (current meetings) or a ⋯ sheet (history); the
// tile's border shows the answer; the attendance screen has a third group. Rules: supabase/tests/aru235_attendance_yes_no.
// Course A owned by M; S1 and S2 student listeners; teacher T.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import CourseDetailScreen from '@/app/courses/[id]';
import AttendanceScreen from '@/app/courses/[id]/meetings/[meetingId]/attendance';
import { meetingAttendance, myAttendance } from '@/lib/attendance';
import { colors, formatDateTime } from '@/lib/theme';
import type { Meeting, MeetingAttendance } from '@/lib/types';

import { fakeStore, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const HOUR = 60 * 60 * 1000;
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
const F = meeting({ id: 'F', startsAt: at(5) }); // upcoming
const C = meeting({ id: 'C', startsAt: at(-20), status: 'completed' }); // homework check
const K = meeting({ id: 'K', startsAt: at(-40), status: 'completed', homeworkCheckedAt: at(-30), homeworkCheckedById: 'T' }); // history
const X = meeting({ id: 'X', startsAt: at(-10), status: 'canceled' }); // history, canceled
const mark = (meetingId: string, userId: string, attended?: boolean): MeetingAttendance => ({
  meetingId,
  userId,
  markedAt: at(-1),
  ...(attended === undefined ? {} : { attended }),
});
const members = [member('A', 'S1'), member('A', 'S2'), member('A', 'S3')];
const flat = (s: unknown) => StyleSheet.flatten((typeof s === 'function' ? s({ pressed: false }) : s) as never) ?? {};
const tileStyle = (id: string) => flat(screen.getByTestId(`meeting-${id}`).props.style);
const hidden = { includeHiddenElements: true };

function open(who: 'T' | 'M' | 'S1', over: Record<string, unknown> = {}) {
  const store = fakeStore(who, {
    courseMembers: members,
    meetings: [P, F, C, K, X],
    attendance: [],
    ...over,
  } as never);
  setStore(store);
  return store;
}

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('helpers', () => {
  it('three groups; a mark without the column is "attended"', () => {
    const marks = [mark('P', 'S1'), mark('P', 'S2', false)];
    expect(meetingAttendance('P', 'A', members, marks)).toEqual({ attended: ['S1'], notAttended: ['S2'], notMarked: ['S3'], total: 3 });
    expect(myAttendance('P', 'S1', marks)).toBe(true);
    expect(myAttendance('P', 'S2', marks)).toBe(false);
    expect(myAttendance('P', 'S3', marks)).toBeNull();
  });
});

describe('current meetings (AC 1–6)', () => {
  it('AC 1 / AC 2: the question and ✓ / ✕ on started meetings only; no old pill, chip or Undo', async () => {
    open('S1');
    await render(<CourseDetailScreen />);
    for (const id of ['P', 'C']) {
      expect(within(screen.getByTestId(`actions-${id}`)).getByText('Did you attend?')).toBeTruthy();
      const right = within(screen.getByTestId(`actions-right-${id}`));
      expect(right.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual(['I attended', "I didn't attend"]);
    }
    const yes = screen.getByTestId('attend-yes-P');
    expect(flat(yes.props.style)).toMatchObject({ width: 30, height: 30 });
    expect(yes.props.hitSlop).toBe(7);
    expect(screen.queryByTestId('attend-yes-F')).toBeNull();
    expect(screen.queryByTestId('attend-question-F')).toBeNull();
    expect(screen.queryByText('I attended', { exact: true })).toBeNull();
    expect(screen.queryByText(/You attended/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo attendance' })).toBeNull();
  });

  it('AC 3: ✓ saves "attended"; ✕ saves "didn\'t attend"', async () => {
    const store = open('S1');
    await render(<CourseDetailScreen />);
    await fireEvent.press(screen.getByTestId('attend-yes-P'));
    await waitFor(() => expect(store.setAttendance).toHaveBeenCalledWith('P', true));
    await fireEvent.press(screen.getByTestId('attend-no-C'));
    await waitFor(() => expect(store.setAttendance).toHaveBeenCalledWith('C', false));
  });

  it('AC 3: the chosen icon fills, the other fades; the border is green / red; the left bar stays', async () => {
    open('S1', { attendance: [mark('P', 'S1', true), mark('C', 'S1', false)] });
    await render(<CourseDetailScreen />);
    expect(flat(screen.getByTestId('attend-yes-P').props.style)).toMatchObject({ backgroundColor: colors.success, opacity: 1 });
    expect(flat(screen.getByTestId('attend-no-P').props.style).opacity).toBe(0.4);
    expect(screen.getByTestId('attend-yes-P').props.accessibilityState).toMatchObject({ selected: true });
    expect(tileStyle('P')).toMatchObject({ borderTopColor: colors.success, borderBottomColor: colors.success, borderTopWidth: 1.5, borderLeftWidth: 4 });
    expect(tileStyle('C')).toMatchObject({ borderRightColor: colors.dangerBorder });
    expect(flat(screen.getByTestId('attend-no-C').props.style).backgroundColor).toBe(colors.dangerBorder);
  });

  it('AC 4: tapping the chosen icon sends nothing', async () => {
    const store = open('S1', { attendance: [mark('P', 'S1', true)] });
    await render(<CourseDetailScreen />);
    await fireEvent.press(screen.getByTestId('attend-yes-P'));
    expect(store.setAttendance).not.toHaveBeenCalled();
  });

  it('AC 5 / AC 6: shown at once and both disabled while saving; a failure goes back and shows the error', async () => {
    let fail: (e: Error) => void = () => {};
    open('S1', {
      setAttendance: jest.fn(() => new Promise<void>((_, reject) => (fail = reject))),
    });
    await render(<CourseDetailScreen />);
    await fireEvent.press(screen.getByTestId('attend-no-P'));
    expect(flat(screen.getByTestId('attend-no-P').props.style).backgroundColor).toBe(colors.dangerBorder);
    expect(tileStyle('P').borderTopColor).toBe(colors.dangerBorder);
    expect(screen.getByTestId('attend-yes-P').props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByTestId('attend-no-C').props.accessibilityState).toMatchObject({ disabled: true });
    await act(async () => fail(new Error('Attendance can\'t be changed for a canceled meeting.')));
    expect(await screen.findByText("Attendance can't be changed for a canceled meeting.")).toBeTruthy();
    expect(flat(screen.getByTestId('attend-no-P').props.style).backgroundColor).toBe(colors.dangerSoft);
    expect(tileStyle('P').borderTopColor).not.toBe(colors.dangerBorder);
    expect(screen.getByTestId('attend-yes-P').props.accessibilityState).toMatchObject({ disabled: false });
  });

  it('the owner and the teacher get no question (they see the count)', async () => {
    open('M');
    await render(<CourseDetailScreen />);
    expect(screen.queryByTestId('attend-question-P')).toBeNull();
    expect(screen.queryByTestId('attend-menu-K')).toBeNull();
  });
});

describe('history (AC 7–9)', () => {
  it('AC 7: a ⋯ on the date row with its label; no icons; the border shows the answer', async () => {
    open('S1', { attendance: [mark('K', 'S1', false)] });
    await render(<CourseDetailScreen />);
    const more = screen.getByTestId('attend-menu-K');
    expect(more.props.accessibilityLabel).toBe(`Attendance answer, ${formatDateTime(K.startsAt)}`);
    expect(screen.queryByTestId('attend-yes-K')).toBeNull();
    expect(screen.queryByTestId('attend-question-K')).toBeNull();
    expect(tileStyle('K').borderTopColor).toBe(colors.dangerBorder);
  });

  it('AC 8: the sheet has the date, the two answers (the current ticked, "didn\'t" in red) and saves', async () => {
    const store = open('S1', { attendance: [mark('K', 'S1', false)] });
    await render(<CourseDetailScreen />);
    await fireEvent.press(screen.getByTestId('attend-menu-K'));
    expect(within(screen.getByTestId('action-menu-header')).getByText(formatDateTime(K.startsAt))).toBeTruthy();
    expect(within(screen.getByTestId('action-attend-no', hidden)).getByTestId('icon-checkmark', hidden)).toBeTruthy();
    expect(within(screen.getByTestId('action-attend-yes', hidden)).queryByTestId('icon-checkmark', hidden)).toBeNull();
    expect(screen.getByTestId('action-attend-no', hidden).props.accessibilityState).toEqual({ selected: true });
    expect(flat(within(screen.getByTestId('action-attend-no', hidden)).getByText("I didn't attend", hidden).props.style).color).toBe(colors.danger);
    await fireEvent.press(screen.getByTestId('action-attend-yes', hidden));
    expect(screen.queryByTestId('action-menu')).toBeNull();
    await waitFor(() => expect(store.setAttendance).toHaveBeenCalledWith('K', true));
  });

  it('AC 8: not answered: nothing ticked', async () => {
    open('S1');
    await render(<CourseDetailScreen />);
    await fireEvent.press(screen.getByTestId('attend-menu-K'));
    expect(within(screen.getByTestId('action-menu', hidden)).queryByTestId('icon-checkmark', hidden)).toBeNull();
  });

  it('AC 9: a canceled meeting: no ⋯ and no coloured border, even with a stored answer', async () => {
    open('S1', { attendance: [mark('X', 'S1', true)] });
    await render(<CourseDetailScreen />);
    expect(screen.queryByTestId('attend-menu-X')).toBeNull();
    expect(tileStyle('X').borderColor).toBe(colors.border);
    expect(tileStyle('X').borderTopColor).toBeUndefined();
  });
});

describe('attendance screen (AC 10, AC 11)', () => {
  it('three groups in order; the count is attended of all', async () => {
    params.id = 'A';
    params.meetingId = 'P';
    open('T', { attendance: [mark('P', 'S1', true), mark('P', 'S2', false)] });
    await render(<AttendanceScreen />);
    const headers = screen.getAllByRole('header').map((h) => h.props.children);
    expect(headers).toEqual(expect.arrayContaining(['Attended', "Didn't attend", 'Not marked']));
    expect(headers.indexOf('Attended')).toBeLessThan(headers.indexOf("Didn't attend"));
    expect(headers.indexOf("Didn't attend")).toBeLessThan(headers.indexOf('Not marked'));
    delete params.meetingId;
  });

  it('AC 11: the tile count still shows attended of all listeners', async () => {
    open('T', { attendance: [mark('P', 'S1', true), mark('P', 'S2', false)] });
    await render(<CourseDetailScreen />);
    expect(within(screen.getByTestId('actions-P')).getByText('1 of 3')).toBeTruthy();
  });
});
