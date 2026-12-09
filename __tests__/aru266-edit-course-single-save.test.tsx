// ARU-266: Edit course has one Save at the very bottom that saves the name, description and discipline together.
// Teacher T; mentor M owns A ("Algebra", discipline Math); mentor N owns nothing here; S1 is a listener of A.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';

import EditCourseScreen from '@/app/courses/[id]/edit';
import { I18nContext, make } from '@/i18n/context';
import type { Course, Discipline } from '@/lib/types';

import { courseA, fakeStore, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const d = (id: string, name: string): Discipline => ({ id, name, hidden: false, createdById: 'T', createdAt: '2026-11-01T10:00:00.000Z' });
const math = d('DM', 'Math');
const art = d('DA', 'Art');
const A: Course = { ...courseA, title: 'Algebra', description: 'Old', disciplineId: 'DM' };
const forRole = (who: 'T' | 'M' | 'N' | 'S1', over = {}) =>
  fakeStore(who, { courses: [A], courseMembers: [member('A', 'S1')], disciplines: [art, math], ...over });

const save = () => screen.getByTestId('edit-course-save');
const nameField = () => screen.getByTestId('edit-course-title');
const descField = () => screen.getByTestId('edit-course-description');
const isDisabled = (el: { props: { accessibilityState?: { disabled?: boolean } } }) => !!el.props.accessibilityState?.disabled;
const ru = (ui: React.ReactElement) => <I18nContext.Provider value={make('ru')}>{ui}</I18nContext.Provider>;

let now = 0;
beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
  jest.spyOn(Date, 'now').mockImplementation(() => (now += 1000));
});
afterEach(() => jest.restoreAllMocks());

describe('AC 1: one Save, last on the screen', () => {
  it.each(['T', 'M'] as const)('%s sees exactly one Save, after the course owner section', async (who) => {
    setStore(forRole(who));
    await render(<EditCourseScreen />);
    expect(screen.getAllByRole('button', { name: 'Save' })).toHaveLength(1);
    const json = JSON.stringify(screen.toJSON());
    expect(json.indexOf('edit-course-save')).toBeGreaterThan(json.indexOf('Change owner'));
    expect(json.indexOf('Change owner')).toBeGreaterThan(json.indexOf('edit-course-description'));
  });

  it('Russian: «Сохранить», then «Сохранение…» while saving', async () => {
    let finish!: () => void;
    const setCourseTitle = jest.fn(() => new Promise<void>((r) => (finish = r)));
    setStore(forRole('M', { setCourseTitle }));
    await render(ru(<EditCourseScreen />));
    expect(screen.getByRole('button', { name: 'Сохранить' })).toBeTruthy();
    await fireEvent.changeText(nameField(), 'Алгебра');
    await fireEvent.press(save());
    expect(screen.getByRole('button', { name: 'Сохранение…' })).toBeTruthy();
    await act(async () => finish());
  });

  it.each(['N', 'S1'] as const)('denied: %s gets "Not allowed" and no Save', async (who) => {
    setStore(forRole(who));
    await render(<EditCourseScreen />);
    expect(screen.getByText('Not allowed')).toBeTruthy();
    expect(screen.queryByTestId('edit-course-save')).toBeNull();
  });
});

