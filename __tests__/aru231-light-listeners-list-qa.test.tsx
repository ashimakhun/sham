// QA ARU-231: gaps in aru231-light-listeners-list.test.tsx.
// - Russian: the group headers, the count, the ⋯ label, the sheet items and the unchanged remove confirmation;
// - AC 15: the ⋯ is 44 × 44 pt, the group headers are headers, the row is read as name, date and the checker line;
// - AC 9: the sheet header and the ⋯ label of an unknown account name it as the row does;
// - AC 1 / AC 7: every viewer gets the groups; the teacher sees the checker line; a teacher-owned course;
// - edge cases: a live role change moves a person to the other group; losing the right hides every ⋯; the open sheet
//   keeps the items it opened with.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import ListenersScreen from '@/app/courses/[id]/members';
import { LanguageProvider } from '@/i18n/LanguageProvider';
import { confirmDestructive } from '@/lib/confirm';
import type { Course, HomeworkChecker, User } from '@/lib/types';

import { courseA, fakeStore, member, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('@/lib/confirm', () => ({ confirmDestructive: jest.fn() }));

const destructive = confirmDestructive as jest.Mock;
const hidden = { includeHiddenElements: true };

// A is owned by M. Listeners: S1, S2 (students), N, M2 (mentors; M2 checks homework) and a deleted account "GONE".
const members = [member('A', 'S2'), member('A', 'S1'), member('A', 'N'), member('A', 'M2'), member('A', 'GONE')];
const checkers: HomeworkChecker[] = [{ courseId: 'A', userId: 'M2' }];

function storeFor(who: keyof typeof users, lang: 'en' | 'ru' = 'en', over: Record<string, unknown> = {}) {
  const s = fakeStore(who, {
    courseMembers: members,
    homeworkCheckers: checkers,
    countListenerHomework: jest.fn(async () => 0),
    ...over,
  } as never);
  return { ...s, currentUser: { ...users[who], language: lang } as User };
}
const inApp = (ui: React.ReactElement) => <LanguageProvider>{ui}</LanguageProvider>;
const rowIds = (group: 'mentors' | 'students') =>
  within(screen.getByTestId(`listeners-group-${group}`).parent!)
    .queryAllByTestId(/^listener-[A-Z0-9]+$/)
    .map((r) => r.props.testID.slice(9));
const menuItems = () =>
  screen
    .getAllByRole('button', hidden)
    .map((b) => b.props.testID as string | undefined)
    .filter((id): id is string => !!id && /^action-/.test(id) && id !== 'action-menu-backdrop');

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('Russian', () => {
  it('headers, count, ⋯ label and sheet items', async () => {
    setStore(storeFor('M', 'ru'));
    await render(inApp(<ListenersScreen />));
    expect(screen.getByText('СЛУШАТЕЛИ (5)')).toBeTruthy();
    expect(screen.getByTestId('listeners-group-mentors')).toHaveTextContent('МЕНТОРЫ');
    expect(screen.getByTestId('listeners-group-students')).toHaveTextContent('СТУДЕНТЫ');
    expect(screen.getByTestId('listener-menu-S1').props.accessibilityLabel).toBe('Другие действия: Student Sam');
    expect(within(screen.getByTestId('listener-M2')).getByText('Проверяет домашние задания')).toBeTruthy();
    expect(within(screen.getByTestId('listener-S1')).getByText(/^В курсе с /)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('listener-menu-N'));
    expect(screen.getByTestId('action-make-checker')).toHaveTextContent('Назначить проверяющим');
    expect(screen.getByTestId('action-remove-listener')).toHaveTextContent('Убрать из курса');
    expect(within(screen.getByTestId('action-menu')).getByText('Отмена')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('action-menu-backdrop'));

    await fireEvent.press(screen.getByTestId('listener-menu-M2'));
    expect(screen.getByTestId('action-stop-checker')).toHaveTextContent('Снять с проверки');
  });

  it('AC 11: Remove from course opens the confirmation unchanged', async () => {
    destructive.mockResolvedValue(false);
    setStore(storeFor('T', 'ru', { countListenerHomework: jest.fn(async () => 2) }));
    await render(inApp(<ListenersScreen />));
    await fireEvent.press(screen.getByTestId('listener-menu-S1'));
    await fireEvent.press(screen.getByTestId('action-remove-listener'));
    await waitFor(() => expect(destructive).toHaveBeenCalled());
    const [title, message, button] = destructive.mock.calls[0];
    expect(title).toBe('Убрать слушателя');
    expect(button).toBe('Убрать');
    expect(message).toContain('Student Sam');
    expect(message).toContain('2 домашних задания');
  });
});

describe('AC 15: accessibility', () => {
  it('the ⋯ is at least 44 × 44 pt and is a button', async () => {
    setStore(storeFor('M'));
    await render(<ListenersScreen />);
    const more = screen.getByTestId('listener-menu-N');
    expect(more.props.accessibilityRole).toBe('button');
    const style = StyleSheet.flatten(more.props.style) as { minWidth?: number; minHeight?: number; width?: number; height?: number };
    expect(style.minWidth ?? style.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(style.minHeight ?? style.height ?? 0).toBeGreaterThanOrEqual(44);
  });

  it('the busy spinner keeps the 44 pt place, so the row does not jump', async () => {
    let finish: () => void = () => {};
    setStore(storeFor('M', 'en', { setHomeworkChecker: jest.fn(() => new Promise<void>((r) => (finish = r))) }));
    await render(<ListenersScreen />);
    await fireEvent.press(screen.getByTestId('listener-menu-N'));
    await fireEvent.press(screen.getByTestId('action-make-checker'));
    const busy = await screen.findByTestId('listener-busy-N');
    expect(StyleSheet.flatten(busy.props.style)).toMatchObject({ width: 44, height: 44 });
    await act(async () => finish());
  });

  it('group headers are headers; a row reads name, date and the checker line', async () => {
    setStore(storeFor('T'));
    await render(<ListenersScreen />);
    for (const g of ['mentors', 'students']) {
      expect(screen.getByTestId(`listeners-group-${g}`).props.accessibilityRole).toBe('header');
    }
    expect(screen.getByLabelText(/^Mentor Mo, mentor, Added .+, Checks homework$/) /* ARU-236 */).toBeTruthy();
    expect(screen.getByLabelText(/^Mentor Nina, mentor, Added [^,]+$/)).toBeTruthy();
  });

  it('sheet items are read with their visible text', async () => {
    setStore(storeFor('M'));
    await render(<ListenersScreen />);
    await fireEvent.press(screen.getByTestId('listener-menu-N'));
    expect(screen.getByRole('button', { name: 'Make homework checker' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove from course' })).toBeTruthy();
  });
});

describe('AC 9: the unknown account', () => {
  it('only Remove from course; the sheet header and the ⋯ label name it as its row does', async () => {
    setStore(storeFor('M'));
    await render(<ListenersScreen />);
    const row = screen.getByTestId('listener-GONE');
    expect(within(row).getByText('Unknown user')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('listener-menu-GONE'));
    expect(menuItems()).toEqual(['action-remove-listener']);
    expect(within(screen.getByTestId('action-menu-header')).getByText('Unknown user')).toBeTruthy();
    expect(screen.getByTestId('listener-menu-GONE').props.accessibilityLabel).toBe('More actions for Unknown user');
  });

  it('Russian: «Другие действия: Неизвестный пользователь», header «Неизвестный пользователь»', async () => {
    setStore(storeFor('M', 'ru'));
    await render(inApp(<ListenersScreen />));
    expect(screen.getByTestId('listener-menu-GONE').props.accessibilityLabel).toBe(
      'Другие действия: Неизвестный пользователь',
    );
    await fireEvent.press(screen.getByTestId('listener-menu-GONE'));
    expect(within(screen.getByTestId('action-menu-header')).getByText('Неизвестный пользователь')).toBeTruthy();
  });
});

describe('AC 1 / AC 7 / AC 8: viewers', () => {
  it.each(['N', 'M2', 'S1'] as const)('%s sees the same groups in the same order', async (who) => {
    setStore(storeFor(who));
    await render(<ListenersScreen />);
    expect(rowIds('mentors')).toEqual(['M2', 'N']);
    expect(rowIds('students')).toEqual(['S1', 'S2', 'GONE']);
  });

  it('the teacher sees the checker line', async () => {
    setStore(storeFor('T'));
    await render(<ListenersScreen />);
    expect(screen.getByTestId('checker-mark-M2')).toBeTruthy();
  });

  it('a teacher-owned course: the teacher gets ⋯ with checker actions, a former owner mentor gets none', async () => {
    const tc: Course = { ...courseA, createdById: 'T' };
    setStore(storeFor('T', 'en', { courses: [tc] }));
    const view = await render(<ListenersScreen />);
    await fireEvent.press(screen.getByTestId('listener-menu-M2'));
    expect(menuItems()).toEqual(['action-stop-checker', 'action-remove-listener']);
    setStore(storeFor('M', 'en', { courses: [tc] }));
    await view.rerender(<ListenersScreen />);
    expect(screen.queryByTestId(/^listener-menu-/)).toBeNull();
  });
});

describe('edge cases', () => {
  it('a mentor made a student moves to the Students group live; the MENTORS header hides when empty', async () => {
    setStore(storeFor('M', 'en', { courseMembers: [member('A', 'N'), member('A', 'S1')] }));
    const view = await render(<ListenersScreen />);
    expect(rowIds('mentors')).toEqual(['N']);
    const nAsStudent = { ...users.N, role: 'student' as const };
    const s = storeFor('M', 'en', { courseMembers: [member('A', 'N'), member('A', 'S1')] });
    setStore({ ...s, getUser: (id?: string) => (id === 'N' ? nAsStudent : s.getUser(id)) });
    await view.rerender(<ListenersScreen />);
    expect(screen.queryByTestId('listeners-group-mentors')).toBeNull();
    expect(rowIds('students')).toEqual(['N', 'S1']);
    expect(screen.getByText('LISTENERS (2)')).toBeTruthy();
  });

  it('losing ownership while the page is open hides every ⋯', async () => {
    setStore(storeFor('M'));
    const view = await render(<ListenersScreen />);
    expect(screen.getByTestId('listener-menu-S1')).toBeTruthy();
    setStore(storeFor('M', 'en', { courses: [{ ...courseA, createdById: 'N' }] }));
    await view.rerender(<ListenersScreen />);
    expect(screen.queryByTestId(/^listener-menu-/)).toBeNull();
  });

  it('the open sheet keeps the items it opened with when the checker changes meanwhile', async () => {
    setStore(storeFor('M'));
    const view = await render(<ListenersScreen />);
    await fireEvent.press(screen.getByTestId('listener-menu-N'));
    expect(menuItems()).toEqual(['action-make-checker', 'action-remove-listener']);
    setStore(storeFor('M', 'en', { homeworkCheckers: [...checkers, { courseId: 'A', userId: 'N' }] }));
    await view.rerender(<ListenersScreen />);
    expect(menuItems()).toEqual(['action-make-checker', 'action-remove-listener']);
    // Once closed and reopened, the sheet shows the new state.
    await fireEvent.press(screen.getByTestId('action-menu-backdrop'));
    await fireEvent.press(screen.getByTestId('listener-menu-N'));
    expect(menuItems()).toEqual(['action-stop-checker', 'action-remove-listener']);
  });

  it('a removal error shows under the list; every ⋯ works again', async () => {
    destructive.mockResolvedValue(true);
    setStore(storeFor('M', 'en', { removeListener: jest.fn(async () => Promise.reject(new Error('Network request failed'))) }));
    await render(<ListenersScreen />);
    await fireEvent.press(screen.getByTestId('listener-menu-S1'));
    await fireEvent.press(screen.getByTestId('action-remove-listener'));
    expect(await screen.findByText('Network request failed')).toBeTruthy();
    expect(screen.getByTestId('listener-S1')).toBeTruthy();
    expect(screen.getByTestId('listener-menu-N').props.accessibilityState).toEqual({ disabled: false });
  });
});
