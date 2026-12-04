// QA ARU-238: database errors say «преподаватель» for the course owner and «учитель» for the teacher, through new
// _v2 codes (ARU-111: an old code keeps its text for good). Database side: supabase/tests/aru238_*.test.sql.
// - AC 2: every row of the story's table, word for word, and the plural / {name} / {titles} errors filled in;
// - AC 3 / AC 4: each _v2 key has the old English text, and the database raises it with that English message;
// - AC 5: across all migrations, no function's latest definition raises an old code (and only the hint changed);
// - the Reports screen's refusal for a non-teacher is the new text (the one screen that used an old key).
import { render, screen } from '@testing-library/react-native';

import ReportsScreen from '@/app/reports';
import { dbErrorMessage, translate } from '@/i18n';
import { I18nContext, make } from '@/i18n/context';
import en from '@/i18n/en.json';
import ru from '@/i18n/ru.json';

import { fakeStore } from './helpers/fakeStore';
import { setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const RU = ru as Record<string, string>;
const EN = en as Record<string, string>;
const fs = jest.requireActual<{
  readFileSync: (file: string, encoding: 'utf8') => string;
  readdirSync: (dir: string) => string[];
}>('fs');

// AC 2: the story's table (old code → new Russian text). homework_reminder_not_allowed is left out: no function has
// raised it since 0090 (the dev's note), so it gets no _v2.
const TABLE: Record<string, string> = {
  course_owner_staff: 'Преподавателем курса может быть только учитель или ментор.',
  owner_role: 'Преподавателем курса может быть только учитель или ментор.',
  owner_change_role: 'Сменить преподавателя может только учитель или ментор.',
  owner_not_accepted: 'Преподавателем курса может быть только подтверждённый аккаунт.',
  owner_change_owner_only: 'Сменить преподавателя могут только текущий преподаватель курса или учитель.',
  staff_only: 'Это может сделать только учитель или ментор.',
  discipline_owner_only: 'Изменить дисциплину курса может только его преподаватель.',
  course_description_owner_only: 'Изменить описание курса может только его преподаватель.',
  assign_homework_role: 'Задать домашнее задание может только преподаватель курса или учитель.',
  meeting_status_role: 'Изменить статус встречи может только преподаватель курса или учитель.',
  edit_meeting_role: 'Изменить встречу может только преподаватель курса или учитель.',
  notes_role: 'Изменять заметки может только преподаватель курса или учитель.',
  notes_add_role: 'Добавлять заметки могут только слушатели курса, его преподаватель и учитель.',
  notes_edit_role: 'Изменять заметки могут только слушатели курса, его преподаватель и учитель.',
  homework_checker_role: 'Выбирать, кто проверяет домашние задания, могут только преподаватель курса или учитель.',
  homework_checked_role:
    'Отметить проверку домашних заданий может только учитель или ментор, который не слушатель этого курса.',
  listener_remove_owner_only: 'Убирать слушателей могут только преподаватель курса или учитель.',
  course_complete_role: 'Завершить курс может только преподаватель курса или учитель.',
  course_reopen_role: 'Возобновить курс может только преподаватель курса или учитель.',
  homework_reminder_checkers_only:
    'Напоминание о домашнем задании могут отправить только преподаватель курса, проверяющие домашние задания курса и учитель.',
  delete_owns_courses: 'Вы преподаватель курсов: {titles}. Попросите учителя или ментора сначала сменить преподавателя.',
  delete_teacher: 'Аккаунт учителя удалить нельзя.',
  only_teacher_requests_action: 'Принимать и отклонять запросы может только учитель.',
  only_teacher_requests: 'Запросы видит только учитель.',
  only_teacher_roles: 'Менять роли может только учитель',
  only_teacher_delete_course: 'Удалить курс может только учитель.',
  only_teacher_delete_discipline: 'Удалить дисциплину может только учитель.',
  only_teacher_accountant: 'Включать и выключать «Бухгалтера» может только учитель.',
  only_teacher_reset_code: 'Только учитель может создавать коды сброса.',
  report_teacher_only: 'Только учитель может рассматривать жалобы.',
  workspace_delete_teacher_only: 'Удалить рабочее пространство может только учитель.',
  teacher_locked: 'Учитель не может перестать быть учителем',
  teacher_access_locked: 'Доступ учителя изменить нельзя.',
  teacher_role_locked: 'Роль учителя изменить нельзя',
  teacher_exists: 'Учитель уже есть; другим стать им нельзя',
  waiting_approval: 'Ваш аккаунт ждёт подтверждения учителя.',
};
const PLURAL: Record<string, Record<'one' | 'few' | 'many' | 'other', string>> = {
  owner_owns_courses: {
    one: '{name} — преподаватель {count} курса. Сначала смените преподавателя',
    few: '{name} — преподаватель {count} курсов. Сначала смените преподавателя',
    many: '{name} — преподаватель {count} курсов. Сначала смените преподавателя',
    other: '{name} — преподаватель {count} курса. Сначала смените преподавателя',
  },
  owner_owns_courses_titles: {
    one: '{name} — преподаватель {count} курса: {titles}. Сначала смените преподавателя',
    few: '{name} — преподаватель {count} курсов: {titles}. Сначала смените преподавателя',
    many: '{name} — преподаватель {count} курсов: {titles}. Сначала смените преподавателя',
    other: '{name} — преподаватель {count} курса: {titles}. Сначала смените преподавателя',
  },
};
const ALL = [...Object.keys(TABLE), ...Object.keys(PLURAL)];

// Migrations in order, and the latest definition of every function.
const files = fs
  .readdirSync('supabase/migrations')
  .filter((f) => /^\d{4}_.*\.sql$/.test(f))
  .sort();
const latest = new Map<string, string>();
for (const f of files) {
  const sql = fs.readFileSync(`supabase/migrations/${f}`, 'utf8');
  for (const m of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z_0-9]+)\s*\(/gi)) {
    const rest = sql.slice(m.index! + m[0].length);
    const tag = /\$[a-z_]*\$/.exec(rest);
    if (!tag) continue;
    const start = tag.index + tag[0].length;
    latest.set(m[1], rest.slice(start, rest.indexOf(tag[0], start)));
  }
}
const allSql = files.map((f) => fs.readFileSync(`supabase/migrations/${f}`, 'utf8')).join('\n');

