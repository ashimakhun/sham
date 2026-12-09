// ARU-263: right after creating a course, the owner lands on Add listeners for it, on top of the course's details.
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';

import AddListenersScreen from '@/app/courses/[id]/listeners';
import NewCourseScreen from '@/app/courses/new';
import type { Course } from '@/lib/types';

import { fakeStore, member, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const create = async (title: string) => {
  await fireEvent.changeText(screen.getByPlaceholderText('e.g. Algebra — Grade 7'), title);
  await fireEvent.press(screen.getByRole('button', { name: 'Create course' }));
};

beforeEach(() => {
  jest.clearAllMocks();
  delete params.id;
});

describe('ARU-263: New course → Add listeners', () => {
  it.each(['T', 'M'] as const)('AC 1: %s creates a course → its details replace the form, Add listeners on top', async (who) => {
    const store = fakeStore(who);
    setStore(store);
    await render(<NewCourseScreen />);
    await create('Geometry');
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    const id = (store.addCourse as jest.Mock).mock.calls[0][0].id;
    expect(router.replace).toHaveBeenCalledWith({ pathname: '/courses/[id]', params: { id } });
    expect(router.push).toHaveBeenCalledWith({ pathname: '/courses/[id]/listeners', params: { id } });
    // Details first, then Add listeners on top; New course is not left behind (no back()).
    expect((router.replace as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
      (router.push as jest.Mock).mock.invocationCallOrder[0],
    );
    expect(router.back).not.toHaveBeenCalled();
  });

  it('AC 1: navigation waits for the course to be saved', async () => {
    let resolve!: () => void;
    const addCourse = jest.fn(() => new Promise<void>((r) => (resolve = r)));
    setStore(fakeStore('M', { addCourse }));
    await render(<NewCourseScreen />);
    await create('Geometry');
    expect(addCourse).toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    resolve();
    await waitFor(() => expect(router.push).toHaveBeenCalledTimes(1));
  });

  it('AC 5: a failed save stays on New course with the error, no navigation; the retry navigates once with the same id', async () => {
    const addCourse = jest.fn().mockRejectedValueOnce(new Error('Network request failed')).mockResolvedValueOnce(undefined);
    setStore(fakeStore('T', { addCourse }));
    await render(<NewCourseScreen />);
    await create('Geometry');
    expect(await screen.findByText('Network request failed')).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Create course' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledTimes(1));
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(addCourse.mock.calls[1][0].id).toBe(addCourse.mock.calls[0][0].id);
  });

  it('AC 6: a hidden course goes the same way', async () => {
    const store = fakeStore('M');
    setStore(store);
    await render(<NewCourseScreen />);
    await fireEvent(screen.getByLabelText('Hidden course'), 'valueChange', true);
    await create('Secret');
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    const input = (store.addCourse as jest.Mock).mock.calls[0][0];
    expect(input.hidden).toBe(true);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/courses/[id]/listeners', params: { id: input.id } });
  });

  it('roles: a student opening New course sees "Not allowed", creates nothing and goes nowhere', async () => {
    const store = fakeStore('S1');
    setStore(store);
    await render(<NewCourseScreen />);
    expect(screen.getByText('Not allowed')).toBeTruthy();
    expect(store.addCourse).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe('ARU-263: Add listeners for the new course', () => {
  const fresh: Course = { id: 'NEW', title: 'Geometry', description: '', createdById: 'M', createdAt: '2026-12-09T04:00:00.000Z' };

  it('AC 2: adding goes back (to the course details underneath)', async () => {
    params.id = 'NEW';
    const store = fakeStore('M', { courses: [fresh] });
    setStore(store);
    await render(<AddListenersScreen />);
    await fireEvent.press(screen.getByTestId('candidate-S1'));
    await fireEvent.press(screen.getByRole('button', { name: /^Add/ }));
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(store.addListeners).toHaveBeenCalledWith('NEW', ['S1']);
  });

  it('AC 4: nobody left to add shows the existing empty state', async () => {
    params.id = 'NEW';
    const everyone = Object.values(users)
      .filter((u) => (u.role === 'student' || u.role === 'mentor') && u.id !== 'M')
      .map((u) => member('NEW', u.id));
    setStore(fakeStore('M', { courses: [fresh], courseMembers: everyone }));
    await render(<AddListenersScreen />);
    expect(screen.queryByTestId('candidate-S1')).toBeNull();
    expect(screen.getByRole('button', { name: /^Add/ })).toBeDisabled();
  });
});
