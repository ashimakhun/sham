// ARU-198: the shared kind → screen list (AC 1, AC 3, AC 14), reading a notification's data (Edge cases, AC 6) and
// "already on that exact screen" (AC 4). Pure: no store, no router.
import { isSameScreen, parseTap, TAP_TARGETS, type TapContext, tapTarget } from '@/lib/notificationTap';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const COURSE = '33333333-3333-4333-8333-333333333333';
const MEETING = '44444444-4444-4444-8444-444444444444';
const ASSIGNMENT = '55555555-5555-4555-8555-555555555555';
const HOMEWORK = '66666666-6666-4666-8666-666666666666';
const POST = '77777777-7777-4777-8777-777777777777';
const FILE = '88888888-8888-4888-8888-888888888888';

const empty: TapContext = {
  userId: ME,
  courses: [],
  meetings: [],
  assignments: [],
  homework: [],
  materials: [],
  materialFiles: [],
};
const loaded: TapContext = {
  ...empty,
  courses: [{ id: COURSE }],
  meetings: [{ id: MEETING }],
  assignments: [{ id: ASSIGNMENT }],
  homework: [{ id: HOMEWORK, studentId: OTHER, assignmentId: ASSIGNMENT }],
  materials: [{ id: POST }],
  materialFiles: [{ id: FILE }],
};

const target = (data: Record<string, string>, ctx = loaded) => {
  const tap = parseTap({ to: ME, ...data });
  return tap && tapTarget(tap, ctx);
};

describe('AC 1 / AC 3: every row opens its screen, with its tab underneath', () => {
  it.each([
    ['1 course chat', { kind: 'chat_message', course_id: COURSE }, `/courses/${COURSE}/chat`, '/courses'],
    ['2 general chat', { kind: 'general_chat' }, '/general-chat', '/profile'],
    ['3 new homework', { kind: 'new_homework', assignment_id: ASSIGNMENT }, `/homework/new?assignmentId=${ASSIGNMENT}`, '/homework'],
    ['4 due soon', { kind: 'homework_due', assignment_id: ASSIGNMENT }, `/homework/new?assignmentId=${ASSIGNMENT}`, '/homework'],
    ['ARU-193 reminder', { kind: 'homework_reminder', assignment_id: ASSIGNMENT }, `/homework/new?assignmentId=${ASSIGNMENT}`, '/homework'],
    ['5 reviewed', { kind: 'homework_reviewed', homework_id: HOMEWORK }, `/homework/${HOMEWORK}`, '/homework'],
    ['6 submitted', { kind: 'homework_submitted', homework_id: HOMEWORK }, `/homework/${HOMEWORK}`, '/homework'],
    ['7 blog post', { kind: 'new_material', material_id: POST }, `/materials/${POST}`, '/materials'],
    ['8 file', { kind: 'new_material', file_id: FILE }, `/materials/files/${FILE}`, '/materials'],
    ['9 notes', { kind: 'meeting_notes', course_id: COURSE, meeting_id: MEETING }, `/courses/${COURSE}/meetings/${MEETING}/notes`, '/courses'],
    ['10 meeting started', { kind: 'meeting_started', course_id: COURSE, meeting_id: MEETING }, `/courses/${COURSE}`, '/courses'],
    ['11 new account', { kind: 'new_account' }, '/roles', '/profile'],
    ['12 photos', { kind: 'photo_deletion' }, '/homework', '/homework'],
    ['ARU-199 daily reminder', { kind: 'daily_homework' }, '/homework', '/homework'],
  ])('row %s', (_row, data, href, tab) => {
    expect(target(data)).toMatchObject({ href, tab });
  });

  it('only row 12 and ARU-199\'s daily reminder switch to the tab and close the screens above (nothing to go back to)', () => {
    expect(target({ kind: 'photo_deletion' })?.resetsToTab).toBe(true);
    expect(target({ kind: 'daily_homework' })?.resetsToTab).toBe(true);
    for (const kind of Object.keys(TAP_TARGETS).filter((k) => k !== 'photo_deletion' && k !== 'daily_homework')) {
      expect(TAP_TARGETS[kind].resetsToTab).toBeFalsy();
    }
  });

  it('rows 3 / 4: my homework for the assignment already sent → its details instead of Send homework', () => {
    const ctx = { ...loaded, homework: [...loaded.homework, { id: 'mine', studentId: ME, assignmentId: ASSIGNMENT }] };
    expect(target({ kind: 'new_homework', assignment_id: ASSIGNMENT }, ctx)?.href).toBe('/homework/mine');
    expect(target({ kind: 'homework_due', assignment_id: ASSIGNMENT }, ctx)?.href).toBe('/homework/mine');
    // Someone else's homework for it doesn't count.
    expect(target({ kind: 'new_homework', assignment_id: ASSIGNMENT })?.href).toBe(`/homework/new?assignmentId=${ASSIGNMENT}`);
  });
});

