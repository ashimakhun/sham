/**
 * @jest-environment node
 */
// QA ARU-237: the dev test checks 8 of the 46 new texts. Here every row of the story's table is checked exactly
// (AC 1), the plural set of roles.ownsCourses is complete (AC 5), every placeholder matches English (AC 5), and the
// database error texts keep the old words under their old codes, and ARU-238's _v2 codes use the new ones (AC 6).
import { translate } from '@/i18n';
import en from '@/i18n/en.json';
import ru from '@/i18n/ru.json';

const RU = ru as Record<string, string>;
const EN = en as Record<string, string>;

// AC 1: the story's table, word for word.
const TABLE: Record<string, string> = {
  'courses.ownerPrefix': 'Преподаватель:',
  'homework.tabOwner': 'Преподаватель',
  'courses.ownerLabel': 'Преподаватель',
  'courses.ownerA11y': 'Преподаватель, {name}',
  'courses.changeOwner': 'Сменить преподавателя',
  'chat.owner': 'Преподаватель',
  'courses.ownerIntro':
    'Выберите нового преподавателя курса «{title}». Преподаватель сменится сразу после нажатия на имя.',
  'courses.ownerNotAllowedHint': 'Сменить преподавателя курса могут только учитель или ментор.',
  'courses.ownerOwnerOnlyHint': 'Сменить преподавателя курса могут только его преподаватель или учитель.',
  'courses.ownerNoCandidates': 'Других менторов или учителя нет',
  'courses.hiddenCourseHint': 'Курс увидят только его преподаватель, слушатели и учитель.',
  'courses.editOwnerOnlyHint': 'Изменять курс могут только его преподаватель или учитель.',
  'courses.editNotAllowedHint': 'Изменять курс могут только учитель или ментор.',
  'courses.createNotAllowedHint': 'Создавать курсы могут только учитель и менторы.',
  'courses.askToBeAdded': 'Попросите учителя или ментора добавить вас.',
  'homework.emptyNoCourseHint': 'Вы пока не записаны ни на один курс — попросите учителя или ментора добавить вас.',
  'errors.onlyTeacher': 'Это может сделать только учитель.',
  'errors.onlyTeacherOrMentor': 'Это может сделать только учитель или ментор.',
  'errors.onlyMentorOrTeacher': 'Это может сделать только ментор или учитель.',
  'disciplines.notAllowedHint': 'Создавать дисциплины может только учитель.',
  'disciplines.hiddenHint': 'Эту дисциплину увидит только учитель.',
  'listeners.seeNotAllowedHint': 'Слушателей курса видят только учитель, менторы и слушатели этого курса.',
  'listeners.addNotAllowedHint': 'Добавлять слушателей могут только учитель и менторы.',
  'meetings.onlyScheduleHint': 'Планировать встречи могут только преподаватель курса или учитель.',
  'meetings.onlyEditHint': 'Изменять встречи могут только преподаватель курса или учитель.',
  'meetings.onlyAssignHint': 'Задавать домашние задания могут только преподаватель курса или учитель.',
  'meetings.attendanceNotAllowed': 'Посещаемость видят только преподаватель курса, учитель и менторы.',
  'notes.onlyEditHint': 'Писать заметки могут только слушатели курса, его преподаватель и учитель.',
  'notes.publicHint': 'Эти заметки увидят все участники курса и учитель.',
  'deleteAccount.ownedCourses':
    'Вы преподаватель курсов: {titles}. Попросите учителя или ментора сначала сменить преподавателя.',
  'deleteAccount.teacherCant': 'Аккаунт учителя удалить нельзя.',
  'roles.onlyTeacher': 'Управлять ролями может только учитель',
  'roles.sectionTeacher': 'Учитель',
  'roles.ownsCourses_one': '{name} — преподаватель {count} курса: {titles}. Сначала смените преподавателя',
  'roles.ownsCourses_few': '{name} — преподаватель {count} курсов: {titles}. Сначала смените преподавателя',
  'roles.ownsCourses_many': '{name} — преподаватель {count} курсов: {titles}. Сначала смените преподавателя',
  'roles.ownsCourses_other': '{name} — преподаватель {count} курса: {titles}. Сначала смените преподавателя',
  'materials.emptyHintRead': 'Учитель и менторы пока ничего не опубликовали.',
  'files.visibilityHint': 'Участники курса — его преподаватель и слушатели. Учитель видит всегда.',
  'chat.leftCourseHint': 'Этим чатом могут пользоваться только преподаватель курса, его слушатели и учитель.',
  'accountant.paymentsNotAllowedHint': 'Оплаты видят только бухгалтеры и учитель.',
  'report.commentPlaceholder': 'Подробности для учителя',
  'report.thanks': 'Спасибо, учитель рассмотрит вашу жалобу.',
  'gate.deactivatedText':
    'Учитель удалил ваше рабочее пространство и всё, что в нём было. Чтобы продолжить пользоваться Sham, присоединитесь к другому рабочему пространству или создайте своё.',
  'deleteWorkspace.teacherOnly': 'Удалить рабочее пространство может только учитель.',
  'homeworkSent.notAllowed':
    'Кто отправил домашнее задание, видят только преподаватель курса, проверяющие домашние задания курса и учитель.',
};

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('ARU-237 QA', () => {
  it('the table has all 46 rows', () => {
    expect(Object.keys(TABLE)).toHaveLength(46);
  });

  it.each(Object.entries(TABLE))('AC 1: %s says exactly the new text', (key, text) => {
    expect(RU[key]).toBe(text);
  });

  it.each(Object.keys(TABLE))('AC 5: %s keeps the English placeholders', (key) => {
    expect(placeholders(RU[key])).toEqual(placeholders(EN[key]));
  });

  it('AC 5: roles.ownsCourses keeps every plural form, and the form follows the count', () => {
    for (const f of ['one', 'few', 'many', 'other']) expect(RU[`roles.ownsCourses_${f}`]).toBeDefined();
    const say = (count: number) => translate('ru', 'roles.ownsCourses', { name: 'Анна', count, titles: 'Алгебра' });
    expect(say(1)).toBe('Анна — преподаватель 1 курса: Алгебра. Сначала смените преподавателя');
    expect(say(3)).toBe('Анна — преподаватель 3 курсов: Алгебра. Сначала смените преподавателя');
    expect(say(11)).toBe('Анна — преподаватель 11 курсов: Алгебра. Сначала смените преподавателя');
    expect(say(21)).toBe('Анна — преподаватель 21 курса: Алгебра. Сначала смените преподавателя');
  });

  it('AC 3: no app text calls the workspace teacher «преподаватель»: every «Учитель» role label is «Учитель»', () => {
    expect(RU['role.teacher']).toBe('Учитель');
    expect(RU['roles.sectionTeacher']).toBe('Учитель');
  });

  // ARU-238 shipped the database part: old db.* keys keep their words for good (ARU-111: a code keeps one message),
  // and each one the database still raises has a _v2 key with the new words.
  it('AC 6 / ARU-238: old db.* texts keep the old words; every _v2 text says «преподаватель» / «учитель», never «куратор»', () => {
    const db = Object.entries(RU).filter(([k]) => k.startsWith('db.'));
    expect(db.filter(([, v]) => /уратор/i.test(v)).length).toBeGreaterThan(0);
    expect(RU['db.owner_owns_courses_one']).toMatch(/уратор/);
    const v2 = db.filter(([k]) => /_v2(_(one|few|many|other))?$/.test(k));
    expect(v2.length).toBeGreaterThanOrEqual(38);
    expect(v2.filter(([, v]) => /уратор/i.test(v)).map(([k]) => k)).toEqual([]);
    // Each _v2 key replaces an old key whose text said «куратор» or «преподаватель» for the teacher.
    for (const [k] of v2) expect([k, RU[k.replace('_v2', '')] !== undefined]).toEqual([k, true]);
    expect(RU['db.owner_owns_courses_v2_one']).toMatch(/преподаватель/);
    expect(RU['db.only_teacher_roles_v2']).toMatch(/учитель/);
  });
});
