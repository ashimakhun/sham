// ARU-232: one accountant per paid course (app side). Rules are tested in
// supabase/tests/aru232_one_accountant_per_course.test.sql. Accountants M and N, teacher T, student S1.
// A is M's, B is N's, C is free (no accountant), D is unpaid.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Alert, StyleSheet } from 'react-native';

import ProfileScreen from '@/app/(tabs)/profile';
import CoursePaymentsScreen from '@/app/accountant/[id]';
import SelectPaidCoursesScreen from '@/app/accountant/courses';
import { dbErrorMessage } from '@/i18n';
import { accountantOf, billingOwnership, ownBilling } from '@/lib/billing';
import type { Course, CourseBilling, User } from '@/lib/types';

import { courseA, courseB, fakeStore, member, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const M: User = { ...users.M, isAccountant: true };
const N: User = { ...users.N, isAccountant: true };
const courseC: Course = { id: 'C', title: 'Chemistry', description: '', createdById: 'T', createdAt: '2026-10-03T10:00:00.000Z' };
const courseD: Course = { id: 'D', title: 'Drawing', description: '', createdById: 'T', createdAt: '2026-10-04T10:00:00.000Z' };
const bill = (courseId: string, accountantId: string | null, startDay = 1, endDay = 5): CourseBilling => ({
  courseId,
  startDay,
  endDay,
  selectedById: 'M',
  selectedAt: '2026-11-01T10:00:00.000Z',
  accountantId,
});
const billing = [bill('A', 'M'), bill('B', 'N', 2, 6), bill('C', null, 3, 7)];
const allUsers = Object.values({ ...users, M, N });
function open(who: 'M' | 'N' | 'T' | 'S1', over: Record<string, unknown> = {}) {
  const base = fakeStore(who, {
    courses: [courseA, courseB, courseC, courseD],
    courseBilling: billing,
    courseMembers: [member('A', 'S1'), member('B', 'S1'), member('C', 'S1')],
    ...over,
  } as never);
  const me = allUsers.find((u) => u.id === who)!;
  const store = { ...base, currentUser: me, users: allUsers, getUser: (id?: string) => allUsers.find((u) => u.id === id) };
  setStore(store);
  return store;
}
const flat = (s: unknown) => StyleSheet.flatten(s as never) ?? {};

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('helpers', () => {
  it('ownership: mine, free, taken; data without the column falls back to the selector', () => {
    expect(billingOwnership(bill('A', 'M'), 'M')).toBe('mine');
    expect(billingOwnership(bill('A', 'M'), 'N')).toBe('taken');
    expect(billingOwnership(bill('C', null), 'M')).toBe('free');
    const old = { ...bill('A', 'M') } as CourseBilling;
    delete old.accountantId;
    expect(accountantOf(old)).toBe('M');
  });
  it('AC 6: an accountant works with their own courses; the teacher with all; others none', () => {
    expect(ownBilling(billing, M).map((b) => b.courseId)).toEqual(['A']);
    expect(ownBilling(billing, N).map((b) => b.courseId)).toEqual(['B']);
    expect(ownBilling(billing, users.T)).toHaveLength(3);
    expect(ownBilling(billing, users.S1)).toEqual([]);
  });
  it('the three new database errors have English and Russian texts', () => {
    for (const [code, ru] of [
      ['billing_taken', 'Этот курс уже ведёт другой бухгалтер.'],
      ['billing_unselect_not_yours', 'Убрать из платных может только бухгалтер этого курса.'],
      ['billing_accountant_only', 'Выбирать платные курсы могут только бухгалтеры.'],
    ]) {
      expect(dbErrorMessage({ message: 'x', code: '42501', hint: `sham:${code}` }, 'ru')).toBe(ru);
    }
  });
});

describe('Select courses (AC 1–4)', () => {
  it('four kinds of card for M', async () => {
    open('M');
    await render(<SelectPaidCoursesScreen />);
    const a = within(screen.getByTestId('select-A'));
    expect(a.getByText('Paid course · Pays 1–5 of each month · handled by you')).toBeTruthy();
    expect(a.getByRole('button', { name: 'Unselect' })).toBeTruthy();

    const c = within(screen.getByTestId('select-C'));
    expect(c.getByText('Paid course · Pays 3–7 of each month · no accountant')).toBeTruthy();
    expect(c.getByRole('button', { name: 'Take over' })).toBeTruthy();
    expect(c.queryByRole('button', { name: 'Unselect' })).toBeNull();

    const bRow = screen.getByTestId('select-B');
    expect(flat(bRow.props.style).opacity).toBe(0.55);
    expect(bRow.props.accessibilityLabel).toBe('Biology, paid course, handled by Mentor Nina');
    expect(within(bRow).getByText('Paid course · handled by Mentor Nina')).toBeTruthy();
    expect(within(bRow).queryByRole('button')).toBeNull();

    expect(within(screen.getByTestId('select-D')).getByRole('button', { name: 'Select' })).toBeTruthy();
  });

  it('AC 2: Take over calls takePaidCourse', async () => {
    const store = open('M');
    await render(<SelectPaidCoursesScreen />);
    await fireEvent.press(within(screen.getByTestId('select-C')).getByRole('button', { name: 'Take over' }));
    await waitFor(() => expect(store.takePaidCourse).toHaveBeenCalledWith('C'));
  });

  it('AC 4: Unselect on own course asks, then unselects', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
      buttons?.find((b) => b.text === 'Unselect')?.onPress?.();
    });
    const store = open('M');
    await render(<SelectPaidCoursesScreen />);
    await fireEvent.press(within(screen.getByTestId('select-A')).getByRole('button', { name: 'Unselect' }));
    await waitFor(() => expect(store.unselectPaidCourse).toHaveBeenCalledWith('A'));
  });

  it('a taken course whose accountant isn\'t loaded never says "undefined"', async () => {
    open('M', { courseBilling: [bill('B', 'GONE')] });
    await render(<SelectPaidCoursesScreen />);
    expect(within(screen.getByTestId('select-B')).getByText('Paid course · Pays 1–5 of each month')).toBeTruthy();
    expect(screen.queryByText(/undefined/)).toBeNull();
  });

  it('AC 5: another accountant was first: the editor closes and the error shows', async () => {
    const store = open('M', {
      selectPaidCourse: jest.fn(async () => {
        throw new Error('Another accountant already handles this course.');
      }),
    });
    await render(<SelectPaidCoursesScreen />);
    await fireEvent.press(within(screen.getByTestId('select-D')).getByRole('button', { name: 'Select' }));
    await fireEvent.press(within(screen.getByTestId('select-D')).getByRole('button', { name: 'Select' }));
    await waitFor(() => expect(store.selectPaidCourse).toHaveBeenCalledWith('D', 1, 5));
    expect(await screen.findByText('Another accountant already handles this course.')).toBeTruthy();
    expect(within(screen.getByTestId('select-D')).queryByLabelText('First day')).toBeNull();
  });
});

