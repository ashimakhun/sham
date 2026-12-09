// ARU-265: the course owner or the teacher deletes a meeting added by mistake from a ⋯ menu on its tile (current
// meetings and Meeting history). Rules: supabase/tests/aru265_delete_meeting.test.sql.
// Course A owned by M; S1 and S2 student listeners; teacher T; N a mentor who doesn't own A.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Alert } from 'react-native';

import CourseDetailScreen from '@/app/courses/[id]';
import en from '@/i18n/en.json';
import ru from '@/i18n/ru.json';
import notes from '@/i18n/notes.json';
import { formatDateTime } from '@/lib/theme';
import type { HomeworkAssignment, Meeting } from '@/lib/types';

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
const F = meeting({ id: 'F', startsAt: at(5), location: 'https://zoom.us/j/1' }); // upcoming, with a link
const C = meeting({ id: 'C', startsAt: at(-20), status: 'completed' }); // homework check
const K = meeting({ id: 'K', startsAt: at(-40), status: 'completed', homeworkCheckedAt: at(-30), homeworkCheckedById: 'T' }); // history
const X = meeting({ id: 'X', startsAt: at(-10), status: 'canceled' }); // history, canceled
const all = [P, F, C, K, X];
const assignment = (id: string, meetingId: string): HomeworkAssignment => ({
  id,
  meetingId,
  courseId: 'A',
  title: 'HW',
  description: '',
  createdById: 'M',
  createdAt: at(-19),
});
const members = [member('A', 'S1'), member('A', 'S2')];

const answer = (choice: string) =>
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    buttons?.find((b) => b.text === choice)?.onPress?.();
  });

function open(who: 'T' | 'M' | 'N' | 'S1', over: Record<string, unknown> = {}) {
  const store = fakeStore(who, { courseMembers: members, meetings: all, attendance: [], ...over } as never);
  setStore(store);
  return store;
}

async function openMenu(id: string) {
  await fireEvent.press(screen.getByTestId(`meeting-menu-${id}`));
  return within(screen.getByTestId('action-menu'));
}

beforeEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  params.id = 'A';
});

describe('AC 1: who gets the ⋯', () => {
  it.each(['M', 'T'] as const)('%s: a ⋯ on every tile, current and history, any status', async (who) => {
    open(who);
    await render(<CourseDetailScreen />);
    for (const m of all) {
      const button = screen.getByTestId(`meeting-menu-${m.id}`);
      expect(button.props.accessibilityLabel).toBe(`More actions for the meeting on ${formatDateTime(m.startsAt)}`);
      expect(within(screen.getByTestId(`meeting-${m.id}`)).getByTestId(`meeting-menu-${m.id}`)).toBeTruthy();
    }
  });

  it.each(['N', 'S1'] as const)('%s: no ⋯ for deleting', async (who) => {
    open(who);
    await render(<CourseDetailScreen />);
    for (const m of all) expect(screen.queryByTestId(`meeting-menu-${m.id}`)).toBeNull();
  });

  it("a listener's ARU-235 history ⋯ is unchanged", async () => {
    open('S1');
    await render(<CourseDetailScreen />);
    expect(screen.getByTestId('attend-menu-K')).toBeTruthy();
  });

  it('the link pill stays on the date row next to the ⋯', async () => {
    open('M');
    await render(<CourseDetailScreen />);
    expect(screen.getByTestId('meeting-link-F')).toBeTruthy();
    expect(screen.getByTestId('meeting-menu-F')).toBeTruthy();
  });
});

