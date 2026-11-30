/**
 * @jest-environment node
 */
// QA ARU-199: the daily-homework-reminder-notifications function, the gaps the dev test leaves: the texts for the
// counts where a language's plural forms differ (1, 2, 5, 11, 21, 22, 25, 101), the secret check (no partial match,
// nothing echoed), what a run logs and answers (never the secret, an access token or a push token), batches of 100
// with one batch failing, and the switch turned off between choosing and sending.
import { dailyHomeworkMessages, dailyHomeworkText, handleDailyHomeworkRequest, type DailyHomeworkRow } from './daily-homework';
import { EXPO_PUSH_URL, PUSH_TITLE, sendPushMessages } from './push';
import { pushClient, pushFetch } from './push-test-helpers';

const fs = jest.requireActual<{ readFileSync: (file: string, encoding: 'utf8') => string }>('fs');

const SECRET = 'c0ffee-secret-0123456789abcdef';
const ACCESS_TOKEN = 'expo-access-token-zyx';

function request(headers: Record<string, string> = { 'x-cron-secret': SECRET }, method = 'POST') {
  return new Request('https://x.test/functions/v1/daily-homework-reminder-notifications', {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: method === 'POST' ? '{}' : undefined,
  });
}
const row = (userId: string, toSend: number, toCheck: number): DailyHomeworkRow => ({ user_id: userId, to_send: toSend, to_check: toCheck });

describe('AC 4: the texts for every count', () => {
  const counts = [1, 2, 5, 11, 21, 22, 25, 101];

  it.each(counts)('English, n = %d: "is" only for exactly 1', (n) => {
    expect(dailyHomeworkText('en', n, 0)).toBe(`You have ${n} homework to send.`);
    expect(dailyHomeworkText('en', 0, n)).toBe(n === 1 ? '1 homework is waiting for checking.' : `${n} homework are waiting for checking.`);
  });

  it.each(counts)('Russian, n = %d: the number after a colon, so the same words are right for every count', (n) => {
    expect(dailyHomeworkText('ru', n, 0)).toBe(`Нужно отправить домашних заданий: ${n}.`);
    expect(dailyHomeworkText('ru', 0, n)).toBe(`Ждут проверки: ${n}.`);
    expect(dailyHomeworkText('ru', n, n)).toBe(`Нужно отправить домашних заданий: ${n}.\nЖдут проверки: ${n}.`);
  });

  it('no text keeps a placeholder, and no Russian text has a word that would need another form after a number', () => {
    for (const lang of ['en', 'ru'] as const) {
      for (const n of counts) {
        const text = dailyHomeworkText(lang, n, n);
        expect(text).not.toMatch(/[{}]/);
        expect(text.split('\n')).toHaveLength(2);
      }
    }
    // «21 домашних заданий» would be wrong; «домашних заданий: 21» is not.
    for (const n of counts) expect(dailyHomeworkText('ru', n, n)).not.toMatch(/\d\s+[а-яё]/i);
  });
});

describe('the secret', () => {
  const guarded = async (headers: Record<string, string>, secret = SECRET) => {
    const claim = jest.fn(async () => [row('a', 1, 0)]);
    const send = jest.fn(async () => ({ sent: 1, skipped: 0, failed: [], removed: 0 }));
    const logs: string[] = [];
    const res = await handleDailyHomeworkRequest(request(headers), secret, { claim, send, log: (l) => logs.push(l) });
    return { res, claim, send, logs, body: await res.text() };
  };

  it.each([
    ['the secret plus one more character', { 'x-cron-secret': `${SECRET}0` }],
    ['the secret with a space after it', { 'x-cron-secret': `${SECRET} x` }],
    ['the first half of the secret', { 'x-cron-secret': SECRET.slice(0, SECRET.length / 2) }],
    ['the secret with its last character changed', { 'x-cron-secret': `${SECRET.slice(0, -1)}e` }],
    ['the secret in Authorization only', { authorization: `Bearer ${SECRET}` }],
    ['the secret in the apikey header only', { apikey: SECRET }],
    ['the secret in another header name', { 'x-secret': SECRET }],
  ])('401 for %s; nothing is claimed, sent or logged, and the answer says nothing', async (_name, headers) => {
    const { res, claim, send, logs, body } = await guarded(headers);
    expect(res.status).toBe(401);
    expect(body).toBe('Unauthorized');
    expect(claim).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(logs).toEqual([]);
  });

  it('a function with no secret set accepts nothing, also not a request without the header', async () => {
    for (const headers of [{}, { 'x-cron-secret': '' }, { 'x-cron-secret': 'undefined' }, { 'x-cron-secret': 'null' }]) {
      const { res, claim } = await guarded(headers, '');
      expect(res.status).toBe(401);
      expect(claim).not.toHaveBeenCalled();
    }
  });

  it('the header name is case-insensitive (pg_net may send it in any case), the value is not', async () => {
    expect((await guarded({ 'X-Cron-Secret': SECRET })).res.status).toBe(200);
    expect((await guarded({ 'x-cron-secret': SECRET.toUpperCase() })).res.status).toBe(401);
  });

  it('GET, PUT and DELETE are refused before the secret is even looked at', async () => {
    for (const method of ['GET', 'PUT', 'DELETE']) {
      const claim = jest.fn(async () => []);
      const res = await handleDailyHomeworkRequest(request({ 'x-cron-secret': SECRET }, method), SECRET, { claim, send: jest.fn() });
      expect(res.status).toBe(405);
      expect(claim).not.toHaveBeenCalled();
    }
  });
});

