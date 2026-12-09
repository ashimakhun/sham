// ARU-259 QA: an overdue card keeps its red border id and still opens the assignment; on the web the card is no Tab
// stop (ARU-204).
import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import HomeworkScreen from '@/app/(tabs)/homework';
import type { HomeworkAssignment } from '@/lib/types';

import { fakeStore, member } from './helpers/fakeStore';
import { setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const overdue: HomeworkAssignment = {
  id: 'late',
  meetingId: 'C1',
  courseId: 'A',
  title: 'Late task',
  description: 'Long text '.repeat(40),
  dueAt: new Date(Date.now() - 3 * 24 * 3600_000).toISOString(),
  createdById: 'M',
  createdAt: '2026-12-01T10:00:00.000Z',
};

beforeEach(() => jest.clearAllMocks());

it('an overdue card keeps its border id, opens on tap, and is no Tab stop', async () => {
  setStore(fakeStore('S1', { courseMembers: [member('A', 'S1')], assignments: [overdue] }));
  await render(<HomeworkScreen />);
  const card = screen.getByTestId('assignment-overdue-late');
  expect(card.props.accessible).toBe(false);
  expect(card.props.focusable).toBe(false);
  await fireEvent.press(screen.getByText('Late task'));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/homework/new', params: { assignmentId: 'late' } });
});
