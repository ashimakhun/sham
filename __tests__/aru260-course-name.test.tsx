// ARU-260: Edit course gets a Name section (field + Save) for the course owner and the teacher, first on the screen.
// The server rules (trim, required, owner / teacher only, safe retry) are covered by
// supabase/tests/aru260_course_title.test.sql.
// Teacher T; mentor M owns A ("Algebra"); mentor N owns nothing here; S1 is a listener of A.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import EditCourseScreen from '@/app/courses/[id]/edit';
import { dbErrorMessage } from '@/i18n';
import type { Course } from '@/lib/types';

import { courseA, fakeStore, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const A: Course = { ...courseA };
const forRole = (who: 'T' | 'M' | 'N' | 'S1', over = {}) =>
  fakeStore(who, { courses: [A], courseMembers: [member('A', 'S1')], ...over });

const field = () => screen.getByTestId('edit-course-title');
// ARU-266: the Name section has no Save of its own; the one Save at the bottom of Edit course saves it.
const saveButton = () => screen.getByTestId('edit-course-save');
const isDisabled = (el: ReturnType<typeof saveButton>) => !!el.props.accessibilityState?.disabled;

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('AC 1 / AC 2: who sees the Name section', () => {
  it.each(['T', 'M'] as const)('%s sees the Name field with the current name and the one Save (ARU-266)', async (who) => {
    setStore(forRole(who));
    await render(<EditCourseScreen />);
    expect(screen.getByText('Name')).toBeTruthy();
    expect(field().props.value).toBe('Algebra');
    expect(saveButton()).toBeTruthy();
    // ARU-266 AC 1: one Save for the whole screen, no "Save name".
    expect(screen.getAllByRole('button', { name: 'Save' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Save name' })).toBeNull();
  });

  it('the Name section comes first, before Description', async () => {
    setStore(forRole('T'));
    await render(<EditCourseScreen />);
    const json = JSON.stringify(screen.toJSON());
    expect(json.indexOf('edit-course-title')).toBeGreaterThan(-1);
    expect(json.indexOf('edit-course-title')).toBeLessThan(json.indexOf('Description (optional)'));
  });

  it('the teacher sees it on a hidden course they do not own', async () => {
    setStore(forRole('T', { courses: [{ ...A, hidden: true }] }));
    await render(<EditCourseScreen />);
    expect(field()).toBeTruthy();
  });

  it.each(['N', 'S1'] as const)('%s gets "Not allowed" and no Name section', async (who) => {
    setStore(forRole(who));
    await render(<EditCourseScreen />);
    expect(screen.getByText('Not allowed')).toBeTruthy();
    expect(screen.queryByTestId('edit-course-title')).toBeNull();
  });
});

describe('AC 4 / AC 5: Save button state', () => {
  it('disabled on open, enabled after a change, disabled for the same name with spaces, empty or only spaces', async () => {
    setStore(forRole('M'));
    await render(<EditCourseScreen />);
    expect(isDisabled(saveButton())).toBe(true);
    await fireEvent.changeText(field(), 'Geometry');
    expect(isDisabled(saveButton())).toBe(false);
    await fireEvent.changeText(field(), '  Algebra ');
    expect(isDisabled(saveButton())).toBe(true);
    await fireEvent.changeText(field(), '');
    expect(isDisabled(saveButton())).toBe(true);
    await fireEvent.changeText(field(), '    ');
    expect(isDisabled(saveButton())).toBe(true);
  });

  it('AC 6: a long name can be saved (no length limit)', async () => {
    const store = forRole('M');
    setStore(store);
    await render(<EditCourseScreen />);
    const long = 'Алгебра '.repeat(60).trim();
    await fireEvent.changeText(field(), long);
    await fireEvent.press(saveButton());
    await waitFor(() => expect(store.setCourseTitle).toHaveBeenCalledWith('A', long));
  });
});

describe('AC 3 / AC 8: saving', () => {
  it('saves the trimmed name, shows it, and disables Save', async () => {
    const store = forRole('M');
    setStore(store);
    const view = await render(<EditCourseScreen />);
    await fireEvent.changeText(field(), '  Algebra 2  ');
    await fireEvent.press(saveButton());
    await waitFor(() => expect(store.setCourseTitle).toHaveBeenCalledWith('A', 'Algebra 2'));
    expect(store.setCourseDescription).not.toHaveBeenCalled();
    setStore({ ...store, courses: [{ ...A, title: 'Algebra 2' }], getCourse: () => ({ ...A, title: 'Algebra 2' }) });
    await view.rerender(<EditCourseScreen />);
    await waitFor(() => expect(field().props.value).toBe('Algebra 2'));
    expect(isDisabled(saveButton())).toBe(true);
  });

  it('shows "Saving…", disables the field and the button while saving', async () => {
    let finish: () => void = () => {};
    const store = forRole('M');
    (store.setCourseTitle as jest.Mock).mockImplementation(() => new Promise<void>((r) => (finish = r)));
    setStore(store);
    await render(<EditCourseScreen />);
    await fireEvent.changeText(field(), 'New');
    await fireEvent.press(saveButton());
    const saving = screen.getByRole('button', { name: 'Saving…' });
    expect(isDisabled(saving)).toBe(true);
    expect(field().props.editable).toBe(false);
    await act(async () => finish());
  });

  it('a double tap sends one save', async () => {
    const store = forRole('M');
    setStore(store);
    await render(<EditCourseScreen />);
    await fireEvent.changeText(field(), 'Once');
    const btn = saveButton();
    await act(async () => {
      fireEvent.press(btn);
      fireEvent.press(btn);
    });
    await waitFor(() => expect(store.setCourseTitle).toHaveBeenCalledTimes(1));
  });
});

describe('AC 7: errors', () => {
  it('a failed save shows the error, keeps the typed name, and Save retries', async () => {
    const store = forRole('M');
    (store.setCourseTitle as jest.Mock)
      .mockRejectedValueOnce(new Error('Could not reach the server. Check your connection and try again.'))
      .mockResolvedValueOnce(undefined);
    setStore(store);
    await render(<EditCourseScreen />);
    await fireEvent.changeText(field(), 'Typed');
    await fireEvent.press(saveButton());
    expect(await screen.findByText('Could not reach the server. Check your connection and try again.')).toBeTruthy();
    expect(field().props.value).toBe('Typed');
    await fireEvent.press(saveButton());
    await waitFor(() => expect(store.setCourseTitle).toHaveBeenCalledTimes(2));
  });

  it('the server refusals have Russian texts with the agreed role word', () => {
    expect(dbErrorMessage({ message: 'Only the course owner can change its name.', hint: 'sham:course_title_owner_only' }, 'ru')).toBe(
      'Изменить название курса может только его преподаватель.',
    );
    expect(dbErrorMessage({ message: 'Enter a name for the course.', hint: 'sham:course_title_required' }, 'ru')).toBe(
      'Введите название курса.',
    );
    expect(dbErrorMessage({ message: 'Only the course owner can change its name.', hint: 'sham:course_title_owner_only' }, 'en')).toBe(
      'Only the course owner can change its name.',
    );
  });
});

describe('AC 10: live updates', () => {
  it('a reload while I have not typed shows the new saved name', async () => {
    setStore(forRole('M'));
    const view = await render(<EditCourseScreen />);
    setStore(forRole('M', { courses: [{ ...A, title: 'Renamed by the teacher' }] }));
    await view.rerender(<EditCourseScreen />);
    await waitFor(() => expect(field().props.value).toBe('Renamed by the teacher'));
  });

  it('a reload keeps what I typed', async () => {
    setStore(forRole('M'));
    const view = await render(<EditCourseScreen />);
    await fireEvent.changeText(field(), 'Mine');
    setStore(forRole('M', { courses: [{ ...A, title: 'Other' }] }));
    await view.rerender(<EditCourseScreen />);
    expect(field().props.value).toBe('Mine');
  });

  it('losing ownership hides the section', async () => {
    setStore(forRole('M'));
    const view = await render(<EditCourseScreen />);
    setStore(forRole('M', { courses: [{ ...A, createdById: 'N' }] }));
    await view.rerender(<EditCourseScreen />);
    expect(screen.queryByTestId('edit-course-title')).toBeNull();
  });
});
