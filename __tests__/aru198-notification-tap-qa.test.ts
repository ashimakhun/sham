// ARU-198 QA: a notification's data is untrusted (anyone who gets a push delivered writes it). Whatever it holds, the
// app opens only one of the fixed screens of the story's table, with ids that are UUIDs, or nothing. Also: the three
// reminders on the phone carry ids only (AC 11) and every kind they use has its row (AC 14).
import { parseTap, TAP_TARGETS, tapTarget, type TapContext } from '@/lib/notificationTap';
import { remindersFor } from '@/lib/reminders';

const ME = 'me';
const U = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
// Every route a tap may open (AC 1), and nothing else.
const ALLOWED = new RegExp(
  `^(/courses/${U}/chat|/general-chat|/homework/new\\?assignmentId=${U}|/homework/${U}|/materials/${U}|/materials/files/${U}` +
    `|/courses/${U}/meetings/${U}/notes|/courses/${U}|/roles|/homework)$`,
  'i',
);
const ctx: TapContext = { userId: ME, courses: [], meetings: [], assignments: [], homework: [], materials: [], materialFiles: [] };
const open = (data: unknown) => {
  const tap = parseTap(data);
  return tap ? tapTarget(tap, ctx) : null;
};

const ID = '11111111-1111-4111-8111-111111111111';
const KINDS = Object.keys(TAP_TARGETS);
const ID_KEYS = ['course_id', 'meeting_id', 'assignment_id', 'homework_id', 'material_id', 'file_id'];
const HOSTILE: unknown[] = [
  '', ' ', '/', '..', '../..', '/delete-account', 'https://evil.example', 'sham://roles', 'javascript:alert(1)',
  `${ID}/../../delete-account`, `${ID}?edit=1`, `${ID}&assignmentId=x`, `${ID}#x`, ` ${ID}`, `${ID}\n`, `${ID}%2F..`,
  `${ID}${ID}`, ID.slice(0, 35), 'x'.repeat(100_000), '%00', '‮', 'null', 'undefined', '[object Object]',
  0, 1, -1, NaN, true, false, null, undefined, [], [ID], {}, { id: ID }, { toString: () => ID },
];

