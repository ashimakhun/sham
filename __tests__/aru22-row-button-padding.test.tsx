// ARU-22: the "Make mentor" / "Make student" buttons on Manage roles have side padding, so the label sits inside
// the tinted background instead of touching or running past its edges.
import { render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import RolesScreen from '@/app/roles';

import { fakeStore } from './helpers/fakeStore';
import { setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('@/lib/confirm', () => ({ confirmDestructive: jest.fn() }));

// The nearest ancestor of `node` that sets a flex value (the row's name column).
const flexColumn = (node: { parent?: unknown; props: { style?: unknown } } | null) => {
  let n = node as { parent?: unknown; props: { style?: unknown } } | null;
  while (n) {
    const s = (StyleSheet.flatten(n.props.style as never) ?? {}) as { flex?: number };
    if (s.flex !== undefined) return s.flex;
    n = (n.parent ?? null) as typeof n;
  }
  return undefined;
};

beforeEach(() => jest.clearAllMocks());

// ARU-230: the row buttons became one ⋯ per person (the actions moved into its sheet). ARU-22's intent stays:
// the row's control keeps its size (at least 44 × 44) and the name column takes the leftover width.
it.each(['S1', 'M2'])('the %s row ⋯ keeps a 44 × 44 touch area', async (id) => {
  setStore(fakeStore('T'));
  await render(<RolesScreen />);
  const more = within(screen.getByTestId(`user-${id}`)).getByTestId(`user-menu-${id}`);
  const s = StyleSheet.flatten(more.props.style) as { minWidth?: number; minHeight?: number };
  expect(s.minWidth).toBeGreaterThanOrEqual(44);
  expect(s.minHeight).toBeGreaterThanOrEqual(44);
});

it('the ⋯ does not shrink: the name column takes the leftover width instead', async () => {
  setStore(fakeStore('T'));
  await render(<RolesScreen />);
  const name = within(screen.getByTestId('user-S1')).getByText('Student Sam');
  expect(flexColumn(name)).toBe(1);
});
