// ARU-230: Manage roles puts every action for a person behind one "⋯" button (testID `user-menu-<id>`) that opens
// the shared ActionMenu sheet. Sheet items render as `action-<key>`: make-mentor, make-student, accountant-on,
// accountant-off, reset-password. These helpers keep the older roles tests readable after the change.
import { fireEvent, screen } from '@testing-library/react-native';

/** The ⋯ button on a person's row. */
export const userMenu = (id: string) => screen.getByTestId(`user-menu-${id}`);

/** The ⋯ button on a person's row, or null (the teacher's own row has none). */
export const queryUserMenu = (id: string) => screen.queryByTestId(`user-menu-${id}`);

/** Opens the ⋯ sheet for a person and returns the sheet. */
export async function openUserMenu(id: string) {
  await fireEvent.press(userMenu(id));
  return screen.getByTestId('action-menu');
}

/** Closes the open ⋯ sheet with its Cancel item (the backdrop is also a "Cancel" button, so take the last one). */
export async function closeUserMenu() {
  const cancels = screen.getAllByRole('button', { name: 'Cancel' });
  await fireEvent.press(cancels[cancels.length - 1]);
}

/** The keys of the items in the open sheet, in order (Cancel has no key). */
export const menuKeys = () =>
  screen.queryAllByTestId(/^action-(?!menu)/).map((n) => (n.props.testID as string).slice('action-'.length));

/** Opens the ⋯ sheet for a person and taps one of its items. */
export async function pressUserAction(
  id: string,
  key: 'make-mentor' | 'make-student' | 'accountant-on' | 'accountant-off' | 'reset-password',
) {
  await openUserMenu(id);
  await fireEvent.press(screen.getByTestId(`action-${key}`));
}

/** Person rows shown on Manage roles, in order (`user-<id>`, not the `user-menu-<id>` buttons). */
export const shownUserIds = () =>
  screen.queryAllByTestId(/^user-(?!menu-)/).map((r) => (r.props.testID as string).slice('user-'.length));
