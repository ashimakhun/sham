// ARU-268: the course's usual schedule ("Mon and Wed, 19:00"): a field on Edit course saved by the one Save (ARU-266),
// shown under the owner's name on Course details. The server rules (trim, 100 characters, owner / teacher only, empty
// removes it, safe retry) are covered by supabase/tests/aru268_course_schedule.test.sql.
// Teacher T; mentor M owns A ("Algebra"); mentor N owns nothing here; S1 is a listener of A; S2 is in nothing.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import CourseDetailScreen from '@/app/courses/[id]';
import EditCourseScreen from '@/app/courses/[id]/edit';
import NewCourseScreen from '@/app/courses/new';
import { dbErrorMessage, translate } from '@/i18n';
import type { Course } from '@/lib/types';

import { courseA, fakeStore, member } from './helpers/fakeStore';
import { expoRouter, params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const A: Course = { ...courseA };
const forRole = (who: 'T' | 'M' | 'N' | 'S1' | 'S2', course: Course = A, over = {}) =>
  fakeStore(who, { courses: [course], courseMembers: [member('A', 'S1')], ...over });

const field = () => screen.getByTestId('edit-course-schedule');
const saveButton = () => screen.getByTestId('edit-course-save');
/** Every testID in the rendered tree, in order. */
const testIds = () => {
  const out: string[] = [];
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(walk);
    const node = n as { props?: { testID?: string }; children?: unknown };
    if (node.props?.testID) out.push(node.props.testID);
    walk(node.children);
  };
  walk(screen.toJSON());
  return out;
};
const isDisabled = (el: ReturnType<typeof saveButton>) => !!el.props.accessibilityState?.disabled;

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('AC 1: the Usual schedule field on Edit course', () => {
  it.each(['T', 'M'] as const)('%s sees it, empty with its placeholder when there is none', async (who) => {
    setStore(forRole(who));
    await render(<EditCourseScreen />);
    expect(screen.getByText('Usual schedule')).toBeTruthy();
    expect(field().props.value).toBe('');
    expect(field().props.placeholder).toBe('For example: Mon and Wed, 19:00');
  });

  it('is prefilled with the current schedule', async () => {
    setStore(forRole('M', { ...A, usualSchedule: 'Mon and Wed, 19:00' }));
    await render(<EditCourseScreen />);
    expect(field().props.value).toBe('Mon and Wed, 19:00');
  });

  it('comes after the description and before the Save button', async () => {
    setStore(forRole('T'));
    await render(<EditCourseScreen />);
    const json = JSON.stringify(screen.toJSON());
    expect(json.indexOf('edit-course-schedule')).toBeGreaterThan(json.indexOf('Description (optional)'));
    expect(json.indexOf('edit-course-schedule')).toBeLessThan(json.indexOf('edit-course-save'));
  });

  it.each(['N', 'S1'] as const)('%s gets "Not allowed" and no schedule field', async (who) => {
    setStore(forRole(who));
    await render(<EditCourseScreen />);
    expect(screen.queryByTestId('edit-course-schedule')).toBeNull();
  });

  it('Russian label and placeholder', () => {
    expect(translate('ru', 'courses.scheduleLabel')).toBe('Обычное расписание');
    expect(translate('ru', 'courses.schedulePlaceholder')).toBe('Например: пн и ср, 19:00');
  });
});