describe('a run through the real push sender', () => {
  const run = async (
    rows: DailyHomeworkRow[],
    links: Parameters<typeof pushClient>[0],
    profiles: Parameters<typeof pushClient>[1] = [],
    answers: Parameters<typeof pushFetch>[0] = [],
  ) => {
    const { client } = pushClient(links, profiles);
    const push = pushFetch(answers);
    const logs: string[] = [];
    const claim = jest.fn(async () => rows);
    const res = await handleDailyHomeworkRequest(request(), SECRET, {
      claim,
      send: (messages) => sendPushMessages(client, push.fetch, messages, { sleep: async () => {}, accessToken: ACCESS_TOKEN }),
      log: (line) => logs.push(line),
    });
    const text = await res.text();
    return { push, logs, claim, status: res.status, text, report: JSON.parse(text) };
  };

  it('250 accounts go out in batches of at most 100; a batch the push service refuses fails only its own accounts', async () => {
    const rows = Array.from({ length: 250 }, (_, i) => row(`u${i}`, 1, 0));
    const links = rows.map((r, i) => ({ user_id: r.user_id, chat_id: i }));
    const { push, report, claim, status, logs } = await run(rows, links, [], [
      (batch) => ({ status: 200, body: { data: batch.map(() => ({ status: 'ok' })) } }),
      () => ({ status: 400, body: { errors: [{ message: 'bad request' }] } }),
    ]);
    expect(status).toBe(200);
    expect(claim).toHaveBeenCalledTimes(1);
    expect(push.requests.map((r) => r.batch.length)).toEqual([100, 100, 50]);
    expect(push.requests.every((r) => r.url === EXPO_PUSH_URL)).toBe(true);
    expect(report.recipients).toBe(250);
    expect(report.sent).toBe(150);
    expect(report.failed).toHaveLength(100);
    expect(report.failed[0]).toEqual({ userId: 'u100', error: '400 bad request' });
    expect(report.failed[99].userId).toBe('u199');
    // The 400 is not retried (4 requests would mean a retry), and nothing is sent again for the failed accounts.
    expect(push.mock).toHaveBeenCalledTimes(3);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('250 recipient(s), sent 150, skipped 0, removed 0, failed 100');
  });

  it('what a run logs and answers never holds the secret, the Expo access token or a push token', async () => {
    const rows = [row('a', 2, 0), row('b', 0, 3), row('c', 1, 1)];
    const links = [
      { user_id: 'a', chat_id: 'tok-a' },
      { user_id: 'b', chat_id: 'tok-b' },
      { user_id: 'c', chat_id: 'tok-c' },
    ];
    const ok = await run(rows, links);
    const down = () => ({ status: 503 });
    const failing = await run(rows, links, [], [down, down, down]);
    const thrown = await run(rows, links, [], [new Error('socket hang up'), new Error('socket hang up'), new Error('socket hang up')].map((e) => () => e));
    for (const r of [ok, failing, thrown]) {
      const out = r.logs.join('\n') + r.text;
      expect(out).not.toContain(SECRET);
      expect(out).not.toContain(ACCESS_TOKEN);
      expect(out).not.toContain('ExponentPushToken');
      expect(out).not.toMatch(/tok-[abc]/);
      expect(out).not.toMatch(/homework to send|waiting for checking|Ждут/); // counts and texts stay out of the log too
    }
    // The access token goes to Expo only, as a bearer header.
    expect(ok.push.requests[0].headers.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
    expect(ok.report).toEqual({ recipients: 3, sent: 3, skipped: 0, failed: [], removed: 0 });
    expect(failing.report.sent).toBe(0);
    expect(failing.report.failed.map((f: { userId: string }) => f.userId)).toEqual(['a', 'b', 'c']);
    expect(thrown.report.failed).toHaveLength(3);
  });

  it('each recipient gets its own language, the title "Sham", and nothing but the counts', async () => {
    const { push } = await run(
      [row('en', 1, 0), row('ru', 21, 2), row('dev-ru', 0, 1), row('other', 5, 0)],
      [
        { user_id: 'en', chat_id: 1 },
        { user_id: 'ru', chat_id: 2 },
        { user_id: 'dev-ru', chat_id: 3 },
        { user_id: 'other', chat_id: 4 },
      ],
      [
        { id: 'en', language: 'en', device_language: 'ru' },
        { id: 'ru', language: 'ru', device_language: 'en' },
        { id: 'dev-ru', language: null, device_language: 'ru' },
        { id: 'other', language: null, device_language: 'kk' },
      ],
    );
    expect(push.sent()).toEqual([
      [1, 'You have 1 homework to send.'],
      [2, 'Нужно отправить домашних заданий: 21.\nЖдут проверки: 2.'],
      [3, 'Ждут проверки: 1.'],
      [4, 'You have 5 homework to send.'],
    ]);
    for (const p of push.requests[0].batch) {
      expect(p.title).toBe(PUSH_TITLE);
      expect(PUSH_TITLE).toBe('Sham');
      // ARU-198: only the kind and the recipient's own id, so a tap opens the Homework tab.
      expect(Object.keys(p.data ?? {}).sort()).toEqual(['kind', 'to']);
      expect(p.data?.kind).toBe('daily_homework');
      expect(Object.keys(p).sort()).toEqual(['body', 'channelId', 'data', 'priority', 'sound', 'title', 'to']);
    }
  });

  it('AC 6: the switch turned off between choosing and sending is still respected by the sender', async () => {
    const { push, report } = await run(
      [row('on', 1, 0), row('off', 3, 0)],
      [
        { user_id: 'on', chat_id: 1 },
        { user_id: 'off', chat_id: 2, notify_daily_homework: false },
      ],
    );
    expect(push.sent()).toEqual([[1, 'You have 1 homework to send.']]);
    expect(report).toEqual({ recipients: 2, sent: 1, skipped: 1, failed: [], removed: 0 });
  });

  it('a user with two phones gets the same single message on both, counted once', async () => {
    const { push, report } = await run(
      [row('a', 2, 0)],
      [
        { user_id: 'a', chat_id: 1 },
        { user_id: 'a', chat_id: 2 },
      ],
    );
    expect(push.sent()).toEqual([
      [1, 'You have 2 homework to send.'],
      [2, 'You have 2 homework to send.'],
    ]);
    expect(report.sent).toBe(1);
  });
});

describe('what the database hands over', () => {
  it('counts that arrive as text (a bigint from PostgREST) are read as numbers; junk never reaches a push', () => {
    const rows = [
      { user_id: 'a', to_send: '3', to_check: '0' },
      { user_id: 'b', to_send: '1; drop', to_check: null },
      { user_id: 'c', to_send: -2, to_check: 1.5 },
    ] as unknown as DailyHomeworkRow[];
    const messages = dailyHomeworkMessages(rows);
    expect(messages.map((m) => [m.userId, m.text])).toEqual([['a', 'You have 3 homework to send.']]);
  });
});

describe('setup: names in the code, the migration and the README agree', () => {
  const index = fs.readFileSync('supabase/functions/daily-homework-reminder-notifications/index.ts', 'utf8');
  const migration = fs.readFileSync('supabase/migrations/0086_daily_homework_reminder.sql', 'utf8');
  const readme = fs.readFileSync('README.md', 'utf8');

  it('the function reads only DAILY_REMINDER_SECRET, EXPO_ACCESS_TOKEN and the two values Supabase provides', () => {
    const names = [...index.matchAll(/Deno\.env\.get\('([A-Z_]+)'\)/g)].map((m) => m[1]).sort();
    expect(names).toEqual(['DAILY_REMINDER_SECRET', 'EXPO_ACCESS_TOKEN', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_URL']);
  });

  it('the migration reads the URL and the secret from Vault by name and writes neither', () => {
    const names = [...migration.matchAll(/vault\.decrypted_secrets where name = '([a-z_]+)'/g)].map((m) => m[1]).sort();
    expect(names).toEqual(['daily_reminder_secret', 'daily_reminder_url']);
    expect(migration).not.toMatch(/vault\.create_secret/);
    expect(migration).not.toMatch(/https?:\/\//);
    expect(migration).not.toMatch(/x-cron-secret',\s*'/); // the header value is never a literal
  });

  it('one cron job, scheduled once by name', () => {
    expect(migration.match(/select cron\.schedule\(/g)).toHaveLength(1);
    expect(migration).toMatch(/cron\.schedule\(\s*'daily-homework-reminders',\s*'\*\/15 \* \* \* \*'/);
  });

  it('the README lists the migration under its number 0086 and the same names', () => {
    expect(readme).toContain('`0086_daily_homework_reminder.sql`');
    expect(readme).not.toContain('0085_daily_homework_reminder');
    const section = readme.slice(readme.indexOf('#### Daily homework reminder (ARU-199)'));
    for (const name of ['DAILY_REMINDER_SECRET', 'daily_reminder_url', 'daily_reminder_secret', 'daily-homework-reminders', '--no-verify-jwt']) {
      expect(section).toContain(name);
    }
  });
});
