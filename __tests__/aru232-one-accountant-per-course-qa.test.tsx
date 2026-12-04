// QA ARU-232: gaps in aru232-one-accountant-per-course.test.tsx (which checks the screens in English):
// - the four Select courses cards and the AC 7 empty states in Russian, with the catalog's texts;
// - a taken card is read as one element with the accountant's name, and has no button at all (AC 3);
// - "Course lost while open" (edge case): the payments page switches to the AC 7 state on the next live update,
//   and back to the full page when the course is taken;
// - the Profile card's unpaid counts are only the accountant's own courses (AC 6);
// - the three database errors: the migration's English message is the catalog's English text (English shows the
//   database message as is, ARU-111), and the sham: hint maps to the Russian text.
import { render, screen, within } from '@testing-library/react-native';

import ProfileScreen from '@/app/(tabs)/profile';
import CoursePaymentsScreen from '@/app/accountant/[id]';
import SelectPaidCoursesScreen from '@/app/accountant/courses';
import { dbErrorMessage } from '@/i18n';
import { I18nContext, make } from '@/i18n/context';
import en from '@/i18n/en.json';
import ru from '@/i18n/ru.json';
import type { Course, CourseBilling, User } from '@/lib/types';

import { courseA, courseB, fakeStore, member, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const RU = ru as Record<string, string>;
const EN = en as Record<string, string>;
const M: User = { ...users.M, isAccountant: true };
const N: User = { ...users.N, isAccountant: true };
const courseC: Course = { id: 'C', title: 'Chemistry', description: '', createdById: 'T', createdAt: '2026-10-03T10:00:00.000Z' };
const courseD: Course = { id: 'D', title: 'Drawing', description: '', createdById: 'T', createdAt: '2026-10-04T10:00:00.000Z' };
const bill = (courseId: string, accountantId: string | null, startDay = 1, endDay = 5): CourseBilling => ({
  courseId,
  startDay,
  endDay,
  selectedById: 'N',
  selectedAt: '2026-11-01T10:00:00.000Z',
  accountantId,
});
const allUsers = Object.values({ ...users, M, N });
function storeFor(who: 'M' | 'N' | 'T', billing: CourseBilling[], over: Record<string, unknown> = {}) {
  const base = fakeStore(who, {
    courses: [courseA, courseB, courseC, courseD],
    courseBilling: billing,
    courseMembers: [member('A', 'S1'), member('B', 'S1'), member('C', 'S1')],
    ...over,
  } as never);
  const me = allUsers.find((u) => u.id === who)!;
  return { ...base, currentUser: me, users: allUsers, getUser: (id?: string) => allUsers.find((u) => u.id === id) };
}
const inRu = (ui: React.ReactElement) => <I18nContext.Provider value={make('ru')}>{ui}</I18nContext.Provider>;
const fill = (s: string, vars: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k) => vars[k]);

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('Select courses in Russian (AC 1–4)', () => {
  it('own, free, taken and unpaid cards say what the catalog says', async () => {
    setStore(storeFor('M', [bill('A', 'M'), bill('B', 'N'), bill('C', null)]));
    await render(inRu(<SelectPaidCoursesScreen />));
    const card = (id: string) => within(screen.getByTestId(`select-${id}`));
    const [mine, free] = [RU['accountant.paidCourseMine'], RU['accountant.paidCourseFree']].map(
      (s) => new RegExp(`^${s.split('{period}').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`),
    );
    expect(card('A').getByText(mine)).toBeTruthy();
    expect(card('A').getByRole('button', { name: RU['accountant.unselect'] })).toBeTruthy();
    expect(card('C').getByText(free)).toBeTruthy();
    expect(card('C').getByRole('button', { name: RU['accountant.takeOver'] })).toBeTruthy();
    expect(card('C').queryByRole('button', { name: RU['accountant.unselect'] })).toBeNull();
    expect(card('B').getByText(fill(RU['accountant.paidCourseTaken'], { name: N.name }), { includeHiddenElements: true })).toBeTruthy();
    expect(card('D').getByRole('button', { name: RU['accountant.select'] })).toBeTruthy();
    // No English left on the screen.
    for (const k of ['accountant.paidCourseTaken', 'accountant.takeOver', 'accountant.unselect']) {
      expect(screen.queryByText(new RegExp(EN[k].split('{')[0].trim()))).toBeNull();
    }
  });

  it('AC 3: a taken card is one element read with the accountant\'s name, and has no button', async () => {
    setStore(storeFor('M', [bill('B', 'N')]));
    await render(inRu(<SelectPaidCoursesScreen />));
    const taken = screen.getByTestId('select-B');
    expect(taken.props.accessibilityLabel).toBe(fill(RU['accountant.takenLabel'], { title: courseB.title, name: N.name }));
    expect(within(taken).queryAllByRole('button', { includeHiddenElements: true })).toEqual([]);
  });
});

