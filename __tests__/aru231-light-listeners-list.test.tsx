// ARU-231: the Listeners page in the light list style: MENTORS then STUDENTS (an unknown account last), no badge,
// switch or ✕, and one ⋯ for the owner and the teacher with Make / Stop homework checker and Remove from course.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';

import ListenersScreen from '@/app/courses/[id]/members';
import { confirmDestructive } from '@/lib/confirm';
import type { HomeworkChecker } from '@/lib/types';

import { courseA, fakeStore, member, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('@/lib/confirm', () => ({ confirmDestructive: jest.fn() }));

const destructive = confirmDestructive as jest.Mock;
const hidden = { includeHiddenElements: true };

// A is owned by M. Listeners: S1, S2 (students), N, M2 (mentors; M2 checks homework) and a deleted account "GONE".
const members = [member('A', 'S2'), member('A', 'S1'), member('A', 'N'), member('A', 'M2'), member('A', 'GONE')];
const checkers: HomeworkChecker[] = [{ courseId: 'A', userId: 'M2' }];

async function open(who: keyof typeof users, over: Record<string, unknown> = {}) {
  const store = fakeStore(who, {
    courseMembers: members,
    homeworkCheckers: checkers,
    countListenerHomework: jest.fn(async () => 0),
    ...over,
  } as never);
  setStore(store);
  await render(<ListenersScreen />);
  return store;
}
const rowIds = (group: 'mentors' | 'students') => {
  const header = screen.getByTestId(`listeners-group-${group}`);
  const block = header.parent!;
  return within(block)
    .queryAllByTestId(/^listener-[A-Z0-9]+$/)
    .map((r) => r.props.testID.slice(9));
};
const menuItems = () =>
  screen
    .getAllByRole('button', hidden)
    .map((b) => b.props.testID as string | undefined)
    .filter((id): id is string => !!id && /^action-/.test(id) && id !== 'action-menu-backdrop');

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('groups and rows (AC 1–8)', () => {
  it('mentors first, then students, each by name; the unknown account last; the count is the total', async () => {
    await open('M');
    expect(screen.getByText('LISTENERS (5)')).toBeTruthy();
    expect(screen.getByTestId('listeners-group-mentors')).toHaveTextContent('MENTORS');
    expect(screen.getByTestId('listeners-group-students')).toHaveTextContent('STUDENTS');
    expect(rowIds('mentors')).toEqual(['M2', 'N']); // Mentor Mo, Mentor Nina
    expect(rowIds('students')).toEqual(['S1', 'S2', 'GONE']);
    expect(within(screen.getByTestId('listener-GONE')).getByText('Unknown user')).toBeTruthy();
  });

  it('a group with nobody is hidden; only an unknown account still shows STUDENTS', async () => {
    await open('M', { courseMembers: [member('A', 'N'), member('A', 'GONE')] });
    expect(screen.getByTestId('listeners-group-students')).toBeTruthy();
    expect(rowIds('students')).toEqual(['GONE']);
  });

  it('only students: no MENTORS header', async () => {
    await open('M', { courseMembers: [member('A', 'S1')] });
    expect(screen.queryByTestId('listeners-group-mentors')).toBeNull();
  });

  it('no listeners: the usual text and no group header', async () => {
    await open('M', { courseMembers: [] });
    expect(screen.getByText('No listeners yet')).toBeTruthy();
    expect(screen.queryByTestId('listeners-group-students')).toBeNull();
  });

  it('rows: name and "Added …"; no badge, switch or ✕; the checker line for the owner', async () => {
    await open('M');
    expect(screen.queryByText('Mentor')).toBeNull();
    expect(screen.queryByText('Student')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByTestId(/^remove-listener-/)).toBeNull();
    expect(within(screen.getByTestId('listener-S1')).getByText(/^Added /)).toBeTruthy();
    expect(screen.getByTestId('checker-mark-M2')).toHaveTextContent('Checks homework');
    expect(screen.queryByTestId('checker-mark-N')).toBeNull();
    expect(screen.getByLabelText(/^Mentor Mo, mentor, Added .*, Checks homework$/) /* ARU-236 */).toBeTruthy();
  });

  it.each(['M', 'T'] as const)('%s: a ⋯ on every row, labelled with the name', async (who) => {
    await open(who);
    for (const id of ['S1', 'S2', 'N', 'M2', 'GONE']) expect(screen.getByTestId(`listener-menu-${id}`)).toBeTruthy();
    expect(screen.getByTestId('listener-menu-S1').props.accessibilityLabel).toBe('More actions for Student Sam');
  });

  it.each(['N', 'M2', 'S1'] as const)('%s (not the owner or the teacher): no ⋯', async (who) => {
    await open(who);
    expect(screen.queryByTestId(/^listener-menu-/)).toBeNull();
  });

  it('AC 7: a checker sees the mark', async () => {
    await open('M2');
    expect(screen.getByTestId('checker-mark-M2')).toBeTruthy();
  });

  it.each(['S1', 'N'] as const)('AC 7: %s (a listener, not a checker) doesn\'t see it', async (who) => {
    await open(who);
    expect(screen.queryByTestId('checker-mark-M2')).toBeNull();
  });
});

describe('the ⋯ sheet (AC 9–14)', () => {
  it('mentor, not a checker: header with the name; Make homework checker, Remove from course (danger)', async () => {
    await open('M');
    await fireEvent.press(screen.getByTestId('listener-menu-N'));
    expect(within(screen.getByTestId('action-menu-header')).getByText('Mentor Nina')).toBeTruthy();
    expect(menuItems()).toEqual(['action-make-checker', 'action-remove-listener']);
  });

  it('mentor checker: Stop checking homework; student: only Remove', async () => {
    await open('T');
    await fireEvent.press(screen.getByTestId('listener-menu-M2'));
    expect(menuItems()).toEqual(['action-stop-checker', 'action-remove-listener']);
    await fireEvent.press(screen.getByTestId('action-menu-backdrop'));
    await fireEvent.press(screen.getByTestId('listener-menu-S1'));
    expect(menuItems()).toEqual(['action-remove-listener']);
  });

  it('AC 10: Make / Stop checker save at once, without a confirmation', async () => {
    const store = await open('M');
    await fireEvent.press(screen.getByTestId('listener-menu-N'));
    await fireEvent.press(screen.getByTestId('action-make-checker'));
    await waitFor(() => expect(store.setHomeworkChecker).toHaveBeenCalledWith('A', 'N', true));
    await fireEvent.press(screen.getByTestId('listener-menu-M2'));
    await fireEvent.press(screen.getByTestId('action-stop-checker'));
    await waitFor(() => expect(store.setHomeworkChecker).toHaveBeenCalledWith('A', 'M2', false));
    expect(destructive).not.toHaveBeenCalled();
  });

  it('AC 10: a failure shows the error under the list', async () => {
    await open('M', { setHomeworkChecker: jest.fn(async () => Promise.reject(new Error('Network request failed'))) });
    await fireEvent.press(screen.getByTestId('listener-menu-N'));
    await fireEvent.press(screen.getByTestId('action-make-checker'));
    expect(await screen.findByText('Network request failed')).toBeTruthy();
    expect(screen.getByTestId('listener-menu-N')).toBeTruthy();
  });

  it('AC 11: Remove closes the sheet, asks as today, then removes', async () => {
    destructive.mockResolvedValue(true);
    const store = await open('M', { countListenerHomework: jest.fn(async () => 2) });
    await fireEvent.press(screen.getByTestId('listener-menu-S1'));
    await fireEvent.press(screen.getByTestId('action-remove-listener'));
    expect(screen.queryByTestId('action-menu')).toBeNull();
    await waitFor(() => expect(store.removeListener).toHaveBeenCalledWith('A', 'S1'));
    expect(destructive).toHaveBeenCalledWith('Remove listener', expect.stringContaining('Student Sam'), 'Remove');
  });

  it('AC 11: cancelling the confirmation keeps the listener', async () => {
    destructive.mockResolvedValue(false);
    const store = await open('M');
    await fireEvent.press(screen.getByTestId('listener-menu-S1'));
    await fireEvent.press(screen.getByTestId('action-remove-listener'));
    await waitFor(() => expect(destructive).toHaveBeenCalled());
    expect(store.removeListener).not.toHaveBeenCalled();
  });

  it('AC 12: the busy row shows a spinner; every other ⋯ is disabled until it finishes', async () => {
    let finish: (ok: boolean) => void = () => {};
    destructive.mockImplementation(() => new Promise((r) => (finish = r)));
    await open('M');
    await fireEvent.press(screen.getByTestId('listener-menu-S1'));
    await fireEvent.press(screen.getByTestId('action-remove-listener'));
    expect(await screen.findByTestId('listener-busy-S1')).toBeTruthy();
    expect(screen.getByTestId('listener-menu-N').props.accessibilityState).toEqual({ disabled: true });
    await act(async () => finish(false));
    expect(screen.queryByTestId('listener-busy-S1')).toBeNull();
    expect(screen.getByTestId('listener-menu-N').props.accessibilityState).toEqual({ disabled: false });
  });

  it('AC 13: Cancel changes nothing', async () => {
    const store = await open('M');
    await fireEvent.press(screen.getByTestId('listener-menu-N'));
    await fireEvent.press(within(screen.getByTestId('action-menu')).getByLabelText('Cancel'));
    expect(screen.queryByTestId('action-menu')).toBeNull();
    expect(store.setHomeworkChecker).not.toHaveBeenCalled();
    expect(store.removeListener).not.toHaveBeenCalled();
  });

  it('AC 14: a completed course keeps the ⋯ actions and hides Add listeners', async () => {
    await open('M', { courses: [{ ...courseA, completedAt: '2026-11-01T10:00:00.000Z' }] });
    expect(screen.getByTestId('listener-menu-S1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '+ Add listeners' })).toBeNull();
  });
});
