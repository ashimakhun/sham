// QA ARU-239: gaps in aru239-change-accountant.test.tsx. Rules: supabase/tests/aru239_reassign_paid_course_qa.test.sql.
// - AC 2 in Russian: «ведёт <name>» / «без бухгалтера», muted, under each paid course on the teacher's Profile.
// - AC 3 in Russian: header «Сменить бухгалтера», the course title, Cyrillic names A–Z, «Без бухгалтера», «Отмена».
// - AC 4: after the store reloads with the new accountant, the payments line and the ✓ follow it.
// - AC 6: a mentor without Accountant, a student, a pending mentor and the teacher are never listed.
// - AC 8: when the course stops being paid, the teacher sees «Курс не платный» and no Change accountant link.
// - Mentors who aren't accountants never see the line or the link (only the teacher does).
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import ProfileScreen from '@/app/(tabs)/profile';
import CoursePaymentsScreen from '@/app/accountant/[id]';
import { LanguageProvider } from '@/i18n/LanguageProvider';
import { colors } from '@/lib/theme';
import type { CourseBilling, User } from '@/lib/types';

import { courseA, courseB, fakeStore, member, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('expo-localization', () => ({ getLocales: jest.fn(() => [{ languageTag: 'ru-RU', languageCode: 'ru' }]) }));

const AY: User = { id: 'AY', name: 'Айгерим Сапарова', role: 'mentor', isAccountant: true, accessStatus: 'approved' };
const ER: User = { id: 'ER', name: 'Ержан Нурланов', role: 'mentor', isAccountant: true, accessStatus: 'approved' };
const PEND: User = { id: 'PEND', name: 'Аян Ожидающий', role: 'mentor', isAccountant: true, accessStatus: 'pending' };
const STU: User = { id: 'STU', name: 'Асель Студентка', role: 'student', isAccountant: true, accessStatus: 'approved' };
const bill = (courseId: string, accountantId: string | null): CourseBilling => ({
  courseId,
  startDay: 1,
  endDay: 5,
  selectedById: 'AY',
  selectedAt: '2026-11-01T10:00:00.000Z',
  accountantId,
});
const allUsers = [...Object.values(users), ER, AY, PEND, STU];

function open(who: string, over: Record<string, unknown> = {}, language: 'en' | 'ru' = 'ru') {
  const base = fakeStore('T', {
    courses: [courseA, courseB],
    courseBilling: [bill('A', 'ER'), bill('B', null)],
    courseMembers: [member('A', 'S1')],
    ...over,
  } as never);
  const me = { ...allUsers.find((u) => u.id === who)!, language };
  const store = { ...base, currentUser: me, users: allUsers, getUser: (id?: string) => allUsers.find((u) => u.id === id) };
  setStore(store);
  return store;
}
const inApp = (ui: React.ReactElement) => <LanguageProvider>{ui}</LanguageProvider>;
const sheetItems = () => within(screen.getByTestId('action-menu')).getAllByRole('button').map((b) => b.props.accessibilityLabel);

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('AC 3 / AC 6 in Russian: the sheet', () => {
  it('header, course title, Cyrillic names A–Z with ✓, then «Без бухгалтера» and «Отмена»; non-accountants never listed', async () => {
    open('T');
    await render(inApp(<CoursePaymentsScreen />));
    await fireEvent.press(screen.getByRole('button', { name: 'Сменить бухгалтера' }));
    const header = within(screen.getByTestId('action-menu-header'));
    expect(header.getByText('Сменить бухгалтера')).toBeTruthy();
    expect(header.getByText(courseA.title)).toBeTruthy();
    const items = sheetItems();
    expect(items).toEqual(['Айгерим Сапарова', '✓ Ержан Нурланов', 'Без бухгалтера', 'Отмена']);
    for (const u of [users.M, users.S1, users.T, PEND, STU]) expect(items.join('|')).not.toContain(u.name);
  });
});

describe('AC 1 / AC 4: the payments line follows the store', () => {
  it('after a move the line and the ✓ show the new accountant; after a move to nobody «Без бухгалтера» has the ✓', async () => {
    const store = open('T');
    const view = await render(inApp(<CoursePaymentsScreen />));
    expect(screen.getByTestId('payments-accountant').props.children).toBe('Бухгалтер: Ержан Нурланов');
    await fireEvent.press(screen.getByRole('button', { name: 'Сменить бухгалтера' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Айгерим Сапарова' }));
    expect(store.reassignPaidCourse).toHaveBeenCalledWith('A', 'AY');

    open('T', { courseBilling: [bill('A', 'AY'), bill('B', null)] });
    await view.rerender(inApp(<CoursePaymentsScreen />));
    expect(screen.getByTestId('payments-accountant').props.children).toBe('Бухгалтер: Айгерим Сапарова');
    await fireEvent.press(screen.getByRole('button', { name: 'Сменить бухгалтера' }));
    expect(sheetItems()).toEqual(['✓ Айгерим Сапарова', 'Ержан Нурланов', 'Без бухгалтера', 'Отмена']);

    open('T', { courseBilling: [bill('A', null), bill('B', null)] });
    await view.rerender(inApp(<CoursePaymentsScreen />));
    expect(screen.getByTestId('payments-accountant').props.children).toBe('Без бухгалтера');
  });

  it('AC 8: the course stopped being paid: «Курс не платный», no line, no link', async () => {
    open('T', { courseBilling: [bill('B', null)] });
    await render(inApp(<CoursePaymentsScreen />));
    expect(screen.getByText('Курс не платный')).toBeTruthy();
    expect(screen.queryByTestId('payments-accountant')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Сменить бухгалтера' })).toBeNull();
  });

  it('an accountant handling the course sees neither the line nor the link (Russian)', async () => {
    open('ER');
    await render(inApp(<CoursePaymentsScreen />));
    expect(screen.getByRole('button', { name: 'Изменить период' })).toBeTruthy();
    expect(screen.queryByTestId('payments-accountant')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Сменить бухгалтера' })).toBeNull();
  });
});

describe('AC 2 in Russian: the teacher\'s Profile', () => {
  it('a muted «ведёт <name>» / «без бухгалтера» under each paid course', async () => {
    open('T');
    await render(inApp(<ProfileScreen />));
    const a = screen.getByTestId('handled-by-A');
    expect(a.props.children).toBe('ведёт Ержан Нурланов');
    expect(screen.getByTestId('handled-by-B').props.children).toBe('без бухгалтера');
    expect(StyleSheet.flatten(a.props.style).color).toBe(colors.muted);
  });

  it("the course's accountant sees no such line on their own card", async () => {
    open('ER');
    await render(inApp(<ProfileScreen />));
    expect(screen.getByTestId('paid-A')).toBeTruthy();
    expect(screen.queryByTestId('handled-by-A')).toBeNull();
    expect(screen.queryByText(/^ведёт /)).toBeNull();
  });
});