describe('untrusted data', () => {
  it('every kind with every hostile id opens a fixed screen with clean ids, or nothing', () => {
    let opened = 0;
    for (const kind of KINDS) {
      for (const key of ID_KEYS) {
        for (const bad of HOSTILE) {
          const data: Record<string, unknown> = { kind, to: ME };
          for (const k of ID_KEYS) data[k] = ID;
          data[key] = bad;
          const target = open(data);
          if (!target) continue;
          opened += 1;
          expect(target.href).toMatch(ALLOWED);
        }
      }
    }
    expect(opened).toBeGreaterThan(0);
  });

  it('a hostile value is never part of the route', () => {
    for (const kind of KINDS) {
      for (const bad of HOSTILE) {
        const data: Record<string, unknown> = { kind, to: ME };
        for (const k of ID_KEYS) data[k] = bad;
        const target = open(data);
        // Only the kinds that need no id still open (General chat, Manage roles, the Homework tab).
        if (target) expect(['/general-chat', '/roles', '/homework']).toContain(target.href);
      }
    }
  });

  it.each([
    ['no data', undefined],
    ['null', null],
    ['a string', '{"kind":"general_chat","to":"me"}'],
    ['an array', [{ kind: 'general_chat', to: ME }]],
    ['a number', 7],
    ['no kind', { to: ME, url: '/roles' }],
    ['an unknown kind', { kind: 'weekly_digest', to: ME }],
    ['a kind that is an Object member', { kind: 'constructor', to: ME }],
    ['a kind that is an Object member (2)', { kind: '__proto__', to: ME }],
    ['a kind that is an Object member (3)', { kind: 'toString', to: ME }],
    ['a kind with other letter case', { kind: 'General_Chat', to: ME }],
    ['a kind with spaces', { kind: ' general_chat', to: ME }],
    ['a kind that is a list', { kind: ['general_chat'], to: ME }],
    ['a kind that is a route', { kind: '/roles', to: ME }],
    ['no recipient', { kind: 'general_chat' }],
    ['an empty recipient', { kind: 'general_chat', to: '' }],
    ['a recipient that is a list', { kind: 'general_chat', to: [ME] }],
    ['a recipient that is true', { kind: 'general_chat', to: true }],
    ['another recipient', { kind: 'general_chat', to: 'someone-else' }],
    ['a recipient with other letter case', { kind: 'general_chat', to: 'ME' }],
  ])('%s opens nothing', (_name, data) => {
    expect(open(data)).toBeNull();
  });

  it('url, screen, path, href, route and params fields never choose the screen', () => {
    for (const field of ['url', 'screen', 'path', 'href', 'route', 'pathname', 'params', 'link', 'deeplink', 'tab']) {
      for (const value of ['/delete-account', 'https://evil.example', 'sham://reset-password', { pathname: '/roles' }]) {
        expect(open({ kind: 'general_chat', to: ME, [field]: value })?.href).toBe('/general-chat');
        expect(open({ kind: 'homework_reviewed', to: ME, homework_id: ID, [field]: value })?.href).toBe(`/homework/${ID}`);
        expect(open({ to: ME, [field]: value })).toBeNull();
      }
    }
  });

  it('the tab and the "closes the screens" flag come from the table, never from the data', () => {
    const target = open({ kind: 'general_chat', to: ME, tab: '/delete-account', resetsToTab: 'true', loaded: 'true' });
    expect(target).toEqual({ href: '/general-chat', tab: '/profile', resetsToTab: false, loaded: true });
  });

  it('JSON with __proto__ / constructor keys changes nothing', () => {
    const data = JSON.parse(`{"kind":"chat_message","to":"me","course_id":"${ID}","__proto__":{"course_id":"/roles"},"constructor":"x"}`);
    expect(open(data)?.href).toBe(`/courses/${ID}/chat`);
    expect(({} as Record<string, unknown>).course_id).toBeUndefined();
  });

  it('the handler has no generic "open this path" code: routes are built only in the table', () => {
    const fs = jest.requireActual<{ readFileSync: (f: string, e: 'utf8') => string }>('fs');
    const handler = fs.readFileSync('src/components/NotificationTaps.tsx', 'utf8');
    // Every router call takes the table's target.
    const calls = handler.match(/router\.\w+\([^)]*\)/g) ?? [];
    expect(calls.length).toBeGreaterThan(0);
    // ARU-222: dismissTo (back to the tabs) also takes the table's target; canDismiss() takes nothing.
    for (const call of calls) {
      expect(call).toMatch(/^router\.(navigate|replace|push|dismissTo)\(target\.(tab|href) as never\)$|^router\.canDismiss\(\)$/);
    }
    for (const file of [handler, fs.readFileSync('src/lib/notificationTap.ts', 'utf8')]) {
      expect(file).not.toMatch(/Linking|openURL|WebBrowser|data\.url|\.url\b|ids\.(path|screen|href)/);
    }
  });
});

describe('reminders on the phone (rows 4, 10, 12)', () => {
  const NOW = new Date(2027, 1, 1, 12, 0, 0);
  const H = 3_600_000;
  const base = { createdById: 'OWNER', createdAt: '2026-01-01T00:00:00Z' };
  const list = remindersFor({
    userId: ME,
    role: 'student',
    settings: {},
    courses: [{ ...base, id: 'C', title: 'Algebra Secret Title', description: '' }],
    courseMembers: [{ courseId: 'C', userId: ME, addedById: 'OWNER', addedAt: '' }],
    meetings: [{ ...base, id: 'm1', courseId: 'C', startsAt: new Date(NOW.getTime() + 2 * H).toISOString(), topic: 'Secret topic', status: 'scheduled' }],
    assignments: [
      { ...base, id: 'a1', meetingId: 'm', courseId: 'C', title: 'Fractions Secret', description: '', dueAt: new Date(NOW.getTime() + 30 * H).toISOString() },
    ],
    homework: [
      {
        id: 'h1', studentId: ME, courseId: 'C', title: 'Secret homework', description: '', status: 'checked',
        createdAt: '2026-01-01T00:00:00Z', photoPath: `${ME}/h1.jpg`, checkedAt: '2026-10-20T10:00:00Z',
      },
    ],
    photoDeletionStart: '2027-01-01',
    now: NOW,
    lang: 'en',
  });

  it('each carries only its kind, my account id and ids: no title or text (AC 11), and its kind has a row (AC 14)', () => {
    expect([...new Set(list.map((r) => r.data.kind))].sort()).toEqual(['homework_due', 'meeting_started', 'photo_deletion']);
    for (const r of list) {
      expect(Object.keys(TAP_TARGETS)).toContain(r.data.kind);
      expect(r.data.to).toBe(ME);
      const allowed = ['kind', 'to', 'course_id', 'meeting_id', 'assignment_id'];
      expect(Object.keys(r.data).filter((k) => !allowed.includes(k))).toEqual([]);
      expect(JSON.stringify(r.data)).not.toMatch(/Secret|Algebra|Fractions/);
    }
  });
});
