// ARU-264: the course owner or the teacher adds a meeting that already happened; it goes straight to Meeting history.
// UI side and pure helpers; the database rules are in supabase/tests/aru264_past_meetings.test.sql.
// The clock is pinned at midday UTC, so "an hour ago" is always the same day in every time zone the suite runs in.
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import ScheduleMeetingScreen from '@/app/courses/[id]/meetings/new';
import en from '@/i18n/en.json';
import notes from '@/i18n/notes.json';
import ru from '@/i18n/ru.json';
import { groupMeetings, HISTORY_CANCELED_ACCENT, historyAccent } from '@/lib/meetings';
import { remindersFor } from '@/lib/reminders';
import { colors } from '@/lib/theme';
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

const NOW = new Date('2027-03-10T12:00:00Z');
const HOUR = 60 * 60 * 1000;
const at = (offsetHours: number) => new Date(NOW.getTime() + offsetHours * HOUR).toISOString();
const members = [member('A', 'S1')];
const button = (name: string | RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] });
  jest.clearAllMocks();
  params.id = 'A';
});
afterEach(() => jest.useRealTimers());

describe('Schedule meeting with a past time (AC 1–3, AC 8)', () => {
  it('AC1–2: a past time shows the history hint and "Add to history", enabled, without the future warning', async () => {
    setStore(fakeStore('M', { courseMembers: members }));
    await render(<ScheduleMeetingScreen />);
    await fireEvent.changeText(screen.getByTestId('starts-at'), at(-1));
    expect(screen.queryByText('Pick a time in the future')).toBeNull();
    expect(screen.getByText(en['meetings.pastHint'])).toBeTruthy();
    expect(button('Add to history')).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Schedule' })).toBeNull();
  });

  it('AC2: back to a future time, the screen is as before (Schedule, no hint)', async () => {
    setStore(fakeStore('T', { courseMembers: members }));
    await render(<ScheduleMeetingScreen />);
    await fireEvent.changeText(screen.getByTestId('starts-at'), at(-3));
    await fireEvent.changeText(screen.getByTestId('starts-at'), at(5));
    expect(screen.queryByTestId('meeting-past-hint')).toBeNull();
    expect(button('Schedule')).toBeEnabled();
  });

  it('AC3: a past meeting is sent as past and the screen goes back', async () => {
    const addMeeting = jest.fn(async () => {});
    setStore(fakeStore('M', { courseMembers: members, addMeeting }));
    await render(<ScheduleMeetingScreen />);
    const when = at(-26);
    await fireEvent.changeText(screen.getByTestId('starts-at'), when);
    await fireEvent.press(button('Add to history'));
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(addMeeting).toHaveBeenCalledWith({ id: expect.any(String), courseId: 'A', startsAt: when, location: '', past: true });
  });

  it('AC7 / AC8: a refusal is shown, and the retry reuses the same id', async () => {
    const addMeeting = jest
      .fn()
      .mockRejectedValueOnce(new Error(en['db.past_meeting_in_future']))
      .mockResolvedValueOnce(undefined);
    setStore(fakeStore('M', { courseMembers: members, addMeeting }));
    await render(<ScheduleMeetingScreen />);
    await fireEvent.changeText(screen.getByTestId('starts-at'), at(-1));
    await fireEvent.press(button('Add to history'));
    expect(await screen.findByText(en['db.past_meeting_in_future'])).toBeTruthy();
    await fireEvent.press(button('Add to history'));
    await waitFor(() => expect(addMeeting).toHaveBeenCalledTimes(2));
    expect(addMeeting.mock.calls[1][0].id).toBe(addMeeting.mock.calls[0][0].id);
  });
});

describe('A past meeting in the history (AC 4–5)', () => {
  const past: Meeting = {
    id: 'PAST',
    courseId: 'A',
    startsAt: at(-48),
    topic: 'Meeting',
    status: 'completed',
    createdById: 'M',
    createdAt: at(0),
    statusChangedAt: at(0),
    homeworkCheckedAt: at(0),
  };

  it('AC4: grouped into history only, with the green completed bar', () => {
    const groups = groupMeetings([past], NOW.getTime(), new Set());
    expect(groups.history.map((m) => m.id)).toEqual(['PAST']);
    expect([...groups.inProgress, ...groups.upcoming, ...groups.awaitingCheck]).toEqual([]);
    expect(historyAccent(past.status)).toBe(colors.success);
    expect(historyAccent(past.status)).not.toBe(HISTORY_CANCELED_ACCENT);
  });

  it('AC5: no local "Meeting started" reminder, even if its start was a minute ago', () => {
    const reminders = remindersFor({
      userId: 'S1',
      role: 'student',
      settings: {},
      courses: [{ id: 'A', title: 'Algebra', description: '', createdById: 'M', createdAt: at(-100) }],
      courseMembers: [{ courseId: 'A', userId: 'S1', addedById: 'M', addedAt: '' }],
      meetings: [{ ...past, startsAt: new Date(NOW.getTime() - 60_000).toISOString() }],
      assignments: [],
      homework: [],
      photoDeletionStart: null,
      now: NOW,
      lang: 'en',
    });
    expect(reminders).toEqual([]);
  });
});

describe('Texts (AC 2, AC 7)', () => {
  it('every new key is in English, Russian and the notes', () => {
    for (const key of ['meetings.pastHint', 'meetings.addToHistory', 'meetings.adding', 'db.past_meeting_in_future'] as const) {
      expect(en[key]).toBeTruthy();
      expect(ru[key]).toBeTruthy();
      expect(notes[key]).toBeTruthy();
    }
    expect(ru['meetings.addToHistory']).toBe('Добавить в историю');
  });
});
