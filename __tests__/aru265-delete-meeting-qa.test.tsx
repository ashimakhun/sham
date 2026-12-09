// QA ARU-265: gaps in aru265-delete-meeting.test.tsx. AC 9: every screen of a meeting that was deleted shows "Meeting
// not found" (no crash). AC 13: the ⋯ sheet and confirmation in Russian. AC 1: an accountant mentor who doesn't own the
// course gets no ⋯; the teacher on a hidden course does. AC 5: a removed listener's homework (not in the loaded count)
// still reaches the database, whose refusal is shown. AC 6: a second tap while deleting sends nothing.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Alert } from 'react-native';

import CourseDetailScreen from '@/app/courses/[id]';
import EditMeetingScreen from '@/app/courses/[id]/meetings/[meetingId]';
import AssignHomeworkScreen from '@/app/courses/[id]/meetings/[meetingId]/assign-homework';
import AttendanceScreen from '@/app/courses/[id]/meetings/[meetingId]/attendance';
import HomeworkSentScreen from '@/app/courses/[id]/meetings/[meetingId]/homework-sent';
import NotesScreen from '@/app/courses/[id]/meetings/[meetingId]/notes';
import { setCurrentLanguage } from '@/i18n';
import { I18nContext, make } from '@/i18n/context';
import { formatDateTime } from '@/lib/theme';
import type { Meeting } from '@/lib/types';

import { courseA, fakeStore, member, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: async () => ({ data: [], error: null }) } }));

const HOUR = 60 * 60 * 1000;
const at = (h: number) => new Date(Date.now() + h * HOUR).toISOString();
const K: Meeting = {
  id: 'K',
  courseId: 'A',
  startsAt: at(-40),
  topic: '',
  status: 'completed',
  createdById: 'M',
  createdAt: at(-100),
  homeworkCheckedAt: at(-30),
  homeworkCheckedById: 'M',
};
const members = [member('A', 'S1')];

beforeEach(() => {
  jest.restoreAllMocks();
  params.id = 'A';
  params.meetingId = 'GONE';
});
afterEach(() => setCurrentLanguage('en'));

describe('AC 9: screens of a deleted meeting', () => {
  it.each([
    ['Edit meeting', EditMeetingScreen],
    ['Assign homework', AssignHomeworkScreen],
    ['Attendance', AttendanceScreen],
    ['Homework sent', HomeworkSentScreen],
    ['Notes', NotesScreen],
  ])('%s shows "Meeting not found"', async (_name, Screen) => {
    setStore(fakeStore('M', { courseMembers: members, meetings: [K] } as never));
    await render(<Screen />);
    await waitFor(() => expect(screen.getByText('Meeting not found')).toBeTruthy());
  });
});

describe('AC 13: Russian', () => {
  it('the ⋯ label, the sheet and the confirmation', async () => {
    setCurrentLanguage('ru');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    setStore(fakeStore('M', { courseMembers: members, meetings: [K] } as never));
    await render(
      <I18nContext.Provider value={make('ru')}>
        <CourseDetailScreen />
      </I18nContext.Provider>,
    );
    const when = formatDateTime(K.startsAt);
    const button = screen.getByTestId('meeting-menu-K');
    expect(button.props.accessibilityLabel).toBe(`Другие действия со встречей ${when}`);
    await fireEvent.press(button);
    const item = within(screen.getByTestId('action-menu')).getByTestId('action-delete-meeting');
    expect(item).toHaveTextContent('Удалить встречу');
    await fireEvent.press(item);
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(alert.mock.calls[0][0]).toBe(`Удалить встречу ${when}?`);
    expect(alert.mock.calls[0][1]).toBe(
      'Отметки посещения, заметки и домашнее задание этой встречи тоже будут удалены. Это нельзя отменить.',
    );
    expect(alert.mock.calls[0][2]!.map((b) => b.text)).toContain('Удалить');
  });
});

describe('AC 1: roles', () => {
  it('an accountant mentor who does not own the course gets no ⋯', async () => {
    const store = fakeStore('N', { courseMembers: members, meetings: [K] } as never);
    store.currentUser = { ...users.N, isAccountant: true } as never;
    setStore(store);
    await render(<CourseDetailScreen />);
    expect(screen.queryByTestId('meeting-menu-K')).toBeNull();
  });

  it('the teacher on a hidden course gets the ⋯', async () => {
    setStore(fakeStore('T', { courses: [{ ...courseA, hidden: true }], courseMembers: members, meetings: [K] } as never));
    await render(<CourseDetailScreen />);
    expect(screen.getByTestId('meeting-menu-K')).toBeTruthy();
  });
});

describe('AC 5: the database refusal is shown', () => {
  it("a removed listener's homework: the confirmation, then the database's text", async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
      buttons?.find((b) => b.text === 'Delete')?.onPress?.();
    });
    const deleteMeeting = jest.fn(async () => {
      throw new Error("Listeners have sent homework for this meeting, so it can't be deleted.");
    });
    setStore(fakeStore('M', { courseMembers: members, meetings: [K], deleteMeeting } as never));
    await render(<CourseDetailScreen />);
    await fireEvent.press(screen.getByTestId('meeting-menu-K'));
    await fireEvent.press(within(screen.getByTestId('action-menu')).getByTestId('action-delete-meeting'));
    await waitFor(() =>
      expect(screen.getByText("Listeners have sent homework for this meeting, so it can't be deleted.")).toBeTruthy(),
    );
    expect(screen.getByTestId('meeting-K')).toBeTruthy();
  });
});

describe('AC 6: one request', () => {
  it('the ⋯ of the meeting being deleted is gone, so it cannot be tapped again', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
      buttons?.find((b) => b.text === 'Delete')?.onPress?.();
    });
    const deleteMeeting = jest.fn(() => new Promise<void>(() => {}));
    setStore(fakeStore('M', { courseMembers: members, meetings: [K], deleteMeeting } as never));
    await render(<CourseDetailScreen />);
    await fireEvent.press(screen.getByTestId('meeting-menu-K'));
    await fireEvent.press(within(screen.getByTestId('action-menu')).getByTestId('action-delete-meeting'));
    await waitFor(() => expect(screen.getByTestId('meeting-deleting-K')).toBeTruthy());
    expect(screen.queryByTestId('meeting-menu-K')).toBeNull();
    expect(deleteMeeting).toHaveBeenCalledTimes(1);
  });
});