describe('AC 2: the new Russian texts', () => {
  it.each(Object.entries(TABLE))('db.%s_v2 is the table text, word for word', (code, text) => {
    expect(RU[`db.${code}_v2`]).toBe(text);
    expect(RU[`db.${code}_v2`]).not.toMatch(/уратор/i);
  });

  it.each(Object.entries(PLURAL))('db.%s_v2 has every plural form from the table', (code, forms) => {
    for (const [form, text] of Object.entries(forms)) expect(RU[`db.${code}_v2_${form}`]).toBe(text);
  });

  it.each([
    [1, 'Мария — преподаватель 1 курса: Алгебра. Сначала смените преподавателя'],
    [2, 'Мария — преподаватель 2 курсов: Алгебра. Сначала смените преподавателя'],
    [5, 'Мария — преподаватель 5 курсов: Алгебра. Сначала смените преподавателя'],
    [21, 'Мария — преподаватель 21 курса: Алгебра. Сначала смените преподавателя'],
  ])('a mentor who owns %i course(s) made a student: plural, name and titles filled in', (count, text) => {
    const error = {
      message: `Maria owns ${count} course(s): Algebra. Reassign them first`,
      code: '23514',
      hint: 'sham:owner_owns_courses_titles_v2',
      details: JSON.stringify({ name: 'Мария', count, titles: 'Алгебра' }),
    };
    expect(dbErrorMessage(error, 'ru')).toBe(text);
    expect(dbErrorMessage(error, 'en')).toBe(error.message);
  });

  it('delete_owns_courses_v2 fills in the titles', () => {
    const error = { message: 'x', code: 'P0001', hint: 'sham:delete_owns_courses_v2', details: JSON.stringify({ titles: 'Алгебра, Химия' }) };
    expect(dbErrorMessage(error, 'ru')).toBe(
      'Вы преподаватель курсов: Алгебра, Химия. Попросите учителя или ментора сначала сменить преподавателя.',
    );
  });
});

describe('AC 3 / AC 4: English unchanged, old keys kept', () => {
  it.each(ALL)('%s: the _v2 English text is the old one, and the old key is still there', (code) => {
    const keys = code in PLURAL ? (['one', 'few', 'many', 'other'] as const).map((f) => [`db.${code}_${f}`, `db.${code}_v2_${f}`]) : [[`db.${code}`, `db.${code}_v2`]];
    for (const [old, v2] of keys) {
      expect([v2, EN[v2]]).toEqual([v2, EN[old]]);
      expect([old, typeof RU[old]]).toEqual([old, 'string']);
    }
  });

  // delete_teacher / delete_owns_courses come from profiles_before_delete(), which raises a computed message ('%').
  it.each(Object.keys(TABLE).filter((c) => !/^delete_/.test(c)))(
    '%s_v2 is raised with the same English message the catalog has',
    (code) => {
      const raised = [...allSql.matchAll(/raise exception '((?:[^']|'')*)'[^;]*?hint = 'sham:([a-z_0-9]+)'/g)]
        .filter((m) => m[2] === `${code}_v2`)
        .map((m) => m[1].replace(/''/g, "'"));
      expect(raised.length).toBeGreaterThan(0);
      for (const msg of raised) if (!msg.includes('%')) expect(msg).toBe(EN[`db.${code}_v2`]);
    },
  );
});

describe('AC 5: no latest definition raises an old code', () => {
  it.each([...ALL, 'homework_reminder_not_allowed'])('sham:%s', (code) => {
    const still = [...latest].filter(([, body]) => new RegExp(`sham:${code}(?![a-z0-9_])`).test(body)).map(([n]) => n);
    expect(still).toEqual([]);
  });

  it('every _v2 code is raised somewhere, and only by a function whose latest definition has it', () => {
    for (const code of ALL) {
      const by = [...latest].filter(([, body]) => body.includes(`sham:${code}_v2`)).map(([n]) => n);
      expect([code, by.length > 0]).toEqual([code, true]);
    }
  });
});

describe('Reports screen', () => {
  it('a non-teacher sees the new Russian refusal (the screen used the old key)', async () => {
    setStore(fakeStore('M'));
    await render(
      <I18nContext.Provider value={make('ru')}>
        <ReportsScreen />
      </I18nContext.Provider>,
    );
    expect(screen.getByText('Только учитель может рассматривать жалобы.')).toBeTruthy();
    expect(translate('ru', 'db.report_teacher_only')).not.toBe('Только учитель может рассматривать жалобы.');
  });
});
