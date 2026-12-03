/**
 * @jest-environment node
 */
// ARU-237: in Russian the course owner is «Преподаватель» and the workspace's teacher «Учитель», in every app text
// outside the database errors (db.*, ARU-238). English doesn't change.
import en from '@/i18n/en.json';
import ru from '@/i18n/ru.json';

const ruC = ru as Record<string, string>;
const enC = en as Record<string, string>;
const appKeys = Object.keys(ruC).filter((k) => !k.startsWith('db.'));

it('AC 1: the owner texts', () => {
  expect(ruC['courses.ownerPrefix']).toBe('Преподаватель:');
  expect(ruC['courses.ownerLabel']).toBe('Преподаватель');
  expect(ruC['courses.ownerA11y']).toBe('Преподаватель, {name}');
  expect(ruC['chat.owner']).toBe('Преподаватель');
  expect(ruC['courses.changeOwner']).toBe('Сменить преподавателя');
  expect(ruC['roles.sectionTeacher']).toBe('Учитель');
  expect(ruC['roles.ownsCourses_few']).toBe('{name} — преподаватель {count} курсов: {titles}. Сначала смените преподавателя');
  expect(ruC['report.thanks']).toBe('Спасибо, учитель рассмотрит вашу жалобу.');
});

it('AC 2: no «куратор» outside db.*', () => {
  expect(appKeys.filter((k) => /уратор/i.test(ruC[k]))).toEqual([]);
});

it('AC 3: where English says "teacher" (and not "owner"), Russian says «учитель», never «преподаватель»', () => {
  const bad = appKeys.filter(
    (k) => enC[k] && /teacher/i.test(enC[k]) && !/owner/i.test(enC[k]) && /реподавател/i.test(ruC[k]),
  );
  expect(bad).toEqual([]);
});

it('AC 3: every app text with «преподавател…» is about the course owner in English', () => {
  const bad = appKeys.filter((k) => /реподавател/i.test(ruC[k]) && !/own/i.test(enC[k] ?? ''));
  expect(bad).toEqual([]);
});
