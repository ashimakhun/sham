// ARU-233 QA additions to aru233-light-people-lists.test.tsx: the four people lists in Russian (AC 13), the block
// corners and dividers of a middle and a single row (AC 1 / 2), names wrapping to two lines (AC 13), Add (n) counting
// across both sections (AC 5), the listener note read by screen readers on Change owner (AC 8), attendance headings
// outside the blocks and a student labelled by name only (AC 9 / 10), Blocked people's empty text and a failed unblock
// (AC 12), and who may open each screen staying as before (AC 13).
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import BlockedPeopleScreen from '@/app/blocked';
import AddListenersScreen from '@/app/courses/[id]/listeners';
import MeetingAttendanceScreen from '@/app/courses/[id]/meetings/[meetingId]/attendance';
import ChangeOwnerScreen from '@/app/courses/[id]/owner';
import { translate } from '@/i18n';
import { LanguageProvider } from '@/i18n/LanguageProvider';
import type { Meeting, User } from '@/lib/types';

import { fakeStore, member, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const flat = (el: { props: { style?: unknown } }) =>
  (StyleSheet.flatten(
    (typeof el.props.style === 'function' ? (el.props.style as (s: object) => unknown)({ pressed: false }) : el.props.style) as never,
  ) ?? {}) as Record<string, unknown>;
const ids = (prefix: string) =>
  screen.queryAllByTestId(new RegExp(`^${prefix}-`)).map((e) => (e.props.testID as string).slice(prefix.length + 1));
const ru = (who: keyof typeof users, over: Record<string, unknown> = {}) => {
  const me: User = { ...users[who], language: 'ru' };
  const store = fakeStore(who, { currentUser: me, ...over } as never);
  setStore(store);
  return store;
};
const inRu = (ui: React.ReactElement) => render(<LanguageProvider>{ui}</LanguageProvider>);

const meeting: Meeting = {
  id: 'MT',
  courseId: 'A',
  startsAt: new Date(Date.now() - 3600_000).toISOString(),
  topic: '',
  status: 'scheduled',
  createdById: 'M',
  createdAt: new Date(Date.now() - 7200_000).toISOString(),
};

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
  params.meetingId = 'MT';
});

