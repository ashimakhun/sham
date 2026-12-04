// ARU-230: Manage roles as a light list: one block per section, no role badges, and one ⋯ menu per person for Make
// mentor / Make student, Accountant on/off and Reset password.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import RolesScreen from '@/app/roles';
import { listGroupItemStyle } from '@/components/ListGroup';
import { confirmAction, confirmDestructive } from '@/lib/confirm';
import { colors } from '@/lib/theme';
import type { User } from '@/lib/types';

import { courseA, fakeStore, users } from './helpers/fakeStore';
import { setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('@/lib/confirm', () => ({ confirmAction: jest.fn(), confirmDestructive: jest.fn() }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

const destructive = confirmDestructive as jest.Mock;
const confirm = confirmAction as jest.Mock;
const flat = (el: { props: { style?: unknown } }) => StyleSheet.flatten(el.props.style as never) ?? {};
const hidden = { includeHiddenElements: true };

// M owns course A; N is a mentor with Accountant on; M2 has no username.
const people: User[] = [
  users.T,
  users.M,
  { ...users.N, isAccountant: true },
  { ...users.M2, isAccountant: true },
  users.S1,
  users.S2,
];
const memberUsernames = { T: 'tess', M: 'max', N: 'nina', S1: 'sam' };

function teacher(over: Record<string, unknown> = {}) {
  const store = fakeStore('T', {
    users: people,
    getUser: (id: string) => people.find((u) => u.id === id),
    courses: [courseA],
    memberUsernames,
    setAccountant: jest.fn(async () => {}),
    setUserRole: jest.fn(async () => {}),
    makeResetCode: jest.fn(async () => ({ code: 'ABCD-EFGH-JKMN-PQRS', expiresAt: '2026-05-13T09:05:00Z' })),
    ...over,
  } as never);
  setStore(store);
  return store;
}

const menuItems = () =>
  screen.getAllByRole('button', hidden).filter((b) => /^action-/.test(b.props.testID ?? '') && b.props.testID !== 'action-menu-backdrop').map((b) => b.props.testID);

beforeEach(() => jest.clearAllMocks());

describe('the shared list style (AC 1)', () => {
  it('first, middle and last rows: one block with hairline dividers, rounded only at the ends', () => {
    expect(listGroupItemStyle(0, 1)).toMatchObject({ borderTopLeftRadius: 12, borderBottomRightRadius: 12 });
    expect(listGroupItemStyle(0, 3)).toMatchObject({ borderTopLeftRadius: 12, borderBottomLeftRadius: 0 });
    expect(listGroupItemStyle(1, 3)).toMatchObject({ borderTopWidth: 0, borderTopLeftRadius: 0, borderBottomLeftRadius: 0 });
    expect(listGroupItemStyle(2, 3)).toMatchObject({ borderTopWidth: 0, borderBottomLeftRadius: 12 });
    expect(listGroupItemStyle(1, 3).borderBottomWidth).toBe(StyleSheet.hairlineWidth);
    expect(listGroupItemStyle(1, 3).backgroundColor).toBe(colors.card);
  });
});

describe('rows (AC 1–4, 15)', () => {
  it('no role badges, switches or buttons other than ⋯; the teacher has no ⋯', async () => {
    teacher();
    await render(<RolesScreen />);
    expect(screen.queryByText('Mentor')).toBeNull();
    expect(screen.queryByText('Student')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByText('Make mentor')).toBeNull();
    expect(screen.queryByTestId('user-menu-T')).toBeNull();
    for (const id of ['M', 'N', 'M2', 'S1', 'S2']) expect(screen.getByTestId(`user-menu-${id}`)).toBeTruthy();
  });

  it('second line: @username, plus " · Accountant" in the theme colour; Accountant alone without a username', async () => {
    teacher();
    await render(<RolesScreen />);
    expect(screen.getByTestId('username-N')).toHaveTextContent('@nina');
    expect(screen.getByTestId('accountant-mark-N')).toHaveTextContent(' · Accountant');
    expect(flat(screen.getByTestId('accountant-mark-N')).color).toBe(colors.primary);
    expect(screen.getByTestId('accountant-mark-M2')).toHaveTextContent('Accountant');
    expect(screen.getByTestId('accountant-mark-M2')).not.toHaveTextContent('·');
    expect(screen.queryByTestId('accountant-mark-M')).toBeNull();
    expect(screen.queryByTestId('username-S2')).toBeNull();
  });

  it('rows of a section touch (no card per person) and the ⋯ is labelled with the name, 44 pt', async () => {
    teacher();
    await render(<RolesScreen />);
    const first = flat(screen.getByTestId('user-M'));
    expect(first).toMatchObject({ backgroundColor: colors.card, borderTopLeftRadius: 12 });
    expect(flat(screen.getByTestId('user-N')).borderTopWidth).toBe(0);
    const more = screen.getByTestId('user-menu-S1');
    expect(more.props.accessibilityLabel).toBe('More actions for Student Sam');
    expect(flat(more)).toMatchObject({ minWidth: 44, minHeight: 44 });
    expect(screen.getByLabelText('Mentor Nina, mentor, @nina, Accountant') /* ARU-236: role after the name */).toBeTruthy();
  });
});

describe('the ⋯ sheet (AC 5–11)', () => {
  it('student: header with name and @username; Make mentor, Reset password', async () => {
    teacher();
    await render(<RolesScreen />);
    await fireEvent.press(screen.getByTestId('user-menu-S1'));
    const header = screen.getByTestId('action-menu-header');
    expect(within(header).getByText('Student Sam')).toBeTruthy();
    expect(within(header).getByText('@sam')).toBeTruthy();
    expect(menuItems()).toEqual(['action-make-mentor', 'action-reset-password']);
  });

  it('mentor: Make student, Turn on / off Accountant by state, Reset password', async () => {
    teacher();
    await render(<RolesScreen />);
    await fireEvent.press(screen.getByTestId('user-menu-M'));
    expect(menuItems()).toEqual(['action-make-student', 'action-accountant-on', 'action-reset-password']);
    await fireEvent.press(within(screen.getByTestId('action-menu')).getByLabelText('Cancel'));
    await fireEvent.press(screen.getByTestId('user-menu-N'));
    expect(menuItems()).toEqual(['action-make-student', 'action-accountant-off', 'action-reset-password']);
  });

  it('Make mentor closes the sheet, asks as today, then sets the role', async () => {
    const store = teacher();
    destructive.mockResolvedValue(true);
    await render(<RolesScreen />);
    await fireEvent.press(screen.getByTestId('user-menu-S1'));
    await fireEvent.press(screen.getByTestId('action-make-mentor'));
    expect(screen.queryByTestId('action-menu')).toBeNull();
    await waitFor(() => expect(store.setUserRole).toHaveBeenCalledWith('S1', 'mentor'));
    expect(destructive).toHaveBeenCalledWith('Make mentor', expect.stringContaining('Student Sam'), 'Make mentor');
  });

  it('cancelling the confirmation changes nothing', async () => {
    const store = teacher();
    destructive.mockResolvedValue(false);
    await render(<RolesScreen />);
    await fireEvent.press(screen.getByTestId('user-menu-S2'));
    await fireEvent.press(screen.getByTestId('action-make-mentor'));
    await waitFor(() => expect(destructive).toHaveBeenCalled());
    expect(store.setUserRole).not.toHaveBeenCalled();
  });

  it('AC 8: a mentor who owns courses gets today\'s error, no confirmation', async () => {
    const store = teacher();
    await render(<RolesScreen />);
    await fireEvent.press(screen.getByTestId('user-menu-M'));
    await fireEvent.press(screen.getByTestId('action-make-student'));
    expect(await screen.findByText(/Mentor Max owns 1 course\(s\): Algebra/)).toBeTruthy();
    expect(destructive).not.toHaveBeenCalled();
    expect(store.setUserRole).not.toHaveBeenCalled();
  });

  it('AC 10: Accountant on / off at once, without a confirmation', async () => {
    const store = teacher();
    await render(<RolesScreen />);
    await fireEvent.press(screen.getByTestId('user-menu-M'));
    await fireEvent.press(screen.getByTestId('action-accountant-on'));
    await waitFor(() => expect(store.setAccountant).toHaveBeenCalledWith('M', true));
    await fireEvent.press(screen.getByTestId('user-menu-N'));
    await fireEvent.press(screen.getByTestId('action-accountant-off'));
    await waitFor(() => expect(store.setAccountant).toHaveBeenCalledWith('N', false));
    expect(destructive).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('AC 10: a failed Accountant change shows the error above the list', async () => {
    teacher({ setAccountant: jest.fn(async () => Promise.reject(new Error('Network request failed'))) });
    await render(<RolesScreen />);
    await fireEvent.press(screen.getByTestId('user-menu-M'));
    await fireEvent.press(screen.getByTestId('action-accountant-on'));
    expect(await screen.findByText('Network request failed')).toBeTruthy();
  });

  it('AC 9: Reset password runs today\'s flow; no username gets today\'s error', async () => {
    const store = teacher();
    confirm.mockResolvedValue(true);
    await render(<RolesScreen />);
    await fireEvent.press(screen.getByTestId('user-menu-S1'));
    await fireEvent.press(screen.getByTestId('action-reset-password'));
    expect(await screen.findByTestId('reset-code-sheet')).toBeTruthy();
    expect(store.makeResetCode).toHaveBeenCalledWith('S1');
  });

  it('AC 9: a person without a username is told so', async () => {
    const store = teacher();
    await render(<RolesScreen />);
    await fireEvent.press(screen.getByTestId('user-menu-S2'));
    await fireEvent.press(screen.getByTestId('action-reset-password'));
    expect(await screen.findByText(/Student Sue.*username/i)).toBeTruthy();
    expect(store.makeResetCode).not.toHaveBeenCalled();
  });

  it('AC 11: Cancel and the backdrop close the sheet and change nothing', async () => {
    const store = teacher();
    await render(<RolesScreen />);
    await fireEvent.press(screen.getByTestId('user-menu-M'));
    await fireEvent.press(screen.getByTestId('action-menu-backdrop'));
    expect(screen.queryByTestId('action-menu')).toBeNull();
    expect(store.setAccountant).not.toHaveBeenCalled();
    expect(store.setUserRole).not.toHaveBeenCalled();
  });

  it('AC 13: every ⋯ is disabled while an action runs, and enabled again after', async () => {
    let finish: (ok: boolean) => void = () => {};
    destructive.mockImplementation(() => new Promise((r) => (finish = r)));
    teacher();
    await render(<RolesScreen />);
    await fireEvent.press(screen.getByTestId('user-menu-S1'));
    await fireEvent.press(screen.getByTestId('action-make-mentor'));
    for (const id of ['M', 'S2']) expect(screen.getByTestId(`user-menu-${id}`).props.accessibilityState).toEqual({ disabled: true });
    await act(async () => finish(false));
    expect(screen.getByTestId('user-menu-M').props.accessibilityState).toEqual({ disabled: false });
  });
});