describe('payments page (AC 7)', () => {
  it.each([
    ['B', 'N', 'accountant.notMineTitle', 'accountant.notMineHint'],
    ['C', null, 'accountant.freeTitle', 'accountant.freeHint'],
  ] as const)('course %s in Russian: the empty state and nothing of the listeners', async (id, acc, title, hint) => {
    params.id = id;
    setStore(storeFor('M', [bill(id, acc)]));
    await render(inRu(<CoursePaymentsScreen />));
    expect(screen.getByText(RU[title])).toBeTruthy();
    expect(screen.getByText(RU[hint])).toBeTruthy();
    expect(screen.queryByText(users.S1.name)).toBeNull();
    expect(screen.queryByRole('button', { name: RU['accountant.unselect'] })).toBeNull();
  });

  it('edge "Course lost while open": the page switches on the live update, and back when taken', async () => {
    const view = await render(<CoursePaymentsScreen />);
    setStore(storeFor('M', [bill('A', 'M')]));
    await view.rerender(<CoursePaymentsScreen />);
    expect(screen.getByTestId('payments-header')).toBeTruthy();
    expect(screen.getByText(users.S1.name)).toBeTruthy();
    // M is turned off and on again elsewhere, or the teacher frees the course: A becomes free.
    setStore(storeFor('M', [bill('A', null)]));
    await view.rerender(<CoursePaymentsScreen />);
    expect(screen.getByText(EN['accountant.freeTitle'])).toBeTruthy();
    expect(screen.queryByText(users.S1.name)).toBeNull();
    // N takes it over.
    setStore(storeFor('M', [bill('A', 'N')]));
    await view.rerender(<CoursePaymentsScreen />);
    expect(screen.getByText(EN['accountant.notMineTitle'])).toBeTruthy();
    expect(screen.queryByTestId('payments-header')).toBeNull();
  });
});

describe('Profile Accountant card (AC 6)', () => {
  it('lists only own courses, so another accountant\'s unpaid listeners are not counted', async () => {
    setStore(storeFor('M', [bill('A', 'M'), bill('B', 'N'), bill('C', null)]));
    await render(<ProfileScreen />);
    const section = within(screen.getByTestId('accountant-section'));
    expect(section.getAllByText(courseA.title).length).toBeGreaterThan(0);
    expect(section.queryByText(courseB.title)).toBeNull();
    expect(section.queryByText(courseC.title)).toBeNull();
  });
});

describe('database errors (AC 3, AC 4, AC 1)', () => {
  const fs = jest.requireActual<{
    readFileSync: (file: string, encoding: 'utf8') => string;
    readdirSync: (dir: string) => string[];
  }>('fs');
  const sql = fs
    .readdirSync('supabase/migrations')
    .filter((f) => f.endsWith('_one_accountant_per_course.sql'))
    .map((f) => fs.readFileSync(`supabase/migrations/${f}`, 'utf8'))
    .join('\n');
  // Every "raise exception '<message>' ... hint = 'sham:<code>'" of the migration, quotes unescaped.
  const raised = (code: string) =>
    [...sql.matchAll(/raise exception '((?:[^']|'')*)'[^;]*?hint = 'sham:([a-z_]+)'/g)]
      .filter((m) => m[2] === code)
      .map((m) => m[1].replace(/''/g, "'"));

  it.each([
    ['billing_taken', '23505'],
    ['billing_unselect_not_yours', '42501'],
    ['billing_accountant_only', '42501'],
  ])('sham:%s: English is the database message, Russian the catalog text', (code, sqlstate) => {
    const messages = raised(code);
    expect(messages.length).toBeGreaterThan(0);
    for (const message of messages) {
      expect(message).toBe(EN[`db.${code}`]);
      const error = { message, code: sqlstate, hint: `sham:${code}` };
      expect(dbErrorMessage(error, 'en')).toBe(EN[`db.${code}`]);
      expect(dbErrorMessage(error, 'ru')).toBe(RU[`db.${code}`]);
    }
    expect(RU[`db.${code}`]).not.toMatch(/куратор/);
  });
});
