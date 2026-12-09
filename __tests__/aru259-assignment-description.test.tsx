// ARU-259: a listener opens a New homework card and reads the assignment's full description, on the send screen and
// on the sent homework.
import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import HomeworkScreen from '@/app/(tabs)/homework';
import HomeworkDetailScreen from '@/app/homework/[id]';
import NewHomeworkScreen from '@/app/homework/new';
import type { HomeworkAssignment, Meeting } from '@/lib/types';

import { fakeStore, hw, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));

const LONG =
  '1. Приведи три примера указывающих на прошедшее время, и три примера на настоящее время.\n2. Переведи текст на странице 12.';
const meeting: Meeting = {
  id: 'C1',
  courseId: 'A',
  startsAt: '2026-12-09T01:12:00.000Z',
  topic: '',
  status: 'completed',
  createdById: 'M',
  createdAt: '2026-12-08T10:00:00.000Z',
};
const asg = (over: Partial<HomeworkAssignment> = {}): HomeworkAssignment => ({
  id: 'a1',
  meetingId: 'C1',
  courseId: 'A',
  title: 'Упражнения на времена',
  description: LONG,
  createdById: 'M',
  createdAt: '2026-12-09T01:15:00.000Z',
  ...over,
});
const members = [member('A', 'S1'), member('A', 'M2')];

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(params, { id: undefined, assignmentId: undefined });
});

describe('NEW card opens the assignment', () => {
  it.each(['S1', 'M2'] as const)('%s taps the card text and gets the same screen as ADD HOMEWORK', async (who) => {
    setStore(fakeStore(who, { courseMembers: members, meetings: [meeting], assignments: [asg()] }));
    await render(<HomeworkScreen />);
    if (who === 'M2') await fireEvent.press(screen.getByRole('tab', { name: /^Listener/ }));
    // The card keeps its 2-line preview and its button.
    expect(screen.getByText(LONG).props.numberOfLines).toBe(2);
    await fireEvent.press(screen.getByText('Упражнения на времена'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/homework/new', params: { assignmentId: 'a1' } });
    await fireEvent.press(screen.getByRole('button', { name: 'Add homework' }));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/homework/new', params: { assignmentId: 'a1' } });
    expect(router.push).toHaveBeenCalledTimes(2);
  });

  it('the card is no button of its own (it holds ADD HOMEWORK): one button per card', async () => {
    setStore(fakeStore('S1', { courseMembers: members, meetings: [meeting], assignments: [asg()] }));
    await render(<HomeworkScreen />);
    expect(screen.getAllByRole('button').filter((b) => b.props.testID === 'assignment-a1')).toHaveLength(0);
    expect(screen.getByTestId('assignment-a1').props.accessible).toBe(false);
  });
});

describe('send screen shows the full description', () => {
  it('the whole text, uncut, with its line breaks', async () => {
    params.assignmentId = 'a1';
    setStore(fakeStore('S1', { courseMembers: members, meetings: [meeting], assignments: [asg()] }));
    await render(<NewHomeworkScreen />);
    const text = screen.getByTestId('assignment-description');
    expect(text.props.children).toBe(LONG);
    expect(text.props.numberOfLines).toBeUndefined();
  });

  it('no description: no empty row', async () => {
    params.assignmentId = 'a1';
    setStore(fakeStore('S1', { courseMembers: members, meetings: [meeting], assignments: [asg({ description: '' })] }));
    await render(<NewHomeworkScreen />);
    expect(screen.queryByTestId('assignment-description')).toBeNull();
  });
});

describe('sent homework shows the assignment description', () => {
  const sent = hw({ id: 'h1', courseId: 'A', assignmentId: 'a1', title: 'Мой ответ', description: 'My answer' });
  const old = hw({ id: 'h2', courseId: 'A', title: 'Old' });

  it.each(['S1', 'M', 'T'] as const)('%s sees it on the homework screen', async (who) => {
    params.id = 'h1';
    setStore(
      fakeStore(who, { courseMembers: members, meetings: [meeting], assignments: [asg()], visibleHomework: [sent] }),
    );
    await render(<HomeworkDetailScreen />);
    expect(screen.getByTestId('homework-assignment-description').props.children).toBe(LONG);
    expect(screen.getByText('My answer')).toBeTruthy();
  });

  it('homework without an assignment shows no assignment block', async () => {
    params.id = 'h2';
    setStore(fakeStore('S1', { courseMembers: members, assignments: [asg()], visibleHomework: [old] }));
    await render(<HomeworkDetailScreen />);
    expect(screen.queryByTestId('homework-assignment')).toBeNull();
    expect(screen.queryByTestId('homework-assignment-description')).toBeNull();
  });
});
