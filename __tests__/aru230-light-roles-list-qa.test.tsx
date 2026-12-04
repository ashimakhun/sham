// ARU-230 QA additions to aru230-light-roles-list.test.tsx: the ⋯ sheet and rows in Russian (AC 16), the sheet header
// without a username, Cancel and the Android back button (onRequestClose) changing nothing (AC 11), a mentor made
// student losing the Accountant mark (AC 12), the request icons disabled while an action runs (AC 13), search keeping
// the block style (AC 17), and the ⋯ on notes / posts / reviews keeping its plain "More actions" label.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import RolesScreen from '@/app/roles';
import { MoreButton } from '@/components/ContentMenu';
import { LanguageProvider } from '@/i18n/LanguageProvider';
import { confirmAction, confirmDestructive } from '@/lib/confirm';
import { colors } from '@/lib/theme';
import type { User } from '@/lib/types';

import { fakeStore, users } from './helpers/fakeStore';
import { setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('@/lib/confirm', () => ({ confirmAction: jest.fn(), confirmDestructive: jest.fn() }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

const destructive = confirmDestructive as jest.Mock;
const flat = (el: { props: { style?: unknown } }) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;
const hidden = { includeHiddenElements: true };
const menuItems = () =>
  screen
    .getAllByRole('button', hidden)
    .filter((b) => /^action-/.test(b.props.testID ?? '') && b.props.testID !== 'action-menu-backdrop')
    .map((b) => b.props.testID);

const pending = { id: 'P', name: 'Pending Pat', status: 'pending', createdAt: '2026-05-01T10:00:00Z' };

function teacher(people: User[], over: Record<string, unknown> = {}, language?: 'en' | 'ru') {
  const me: User = { ...users.T, language };
  const store = fakeStore('T', {
    currentUser: me,
    users: people,
    getUser: (id: string) => people.find((u) => u.id === id),
    courses: [],
    memberUsernames: { T: 'tess', N: 'nina', S1: 'sam' },
    setAccountant: jest.fn(async () => {}),
    setUserRole: jest.fn(async () => {}),
    ...over,
  } as never);
  setStore(store);
  return store;
}
const base: User[] = [users.T, { ...users.N, isAccountant: true }, { ...users.M2, isAccountant: true }, users.S1, users.S2];

beforeEach(() => jest.clearAllMocks());

describe('AC 16: Russian', () => {
  const ru = () =>
    render(
      <LanguageProvider>
        <RolesScreen />
      </LanguageProvider>,
    );

  it('row marks, ⋯ labels and the student sheet read in Russian', async () => {
    teacher(base, {}, 'ru');
    await ru();
    expect(screen.getByTestId('accountant-mark-N')).toHaveTextContent(' · Бухгалтер');
    expect(screen.getByTestId('accountant-mark-M2')).toHaveTextContent('Бухгалтер');
    expect(screen.getByTestId('accountant-mark-M2')).not.toHaveTextContent('·');
    expect(screen.getByLabelText('Mentor Nina, ментор, @nina, Бухгалтер') /* ARU-236: role after the name */).toBeTruthy();
    expect(screen.getByTestId('user-menu-S1').props.accessibilityLabel).toBe('Другие действия: Student Sam');
    await fireEvent.press(screen.getByTestId('user-menu-S1'));
    const sheet = screen.getByTestId('action-menu');
    expect(within(sheet).getByText('Сделать ментором')).toBeTruthy();
    expect(within(sheet).getByText('Сбросить пароль')).toBeTruthy();
    expect(within(sheet).getByText('Отмена')).toBeTruthy();
    expect(within(sheet).queryByText(/Make|Reset|Cancel/)).toBeNull();
  });

  it('the mentor sheet: «Сделать студентом» and Accountant on / off by state', async () => {
    teacher([...base, users.M], {}, 'ru');
    await ru();
    await fireEvent.press(screen.getByTestId('user-menu-M'));
    expect(within(screen.getByTestId('action-menu')).getByText('Сделать студентом')).toBeTruthy();
    expect(within(screen.getByTestId('action-menu')).getByText('Сделать бухгалтером')).toBeTruthy();
    await fireEvent.press(within(screen.getByTestId('action-menu')).getByLabelText('Отмена'));
    await fireEvent.press(screen.getByTestId('user-menu-N'));
    expect(within(screen.getByTestId('action-menu')).getByText('Снять роль бухгалтера')).toBeTruthy();
  });
});

describe('AC 5 / 11: the sheet', () => {
  it('a person without a username: the header shows the name only', async () => {
    teacher(base);
    await render(<RolesScreen />);
    await fireEvent.press(screen.getByTestId('user-menu-S2'));
    const header = screen.getByTestId('action-menu-header');
    expect(within(header).getByText('Student Sue')).toBeTruthy();
    expect(within(header).queryByText(/^@/)).toBeNull();
  });

  it('Cancel closes the sheet and changes nothing', async () => {
    const store = teacher(base);
    await render(<RolesScreen />);
    await fireEvent.press(screen.getByTestId('user-menu-N'));
    await fireEvent.press(within(screen.getByTestId('action-menu')).getByLabelText('Cancel'));
    expect(screen.queryByTestId('action-menu')).toBeNull();
    expect(store.setAccountant).not.toHaveBeenCalled();
    expect(store.setUserRole).not.toHaveBeenCalled();
    expect(destructive).not.toHaveBeenCalled();
  });

  it('the Android back button (onRequestClose) closes the sheet and changes nothing', async () => {
    const store = teacher(base);
    await render(<RolesScreen />);
    await fireEvent.press(screen.getByTestId('user-menu-S1'));
    // The Modal around the sheet: the nearest ancestor with onRequestClose.
    let n = screen.getByTestId('action-menu') as { parent?: unknown; props: { onRequestClose?: () => void } } | null;
    while (n && !n.props.onRequestClose) n = (n.parent ?? null) as typeof n;
    expect(n).toBeTruthy();
    await act(async () => n!.props.onRequestClose!());
    expect(screen.queryByTestId('action-menu')).toBeNull();
    expect(store.setUserRole).not.toHaveBeenCalled();
  });

  it('the sheet is for the person whose ⋯ was pressed (opening another switches the items)', async () => {
    teacher(base);
    await render(<RolesScreen />);
    await fireEvent.press(screen.getByTestId('user-menu-N'));
    expect(menuItems()).toEqual(['action-make-student', 'action-accountant-off', 'action-reset-password']);
    await fireEvent.press(screen.getByTestId('action-menu-backdrop'));
    await fireEvent.press(screen.getByTestId('user-menu-S1'));
    expect(menuItems()).toEqual(['action-make-mentor', 'action-reset-password']);
    expect(within(screen.getByTestId('action-menu-header')).getByText('Student Sam')).toBeTruthy();
  });
});

describe('AC 12: after a role change', () => {
  it('a mentor with Accountant on, once a student, shows no mark and no Accountant item', async () => {
    teacher([users.T, { ...users.N, role: 'student', isAccountant: true }, users.S1]);
    await render(<RolesScreen />);
    expect(screen.queryByTestId('accountant-mark-N')).toBeNull();
    expect(screen.getByLabelText('Mentor Nina, student, @nina')).toBeTruthy(); // ARU-236: read with the new role
    await fireEvent.press(screen.getByTestId('user-menu-N'));
    expect(menuItems()).toEqual(['action-make-mentor', 'action-reset-password']);
  });
});

describe('AC 13 / 14: requests while an action runs', () => {
  it('accept and reject icons are disabled while Accountant saves, and enabled after', async () => {
    let done: () => void = () => {};
    teacher(base, { accessRequests: [pending], setAccountant: jest.fn(() => new Promise<void>((r) => (done = r))) });
    await render(<RolesScreen />);
    expect(screen.getByTestId('accept-request-P').props.accessibilityState).toEqual({ disabled: false });
    await fireEvent.press(screen.getByTestId('user-menu-N'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('action-accountant-off'));
    });
    expect(screen.getByTestId('accept-request-P').props.accessibilityState).toEqual({ disabled: true });
    expect(screen.getByTestId('reject-request-P').props.accessibilityState).toEqual({ disabled: true });
    await act(async () => done());
    await waitFor(() => expect(screen.getByTestId('accept-request-P').props.accessibilityState).toEqual({ disabled: false }));
  });

  it('the request row uses the same block style as the people rows', async () => {
    teacher(base, { accessRequests: [pending] });
    await render(<RolesScreen />);
    expect(flat(screen.getByTestId('request-P'))).toMatchObject({ backgroundColor: colors.card, borderTopLeftRadius: 12 });
  });
});

describe('AC 17: search', () => {
  it('a filtered section is still one block: its first shown row is rounded on top, the next has no top border', async () => {
    teacher([users.T, { ...users.N, isAccountant: true }, users.M2, users.S1, users.S2]);
    await render(<RolesScreen />);
    await fireEvent.changeText(screen.getByLabelText('Search users'), 'Student');
    expect(screen.queryByTestId('user-N')).toBeNull();
    const first = flat(screen.getByTestId('user-S1'));
    const second = flat(screen.getByTestId('user-S2'));
    expect([first.borderTopLeftRadius, second.borderTopLeftRadius].sort()).toEqual([0, 12]);
    expect([first.borderBottomLeftRadius, second.borderBottomLeftRadius].sort()).toEqual([0, 12]);
  });

  it('a single match is rounded on all corners', async () => {
    teacher(base);
    await render(<RolesScreen />);
    await fireEvent.changeText(screen.getByLabelText('Search users'), '@sam');
    expect(flat(screen.getByTestId('user-S1'))).toMatchObject({ borderTopLeftRadius: 12, borderBottomLeftRadius: 12 });
  });
});

describe('regression: other ⋯ buttons', () => {
  it('MoreButton without a label keeps "More actions" and full opacity', async () => {
    await render(<MoreButton onPress={() => {}} testID="content-menu-x" />);
    const b = screen.getByTestId('content-menu-x');
    expect(b.props.accessibilityLabel).toBe('More actions');
    expect(flat(b).opacity).toBeUndefined();
  });
});
