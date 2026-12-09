// QA ARU-268: extra cases from the test design: the teacher on a hidden course, leaving without Save, the screen
// reader label of the schedule line, and the summary view of a student outside the course.
import { fireEvent, render, screen } from '@testing-library/react-native';

import CourseDetailScreen from '@/app/courses/[id]';
import EditCourseScreen from '@/app/courses/[id]/edit';
import type { Course } from '@/lib/types';

import { courseA, fakeStore, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const A: Course = { ...courseA, usualSchedule: 'Mon and Wed, 19:00' };
const forRole = (who: 'T' | 'M' | 'S1' | 'S2', course: Course = A) =>
  fakeStore(who, { courses: [course], courseMembers: [member('A', 'S1')] });

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

it('AC 1 / AC 6: the teacher edits the schedule of a hidden course they do not own', async () => {
  setStore(forRole('T', { ...A, hidden: true }));
  await render(<EditCourseScreen />);
  expect(screen.getByTestId('edit-course-schedule').props.value).toBe('Mon and Wed, 19:00');
});

it('AC 2: typing without Save calls nothing', async () => {
  const store = forRole('M');
  setStore(store);
  await render(<EditCourseScreen />);
  await fireEvent.changeText(screen.getByTestId('edit-course-schedule'), 'Fri 17:00');
  expect(store.setCourseSchedule).not.toHaveBeenCalled();
});

it('AC 5: the line reads "Usual schedule: …" to a screen reader', async () => {
  setStore(forRole('S1'));
  await render(<CourseDetailScreen />);
  expect(screen.getByTestId('course-usual-schedule').props.accessibilityLabel).toBe('Usual schedule: Mon and Wed, 19:00');
});

it('AC 5: a student outside the course sees it on the summary view', async () => {
  setStore(forRole('S2'));
  await render(<CourseDetailScreen />);
  expect(screen.getByText('You are not in this course')).toBeTruthy();
  expect(screen.getByText('Mon and Wed, 19:00')).toBeTruthy();
});
