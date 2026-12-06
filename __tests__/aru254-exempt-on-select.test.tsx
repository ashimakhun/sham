// ARU-254: on «Выбор курсов» an accountant picks who is exempt from payment while selecting a course, and changes it
// later on their own course's card. Accountants M and N; students S1 (Student Sam), S2 (Student Sue), S3 (Abby
// Student). A is M's (listeners S1, S2, S3; S2 exempt), B is N's, C is free, D is unpaid (listeners S1, S3), E is
// unpaid with no listeners.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';

import SelectPaidCoursesScreen from '@/app/accountant/courses';
import en from '@/i18n/en.json';
import ru from '@/i18n/ru.json';
import type { Course, CourseBilling, User } from '@/lib/types';

import { courseA, courseB, fakeStore, member, users } from './helpers/fakeStore';
import { setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const M: User = { ...users.M, isAccountant: true };
const N: User = { ...users.N, isAccountant: true };
const course = (id: string, title: string): Course => ({
  id,
  title,
  description: '',
  createdById: 'T',
  createdAt: '2026-10-03T10:00:00.000Z',
});
const courseC = course('C', 'Chemistry');
const courseD = course('D', 'Drawing');
const courseE = course('E', 'Economics');
const bill = (courseId: string, accountantId: string | null): CourseBilling => ({
  courseId,
  startDay: 1,
  endDay: 5,
  selectedById: 'M',
  selectedAt: '2026-11-01T10:00:00.000Z',
  accountantId,
});
const allUsers = Object.values({ ...users, M, N });
const members = [
  member('A', 'S1'),
  member('A', 'S2'),
  member('A', 'S3'),
  member('B', 'S1'),
  member('C', 'S1'),
  member('D', 'S1'),
  member('D', 'S3'),
];

function open(over: Record<string, unknown> = {}) {
  const base = fakeStore('M', {
    courses: [courseA, courseB, courseC, courseD, courseE],
    courseBilling: [bill('A', 'M'), bill('B', 'N'), bill('C', null)],
    courseMembers: members,
    paymentExemptions: [{ courseId: 'A', userId: 'S2' }],
    ...over,
  } as never);
  const store = { ...base, currentUser: M, users: allUsers, getUser: (id?: string) => allUsers.find((u) => u.id === id) };
  setStore(store);
  return store;
}
const card = (id: string) => within(screen.getByTestId(`select-${id}`));

beforeEach(() => jest.clearAllMocks());

describe('selecting a course (AC 1–5)', () => {
  it('AC 1: «Выбрать» shows the steppers and every listener A–Z with a switch, all off', async () => {
    open();
    await render(<SelectPaidCoursesScreen />);
    await fireEvent.press(card('D').getByRole('button', { name: 'Select' }));
    expect(card('D').getByLabelText('First day')).toBeTruthy();
    expect(card('D').getByText('Exempt from payment')).toBeTruthy();
    const switches = card('D').getAllByRole('switch');
    expect(switches.map((s) => s.props.accessibilityLabel)).toEqual([
      'Exempt from payment: Abby Student',
      'Exempt from payment: Student Sam',
    ]);
    expect(switches.every((s) => s.props.value === false)).toBe(true);
  });

  it('AC 1 / edge: a course with no listeners says so', async () => {
    open();
    await render(<SelectPaidCoursesScreen />);
    await fireEvent.press(card('E').getByRole('button', { name: 'Select' }));
    expect(card('E').getByText('No listeners yet')).toBeTruthy();
    expect(card('E').queryAllByRole('switch')).toHaveLength(0);
  });

  it('AC 2: selects first, then exempts each switched-on listener, one at a time', async () => {
    const calls: string[] = [];
    const store = open({
      selectPaidCourse: jest.fn(async (id: string, s: number, e: number) => {
        calls.push(`select ${id} ${s}-${e}`);
      }),
      setExempt: jest.fn(async (id: string, user: string, on: boolean) => {
        calls.push(`exempt ${id} ${user} ${on}`);
      }),
    });
    await render(<SelectPaidCoursesScreen />);
    await fireEvent.press(card('D').getByRole('button', { name: 'Select' }));
    await fireEvent(card('D').getByLabelText('Exempt from payment: Student Sam'), 'valueChange', true);
    expect(card('D').getByLabelText('Exempt from payment: Student Sam').props.value).toBe(true);
    await fireEvent.press(card('D').getByRole('button', { name: 'Select' }));
    await waitFor(() => expect(store.setExempt).toHaveBeenCalledTimes(1));
    expect(calls).toEqual(['select D 1-5', 'exempt D S1 true']);
  });

  it('AC 3: no switch on: selected as before, nobody exempted', async () => {
    const store = open();
    await render(<SelectPaidCoursesScreen />);
    await fireEvent.press(card('D').getByRole('button', { name: 'Select' }));
    await fireEvent.press(card('D').getByRole('button', { name: 'Select' }));
    await waitFor(() => expect(store.selectPaidCourse).toHaveBeenCalledWith('D', 1, 5));
    expect(store.setExempt).not.toHaveBeenCalled();
  });

  it('AC 4: «Отмена» saves nothing, and the next selection starts with all switches off', async () => {
    const store = open();
    await render(<SelectPaidCoursesScreen />);
    await fireEvent.press(card('D').getByRole('button', { name: 'Select' }));
    await fireEvent(card('D').getByLabelText('Exempt from payment: Abby Student'), 'valueChange', true);
    await fireEvent.press(card('D').getByRole('button', { name: 'Cancel' }));
    expect(card('D').queryByText('Exempt from payment')).toBeNull();
    expect(store.selectPaidCourse).not.toHaveBeenCalled();
    expect(store.setExempt).not.toHaveBeenCalled();
    await fireEvent.press(card('D').getByRole('button', { name: 'Select' }));
    expect(card('D').getByLabelText('Exempt from payment: Abby Student').props.value).toBe(false);
  });

  it('AC 5: another accountant was first: the error shows and no exemption is written', async () => {
    const store = open({
      selectPaidCourse: jest.fn(async () => {
        throw new Error('Another accountant already handles this course.');
      }),
    });
    await render(<SelectPaidCoursesScreen />);
    await fireEvent.press(card('D').getByRole('button', { name: 'Select' }));
    await fireEvent(card('D').getByLabelText('Exempt from payment: Student Sam'), 'valueChange', true);
    await fireEvent.press(card('D').getByRole('button', { name: 'Select' }));
    expect(await screen.findByText('Another accountant already handles this course.')).toBeTruthy();
    expect(store.setExempt).not.toHaveBeenCalled();
    expect(card('D').queryByText('Exempt from payment')).toBeNull();
  });

  it('AC 11: an exemption failing after selecting shows the error under the card', async () => {
    open({
      setExempt: jest.fn(async () => {
        throw new Error('Network request failed');
      }),
    });
    await render(<SelectPaidCoursesScreen />);
    await fireEvent.press(card('D').getByRole('button', { name: 'Select' }));
    await fireEvent(card('D').getByLabelText('Exempt from payment: Student Sam'), 'valueChange', true);
    await fireEvent.press(card('D').getByRole('button', { name: 'Select' }));
    expect(await card('D').findByText('Network request failed')).toBeTruthy();
  });
});

describe('own course card (AC 6–8, AC 10)', () => {
  it('AC 6: the count of exempt current listeners; none: no line', async () => {
    open({
      paymentExemptions: [
        { courseId: 'A', userId: 'S2' },
        { courseId: 'A', userId: 'S3' },
        { courseId: 'A', userId: 'GONE' }, // not a current listener: not counted
      ],
    });
    const view = await render(<SelectPaidCoursesScreen />);
    expect(card('A').getByText('Exempt from payment: 2')).toBeTruthy();
    open({ paymentExemptions: [] });
    await view.rerender(<SelectPaidCoursesScreen />);
    expect(screen.queryByTestId('exempt-count-A')).toBeNull();
  });

  it('AC 7: «Изменить освобождения» opens the list with the saved state; Unselect is hidden meanwhile', async () => {
    open();
    await render(<SelectPaidCoursesScreen />);
    expect(card('A').getByRole('button', { name: 'Unselect' })).toBeTruthy();
    await fireEvent.press(card('A').getByRole('button', { name: 'Change exemptions' }));
    expect(card('A').getByLabelText('Exempt from payment: Student Sue').props.value).toBe(true);
    expect(card('A').getByLabelText('Exempt from payment: Student Sam').props.value).toBe(false);
    expect(card('A').getByLabelText('Exempt from payment: Abby Student').props.value).toBe(false);
    expect(card('A').queryByRole('button', { name: 'Unselect' })).toBeNull();
    expect(card('A').queryByRole('button', { name: 'Change exemptions' })).toBeNull();
  });

  it('AC 8: «Сохранить» writes only the changes; the list closes', async () => {
    const store = open();
    await render(<SelectPaidCoursesScreen />);
    await fireEvent.press(card('A').getByRole('button', { name: 'Change exemptions' }));
    await fireEvent(card('A').getByLabelText('Exempt from payment: Student Sue'), 'valueChange', false);
    await fireEvent(card('A').getByLabelText('Exempt from payment: Abby Student'), 'valueChange', true);
    await fireEvent.press(card('A').getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(store.setExempt).toHaveBeenCalledTimes(2));
    expect(store.setExempt).toHaveBeenNthCalledWith(1, 'A', 'S3', true);
    expect(store.setExempt).toHaveBeenNthCalledWith(2, 'A', 'S2', false);
    expect(card('A').queryByText('Exempt from payment')).toBeNull();
  });

  it('AC 8: compares with the exemptions at save time, so a change made meanwhile is kept', async () => {
    const store = open();
    const view = await render(<SelectPaidCoursesScreen />);
    await fireEvent.press(card('A').getByRole('button', { name: 'Change exemptions' }));
    // The teacher clears S2 on the payments page while the list is open; M touches only S1.
    open({ paymentExemptions: [], setExempt: store.setExempt });
    await view.rerender(<SelectPaidCoursesScreen />);
    expect(card('A').getByLabelText('Exempt from payment: Student Sue').props.value).toBe(false); // follows live
    await fireEvent(card('A').getByLabelText('Exempt from payment: Student Sam'), 'valueChange', true);
    await fireEvent.press(card('A').getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(store.setExempt).toHaveBeenCalled());
    expect(store.setExempt).toHaveBeenCalledTimes(1);
    expect(store.setExempt).toHaveBeenCalledWith('A', 'S1', true);
  });

  it('AC 8: «Отмена» changes nothing', async () => {
    const store = open();
    await render(<SelectPaidCoursesScreen />);
    await fireEvent.press(card('A').getByRole('button', { name: 'Change exemptions' }));
    await fireEvent(card('A').getByLabelText('Exempt from payment: Student Sue'), 'valueChange', false);
    await fireEvent.press(card('A').getByRole('button', { name: 'Cancel' }));
    expect(store.setExempt).not.toHaveBeenCalled();
    expect(card('A').getByRole('button', { name: 'Unselect' })).toBeTruthy();
  });

  it('AC 10: another accountant\'s course and a free course have no exemption line, button or list', async () => {
    open({ paymentExemptions: [{ courseId: 'B', userId: 'S1' }, { courseId: 'C', userId: 'S1' }] });
    await render(<SelectPaidCoursesScreen />);
    for (const id of ['B', 'C']) {
      expect(card(id).queryByText(/Exempt from payment/)).toBeNull();
      expect(card(id).queryByRole('button', { name: 'Change exemptions' })).toBeNull();
    }
  });
});

it('AC 12: the new texts exist in English and Russian', () => {
  const keys = ['accountant.exemptListTitle', 'accountant.exemptCount', 'accountant.changeExemptions', 'accountant.exemptSwitchLabel'];
  for (const k of keys) {
    expect((en as Record<string, string>)[k]).toBeTruthy();
    expect((ru as Record<string, string>)[k]).toBeTruthy();
  }
  expect((ru as Record<string, string>)['accountant.exemptSwitchLabel']).toBe('Освободить от оплаты: {name}');
  expect((ru as Record<string, string>)['accountant.exemptCount']).toBe('Освобождены от оплаты: {count}');
});
