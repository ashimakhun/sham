// ARU-239: the teacher sees who handles each paid course and changes its accountant (app side). Rules are tested in
// supabase/tests/aru239_reassign_paid_course.test.sql. Teacher T; accountants N and M2 (M is a mentor without
// Accountant, S1 a student). A is N's, B is free, H is hidden (owner M, listener N).
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import ProfileScreen from '@/app/(tabs)/profile';
import CoursePaymentsScreen from '@/app/accountant/[id]';
import { dbErrorMessage } from '@/i18n';
import { LanguageProvider } from '@/i18n/LanguageProvider';
import { eligibleAccountants } from '@/lib/billing';
import { colors } from '@/lib/theme';
import type { Course, CourseBilling, User } from '@/lib/types';

import { courseA, courseB, fakeStore, member, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const N: User = { ...users.N, isAccountant: true };
const M2: User = { ...users.M2, isAccountant: true };
const UM: User = { id: 'UM', name: 'Aaron Pending', role: 'mentor', isAccountant: true, accessStatus: 'pending' };
const courseH: Course = { id: 'H', title: 'Hidden', description: '', createdById: 'M', createdAt: '2026-10-03T10:00:00.000Z', hidden: true };
const bill = (courseId: string, accountantId: string | null): CourseBilling => ({
  courseId,
  startDay: 1,
  endDay: 5,
  selectedById: 'N',
  selectedAt: '2026-11-01T10:00:00.000Z',
  accountantId,
});
const billing = [bill('A', 'N'), bill('B', null), bill('H', 'N')];
const allUsers = Object.values({ ...users, N, M2, UM });
const members = [member('A', 'S1'), member('H', 'N'), member('H', 'S1')];
function open(who: 'T' | 'N', over: Record<string, unknown> = {}, language?: 'en' | 'ru') {
  const base = fakeStore(who, {
    courses: [courseA, courseB, courseH],
    courseBilling: billing,
    courseMembers: members,
    ...over,
  } as never);
  const me = { ...allUsers.find((u) => u.id === who)!, language };
  const store = { ...base, currentUser: me, users: allUsers, getUser: (id?: string) => allUsers.find((u) => u.id === id) };
  setStore(store);
  return store;
}
const sheetItems = () => within(screen.getByTestId('action-menu')).getAllByRole('button').map((b) => b.props.accessibilityLabel);

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('eligibleAccountants (AC 3, AC 6)', () => {
  it('approved mentor accountants, A–Z; a hidden course only its owner and listeners', () => {
    expect(eligibleAccountants(courseA, allUsers, members).map((u) => u.id)).toEqual(['M2', 'N']);
    expect(eligibleAccountants(courseH, allUsers, members).map((u) => u.id)).toEqual(['N']);
    expect(eligibleAccountants(courseH, allUsers, [member('H', 'S1')])).toEqual([]);
    const ownerAccountant = { ...users.M, isAccountant: true };
    expect(eligibleAccountants(courseH, [...allUsers, ownerAccountant], members).map((u) => u.id)).toEqual(['M', 'N']);
  });

  it('the three new database errors have English and Russian texts', () => {
    for (const [code, en, ru] of [
      ['billing_reassign_teacher_only', "Only the teacher can change a course's accountant.", 'Сменить бухгалтера курса может только учитель.'],
      ['billing_reassign_not_accountant', 'Choose an accountant from the list.', 'Выберите бухгалтера из списка.'],
      ['billing_reassign_not_paid', 'This course is no longer paid.', 'Этот курс больше не платный.'],
    ]) {
      expect(dbErrorMessage({ message: en, code: '42501', hint: `sham:${code}` }, 'en')).toBe(en);
      expect(dbErrorMessage({ message: 'x', code: '42501', hint: `sham:${code}` }, 'ru')).toBe(ru);
    }
  });
});

describe('payments page (AC 1, AC 3, AC 4)', () => {
  it('AC 1: the teacher sees the accountant and Change accountant', async () => {
    open('T');
    await render(<CoursePaymentsScreen />);
    const header = within(screen.getByTestId('payments-header'));
    expect(header.getByTestId('payments-accountant').props.children).toBe('Accountant: Mentor Nina');
    expect(StyleSheet.flatten(header.getByTestId('payments-accountant').props.style).color).toBe(colors.text);
    expect(header.getByRole('button', { name: 'Change period' })).toBeTruthy();
    expect(header.getByRole('button', { name: 'Change accountant' })).toBeTruthy();
  });

  it('AC 1: «Без бухгалтера» on a free course', async () => {
    params.id = 'B';
    open('T');
    await render(<CoursePaymentsScreen />);
    expect(screen.getByTestId('payments-accountant').props.children).toBe('No accountant');
  });

  it('AC 1: the accountant sees neither the line nor the link', async () => {
    open('N');
    await render(<CoursePaymentsScreen />);
    expect(screen.queryByTestId('payments-accountant')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change accountant' })).toBeNull();
  });

  it('AC 3: the sheet has the header, the course, accountants A–Z with ✓ on the current one, then No accountant', async () => {
    open('T');
    await render(<CoursePaymentsScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Change accountant' }));
    const sheet = within(screen.getByTestId('action-menu-header'));
    expect(sheet.getByText('Change accountant')).toBeTruthy();
    expect(sheet.getByText('Algebra')).toBeTruthy();
    expect(sheetItems()).toEqual(['Mentor Mo', '✓ Mentor Nina', 'No accountant', 'Cancel']);
  });

  it('AC 3 / AC 6: a free hidden course lists only its participants; ✓ on No accountant', async () => {
    params.id = 'H';
    open('T', { courseBilling: [bill('H', null)] });
    await render(<CoursePaymentsScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Change accountant' }));
    expect(sheetItems()).toEqual(['Mentor Nina', '✓ No accountant', 'Cancel']);
  });

  it('edge: nobody can handle the course: only No accountant and Cancel', async () => {
    params.id = 'H';
    open('T', { courseBilling: [bill('H', null)], courseMembers: [member('H', 'S1')] });
    await render(<CoursePaymentsScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Change accountant' }));
    expect(sheetItems()).toEqual(['✓ No accountant', 'Cancel']);
  });

  it('AC 4: choosing another accountant or nobody saves it; the current one does nothing', async () => {
    const store = open('T');
    await render(<CoursePaymentsScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Change accountant' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Mentor Mo' }));
    expect(store.reassignPaidCourse).toHaveBeenCalledWith('A', 'M2');
    await fireEvent.press(screen.getByRole('button', { name: 'Change accountant' }));
    await fireEvent.press(screen.getByRole('button', { name: 'No accountant' }));
    expect(store.reassignPaidCourse).toHaveBeenLastCalledWith('A', null);
    await fireEvent.press(screen.getByRole('button', { name: 'Change accountant' }));
    await fireEvent.press(screen.getByRole('button', { name: '✓ Mentor Nina' }));
    expect(store.reassignPaidCourse).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('action-menu')).toBeNull();
  });

  it('AC 6 / AC 8: a refusal shows the database error', async () => {
    // The store's check() turns the database error into its text (the database's message is the English one).
    const err = new Error('Choose an accountant from the list.');
    open('T', { reassignPaidCourse: jest.fn(async () => Promise.reject(err)) });
    await render(<CoursePaymentsScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Change accountant' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Mentor Mo' }));
    expect(await screen.findByText('Choose an accountant from the list.')).toBeTruthy();
  });

  it('Russian texts', async () => {
    open('T', {}, 'ru');
    await render(
      <LanguageProvider>
        <CoursePaymentsScreen />
      </LanguageProvider>,
    );
    expect(screen.getByTestId('payments-accountant').props.children).toBe('Бухгалтер: Mentor Nina');
    await fireEvent.press(screen.getByRole('button', { name: 'Сменить бухгалтера' }));
    expect(sheetItems()).toEqual(['Mentor Mo', '✓ Mentor Nina', 'Без бухгалтера', expect.any(String)]);
  });
});

describe('Profile (AC 2)', () => {
  it('the teacher sees «handled by <name>» or «no accountant» under each paid course', async () => {
    open('T');
    await render(<ProfileScreen />);
    expect(screen.getByTestId('handled-by-A').props.children).toBe('handled by Mentor Nina');
    expect(screen.getByTestId('handled-by-B').props.children).toBe('no accountant');
    expect(screen.getByRole('button', { name: 'Payments for Algebra' })).toBeTruthy();
  });

  it("an accountant's card is unchanged", async () => {
    open('N');
    await render(<ProfileScreen />);
    expect(screen.getByTestId('paid-A')).toBeTruthy();
    expect(screen.queryByTestId('handled-by-A')).toBeNull();
  });
});