describe('AC 2 / AC 3 / AC 4: selecting and the Save state', () => {
  it('a discipline tap only selects it; the heading shows it; nothing is saved', async () => {
    const store = forRole('M');
    setStore(store);
    await render(<EditCourseScreen />);
    await fireEvent.press(screen.getByRole('radio', { name: 'Art' }));
    expect(screen.getByRole('radio', { name: 'Art', checked: true })).toBeTruthy();
    expect(screen.getByLabelText('Discipline, Art')).toBeTruthy();
    expect(store.setCourseDiscipline).not.toHaveBeenCalled();
    expect(isDisabled(save())).toBe(false);
  });

  it('disabled with no changes, and when every change is put back', async () => {
    setStore(forRole('M'));
    await render(<EditCourseScreen />);
    expect(isDisabled(save())).toBe(true);
    await fireEvent.changeText(nameField(), '  Algebra  ');
    await fireEvent.changeText(descField(), ' Old ');
    await fireEvent.press(screen.getByRole('radio', { name: 'Art' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Math' }));
    expect(isDisabled(save())).toBe(true);
  });

  it('disabled for an empty name even with another change', async () => {
    setStore(forRole('M'));
    await render(<EditCourseScreen />);
    await fireEvent.press(screen.getByRole('radio', { name: 'Art' }));
    await fireEvent.changeText(nameField(), '   ');
    expect(isDisabled(save())).toBe(true);
    await fireEvent.changeText(nameField(), 'Algebra');
    expect(isDisabled(save())).toBe(false);
  });

  it('disabled while an older description is over the 10,000 limit (ARU-195 AC 8); enabled once it fits', async () => {
    setStore(forRole('M', { courses: [{ ...A, description: 'x'.repeat(10001) }] }));
    await render(<EditCourseScreen />);
    await fireEvent.changeText(nameField(), 'Geometry');
    expect(isDisabled(save())).toBe(true);
    await fireEvent.changeText(descField(), 'x'.repeat(10000));
    expect(isDisabled(save())).toBe(false);
  });
});

describe('AC 5 / AC 6 / AC 8: saving', () => {
  it('only a changed name: only setCourseTitle, then the screen closes', async () => {
    const store = forRole('M');
    setStore(store);
    await render(<EditCourseScreen />);
    await fireEvent.changeText(nameField(), ' Geometry ');
    await act(async () => {
      fireEvent.press(save());
    });
    expect(store.setCourseTitle).toHaveBeenCalledWith('A', 'Geometry');
    expect(store.setCourseDescription).not.toHaveBeenCalled();
    expect(store.setCourseDiscipline).not.toHaveBeenCalled();
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it('all three changed: all three saved (trimmed) in order name, description, discipline', async () => {
    const order: string[] = [];
    const store = forRole('T', {
      setCourseTitle: jest.fn(async () => void order.push('title')),
      setCourseDescription: jest.fn(async () => void order.push('description')),
      setCourseDiscipline: jest.fn(async () => void order.push('discipline')),
    });
    setStore(store);
    await render(<EditCourseScreen />);
    await fireEvent.changeText(nameField(), 'Geometry ');
    await fireEvent.changeText(descField(), ' New text ');
    await fireEvent.press(screen.getByRole('radio', { name: 'No discipline' }));
    await act(async () => {
      fireEvent.press(save());
    });
    expect(store.setCourseTitle).toHaveBeenCalledWith('A', 'Geometry');
    expect(store.setCourseDescription).toHaveBeenCalledWith('A', 'New text');
    expect(store.setCourseDiscipline).toHaveBeenCalledWith('A', null);
    expect(order).toEqual(['title', 'description', 'discipline']);
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it('with no screen to go back to, it opens course details instead', async () => {
    (router.canGoBack as jest.Mock).mockReturnValueOnce(false);
    setStore(forRole('M'));
    await render(<EditCourseScreen />);
    await fireEvent.changeText(nameField(), 'Geometry');
    await act(async () => {
      fireEvent.press(save());
    });
    expect(router.replace).toHaveBeenCalledWith({ pathname: '/courses/[id]', params: { id: 'A' } });
  });

  it('while saving, every field, option and Save is disabled; a double tap saves once', async () => {
    let finish!: () => void;
    const setCourseDescription = jest.fn(() => new Promise<void>((r) => (finish = r)));
    setStore(forRole('M', { setCourseDescription }));
    await render(<EditCourseScreen />);
    await fireEvent.changeText(descField(), 'New');
    const btn = save();
    await act(async () => {
      fireEvent.press(btn);
      fireEvent.press(btn);
    });
    expect(setCourseDescription).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeTruthy();
    expect(isDisabled(save())).toBe(true);
    expect(nameField().props.editable).toBe(false);
    expect(descField().props.editable).toBe(false);
    expect(screen.getByRole('radio', { name: 'Art' })).toBeDisabled();
    await act(async () => finish());
  });
});

describe('AC 7: a failed save', () => {
  it('keeps the screen and every value, shows the error once, and the retry sends only what is unsaved', async () => {
    const store = forRole('M');
    (store.setCourseDescription as jest.Mock)
      .mockRejectedValueOnce(new Error('Could not reach the server. Check your connection and try again.'))
      .mockResolvedValueOnce(undefined);
    setStore(store);
    const view = await render(<EditCourseScreen />);
    await fireEvent.changeText(nameField(), 'Geometry');
    await fireEvent.changeText(descField(), 'New');
    await fireEvent.press(screen.getByRole('radio', { name: 'Art' }));
    await act(async () => {
      fireEvent.press(save());
    });
    expect(screen.getAllByText('Could not reach the server. Check your connection and try again.')).toHaveLength(1);
    expect(router.back).not.toHaveBeenCalled();
    expect(store.setCourseDiscipline).not.toHaveBeenCalled();
    // The name saved: the store now holds it.
    const saved = { ...A, title: 'Geometry' };
    const next = { ...store, courses: [saved], getCourse: () => saved };
    setStore(next);
    await view.rerender(<EditCourseScreen />);
    expect(nameField().props.value).toBe('Geometry');
    expect(descField().props.value).toBe('New');
    expect(screen.getByRole('radio', { name: 'Art', checked: true })).toBeTruthy();
    await act(async () => {
      fireEvent.press(save());
    });
    expect(store.setCourseTitle).toHaveBeenCalledTimes(1);
    expect(store.setCourseDescription).toHaveBeenCalledTimes(2);
    expect(store.setCourseDiscipline).toHaveBeenCalledWith('A', 'DA');
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
  });
});

describe('AC 9: someone else saves meanwhile', () => {
  it('untouched fields follow the new saved values; changed fields keep my input', async () => {
    setStore(forRole('M'));
    const view = await render(<EditCourseScreen />);
    await fireEvent.changeText(nameField(), 'Mine');
    const remote = { ...A, title: 'Theirs', description: 'Their text', disciplineId: 'DA' };
    setStore(forRole('M', { courses: [remote] }));
    await view.rerender(<EditCourseScreen />);
    expect(nameField().props.value).toBe('Mine');
    expect(descField().props.value).toBe('Their text');
    expect(screen.getByRole('radio', { name: 'Art', checked: true })).toBeTruthy();
  });
});

describe('AC 10: Change owner stays its own flow', () => {
  it('opens the owner picker without saving anything, and my drafts stay', async () => {
    const store = forRole('M');
    setStore(store);
    await render(<EditCourseScreen />);
    await fireEvent.changeText(nameField(), 'Mine');
    await fireEvent.press(screen.getByRole('button', { name: 'Change owner' }));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/courses/[id]/owner', params: { id: 'A' } });
    expect(store.setCourseTitle).not.toHaveBeenCalled();
    expect(nameField().props.value).toBe('Mine');
  });

  it('after giving the course away, the mentor sees "Not allowed"', async () => {
    setStore(forRole('M'));
    const view = await render(<EditCourseScreen />);
    setStore(forRole('M', { courses: [{ ...A, createdById: 'N' }] }));
    await view.rerender(<EditCourseScreen />);
    expect(screen.getByText('Not allowed')).toBeTruthy();
    expect(screen.queryByTestId('edit-course-save')).toBeNull();
  });
});

it('edge: no disciplines and none set: no Discipline section, Save still saves the name', async () => {
  const store = forRole('T', { courses: [{ ...A, disciplineId: undefined }], disciplines: [] });
  setStore(store);
  await render(<EditCourseScreen />);
  expect(screen.queryAllByRole('radio')).toEqual([]);
  await fireEvent.changeText(nameField(), 'Geometry');
  await act(async () => {
    fireEvent.press(save());
  });
  expect(store.setCourseTitle).toHaveBeenCalledWith('A', 'Geometry');
});