describe('payments page (AC 4, AC 7)', () => {
  it('own course: listeners, Change period and Unselect', async () => {
    open('M');
    await render(<CoursePaymentsScreen />);
    expect(screen.getByTestId('payments-header')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unselect' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change period' })).toBeTruthy();
  });

  it('another accountant\'s course: the empty state, no listeners', async () => {
    params.id = 'B';
    open('M');
    await render(<CoursePaymentsScreen />);
    expect(screen.getByText('Another accountant handles this course')).toBeTruthy();
    expect(screen.getByText("Only the course's accountant and the teacher see its payments.")).toBeTruthy();
    expect(screen.queryByTestId('payments-header')).toBeNull();
    expect(screen.queryByText('Student Sam')).toBeNull();
  });

  it('a free course: the empty state', async () => {
    params.id = 'C';
    open('M');
    await render(<CoursePaymentsScreen />);
    expect(screen.getByText('This course has no accountant')).toBeTruthy();
    expect(screen.getByText('Take it over on Select courses.')).toBeTruthy();
  });

  it('the teacher sees every paid course, with no Unselect', async () => {
    params.id = 'C';
    open('T');
    await render(<CoursePaymentsScreen />);
    expect(screen.getByTestId('payments-header')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Unselect' })).toBeNull();
  });
});

describe('Profile Accountant card (AC 6)', () => {
  it('M lists only A', async () => {
    open('M');
    await render(<ProfileScreen />);
    expect(screen.getByTestId('paid-A')).toBeTruthy();
    expect(screen.queryByTestId('paid-B')).toBeNull();
    expect(screen.queryByTestId('paid-C')).toBeNull();
  });

  it('the teacher lists all', async () => {
    open('T');
    await render(<ProfileScreen />);
    for (const id of ['A', 'B', 'C']) expect(screen.getByTestId(`paid-${id}`)).toBeTruthy();
  });
});
