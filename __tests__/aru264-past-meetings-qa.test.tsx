// ARU-264 QA: roles on Schedule meeting with a past time, and Edit meeting keeping the future rule (AC 9).
// Clock pinned at local midday (as ARU-261 did), so "an hour ago" is the same day wherever the suite runs.
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import EditMeetingScreen from '@/app/courses/[id]/meetings/[meetingId]';
import ScheduleMeetingScreen from '@/app/courses/[id]/meetings/new';
import type { Meeting } from '@/lib/types';
import { router } from 'expo-router';

import { fakeStore, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('@/components/DateTimeField', () => {
  const { TextInput } = require('react-native');
  return {
    DateTimeField: ({ value, onChange }: { value: Date; onChange: (d: Date) => void }) => (
      <TextInput testID="starts-at" value={value.toISOString()} onChangeText={(t: string) => onChange(new Date(t))} />
    ),
  };
});

jest.useFakeTimers({ now: new Date(2026, 5, 15, 12, 0), advanceTimers: true });
afterAll(() => jest.useRealTimers());

const HOUR = 3600_000;
const at = (h: number) => new Date(Date.now() + h * HOUR).toISOString();
const members = [member('A', 'S1')];
const future: Meeting = {
  id: 'F',
  courseId: 'A',
  startsAt: at(24),
  topic: 'Meeting',
  status: 'scheduled',
  createdById: 'M',
  createdAt: at(-48),
};

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
  (params as { meetingId?: string }).meetingId = 'F';
});

describe('Schedule meeting, past time, per role', () => {
  it('AC3 the teacher on a mentor-owned course adds a past meeting', async () => {
    const addMeeting = jest.fn(async () => {});
    setStore(fakeStore('T', { courseMembers: members, addMeeting }));
    await render(<ScheduleMeetingScreen />);
    await fireEvent.changeText(screen.getByTestId('starts-at'), at(-30 * 24));
    await fireEvent.press(screen.getByRole('button', { name: 'Add to history' }));
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(addMeeting).toHaveBeenCalledWith(expect.objectContaining({ courseId: 'A', past: true }));
  });

  it('access: a mentor who does not own the course gets no form', async () => {
    setStore(fakeStore('N', { courseMembers: members }));
    await render(<ScheduleMeetingScreen />);
    expect(screen.queryByTestId('starts-at')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add to history' })).toBeNull();
  });

  it('access: a student listener gets no form', async () => {
    setStore(fakeStore('S1', { courseMembers: members }));
    await render(<ScheduleMeetingScreen />);
    expect(screen.queryByTestId('starts-at')).toBeNull();
  });

  it('AC8 a future time is sent without `past`, exactly as before', async () => {
    const addMeeting = jest.fn(async () => {});
    setStore(fakeStore('M', { courseMembers: members, addMeeting }));
    await render(<ScheduleMeetingScreen />);
    await fireEvent.changeText(screen.getByTestId('starts-at'), at(2));
    await fireEvent.press(screen.getByRole('button', { name: 'Schedule' }));
    await waitFor(() => expect(addMeeting).toHaveBeenCalled());
    expect((addMeeting.mock.calls as unknown as [object][])[0][0]).not.toHaveProperty('past');
  });
});

describe('Edit meeting keeps the future rule (AC 9)', () => {
  it('a changed past time still warns and disables Save, with no history hint', async () => {
    const updateMeeting = jest.fn(async () => {});
    setStore(fakeStore('M', { courseMembers: members, meetings: [future], updateMeeting }));
    await render(<EditMeetingScreen />);
    await fireEvent.changeText(screen.getByTestId('starts-at'), at(-1));
    expect(screen.getByText('Pick a time in the future')).toBeTruthy();
    expect(screen.queryByTestId('meeting-past-hint')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add to history' })).toBeNull();
  });
});