describe('AC 9: is the item already loaded?', () => {
  it.each([
    [{ kind: 'chat_message', course_id: COURSE }],
    [{ kind: 'new_homework', assignment_id: ASSIGNMENT }],
    [{ kind: 'homework_reviewed', homework_id: HOMEWORK }],
    [{ kind: 'new_material', material_id: POST }],
    [{ kind: 'new_material', file_id: FILE }],
    [{ kind: 'meeting_notes', course_id: COURSE, meeting_id: MEETING }],
    [{ kind: 'meeting_started', course_id: COURSE }],
  ])('%o: loaded → at once; not loaded → reload first', (data) => {
    expect(target(data)?.loaded).toBe(true);
    expect(target(data, empty)?.loaded).toBe(false);
  });

  it('General chat and the Homework tab need nothing; Manage roles always reloads the requests once', () => {
    expect(target({ kind: 'general_chat' }, empty)?.loaded).toBe(true);
    expect(target({ kind: 'photo_deletion' }, empty)?.loaded).toBe(true);
    expect(target({ kind: 'new_account' }, loaded)?.loaded).toBe(false);
  });
});

describe('Edge cases / AC 6: data the app can\'t use is ignored (Sham just opens)', () => {
  it.each([
    ['no data (sent before this update)', undefined],
    ['an old reminder', { sham: 'reminder' }],
    ['not an object', 'chat_message'],
    ['an array', ['chat_message']],
    ['an unknown, newer kind', { kind: 'something_new', to: ME }],
    ['a kind that is an object key', { kind: 'constructor', to: ME }],
    ['no recipient', { kind: 'general_chat' }],
  ])('%s', (_name, data) => {
    expect(parseTap(data)).toBeNull();
  });

  it('a missing or broken id gives no target', () => {
    expect(target({ kind: 'chat_message' })).toBeNull();
    expect(target({ kind: 'chat_message', course_id: '../roles' })).toBeNull();
    expect(target({ kind: 'homework_reviewed', homework_id: 'not-an-id' })).toBeNull();
    expect(target({ kind: 'meeting_notes', course_id: COURSE })).toBeNull();
    expect(target({ kind: 'new_material' })).toBeNull();
    expect(target({ kind: 'new_homework', assignment_id: `${ASSIGNMENT}&x=1` })).toBeNull();
  });

  it('AC 6: a notification sent to another account opens nothing', () => {
    const tap = parseTap({ kind: 'chat_message', to: OTHER, course_id: COURSE })!;
    expect(tap).not.toBeNull();
    expect(tapTarget(tap, loaded)).toBeNull();
  });

  it('reminders keep data.sham, which is not read as an id', () => {
    expect(parseTap({ sham: 'reminder', kind: 'photo_deletion', to: ME })).toEqual({ kind: 'photo_deletion', to: ME, ids: {} });
  });
});

describe('AC 4: already on that exact screen', () => {
  it('compares the path and Send homework\'s assignment', () => {
    expect(isSameScreen(`/courses/${COURSE}/chat`, `/courses/${COURSE}/chat`, {})).toBe(true);
    expect(isSameScreen(`/courses/${COURSE}/chat`, `/courses/${COURSE}`, {})).toBe(false);
    const send = `/homework/new?assignmentId=${ASSIGNMENT}`;
    expect(isSameScreen(send, '/homework/new', { assignmentId: ASSIGNMENT })).toBe(true);
    expect(isSameScreen(send, '/homework/new', { assignmentId: 'other' })).toBe(false);
    expect(isSameScreen(send, '/homework/new', {})).toBe(false);
  });
});

it('AC 14: one shared list; every kind the server sends has its row', () => {
  for (const kind of [
    'chat_message',
    'general_chat',
    'new_homework',
    'homework_reviewed',
    'homework_submitted',
    'new_material',
    'meeting_notes',
    'new_account',
    'homework_reminder',
  ]) {
    expect(TAP_TARGETS[kind]).toBeDefined();
  }
  // The reminders on the phone.
  for (const kind of ['meeting_started', 'homework_due', 'photo_deletion']) expect(TAP_TARGETS[kind]).toBeDefined();
});
