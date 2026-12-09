// ARU-262 QA: no Title field on Assign homework (owner, teacher) or Add homework (listener); the assignment title is the
// description's first line; homework is sent with the assignment's title; Add homework shows only the deadline.
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';

import AssignHomeworkScreen from '@/app/courses/[id]/meetings/[meetingId]/assign-homework';
import NewHomeworkScreen from '@/app/homework/new';
import { formatDateTime } from '@/lib/theme';
import type { HomeworkAssignment, Meeting } from '@/lib/types';

import { fakeStore, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('@/components/DateTimeField', () => ({ DateTimeField: () => null }));

const HOUR = 60 * 60 * 1000;
const at = (h: number) => new Date(Date.now() + h * HOUR).toISOString();
const meeting: Meeting = {
  id: 'C1',
  courseId: 'A',
  startsAt: at(-24),
  topic: 'Topic',
  status: 'completed',
  createdById: 'M',
  createdAt: at(-100),
};
const asg = (over: Partial<HomeworkAssignment> = {}): HomeworkAssignment => ({
  id: 'a1',
  meetingId: 'C1',
  courseId: 'A',
  title: 'Упражнения на времена',
  description: 'Сделать 1–10',
  dueAt: at(72),
  createdById: 'M',
  createdAt: '2026-12-01T10:00:00.000Z',
  ...over,
});
const DESC = 'What should listeners do?';

beforeEach(() => jest.clearAllMocks());

describe('Assign homework (AC 1–3)', () => {
  const open = async (who: 'M' | 'T') => {
    params.id = 'A';
    params.meetingId = 'C1';
    const store = fakeStore(who, { courseMembers: [member('A', 'S1')], meetings: [meeting], assignments: [] });
    setStore(store);
    await render(<AssignHomeworkScreen />);
    return store;
  };

  it.each(['M', 'T'] as const)('%s sees no Title field and saves with the first line as the title', async (who) => {
    const store = await open(who);
    expect(screen.queryByText('Title')).toBeNull();
    expect(screen.queryByPlaceholderText('e.g. Exercises 1–10')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await fireEvent.changeText(screen.getByPlaceholderText(DESC), '\n  Read chapter 3  \nThen answer questions');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(store.addAssignment).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Read chapter 3', description: '\n  Read chapter 3  \nThen answer questions' }),
    );
  });

  it('AC 2: a spaces-only description keeps Save disabled', async () => {
    await open('M');
    await fireEvent.changeText(screen.getByPlaceholderText(DESC), ' \n\t ');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });
});

describe('Add homework (AC 5–7)', () => {
  const open = async (a: HomeworkAssignment) => {
    params.assignmentId = a.id;
    const store = fakeStore('S1', { courseMembers: [member('A', 'S1')], meetings: [meeting], assignments: [a] });
    setStore(store);
    await render(<NewHomeworkScreen />);
    return store;
  };

  it('AC 5–6: no Title field; Send to mentor works with nothing typed and uses the assignment title', async () => {
    const store = await open(asg());
    expect(screen.queryByText('Title')).toBeNull();
    expect(screen.queryByPlaceholderText('e.g. Fractions — exercises 1–10')).toBeNull();
    const send = screen.getByRole('button', { name: 'Send to mentor' });
    expect(send).toBeEnabled();
    await fireEvent.press(send);
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(store.addHomework).toHaveBeenCalledWith(
      expect.objectContaining({ assignmentId: 'a1', title: 'Упражнения на времена' }),
    );
  });

  it('AC 7: only the deadline is shown, not the meeting time', async () => {
    const a = asg();
    await open(a);
    expect(screen.getByText(`Due ${formatDateTime(a.dueAt!)}`)).toBeTruthy();
    expect(screen.queryByText(/Meeting /)).toBeNull();
    expect(screen.queryByText(formatDateTime(meeting.startsAt), { exact: false })).toBeNull();
  });

  it('AC 7: without a deadline it says No deadline', async () => {
    await open(asg({ dueAt: undefined }));
    expect(screen.getByText('No deadline')).toBeTruthy();
    expect(screen.queryByText(/Meeting /)).toBeNull();
  });
});