describe('AC 13: Russian', () => {
  it('Add listeners: «МЕНТОРЫ» then «СТУДЕНТЫ», no «Ментор» / «Студент» badge in any row', async () => {
    ru('M', { courseMembers: [] });
    await inRu(<AddListenersScreen />);
    expect(screen.getByTestId('add-listeners-group-mentors')).toHaveTextContent('МЕНТОРЫ');
    expect(screen.getByTestId('add-listeners-group-students')).toHaveTextContent('СТУДЕНТЫ');
    for (const id of ['M2', 'N', 'S3', 'S1', 'S2']) {
      const row = screen.getByTestId(`candidate-${id}`);
      expect(within(row).queryByText(/^(Ментор|Студент|Mentor|Student)$/)).toBeNull();
    }
  });

  it('Change owner: the teacher section uses roles.sectionTeacher (not a hard-coded word), then «МЕНТОРЫ»; the note is Russian', async () => {
    ru('T', { courseMembers: [member('A', 'N')] });
    await inRu(<ChangeOwnerScreen />);
    expect(screen.getByTestId('owner-group-teacher')).toHaveTextContent(translate('ru', 'roles.sectionTeacher').toUpperCase());
    expect(screen.getByTestId('owner-group-mentors')).toHaveTextContent('МЕНТОРЫ');
    const n = screen.getByTestId('owner-candidate-N');
    expect(within(n).getByText(translate('ru', 'courses.ownerListenerNote'))).toBeTruthy();
    // ARU-236 AC 2: the role right after the name.
    expect(n.props.accessibilityLabel).toBe(`Mentor Nina, ментор, ${translate('ru', 'courses.ownerListenerNote')}`);
  });

  it('Attendance: «Присутствовали» / «Не отметились» headings, «Ментор» under a mentor only', async () => {
    ru('M', {
      courseMembers: [member('A', 'S1'), member('A', 'N'), member('A', 'S2')],
      meetings: [meeting],
      attendance: [{ meetingId: 'MT', userId: 'N', markedAt: meeting.startsAt }],
    });
    await inRu(<MeetingAttendanceScreen />);
    expect(screen.getByRole('header', { name: 'Присутствовали' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Не отметились' })).toBeTruthy();
    // ARU-236 AC 6: no «Ментор» line; the role is read with the name instead.
    expect(within(screen.getByTestId('attendance-N')).queryByText('Ментор')).toBeNull();
    expect(within(screen.getByTestId('attendance-N')).getByLabelText('Mentor Nina, ментор')).toBeTruthy();
    expect(within(screen.getByTestId('attendance-S1')).queryByText(/Студент|Ментор/)).toBeNull();
  });

  it('Blocked people: «Разблокировать», labelled «Разблокировать <name>»', async () => {
    ru('S1', { blockedUserIds: ['N'] });
    await inRu(<BlockedPeopleScreen />);
    const button = screen.getByTestId('unblock-N');
    expect(within(button).getByText('Разблокировать')).toBeTruthy();
    expect(button.props.accessibilityLabel).toBe('Разблокировать Mentor Nina');
    expect(button.props.accessibilityRole).toBe('button');
  });
});

describe('AC 1 / 2: one block per section', () => {
  it('a middle row has square corners and no top border; the last row rounds the bottom', async () => {
    setStore(fakeStore('M', { courseMembers: [] }));
    await render(<AddListenersScreen />);
    // Students: S3 (Abby), S1 (Sam), S2 (Sue).
    expect(ids('candidate')).toEqual(['M2', 'N', 'S3', 'S1', 'S2']);
    const middle = flat(screen.getByTestId('candidate-S1'));
    expect(middle).toMatchObject({ borderTopWidth: 0, borderTopLeftRadius: 0, borderBottomLeftRadius: 0 });
    expect(flat(screen.getByTestId('candidate-S2'))).toMatchObject({ borderTopLeftRadius: 0, borderBottomLeftRadius: 12 });
    // The first row of a block rounds only its top (no card per person, which rounded every row).
    expect(flat(screen.getByTestId('candidate-S3'))).toMatchObject({ borderTopLeftRadius: 12, borderBottomLeftRadius: 0 });
  });

  it('a section with one person is one fully rounded block (Blocked people)', async () => {
    setStore(fakeStore('S1', { blockedUserIds: ['N'] } as never));
    await render(<BlockedPeopleScreen />);
    expect(flat(screen.getByTestId('blocked-N'))).toMatchObject({
      borderTopLeftRadius: 12,
      borderTopRightRadius: 12,
      borderBottomLeftRadius: 12,
      borderBottomRightRadius: 12,
    });
  });
});

describe('AC 13: long names wrap to two lines', () => {
  const longName = 'Александра Константиновна Преображенская-Великолепная';
  const long: User = { ...users.N, name: longName };
  const people = (u: User[]) => ({ users: u, getUser: (id: string) => u.find((x) => x.id === id) });

  it('Add listeners and Change owner rows allow two lines', async () => {
    const list = [users.T, users.M, long, users.S1];
    setStore(fakeStore('T', { courseMembers: [], ...people(list) } as never));
    const view = await render(<AddListenersScreen />);
    expect(within(screen.getByTestId('candidate-N')).getByText(longName).props.numberOfLines).toBe(2);
    await view.unmount();
    setStore(fakeStore('T', { courseMembers: [], ...people(list) } as never));
    await render(<ChangeOwnerScreen />);
    expect(within(screen.getByTestId('owner-candidate-N')).getByText(longName).props.numberOfLines).toBe(2);
  });

  it('attendance and Blocked people rows allow two lines', async () => {
    const list = [users.T, users.M, long, users.S1];
    setStore(
      fakeStore('M', {
        ...people(list),
        courseMembers: [member('A', 'N')],
        meetings: [meeting],
        attendance: [],
      } as never),
    );
    const view = await render(<MeetingAttendanceScreen />);
    expect(within(screen.getByTestId('attendance-N')).getByText(longName).props.numberOfLines).toBe(2);
    await view.unmount();
    setStore(fakeStore('S1', { ...people(list), blockedUserIds: ['N'] } as never));
    await render(<BlockedPeopleScreen />);
    expect(within(screen.getByTestId('blocked-N')).getByText(longName).props.numberOfLines).toBe(2);
  });
});

describe('AC 5: Add (n) across both sections', () => {
  it('a mentor and a student picked → "Add 2 listeners" sends both', async () => {
    const store = fakeStore('M', { courseMembers: [] });
    setStore(store);
    await render(<AddListenersScreen />);
    expect(screen.getByRole('button', { name: 'Add listener' })).toBeDisabled();
    await fireEvent.press(screen.getByTestId('candidate-N'));
    await fireEvent.press(screen.getByTestId('candidate-S3'));
    expect(screen.getByTestId('candidate-N').props.accessibilityState).toEqual({ checked: true });
    await fireEvent.press(screen.getByRole('button', { name: 'Add 2 listeners' }));
    await waitFor(() => expect(store.addListeners).toHaveBeenCalledWith('A', ['N', 'S3']));
  });
});

describe('AC 9 / 10: attendance', () => {
  it('each heading sits above its block (not inside a card); a student is labelled by name only, a mentor with the role', async () => {
    setStore(
      fakeStore('M', {
        courseMembers: [member('A', 'S1'), member('A', 'N')],
        meetings: [meeting],
        attendance: [{ meetingId: 'MT', userId: 'S1', markedAt: meeting.startsAt }],
      } as never),
    );
    await render(<MeetingAttendanceScreen />);
    const heading = screen.getByRole('header', { name: 'Attended' });
    expect(within(screen.getByTestId('attendance-S1')).queryByRole('header')).toBeNull();
    expect(heading).toBeTruthy();
    // ARU-236 AC 2: every row reads the role after the name, a student's too.
    expect(within(screen.getByTestId('attendance-S1')).getByLabelText('Student Sam, student')).toBeTruthy();
    expect(within(screen.getByTestId('attendance-N')).getByLabelText('Mentor Nina, mentor')).toBeTruthy();
  });
});

describe('AC 12: Blocked people', () => {
  it('nobody blocked: today\'s empty text, no block', async () => {
    setStore(fakeStore('S1', { blockedUserIds: [] } as never));
    await render(<BlockedPeopleScreen />);
    expect(screen.getByText("You haven't blocked anyone.")).toBeTruthy();
    expect(screen.queryAllByTestId(/^blocked-/)).toHaveLength(0);
  });

  it('a failed unblock keeps the person and re-enables every Unblock', async () => {
    const unblockUser = jest.fn(async () => {
      throw new Error('Network request failed');
    });
    setStore(fakeStore('S1', { blockedUserIds: ['N', 'M2'], unblockUser } as never));
    await render(<BlockedPeopleScreen />);
    await fireEvent.press(screen.getByTestId('unblock-N'));
    await act(async () => {});
    expect(unblockUser).toHaveBeenCalledWith('N');
    expect(screen.getByTestId('blocked-N')).toBeTruthy();
    expect(screen.getByTestId('unblock-M2').props.accessibilityState).toEqual({ disabled: false });
  });
});

describe('AC 13: who may open each screen is unchanged', () => {
  it('a student gets no candidates on Add listeners or Change owner', async () => {
    setStore(fakeStore('S1', { courseMembers: [member('A', 'S1')] }));
    const view = await render(<AddListenersScreen />);
    expect(screen.queryAllByTestId(/^candidate-/)).toHaveLength(0);
    await view.unmount();
    setStore(fakeStore('S1', { courseMembers: [member('A', 'S1')] }));
    await render(<ChangeOwnerScreen />);
    expect(screen.queryAllByTestId(/^owner-candidate-/)).toHaveLength(0);
  });

  it('a mentor who doesn\'t own the course gets no owner candidates', async () => {
    setStore(fakeStore('N', { courseMembers: [] }));
    await render(<ChangeOwnerScreen />);
    expect(screen.queryAllByTestId(/^owner-candidate-/)).toHaveLength(0);
  });

  it('a listener can\'t open the attendance list', async () => {
    setStore(fakeStore('S1', { courseMembers: [member('A', 'S1')], meetings: [meeting], attendance: [] } as never));
    await render(<MeetingAttendanceScreen />);
    expect(screen.queryAllByTestId(/^attendance-/)).toHaveLength(0);
  });
});