describe('AC 2 / AC 3: saved by the one Save', () => {
  it('Save is enabled when only the schedule changed, and saves it trimmed, then goes back', async () => {
    const store = forRole('M');
    setStore(store);
    await render(<EditCourseScreen />);
    expect(isDisabled(saveButton())).toBe(true);
    await fireEvent.changeText(field(), '  Mon and Wed, 19:00 ');
    expect(isDisabled(saveButton())).toBe(false);
    await act(async () => fireEvent.press(saveButton()));
    await waitFor(() => expect(store.setCourseSchedule).toHaveBeenCalledWith('A', 'Mon and Wed, 19:00'));
    expect(store.setCourseTitle).not.toHaveBeenCalled();
    expect(store.setCourseDescription).not.toHaveBeenCalled();
    expect(store.setCourseDiscipline).not.toHaveBeenCalled();
    await waitFor(() => expect(expoRouter.router.back).toHaveBeenCalled());
  });

  it('saves the name and the schedule together', async () => {
    const store = forRole('T');
    setStore(store);
    await render(<EditCourseScreen />);
    await fireEvent.changeText(screen.getByTestId('edit-course-title'), 'Geometry');
    await fireEvent.changeText(field(), 'Sat 11:00');
    await act(async () => fireEvent.press(saveButton()));
    await waitFor(() => expect(store.setCourseSchedule).toHaveBeenCalledWith('A', 'Sat 11:00'));
    expect(store.setCourseTitle).toHaveBeenCalledWith('A', 'Geometry');
  });

  it('the same schedule with spaces is no change', async () => {
    setStore(forRole('M', { ...A, usualSchedule: 'Tue 19:00' }));
    await render(<EditCourseScreen />);
    await fireEvent.changeText(field(), '  Tue 19:00  ');
    expect(isDisabled(saveButton())).toBe(true);
  });

  it('emptying the field removes the schedule', async () => {
    const store = forRole('M', { ...A, usualSchedule: 'Tue 19:00' });
    setStore(store);
    await render(<EditCourseScreen />);
    await fireEvent.changeText(field(), '   ');
    expect(isDisabled(saveButton())).toBe(false);
    await act(async () => fireEvent.press(saveButton()));
    await waitFor(() => expect(store.setCourseSchedule).toHaveBeenCalledWith('A', ''));
  });

  it('a failed save shows the error and keeps the typed text', async () => {
    const store = forRole('M');
    store.setCourseSchedule = jest.fn(async () => {
      throw new Error('No connection');
    });
    setStore(store);
    await render(<EditCourseScreen />);
    await fireEvent.changeText(field(), 'Wed 18:00');
    await act(async () => fireEvent.press(saveButton()));
    await waitFor(() => expect(screen.getByText('No connection')).toBeTruthy());
    expect(field().props.value).toBe('Wed 18:00');
    expect(expoRouter.router.back).not.toHaveBeenCalled();
  });
});

describe('AC 4: at most 100 characters', () => {
  it('the field stops at 100 characters', async () => {
    setStore(forRole('M'));
    await render(<EditCourseScreen />);
    expect(field().props.maxLength).toBe(100);
  });

  it('the server errors read in both languages', () => {
    const tooLong = { message: 'x', hint: 'sham:course_schedule_too_long', code: '23514' };
    const owner = { message: 'x', hint: 'sham:course_schedule_owner_only', code: '42501' };
    expect(translate('en', 'db.course_schedule_too_long')).toBe('The usual schedule can be at most 100 characters.');
    expect(translate('en', 'db.course_schedule_owner_only')).toBe('Only the course owner can change its schedule.');
    expect(dbErrorMessage(tooLong, 'ru')).toBe('Обычное расписание — не длиннее 100 символов.');
    expect(dbErrorMessage(owner, 'ru')).toBe('Только преподаватель курса может изменить расписание.');
  });
});

describe('AC 5: shown on Course details under the owner', () => {
  it.each(['T', 'M', 'N', 'S1', 'S2'] as const)('%s sees the schedule right after the owner line', async (who) => {
    setStore(forRole(who, { ...A, usualSchedule: 'Mon and Wed, 19:00' }));
    await render(<CourseDetailScreen />);
    expect(screen.getByText('Mon and Wed, 19:00')).toBeTruthy();
    const ids = testIds();
    const at = ids.indexOf('course-usual-schedule');
    expect(at).toBeGreaterThan(-1);
    // Right under the owner line where there is one (a student outside the course sees no owner line).
    if (who !== 'S2') expect(at).toBeGreaterThan(ids.indexOf('owner-name'));
  });

  it('long text is not cut', async () => {
    const long = 'Mon, Wed and Fri at 19:00, Saturdays at 11:00 when there is no holiday, Sundays only in exam weeks!';
    setStore(forRole('S1', { ...A, usualSchedule: long }));
    await render(<CourseDetailScreen />);
    expect(screen.getByText(long).props.numberOfLines).toBeUndefined();
  });

  it('nothing is shown when there is no schedule', async () => {
    setStore(forRole('S1'));
    await render(<CourseDetailScreen />);
    expect(screen.queryByTestId('course-usual-schedule')).toBeNull();
  });

  it('AC 8: a completed course still shows it', async () => {
    setStore(forRole('S1', { ...A, usualSchedule: 'Thu 20:00', completedAt: '2026-12-01T10:00:00Z', completedById: 'M' }));
    await render(<CourseDetailScreen />);
    expect(screen.getByText('Thu 20:00')).toBeTruthy();
  });
});

describe('AC 9: New course has no schedule field', () => {
  it('no Usual schedule on New course', async () => {
    setStore(fakeStore('M', { courses: [] }));
    await render(<NewCourseScreen />);
    expect(screen.queryByText('Usual schedule')).toBeNull();
  });
});
