// ARU-22: the "Make mentor" / "Make student" buttons on Manage roles have side padding, so the label sits inside
// the tinted background instead of touching or running past its edges. ARU-230 replaced them with one ⋯ button.
import { render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import RolesScreen from '@/app/roles';

import { fakeStore } from './helpers/fakeStore';
import { setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('@/lib/confirm', () => ({ confirmDestructive: jest.fn() }));

beforeEach(() => jest.clearAllMocks());

// ARU-230: the row buttons moved into the ⋯ sheet. What ARU-22 protected still holds for the ⋯ button: it keeps
// its touch area and never shrinks; the name column takes the leftover width instead.
it.each(['S1', 'M2'])('the %s row ⋯ button keeps a touch area of at least 44 × 44', async (id) => {
  setStore(fakeStore('T'));
  await render(<RolesScreen />);
  const button = within(screen.getByTestId(`user-${id}`)).getByTestId(`user-menu-${id}`);
  const s = StyleSheet.flatten(button.props.style) as Record<string, number | undefined>;
  expect(s.minWidth ?? s.width ?? 0).toBeGreaterThanOrEqual(44);
  expect(s.minHeight ?? s.height ?? 0).toBeGreaterThanOrEqual(44);
});

it('the row ⋯ button does not shrink: the name column takes the leftover width instead', async () => {
  setStore(fakeStore('T'));
  await render(<RolesScreen />);
  const button = within(screen.getByTestId('user-S1')).getByTestId('user-menu-S1');
  const s = StyleSheet.flatten(button.props.style) as { flexShrink?: number };
  expect(s.flexShrink ?? 0).toBe(0);
});
