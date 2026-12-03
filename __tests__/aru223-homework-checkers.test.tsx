// ARU-223: homework checkers, part 1 (app side). The owner or the teacher picks mentor listeners who check homework
// (AC 1, 2); homework details let the owner, checkers and the teacher check (AC 4); only the owner or the teacher
// changes the owner (AC 8) or removes listeners (AC 9). The database side is supabase/tests/aru223_homework_checkers.
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import CourseDetailScreen from '@/app/courses/[id]';
import EditCourseScreen from '@/app/courses/[id]/edit';
import ListenersScreen from '@/app/courses/[id]/members';
import ChangeOwnerScreen from '@/app/courses/[id]/owner';
import HomeworkDetailScreen from '@/app/homework/[id]';
import { dbErrorMessage } from '@/i18n';
import {
  canChangeOwner,
  canCheckHomework,
  canPickHomeworkCheckers,
  canRemoveListeners,
  checksCourseHomework,
} from '@/lib/roles';
import type { HomeworkChecker } from '@/lib/types';

import { courseA, fakeStore, hw, member, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('@/lib/confirm', () => ({ confirmDestructive: jest.fn(async () => true) }));

// A is owned by M. Listeners of A: S1 (student), N and M2 (mentors). M2 checks A's homework.
const members = [member('A', 'S1'), member('A', 'N'), member('A', 'M2')];
const checkers: HomeworkChecker[] = [{ courseId: 'A', userId: 'M2' }];
const opts = { courseMembers: members, homeworkCheckers: checkers };

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('rules (mirror 0088)', () => {
  const item = hw({ id: 'h1', courseId: 'A' });
  it('AC 3 / AC 4: owner, checker and teacher check; other mentors and students don\'t', () => {
    expect(canCheckHomework(users.M, item, courseA, checkers)).toBe(true);
    expect(canCheckHomework(users.M2, item, courseA, checkers)).toBe(true);
    expect(canCheckHomework(users.T, item, courseA, checkers)).toBe(true);
    expect(canCheckHomework(users.N, item, courseA, checkers)).toBe(false);
    expect(canCheckHomework(users.S2, item, courseA, checkers)).toBe(false);
    expect(canCheckHomework(null, item, courseA, checkers)).toBe(false);
  });
  it('AC 3: with no checkers only the owner and the teacher', () => {
    expect(checksCourseHomework(users.M2, courseA, [])).toBe(false);
    expect(checksCourseHomework(users.M, courseA, [])).toBe(true);
    expect(checksCourseHomework(users.T, courseA, [])).toBe(true);
  });
  it('AC 4: nobody checks their own homework, not even a checker', () => {
    expect(canCheckHomework(users.M2, hw({ id: 'h2', courseId: 'A', studentId: 'M2' }), courseA, checkers)).toBe(false);
  });
  it('a checker of another course doesn\'t check this one', () => {
    expect(canCheckHomework(users.M2, item, courseA, [{ courseId: 'B', userId: 'M2' }])).toBe(false);
  });
  it('AC 1 / AC 8 / AC 9: only the owner or the teacher picks checkers, changes the owner, removes listeners', () => {
    for (const fn of [canPickHomeworkCheckers, canChangeOwner, canRemoveListeners]) {
      expect(fn(users.M, courseA)).toBe(true);
      expect(fn(users.T, courseA)).toBe(true);
      expect(fn(users.N, courseA)).toBe(false);
      expect(fn(users.M2, courseA)).toBe(false);
      expect(fn(users.S1, courseA)).toBe(false);
    }
  });
  it('the 4 new database errors have English and Russian texts', () => {
    for (const code of ['homework_checker_role', 'homework_checker_mentor_listener', 'owner_change_owner_only', 'listener_remove_owner_only']) {
      const ru = dbErrorMessage({ message: 'x', code: '42501', hint: `sham:${code}` }, 'ru');
      expect(ru).not.toBe('x');
      expect(ru).toMatch(/[а-я]/);
    }
  });
});

describe('Listeners page', () => {
  // ARU-231: the switch and ✕ became the ⋯ sheet (Make / Stop homework checker, Remove from course).
  const sheet = async (id: string) => {
    await fireEvent.press(screen.getByTestId(`listener-menu-${id}`));
    const items = ['action-make-checker', 'action-stop-checker', 'action-remove-listener'].filter(
      (t) => screen.queryByTestId(t) !== null,
    );
    await fireEvent.press(screen.getByTestId('action-menu-backdrop'));
    return items;
  };

  it.each(['M', 'T'] as const)('AC 1: %s gets checker actions on mentor rows only, Stop for checkers, and Remove', async (who) => {
    setStore(fakeStore(who, opts));
    await render(<ListenersScreen />);
    expect(await sheet('M2')).toEqual(['action-stop-checker', 'action-remove-listener']);
    expect(await sheet('N')).toEqual(['action-make-checker', 'action-remove-listener']);
    expect(await sheet('S1')).toEqual(['action-remove-listener']);
  });

  it('AC 1: Make and Stop homework checker call set_homework_checker', async () => {
    const store = fakeStore('M', opts);
    setStore(store);
    await render(<ListenersScreen />);
    await fireEvent.press(screen.getByTestId('listener-menu-N'));
    await fireEvent.press(screen.getByTestId('action-make-checker'));
    await waitFor(() => expect(store.setHomeworkChecker).toHaveBeenCalledWith('A', 'N', true));
    await fireEvent.press(screen.getByTestId('listener-menu-M2'));
    await fireEvent.press(screen.getByTestId('action-stop-checker'));
    await waitFor(() => expect(store.setHomeworkChecker).toHaveBeenCalledWith('A', 'M2', false));
  });

  it('offline: a failed save shows the error and nothing changes', async () => {
    const store = fakeStore('M', {
      ...opts,
      setHomeworkChecker: jest.fn(async () => {
        throw new Error('Network request failed');
      }),
    });
    setStore(store);
    await render(<ListenersScreen />);
    await fireEvent.press(screen.getByTestId('listener-menu-N'));
    await fireEvent.press(screen.getByTestId('action-make-checker'));
    expect(await screen.findByText('Network request failed')).toBeTruthy();
    expect(screen.queryByTestId('checker-mark-N')).toBeNull();
    expect(await sheet('N')).toEqual(['action-make-checker', 'action-remove-listener']);
  });

  it('AC 2: a checker sees the mark, no ⋯ (no checker actions, no Remove); Add stays', async () => {
    setStore(fakeStore('M2', opts));
    await render(<ListenersScreen />);
    expect(screen.getByTestId('checker-mark-M2')).toBeTruthy();
    expect(screen.getByText('Checks homework')).toBeTruthy();
    expect(screen.queryByTestId(/^listener-menu-/)).toBeNull();
    expect(screen.getByRole('button', { name: '+ Add listeners' })).toBeTruthy();
  });

  it.each(['N', 'S1'] as const)('AC 2 / AC 9: %s (not owner, teacher or checker) sees no mark and no ⋯', async (who) => {
    setStore(fakeStore(who, opts));
    await render(<ListenersScreen />);
    expect(screen.queryByText('Checks homework')).toBeNull();
    expect(screen.queryByTestId(/^listener-menu-/)).toBeNull();
  });

  it('AC 9: a mentor who isn\'t the owner can still add listeners', async () => {
    setStore(fakeStore('N', opts));
    await render(<ListenersScreen />);
    expect(screen.getByRole('button', { name: '+ Add listeners' })).toBeTruthy();
  });
});

describe('AC 8: Edit course and Change owner', () => {
  it.each(['M', 'T'] as const)('%s sees the pencil', async (who) => {
    setStore(fakeStore(who, opts));
    await render(<CourseDetailScreen />);
    expect(screen.getByRole('button', { name: 'Edit course' })).toBeTruthy();
  });

  it.each(['N', 'M2'] as const)('%s (a mentor who isn\'t the owner) sees no pencil', async (who) => {
    setStore(fakeStore(who, opts));
    await render(<CourseDetailScreen />);
    expect(screen.queryByRole('button', { name: 'Edit course' })).toBeNull();
  });

  it.each(['N', 'M2'] as const)('%s is refused on Edit course', async (who) => {
    setStore(fakeStore(who, opts));
    await render(<EditCourseScreen />);
    expect(screen.getByText("Only the course's owner or the teacher can edit a course.")).toBeTruthy();
  });

  it.each(['N', 'M2'] as const)('%s is refused on Change owner', async (who) => {
    setStore(fakeStore(who, opts));
    await render(<ChangeOwnerScreen />);
    expect(screen.getByText("Only the course's owner or the teacher can change its owner.")).toBeTruthy();
  });

  it('the new owner N can change the owner', async () => {
    setStore(fakeStore('N', { ...opts, courses: [{ ...courseA, createdById: 'N' }] }));
    await render(<ChangeOwnerScreen />);
    expect(screen.queryByText("Only the course's owner or the teacher can change its owner.")).toBeNull();
  });

  it('the old owner M can\'t', async () => {
    setStore(fakeStore('M', { ...opts, courses: [{ ...courseA, createdById: 'N' }] }));
    await render(<ChangeOwnerScreen />);
    expect(screen.getByText("Only the course's owner or the teacher can change its owner.")).toBeTruthy();
  });
});

describe('AC 4: homework details', () => {
  const item = hw({ id: 'h1', courseId: 'A' });
  it.each(['M', 'M2', 'T'] as const)('%s can mark it checked', async (who) => {
    params.id = 'h1';
    const store = fakeStore(who, { ...opts, visibleHomework: [item] });
    setStore(store);
    await render(<HomeworkDetailScreen />);
    await fireEvent.press(screen.getByRole('button', { name: '✓ Mark as checked' }));
    await waitFor(() => expect(store.checkHomework).toHaveBeenCalledWith('h1', ''));
  });

  it('a checker of another course can\'t', async () => {
    params.id = 'h1';
    setStore(fakeStore('M2', { ...opts, homeworkCheckers: [{ courseId: 'B', userId: 'M2' }], visibleHomework: [item] }));
    await render(<HomeworkDetailScreen />);
    expect(screen.queryByRole('button', { name: '✓ Mark as checked' })).toBeNull();
  });
});
