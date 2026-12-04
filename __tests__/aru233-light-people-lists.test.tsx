// ARU-233: the light list (ARU-230) on Add listeners, Change owner, Meeting attendance and Blocked people: one block
// per section, no role badges; checkbox rows, a grey › on owner candidates, a muted "Mentor" line on attendance and a
// text "Unblock" action.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import BlockedPeopleScreen from '@/app/blocked';
import AddListenersScreen from '@/app/courses/[id]/listeners';
import MeetingAttendanceScreen from '@/app/courses/[id]/meetings/[meetingId]/attendance';
import ChangeOwnerScreen from '@/app/courses/[id]/owner';
import { colors, roleColor } from '@/lib/theme';
import type { Meeting } from '@/lib/types';

import { fakeStore, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const hidden = { includeHiddenElements: true };
const flat = (el: { props: { style?: unknown } }) =>
  StyleSheet.flatten(
    (typeof el.props.style === 'function' ? (el.props.style as (s: object) => unknown)({ pressed: false }) : el.props.style) as never,
  ) ?? {};
const ids = (prefix: string) =>
  screen.queryAllByTestId(new RegExp(`^${prefix}-`)).map((e) => (e.props.testID as string).slice(prefix.length + 1));

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('Add listeners (AC 1–5)', () => {
  it('MENTORS then STUDENTS, each by name; no role badges; one block each', async () => {
    setStore(fakeStore('M', { courseMembers: [member('A', 'S2')] }));
    await render(<AddListenersScreen />);
    expect(screen.getByTestId('add-listeners-group-mentors')).toHaveTextContent('MENTORS');
    expect(screen.getByTestId('add-listeners-group-students')).toHaveTextContent('STUDENTS');
    // M owns A (not a candidate); the teacher and S2 (a listener) aren't either.
    expect(ids('candidate')).toEqual(['M2', 'N', 'S3', 'S1']);
    expect(screen.queryByText('Mentor')).toBeNull();
    expect(screen.queryByText('Student')).toBeNull();
    expect(flat(screen.getByTestId('candidate-M2'))).toMatchObject({ borderTopLeftRadius: 12, backgroundColor: colors.card });
    expect(flat(screen.getByTestId('candidate-N')).borderTopWidth).toBe(0);
  });

  it('a tap anywhere toggles the checkbox; a selected row has the light theme background', async () => {
    const store = fakeStore('M', { courseMembers: [] });
    setStore(store);
    await render(<AddListenersScreen />);
    const row = () => screen.getByTestId('candidate-S1');
    expect(row().props.accessibilityRole).toBe('checkbox');
    expect(row().props.accessibilityState).toEqual({ checked: false });
    await fireEvent.press(row());
    expect(row().props.accessibilityState).toEqual({ checked: true });
    expect(flat(row()).backgroundColor).toBe(colors.primarySoft);
    await fireEvent.press(screen.getByRole('button', { name: 'Add listener' }));
    await waitFor(() => expect(store.addListeners).toHaveBeenCalledWith('A', ['S1']));
  });

  it('no mentor candidates: the MENTORS section is hidden', async () => {
    setStore(fakeStore('M', { courseMembers: [member('A', 'N'), member('A', 'M2')] }));
    await render(<AddListenersScreen />);
    expect(screen.queryByTestId('add-listeners-group-mentors')).toBeNull();
    expect(screen.getByTestId('add-listeners-group-students')).toBeTruthy();
  });
});

describe('Change owner (AC 6–8)', () => {
  it('TEACHER then MENTORS; a pickable row has a hidden grey › and picks the owner', async () => {
    const store = fakeStore('T', { courseMembers: [member('A', 'N')] });
    setStore(store);
    await render(<ChangeOwnerScreen />);
    expect(screen.getByTestId('owner-group-teacher')).toHaveTextContent('TEACHER');
    expect(screen.getByTestId('owner-group-mentors')).toHaveTextContent('MENTORS');
    expect(ids('owner-candidate')).toEqual(['T', 'M2', 'N']);
    const chevron = within(screen.getByTestId('owner-candidate-M2')).getByTestId('icon-chevron-forward', hidden);
    expect(chevron.props.color).toBe(colors.muted);
    expect(chevron.props.accessibilityElementsHidden).toBe(true);
    await fireEvent.press(screen.getByTestId('owner-candidate-M2'));
    await waitFor(() => expect(store.changeCourseOwner).toHaveBeenCalledWith('A', 'M2'));
  });

  it('a listener mentor: dimmed, the note, no ›, not tappable', async () => {
    const store = fakeStore('T', { courseMembers: [member('A', 'N')] });
    setStore(store);
    await render(<ChangeOwnerScreen />);
    const row = screen.getByTestId('owner-candidate-N');
    expect(row.props.accessibilityState).toEqual({ disabled: true });
    expect(flat(row).opacity).toBe(0.5);
    expect(within(row).getByText('Listener of this course — remove them first')).toBeTruthy();
    expect(within(row).queryByTestId('icon-chevron-forward', hidden)).toBeNull();
    await fireEvent.press(row);
    expect(store.changeCourseOwner).not.toHaveBeenCalled();
  });

  it('the teacher owns the course: no TEACHER section', async () => {
    setStore(fakeStore('T', { courses: [{ id: 'A', title: 'Algebra', description: '', createdById: 'T', createdAt: '2026-10-01T10:00:00.000Z' }] }));
    await render(<ChangeOwnerScreen />);
    expect(screen.queryByTestId('owner-group-teacher')).toBeNull();
  });
});

describe('Meeting attendance (AC 9–10)', () => {
  const meeting: Meeting = {
    id: 'MT',
    courseId: 'A',
    startsAt: new Date(Date.now() - 3600_000).toISOString(),
    topic: '',
    status: 'scheduled',
    createdById: 'M',
    createdAt: new Date(Date.now() - 7200_000).toISOString(),
  };

  it('two blocks under their headings; a mentor gets a muted "Mentor" line; no badges', async () => {
    params.meetingId = 'MT';
    setStore(
      fakeStore('M', {
        courseMembers: [member('A', 'S1'), member('A', 'N'), member('A', 'S2')],
        meetings: [meeting],
        attendance: [{ meetingId: 'MT', userId: 'S1', markedAt: meeting.startsAt }],
      } as never),
    );
    await render(<MeetingAttendanceScreen />);
    expect(screen.getByRole('header', { name: 'Attended' })).toBeTruthy();
    expect(ids('attendance')).toEqual(['S1', 'N', 'S2']);
    // ARU-236 AC 6: no muted "Mentor" line any more; the name is coloured by role instead.
    expect(within(screen.getByTestId('attendance-N')).queryByText('Mentor')).toBeNull();
    expect(flat(within(screen.getByTestId('attendance-N')).getByText('Mentor Nina')).color).toBe(roleColor.mentor);
    expect(within(screen.getByTestId('attendance-S2')).queryByText('Student')).toBeNull();
    expect(flat(screen.getByTestId('attendance-S1'))).toMatchObject({ borderTopLeftRadius: 12, borderBottomLeftRadius: 12 });
  });
});

describe('Blocked people (AC 11–12)', () => {
  it('a text "Unblock" on the right, labelled with the name, 44 pt; all disabled while one runs', async () => {
    let finish: () => void = () => {};
    const unblockUser = jest.fn(() => new Promise<void>((r) => (finish = r)));
    setStore(fakeStore('S1', { blockedUserIds: ['N', 'M2'], unblockUser } as never));
    await render(<BlockedPeopleScreen />);
    const button = screen.getByTestId('unblock-N');
    expect(button.props.accessibilityLabel).toBe('Unblock Mentor Nina');
    expect(flat(button)).toMatchObject({ minHeight: 44, minWidth: 44 });
    expect(flat(within(button).getByText('Unblock')).color).toBe(colors.primary);
    await fireEvent.press(button);
    expect(unblockUser).toHaveBeenCalledWith('N');
    expect(screen.getByTestId('unblock-M2').props.accessibilityState).toEqual({ disabled: true });
    await act(async () => finish());
    expect(screen.getByTestId('unblock-M2').props.accessibilityState).toEqual({ disabled: false });
  });
});
