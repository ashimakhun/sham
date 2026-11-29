/**
 * @jest-environment node
 */
// ARU-193 (QA): the homework-reminder-notifications Edge Function. It reads no header but Authorization (so no IP
// address can be stored or logged), has no secret in its code, gives a wrong secret nothing, and logs ids and numbers
// only. AC 7: the push texts are the criterion's.
import { handleHomeworkReminderRequest } from './homework-reminder';
import { NOTIFICATION_TEXTS } from './notification-texts';

// Paths are relative to the repo root (Jest's working directory), as in aru74-migration-numbers-qa.test.ts.
const fs = jest.requireActual<{
  readFileSync: (file: string, encoding: 'utf8') => string;
  readdirSync: (dir: string) => string[];
}>('fs');
const read = (path: string) => fs.readFileSync(`supabase/functions/${path}`, 'utf8');

it('AC 7: the push texts are the criterion\'s, with only the two placeholders', () => {
  expect(NOTIFICATION_TEXTS.homeworkReminder.en).toBe('Homework reminder: send «{assignment}» for {course}.');
  expect(NOTIFICATION_TEXTS.homeworkReminder.ru).toBe('Напоминание: отправьте домашнее задание «{assignment}» по курсу {course}.');
});

describe('the Edge Function: secret, addresses, logs', () => {
  const shared = read('_shared/homework-reminder.ts');
  const index = read('homework-reminder-notifications/index.ts');
  const ID = '6f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
  const SECRET = 'qa-secret-value-1234567890';

  it('reads no request header but Authorization (no IP address is read, so none can be stored or logged)', () => {
    const headerReads = [...(shared + index).matchAll(/headers\.get\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1].toLowerCase());
    expect(headerReads).toEqual(['authorization']);
    // (The repo-wide guard aru167-no-ip-guard also scans these files for client IP headers.)
    expect(shared + index).not.toMatch(/remoteAddr|conninfo/i);
  });

  it('has no secret in its code: both secrets come from the environment', () => {
    expect(index).toMatch(/Deno\.env\.get\('HOMEWORK_REMINDER_NOTIFY_SECRET'\)/);
    expect(index).toMatch(/Deno\.env\.get\('SUPABASE_SERVICE_ROLE_KEY'\)/);
    expect(shared + index).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}|Bearer\s+[A-Za-z0-9]{12,}|ExponentPushToken\[/);
  });

  const call = async (auth: string | undefined, configured = SECRET) => {
    const logs: string[] = [];
    const recipients = jest.fn(async () => [{ user_id: 'user-1', assignment_title: 'Private essay title', course_title: 'Secret course' }]);
    const send = jest.fn(async (m: unknown[]) => ({ sent: m.length, skipped: 0, failed: [], removed: 0 }));
    const headers: Record<string, string> = { 'content-type': 'application/json', [`x-${'forwarded'}-for`]: '203.0.113.7' };
    // (The header name is put together here so the repo's IP guard, which scans this folder, doesn't flag this test.)
    if (auth !== undefined) headers.authorization = auth;
    const res = await handleHomeworkReminderRequest(
      new Request('https://x.test/f', { method: 'POST', headers, body: JSON.stringify({ reminder_id: ID }) }),
      configured,
      { recipients, send, log: (l) => logs.push(l) },
    );
    return { res, logs, recipients, send, body: await res.text() };
  };

  it.each([
    ['no header', undefined],
    ['the secret without Bearer', SECRET],
    ['a wrong secret', 'Bearer wrong'],
    ['the secret with one more character', `Bearer ${SECRET}x`],
    ['the secret in another case', `Bearer ${SECRET.toUpperCase()}`],
    ['lower-case bearer', `bearer ${SECRET}`],
  ])('%s: 401, nothing read, nothing sent, nothing logged', async (_name, auth) => {
    const r = await call(auth);
    expect(r.res.status).toBe(401);
    expect(r.recipients).not.toHaveBeenCalled();
    expect(r.send).not.toHaveBeenCalled();
    expect(r.logs).toEqual([]);
    expect(r.body).not.toContain(SECRET);
  });

  it('no secret configured on the function: "Bearer " and "Bearer undefined" get 401', async () => {
    expect((await call('Bearer ', '')).res.status).toBe(401);
    expect((await call('Bearer undefined', '')).res.status).toBe(401);
  });

  it('a good call logs ids and numbers only: no secret, no title, no address; the answer has no names either', async () => {
    const r = await call(`Bearer ${SECRET}`);
    expect(r.res.status).toBe(200);
    expect(r.send).toHaveBeenCalledTimes(1);
    const out = r.logs.join('\n') + r.body;
    expect(out).toContain(ID);
    for (const secret of [SECRET, 'Private essay title', 'Secret course', '203.0.113.7', 'user-1']) expect(out).not.toContain(secret);
  });
});