describe('AC 2 / AC 3: the sheet and the confirmation', () => {
  it('the date as the header, Delete meeting, Cancel', async () => {
    open('M');
    await render(<CourseDetailScreen />);
    const menu = await openMenu('K');
    expect(menu.getByTestId('action-menu-header')).toHaveTextContent(formatDateTime(K.startsAt));
    expect(menu.getByTestId('action-delete-meeting')).toHaveTextContent('Delete meeting');
    expect(menu.getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });

  it('asks before deleting; Cancel changes nothing', async () => {
    const alert = answer('Cancel');
    const store = open('M');
    await render(<CourseDetailScreen />);
    const menu = await openMenu('X');
    await fireEvent.press(menu.getByTestId('action-delete-meeting'));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(alert.mock.calls[0][0]).toBe(`Delete the meeting on ${formatDateTime(X.startsAt)}?`);
    expect(alert.mock.calls[0][1]).toBe(
      "Its attendance answers, notes and homework assignment are deleted too. This can't be undone.",
    );
    const buttons = alert.mock.calls[0][2]!;
    expect(buttons.find((b) => b.text === 'Delete')?.style).toBe('destructive');
    expect(store.deleteMeeting).not.toHaveBeenCalled();
  });
});

describe('AC 4 / AC 6 / AC 7: deleting', () => {
  it.each(['M', 'T'] as const)('%s deletes after confirming', async (who) => {
    answer('Delete');
    const store = open(who);
    await render(<CourseDetailScreen />);
    const menu = await openMenu('P');
    await fireEvent.press(menu.getByTestId('action-delete-meeting'));
    await waitFor(() => expect(store.deleteMeeting).toHaveBeenCalledWith('P'));
    expect(store.deleteMeeting).toHaveBeenCalledTimes(1);
  });

  it('a spinner replaces the ⋯ and every other ⋯ is disabled while deleting', async () => {
    answer('Delete');
    let finish: () => void = () => {};
    const deleteMeeting = jest.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    open('M', { deleteMeeting });
    await render(<CourseDetailScreen />);
    const menu = await openMenu('F');
    await fireEvent.press(menu.getByTestId('action-delete-meeting'));
    await waitFor(() => expect(screen.getByTestId('meeting-deleting-F')).toBeTruthy());
    expect(screen.getByTestId('meeting-menu-P').props.accessibilityState).toEqual({ disabled: true });
    finish();
    await waitFor(() => expect(screen.queryByTestId('meeting-deleting-F')).toBeNull());
  });

  it('a failure is shown and the meeting stays', async () => {
    answer('Delete');
    const deleteMeeting = jest.fn(async () => {
      throw new Error('Network request failed');
    });
    open('M', { deleteMeeting });
    await render(<CourseDetailScreen />);
    const menu = await openMenu('F');
    await fireEvent.press(menu.getByTestId('action-delete-meeting'));
    await waitFor(() => expect(screen.getByText('Network request failed')).toBeTruthy());
    expect(screen.getByTestId('meeting-F')).toBeTruthy();
  });
});

describe('AC 5: sent homework blocks deletion', () => {
  it('no confirmation and the message when the loaded count shows sent homework', async () => {
    const alert = answer('Delete');
    const store = open('M', { assignments: [assignment('a1', 'C')], assignmentSentCounts: { a1: { sent: 1, listeners: 2 } } });
    await render(<CourseDetailScreen />);
    const menu = await openMenu('C');
    await fireEvent.press(menu.getByTestId('action-delete-meeting'));
    await waitFor(() =>
      expect(screen.getByText("Listeners have sent homework for this meeting, so it can't be deleted.")).toBeTruthy(),
    );
    expect(alert).not.toHaveBeenCalled();
    expect(store.deleteMeeting).not.toHaveBeenCalled();
  });

  it('an assignment with nothing sent can be deleted', async () => {
    answer('Delete');
    const store = open('M', { assignments: [assignment('a1', 'C')], assignmentSentCounts: { a1: { sent: 0, listeners: 2 } } });
    await render(<CourseDetailScreen />);
    const menu = await openMenu('C');
    await fireEvent.press(menu.getByTestId('action-delete-meeting'));
    await waitFor(() => expect(store.deleteMeeting).toHaveBeenCalledWith('C'));
  });
});

describe('AC 13: texts', () => {
  const keys = [
    'meetings.moreActionsLabel',
    'meetings.deleteMeeting',
    'meetings.confirmDeleteTitle',
    'meetings.confirmDeleteMessage',
    'meetings.deleteButton',
    'db.meeting_delete_role',
    'db.meeting_delete_has_homework',
  ];
  it.each(keys)('%s is in en, ru and notes', (key) => {
    for (const catalog of [en, ru, notes] as Record<string, string>[]) expect(catalog[key]).toBeTruthy();
  });
  it('Russian wording', () => {
    const r = ru as Record<string, string>;
    expect(r['meetings.deleteMeeting']).toBe('Удалить встречу');
    expect(r['meetings.deleteButton']).toBe('Удалить');
    expect(r['db.meeting_delete_role']).toContain('преподаватель курса или учитель');
  });
});
