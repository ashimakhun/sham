// ARU-7: teachers and mentors add and remove course listeners (UI side).
// The access rules themselves are tested against the database in supabase/tests/aru7_course_members.test.sql.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';

import ProfileScreen from '@/app/(tabs)/profile';
import HomeworkDetailScreen from '@/app/homework/[id]';
import AddListenersScreen from '@/app/courses/[id]/listeners';
import { ListenersList } from '@/components/ListenersList';
import { ListenersSection } from '@/components/ListenersSection';
import { confirmDestructive } from '@/lib/confirm';
import { formatDate } from '@/lib/theme';
import { router } from 'expo-router';

import { courseA, courseB, fakeStore, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('@/lib/confirm', () => ({ confirmDestructive: jest.fn() }));

const confirm = confirmDestructive as jest.Mock;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const names = (els: { props: Record<string, unknown> }[]) => els.map((e) => e.props.children);
// ARU-231: Remove from course is in the row's ⋯ sheet.
const removeVia = async (userId: string) => {
  await fireEvent.press(screen.getByTestId(`listener-menu-${userId}`));
  await fireEvent.press(screen.getByTestId('action-remove-listener'));
};

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('Add listeners screen', () => {
  // A is owned by M; S1 is already a listener.
  const members = [member('A', 'S1')];

  it.each(['T', 'M', 'N', 'M2'] as const)(
    'AC1: %s sees students and mentors not yet in the course, never the owner or the teacher',
    async (who) => {
      setStore(fakeStore(who, { courseMembers: members }));
      await render(<AddListenersScreen />);
      const options = screen.getAllByRole('checkbox');
      const shown = options.map((o) => within(o).getAllByText(/./)[1].props.children);
      // ARU-233: mentors first, then students, each sorted by name.
      expect(shown).toEqual(['Mentor Mo', 'Mentor Nina', 'Abby Student', 'Student Sue']);
      expect(screen.queryByText('Mentor Max')).toBeNull(); // owner
      expect(screen.queryByText('Teacher Tess')).toBeNull(); // teacher
      expect(screen.queryByText('Student Sam')).toBeNull(); // AC4: already a listener
    },
  );

  it('AC1: several listeners are added in one go', async () => {
    const store = fakeStore('N', { courseMembers: members });
    setStore(store);
    await render(<AddListenersScreen />);
    expect(button('Add listener')).toBeDisabled();
    await fireEvent.press(screen.getByText('Student Sue'));
    await fireEvent.press(screen.getByText('Mentor Mo'));
    expect(screen.getByRole('checkbox', { name: /Student Sue/ })).toBeChecked();
    await fireEvent.press(button('Add 2 listeners'));
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(store.addListeners).toHaveBeenCalledTimes(1);
    expect(store.addListeners).toHaveBeenCalledWith('A', ['S2', 'M2']);
  });

  it('AC1: tapping a selected person again unselects them', async () => {
    setStore(fakeStore('M', { courseMembers: members }));
    await render(<AddListenersScreen />);
    await fireEvent.press(screen.getByText('Student Sue'));
    await fireEvent.press(screen.getByText('Student Sue'));
    expect(screen.getByRole('checkbox', { name: /Student Sue/ })).not.toBeChecked();
    expect(button('Add listener')).toBeDisabled();
  });

  it('edge: on error the error is shown and the selection is kept', async () => {
    const addListeners = jest.fn().mockRejectedValue(new Error('Network request failed'));
    setStore(fakeStore('M', { courseMembers: members, addListeners }));
    await render(<AddListenersScreen />);
    await fireEvent.press(screen.getByText('Student Sue'));
    await fireEvent.press(button('Add listener'));
    expect(await screen.findByText('Network request failed')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /Student Sue/ })).toBeChecked();
    expect(router.back).not.toHaveBeenCalled();
  });

  it('edge: nobody left to add', async () => {
    setStore(
      fakeStore('M', { courseMembers: ['S1', 'S2', 'S3', 'N', 'M2'].map((u) => member('A', u)) }),
    );
    await render(<AddListenersScreen />);
    expect(screen.getByText('Everyone is already in this course')).toBeTruthy();
  });

  it('AC7: a student opening the route sees "Not allowed"', async () => {
    setStore(fakeStore('S1', { courseMembers: members }));
    await render(<AddListenersScreen />);
    expect(screen.getByText('Not allowed')).toBeTruthy();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });
});

