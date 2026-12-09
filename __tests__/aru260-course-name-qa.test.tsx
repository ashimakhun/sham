// QA ARU-260: gaps in aru260-course-name.test.tsx: Russian texts (label «Название», «Сохранить название» →
// «Сохранение…»); the Russian owner-only error shows under the field with the typed name kept; a mentor listener and an
// accountant mentor who don't own the course get no Name section; course details, the chat header and the course card
// show the new name for a listener and a non-listener student (AC 3); saving the name also saves the description draft (ARU-266).
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import EditCourseScreen from '@/app/courses/[id]/edit';
import CourseDetailScreen from '@/app/courses/[id]';
import { CourseCard } from '@/components/CourseCard';
import { I18nContext, make } from '@/i18n/context';
import type { Course } from '@/lib/types';

import { courseA, fakeStore, member, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const A: Course = { ...courseA };
const ru = (ui: React.ReactElement) => <I18nContext.Provider value={make('ru')}>{ui}</I18nContext.Provider>;
const field = () => screen.getByTestId('edit-course-title');
const isDisabled = (el: { props: { accessibilityState?: { disabled?: boolean } } }) => !!el.props.accessibilityState?.disabled;

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('QA ARU-260', () => {
  it('Russian: label «Название», the one «Сохранить» (ARU-266) → «Сохранение…» while saving', async () => {
    let finish!: () => void;
    const setCourseTitle = jest.fn(() => new Promise<void>((r) => (finish = r)));
    setStore(fakeStore('M', { courses: [A], courseMembers: [member('A', 'S1')], setCourseTitle }));
    await render(ru(<EditCourseScreen />));
    expect(screen.getByText('Название')).toBeTruthy();
    await fireEvent.changeText(field(), 'Алгебра');
    const save = screen.getByRole('button', { name: 'Сохранить' });
    expect(isDisabled(save)).toBe(false);
    await fireEvent.press(save);
    expect(isDisabled(screen.getByRole('button', { name: 'Сохранение…' }))).toBe(true);
    expect(setCourseTitle).toHaveBeenCalledWith('A', 'Алгебра');
    await act(async () => finish());
  });

  it('AC 7: the Russian owner-only error shows under the field and the typed name stays', async () => {
    const setCourseTitle = jest.fn(async () => {
      throw new Error('Изменить название курса может только его преподаватель.');
    });
    setStore(fakeStore('M', { courses: [A], courseMembers: [member('A', 'S1')], setCourseTitle }));
    await render(ru(<EditCourseScreen />));
    await fireEvent.changeText(field(), 'Моё название');
    await fireEvent.press(screen.getByRole('button', { name: 'Сохранить' }));
    expect(screen.getByText('Изменить название курса может только его преподаватель.')).toBeTruthy();
    expect(field().props.value).toBe('Моё название');
  });

  it.each([
    ['a mentor listener who does not own the course', 'M2' as const, {}],
    ['an accountant mentor who does not own the course', 'N' as const, { isAccountant: true }],
  ])('AC 2: %s gets no Name section', async (_label, who, extra) => {
    setStore({
      ...fakeStore(who, { courses: [A], courseMembers: [member('A', 'S1'), member('A', 'M2')] }),
      currentUser: { ...users[who], ...extra },
    });
    await render(<EditCourseScreen />);
    expect(screen.queryByTestId('edit-course-title')).toBeNull();
  });

  // ARU-266 AC 5: the one Save now sends the typed description together with the name.
  it('saving the name also saves what I typed in the description (ARU-266)', async () => {
    const store = fakeStore('M', { courses: [A], courseMembers: [member('A', 'S1')] });
    setStore(store);
    await render(<EditCourseScreen />);
    await fireEvent.changeText(screen.getByTestId('edit-course-description'), 'Draft description');
    await fireEvent.changeText(field(), 'Algebra 2');
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    });
    expect(store.setCourseTitle).toHaveBeenCalledWith('A', 'Algebra 2');
    expect(store.setCourseDescription).toHaveBeenCalledWith('A', 'Draft description');
  });

  it.each([
    ['a listener', 'S1' as const],
    ['a student who is not a listener (ARU-24)', 'S2' as const],
  ])('AC 3: course details show the new name to %s', async (_label, who) => {
    setStore(fakeStore(who, { courses: [{ ...A, title: 'Algebra Renamed' }], courseMembers: [member('A', 'S1')] }));
    await render(<CourseDetailScreen />);
    expect(screen.getAllByText('Algebra Renamed').length).toBeGreaterThan(0);
    expect(screen.queryByText('Algebra')).toBeNull();
  });

  it('AC 3: the course card shows the new name', async () => {
    setStore(fakeStore('S1', { courses: [A], courseMembers: [member('A', 'S1')] }));
    const view = await render(<CourseCard course={A} />);
    expect(screen.getAllByText('Algebra').length).toBeGreaterThan(0);
    await view.rerender(<CourseCard course={{ ...A, title: 'Algebra Renamed' }} />);
    expect(screen.getAllByText('Algebra Renamed').length).toBeGreaterThan(0);
    expect(screen.queryByText('Algebra')).toBeNull();
  });
});