// ARU-97: the list, remove and Add moved to the Listeners page (ListenersList); ARU-231 put Remove in the row's ⋯.
describe('Listeners list', () => {
  const members = [member('A', 'S1', '2026-10-05T10:00:00.000Z'), member('A', 'N', '2026-10-06T10:00:00.000Z'), member('B', 'S2')];

  it('AC2: shows name, role and date added, sorted by name, for this course only', async () => {
    setStore(fakeStore('M', { courseMembers: members }));
    await render(<ListenersList course={courseA} />);
    expect(screen.getByText('LISTENERS (2)')).toBeTruthy();
    expect(names(screen.getAllByText(/^(Mentor Nina|Student Sam|Student Sue)$/))).toEqual(['Mentor Nina', 'Student Sam']);
    // ARU-231: the role shows as the MENTORS / STUDENTS group, not a badge.
    expect(screen.getByTestId('listeners-group-mentors')).toHaveTextContent('MENTORS');
    expect(screen.getByTestId('listeners-group-students')).toHaveTextContent('STUDENTS');
    expect(screen.queryByText('Mentor')).toBeNull();
    expect(screen.getByText(`Added ${formatDate('2026-10-05T10:00:00.000Z')}`)).toBeTruthy();
    expect(screen.getByText(`Added ${formatDate('2026-10-06T10:00:00.000Z')}`)).toBeTruthy();
  });

  it('edge: an empty course says "No listeners yet" and offers "+ Add listeners"', async () => {
    setStore(fakeStore('T'));
    await render(<ListenersList course={courseB} />);
    expect(screen.getByText('No listeners yet')).toBeTruthy();
    await fireEvent.press(button('+ Add listeners'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/courses/[id]/listeners', params: { id: 'B' } });
  });

  it('AC6: Remove asks with the homework count, then removes (owner M; ARU-223 AC 4)', async () => {
    const store = fakeStore('M', { courseMembers: members, countListenerHomework: jest.fn(async () => 2) });
    setStore(store);
    confirm.mockResolvedValue(true);
    await render(<ListenersList course={courseA} />);
    await removeVia('S1');
    await waitFor(() => expect(store.removeListener).toHaveBeenCalledWith('A', 'S1'));
    expect(store.countListenerHomework).toHaveBeenCalledWith('A', 'S1');
    expect(confirm).toHaveBeenCalledWith(
      'Remove listener',
      'Remove Student Sam from Algebra? Their 2 homework for this course will be deleted.',
      'Remove',
    );
  });

  it('AC6: with no homework the second sentence is left out', async () => {
    const store = fakeStore('T', { courseMembers: members, countListenerHomework: jest.fn(async () => 0) });
    setStore(store);
    confirm.mockResolvedValue(true);
    await render(<ListenersList course={courseA} />);
    await removeVia('N');
    await waitFor(() => expect(store.removeListener).toHaveBeenCalledWith('A', 'N'));
    expect(confirm).toHaveBeenCalledWith('Remove listener', 'Remove Mentor Nina from Algebra?', 'Remove');
  });

  it('AC6: cancelling the confirmation removes nobody', async () => {
    const store = fakeStore('M', { courseMembers: members, countListenerHomework: jest.fn(async () => 1) });
    setStore(store);
    confirm.mockResolvedValue(false);
    await render(<ListenersList course={courseA} />);
    await removeVia('S1');
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(store.removeListener).not.toHaveBeenCalled();
  });

  it('edge: a failed removal shows the error instead of crashing', async () => {
    const removeListener = jest.fn().mockRejectedValue(new Error('Only a teacher or mentor can do this.'));
    setStore(fakeStore('M', { courseMembers: members, removeListener }));
    confirm.mockResolvedValue(true);
    await render(<ListenersList course={courseA} />);
    await removeVia('S1');
    expect(await screen.findByText('Only a teacher or mentor can do this.')).toBeTruthy();
    expect(screen.getByText('Student Sam')).toBeTruthy();
  });

  it('AC7 / ARU-223 AC 4: a mentor who is only a listener (N in A) can still add, but not remove', async () => {
    setStore(fakeStore('N', { courseMembers: members }));
    await render(<ListenersList course={courseA} />);
    expect(screen.queryByTestId(/^listener-menu-/)).toBeNull();
    expect(button('+ Add listeners')).toBeTruthy();
  });

  it('ARU-223 AC 4: a mentor who neither owns nor listens (M2) can add, but not remove', async () => {
    setStore(fakeStore('M2', { courseMembers: members }));
    await render(<ListenersList course={courseA} />);
    expect(screen.queryByTestId(/^listener-menu-/)).toBeNull();
    expect(button('+ Add listeners')).toBeTruthy();
  });

  it('AC7/AC8: a student listener sees the listeners but no "Add listeners" or "Remove"', async () => {
    setStore(fakeStore('S1', { courseMembers: members }));
    await render(<ListenersList course={courseA} />);
    expect(screen.getByText('LISTENERS (2)')).toBeTruthy();
    expect(screen.queryByTestId(/^listener-menu-/)).toBeNull();
    expect(screen.queryByRole('button', { name: '+ Add listeners' })).toBeNull();
  });

  it('AC8: a student who is not a listener does not see the section', async () => {
    setStore(fakeStore('S2', { courseMembers: [member('B', 'S2')] }));
    await render(<ListenersSection course={courseA} />);
    expect(screen.queryByText(/LISTENERS/)).toBeNull();
  });
});

// ARU-98: Profile no longer lists courses (the AC9 cards); courses are reached from the Courses tab.
describe('Profile tab (ARU-98)', () => {
  it.each([
    ['S1', [member('A', 'S1'), member('B', 'S1')]],
    ['S2', []],
    ['N', [member('A', 'N'), member('B', 'S1')]],
    ['T', []],
  ] as const)('%s sees no "MY COURSES" or "COURSES I OWN" card', async (who, courseMembers) => {
    setStore(fakeStore(who, { courseMembers: [...courseMembers] }));
    await render(<ProfileScreen />);
    expect(screen.queryByText('MY COURSES')).toBeNull();
    expect(screen.queryByText('COURSES I OWN')).toBeNull();
    expect(screen.queryByText(/No mentor yet|You do not own any courses yet|No listeners yet|^Mentor: /)).toBeNull();
    expect(screen.queryByText(/^(Algebra|Biology)$/)).toBeNull();
  });
});

it('edge: homework removed while open shows "Homework not found"', async () => {
  params.id = 'gone';
  setStore(fakeStore('S1'));
  await render(<HomeworkDetailScreen />);
  expect(screen.getByText('Homework not found')).toBeTruthy();
});
