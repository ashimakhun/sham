/**
 * @jest-environment node
 */
// ARU-199: the daily-homework-reminder-notifications function's logic, with the database and the sender mocked, and
// end to end through the real push sender with fetch and the service-role client mocked. Nothing here reads the
// clock: which accounts are due "now" is the database's decision (claim_daily_homework_reminders(), tested in
// supabase/tests/aru199_daily_homework_reminder.test.sql with fixed moments).
import {
  dailyHomeworkMessages,
  dailyHomeworkText,
  handleDailyHomeworkRequest,
  type DailyHomeworkDeps,
  type DailyHomeworkRow,
} from './daily-homework';
import { type NotificationMessage, type SendResult, SWITCH_COLUMN } from './notification';
import { NOTIFICATION_TEXTS } from './notification-texts';
import { PUSH_TITLE, sendPushMessages } from './push';
import { pushClient, pushFetch } from './push-test-helpers';

const fs = jest.requireActual<{ readFileSync: (file: string, encoding: 'utf8') => string }>('fs');

const SECRET = 'top-secret-value';

function request(secret: string | null = SECRET, method = 'POST', header = 'x-cron-secret') {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (secret !== null) headers[header] = secret;
  return new Request('https://x.test/functions/v1/daily-homework-reminder-notifications', {
    method,
    headers,
    body: method === 'GET' ? undefined : '{}',
  });
}

function deps(rows: DailyHomeworkRow[] = [], result?: Partial<SendResult>) {
  const logs: string[] = [];
  const sent: NotificationMessage[][] = [];
  const d: DailyHomeworkDeps = {
    claim: jest.fn(async () => rows),
    send: jest.fn(async (messages: NotificationMessage[]) => {
      sent.push(messages);
      return { sent: messages.length, skipped: 0, failed: [], removed: 0, ...result };
    }),
    log: (line) => logs.push(line),
  };
  return { d, logs, sent };
}

const row = (userId: string, toSend: number, toCheck: number): DailyHomeworkRow => ({
  user_id: userId,
  to_send: toSend,
  to_check: toCheck,
});

describe('AC 4: the text', () => {
  it.each([
    ['en', 1, 0, 'You have 1 homework to send.'],
    ['en', 5, 0, 'You have 5 homework to send.'],
    ['en', 0, 1, '1 homework is waiting for checking.'],
    ['en', 0, 5, '5 homework are waiting for checking.'],
    ['ru', 1, 0, 'Нужно отправить домашних заданий: 1.'],
    ['ru', 5, 0, 'Нужно отправить домашних заданий: 5.'],
    ['ru', 0, 1, 'Ждут проверки: 1.'],
    ['ru', 0, 5, 'Ждут проверки: 5.'],
  ] as const)('%s, %i to send, %i to check: exactly the story\'s line', (lang, toSend, toCheck, text) => {
    expect(dailyHomeworkText(lang, toSend, toCheck)).toBe(text);
  });

  it('both counts: "to send" first, a line break, then "to check"', () => {
    expect(dailyHomeworkText('en', 2, 3)).toBe('You have 2 homework to send.\n3 homework are waiting for checking.');
    expect(dailyHomeworkText('en', 1, 1)).toBe('You have 1 homework to send.\n1 homework is waiting for checking.');
    expect(dailyHomeworkText('ru', 2, 3)).toBe('Нужно отправить домашних заданий: 2.\nЖдут проверки: 3.');
    expect(dailyHomeworkText('ru', 1, 1)).toBe('Нужно отправить домашних заданий: 1.\nЖдут проверки: 1.');
  });

  it.each([2, 3, 4, 11, 12, 14, 21, 22, 25, 101, 111])(
    'Russian needs no plural forms: the number comes after a colon, so %i reads correctly',
    (n) => {
      expect(dailyHomeworkText('ru', n, n)).toBe(`Нужно отправить домашних заданий: ${n}.\nЖдут проверки: ${n}.`);
      // English: every count but 1 uses "are".
      expect(dailyHomeworkText('en', n, n)).toBe(`You have ${n} homework to send.\n${n} homework are waiting for checking.`);
    },
  );

  it('large counts are shown as numbers, with no cap', () => {
    expect(dailyHomeworkText('en', 23, 1234)).toBe('You have 23 homework to send.\n1234 homework are waiting for checking.');
  });

  it('nothing to send and nothing to check: no text', () => {
    expect(dailyHomeworkText('en', 0, 0)).toBe('');
    expect(dailyHomeworkText('ru', 0, 0)).toBe('');
  });

  it('a count that isn\'t a whole positive number is treated as 0 (never "NaN" or "-1" in a push)', () => {
    for (const bad of [null, undefined, -1, 1.5, Number.NaN, 'many', {}, Number.POSITIVE_INFINITY]) {
      expect(dailyHomeworkText('en', bad, 2)).toBe('2 homework are waiting for checking.');
      expect(dailyHomeworkText('en', 2, bad)).toBe('You have 2 homework to send.');
    }
    // A count that arrives as text (a bigint from the database) still counts.
    expect(dailyHomeworkText('en', '3', '0')).toBe('You have 3 homework to send.');
  });

  it('the catalog has the four texts, each in English and Russian with a note', () => {
    for (const id of ['dailyHomeworkToSendOne', 'dailyHomeworkToSendOther', 'dailyHomeworkToCheckOne', 'dailyHomeworkToCheckOther'] as const) {
      const entry = NOTIFICATION_TEXTS[id];
      expect(entry.en).toContain('{n}');
      expect(entry.ru).toMatch(/[а-яё]/i);
      expect(entry.ru).toContain('{n}');
      expect(entry.note).toMatch(/^Daily homework reminder · /);
    }
  });
});

describe('the messages', () => {
  it('one message per account, kind daily_homework, with both languages; names nobody and no homework', () => {
    const messages = dailyHomeworkMessages([row('listener', 2, 0), row('checker', 0, 1), row('both', 1, 4)]);
    expect(messages).toEqual([
      { userId: 'listener', kind: 'daily_homework', text: 'You have 2 homework to send.' },
      { userId: 'checker', kind: 'daily_homework', text: '1 homework is waiting for checking.' },
      { userId: 'both', kind: 'daily_homework', text: 'You have 1 homework to send.\n4 homework are waiting for checking.' },
    ]);
    expect(messages.map((m) => m.texts?.ru)).toEqual([
      'Нужно отправить домашних заданий: 2.',
      'Ждут проверки: 1.',
      'Нужно отправить домашних заданий: 1.\nЖдут проверки: 4.',
    ]);
  });

  it('AC 5: an account with 0 and 0 gets no message', () => {
    expect(dailyHomeworkMessages([row('a', 0, 0), row('b', 0, 2)]).map((m) => m.userId)).toEqual(['b']);
    expect(dailyHomeworkMessages([])).toEqual([]);
  });

  it('an account listed twice gets one message; a row with no account is ignored', () => {
    const messages = dailyHomeworkMessages([row('a', 1, 0), row('a', 9, 9), { user_id: '', to_send: 3, to_check: 0 }, null as never]);
    expect(messages).toEqual([{ userId: 'a', kind: 'daily_homework', text: 'You have 1 homework to send.' }]);
  });

  it('AC 6: the kind has its own switch column, shared with no other kind', () => {
    expect(SWITCH_COLUMN.daily_homework).toBe('notify_daily_homework');
    expect(Object.values(SWITCH_COLUMN).filter((c) => c === 'notify_daily_homework')).toHaveLength(1);
  });
});

describe('the request', () => {
  it.each([
    ['no secret header', null],
    ['a wrong secret', 'top-secret-valuE'],
    ['the secret in another case', SECRET.toUpperCase()],
    ['a prefix of the secret', SECRET.slice(0, -1)],
    ['an empty secret', ''],
  ])('401 for %s: nothing is claimed or sent', async (_name, given) => {
    const { d } = deps([row('a', 1, 0)]);
    const res = await handleDailyHomeworkRequest(request(given), SECRET, d);
    expect(res.status).toBe(401);
    expect(d.claim).not.toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
  });

  it('401 when the function has no secret set, even for an empty header', async () => {
    const { d } = deps([row('a', 1, 0)]);
    expect((await handleDailyHomeworkRequest(request(''), '', d)).status).toBe(401);
    expect((await handleDailyHomeworkRequest(request(null), '', d)).status).toBe(401);
    expect(d.claim).not.toHaveBeenCalled();
  });

  it('401 when the secret comes as a bearer token instead of x-cron-secret', async () => {
    const { d } = deps([row('a', 1, 0)]);
    const res = await handleDailyHomeworkRequest(request(`Bearer ${SECRET}`, 'POST', 'authorization'), SECRET, d);
    expect(res.status).toBe(401);
    expect(d.claim).not.toHaveBeenCalled();
  });

  it('405 for anything but POST', async () => {
    const { d } = deps();
    expect((await handleDailyHomeworkRequest(request(SECRET, 'GET'), SECRET, d)).status).toBe(405);
    expect(d.claim).not.toHaveBeenCalled();
  });

  it('a run: one claim, one sender call, and a report', async () => {
    const { d, sent, logs } = deps([row('a', 2, 0), row('b', 0, 3)]);
    const res = await handleDailyHomeworkRequest(request(), SECRET, d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ recipients: 2, sent: 2, skipped: 0, failed: [], removed: 0 });
    expect(d.claim).toHaveBeenCalledTimes(1);
    expect(d.claim).toHaveBeenCalledWith(); // no clock is passed: the database uses its own
    expect(sent).toHaveLength(1);
    expect(sent[0].map((m) => m.userId)).toEqual(['a', 'b']);
    expect(logs).toEqual(['daily-homework: 2 recipient(s), sent 2, skipped 0, removed 0, failed 0']);
  });

  it('AC 5: nobody due: 200, the sender is not called', async () => {
    const { d, logs } = deps([]);
    const res = await handleDailyHomeworkRequest(request(), SECRET, d);
    expect(await res.json()).toEqual({ recipients: 0, sent: 0, skipped: 0, failed: [], removed: 0 });
    expect(d.send).not.toHaveBeenCalled();
    expect(logs).toEqual(['daily-homework: 0 recipient(s), sent 0, skipped 0, removed 0, failed 0']);
  });

  it('a database error: 500, nothing sent, logged', async () => {
    const { d, logs } = deps();
    (d.claim as jest.Mock).mockRejectedValue(new Error('db down'));
    const res = await handleDailyHomeworkRequest(request(), SECRET, d);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'db down' });
    expect(d.send).not.toHaveBeenCalled();
    expect(logs).toEqual(['daily-homework: claim failed: db down']);
  });

  it('AC 10: failures are reported and logged with ids only, and the run still answers 200', async () => {
    const { d, logs } = deps([row('a', 1, 0), row('b', 0, 1)], { sent: 1, failed: [{ userId: 'b', error: 'InvalidCredentials' }] });
    const res = await handleDailyHomeworkRequest(request(), SECRET, d);
    expect(res.status).toBe(200);
    expect((await res.json()).failed).toEqual([{ userId: 'b', error: 'InvalidCredentials' }]);
    expect(logs[0]).toBe('daily-homework: 2 recipient(s), sent 1, skipped 0, removed 0, failed 1 (b: InvalidCredentials)');
    expect(d.claim).toHaveBeenCalledTimes(1); // nothing is retried
  });

  it('AC 10: a sender that throws fails every message of the run, without an unhandled error', async () => {
    const { d, logs } = deps([row('a', 1, 0), row('b', 0, 1)]);
    (d.send as jest.Mock).mockRejectedValue(new Error('boom'));
    const res = await handleDailyHomeworkRequest(request(), SECRET, d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      recipients: 2,
      sent: 0,
      skipped: 0,
      failed: [
        { userId: 'a', error: 'boom' },
        { userId: 'b', error: 'boom' },
      ],
      removed: 0,
    });
    expect(logs[0]).toContain('failed 2 (a: boom; b: boom)');
  });

  it('the job runs twice: the second run claims nobody, so nobody is pushed twice', async () => {
    // The database returns an account once per local day (tested in SQL); here: what the function does with that.
    const claim = jest.fn<Promise<DailyHomeworkRow[]>, []>().mockResolvedValueOnce([row('a', 1, 0)]).mockResolvedValue([]);
    const send = jest.fn(async (m: NotificationMessage[]) => ({ sent: m.length, skipped: 0, failed: [], removed: 0 }));
    await handleDailyHomeworkRequest(request(), SECRET, { claim, send });
    await handleDailyHomeworkRequest(request(), SECRET, { claim, send });
    await handleDailyHomeworkRequest(request(), SECRET, { claim, send });
    expect(claim).toHaveBeenCalledTimes(3);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('end to end through the push sender', () => {
  const run = async (
    rows: DailyHomeworkRow[],
    links: Parameters<typeof pushClient>[0],
    profiles: Parameters<typeof pushClient>[1] = [],
    answers: Parameters<typeof pushFetch>[0] = [],
  ) => {
    const { client, deleted } = pushClient(links, profiles);
    const push = pushFetch(answers);
    const logs: string[] = [];
    const res = await handleDailyHomeworkRequest(request(), SECRET, {
      claim: async () => rows,
      send: (messages) => sendPushMessages(client, push.fetch, messages, { sleep: async () => {} }),
      log: (line) => logs.push(line),
    });
    return { report: await res.json(), push, logs, deleted };
  };

  it('AC 4: each account gets one push in its language (language, then device language, then English)', async () => {
    const { report, push } = await run(
      [row('en', 2, 0), row('ru', 0, 1), row('device-ru', 1, 3), row('unknown', 0, 2)],
      [
        { user_id: 'en', chat_id: 1 },
        { user_id: 'ru', chat_id: 2 },
        { user_id: 'device-ru', chat_id: 3 },
        { user_id: 'unknown', chat_id: 4 },
      ],
      [
        { id: 'en', language: 'en', device_language: 'ru' },
        { id: 'ru', language: 'ru', device_language: 'en' },
        { id: 'device-ru', language: null, device_language: 'ru' },
        { id: 'unknown', language: null, device_language: null },
      ],
    );
    expect(report).toEqual({ recipients: 4, sent: 4, skipped: 0, failed: [], removed: 0 });
    expect(push.sent()).toEqual([
      [1, 'You have 2 homework to send.'],
      [2, 'Ждут проверки: 1.'],
      [3, 'Нужно отправить домашних заданий: 1.\nЖдут проверки: 3.'],
      [4, '2 homework are waiting for checking.'],
    ]);
  });

  it('AC 4: the title is "Sham"; ARU-198: the data is only the kind and the recipient\'s id (a tap opens the Homework tab)', async () => {
    const { push } = await run([row('a', 1, 1)], [{ user_id: 'a', chat_id: 1 }]);
    const [payload] = push.requests[0].batch;
    expect(payload.title).toBe(PUSH_TITLE);
    expect(PUSH_TITLE).toBe('Sham');
    expect(payload.body).toBe('You have 1 homework to send.\n1 homework is waiting for checking.');
    expect(payload.data).toEqual({ kind: 'daily_homework', to: 'a' });
    expect(Object.keys(payload).sort()).toEqual(['body', 'channelId', 'data', 'priority', 'sound', 'title', 'to']);
  });

  it('a listener who is also a mentor gets ONE push with both lines, not two pushes', async () => {
    const { push, report } = await run([row('m', 3, 2)], [{ user_id: 'm', chat_id: 7 }]);
    expect(push.sent()).toEqual([[7, 'You have 3 homework to send.\n2 homework are waiting for checking.']]);
    expect(report.sent).toBe(1);
  });

  it('AC 6: the switch off is skipped; every other switch off changes nothing', async () => {
    const others = Object.fromEntries(
      Object.values(SWITCH_COLUMN).filter((c) => c !== 'notify_daily_homework').map((c) => [c, false]),
    );
    const { push, report } = await run(
      [row('off', 1, 0), row('others-off', 1, 0), row('no-row', 1, 0)],
      [
        { user_id: 'off', chat_id: 1, notify_daily_homework: false },
        { user_id: 'others-off', chat_id: 2, ...others },
        { user_id: 'no-row-phone-only', chat_id: 9 },
      ],
    );
    // 'no-row' has no phone in this fake (a row is a phone), so it is skipped too: no error.
    expect(push.sent()).toEqual([[2, 'You have 1 homework to send.']]);
    expect(report).toEqual({ recipients: 3, sent: 1, skipped: 2, failed: [], removed: 0 });
  });

  it('AC 10: one account\'s push fails, the others are still sent; the dead phone is removed; nothing is retried', async () => {
    const { push, report, logs, deleted } = await run(
      [row('a', 1, 0), row('gone', 2, 0), row('c', 0, 3)],
      [
        { user_id: 'a', chat_id: 1 },
        { user_id: 'gone', chat_id: 2 },
        { user_id: 'c', chat_id: 3 },
      ],
      [],
      [
        () => ({
          status: 200,
          body: {
            data: [
              { status: 'ok', id: 'x' },
              { status: 'error', message: 'not registered', details: { error: 'DeviceNotRegistered' } },
              { status: 'ok', id: 'y' },
            ],
          },
        }),
      ],
    );
    expect(report.sent).toBe(2);
    expect(report.failed).toEqual([{ userId: 'gone', error: 'DeviceNotRegistered: not registered' }]);
    expect(report.removed).toBe(1);
    expect(deleted).toEqual(['ExponentPushToken[2]']);
    expect(push.mock).toHaveBeenCalledTimes(1);
    expect(logs[0]).toContain('failed 1 (gone: DeviceNotRegistered: not registered)');
  });

  it('AC 10: the push service is down: every message fails within this run, and the run still answers', async () => {
    const down = () => ({ status: 503 });
    const { report, push } = await run([row('a', 1, 0)], [{ user_id: 'a', chat_id: 1 }], [], [down, down, down]);
    expect(report.sent).toBe(0);
    expect(report.failed).toHaveLength(1);
    expect(push.mock).toHaveBeenCalledTimes(3); // the sender's own tries; no later run retries (the day is recorded)
  });
});

describe('the Edge Function and the migration', () => {
  const index = fs.readFileSync('supabase/functions/daily-homework-reminder-notifications/index.ts', 'utf8');
  const migration = fs.readFileSync('supabase/migrations/0086_daily_homework_reminder.sql', 'utf8');
  const shared = fs.readFileSync('supabase/functions/_shared/daily-homework.ts', 'utf8');

  it('the function reads its secret from the environment and calls the claim function with no arguments', () => {
    expect(index).toContain("Deno.env.get('DAILY_REMINDER_SECRET')");
    expect(index).toContain("supabase.rpc('claim_daily_homework_reminders')");
    expect(index).toContain('handleDailyHomeworkRequest(request, secret,');
  });

  it('no secret, key or project address is written in the code', () => {
    for (const text of [index, migration, shared]) {
      expect(text).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/); // a JWT
      expect(text).not.toMatch(/https:\/\/[a-z0-9]{20}\.supabase\.co/); // a real project URL
      expect(text).not.toMatch(/secret\s*[:=]\s*'[0-9a-f]{16,}'/i);
    }
    expect(migration).toContain("where name = 'daily_reminder_url'");
    expect(migration).toContain("where name = 'daily_reminder_secret'");
  });

  it('the push code is platform-neutral: this story adds no iOS- or Android-only branch', () => {
    for (const text of [index, shared]) expect(text).not.toMatch(/android|ios|apns|fcm|Platform\./i);
  });

  it('never stores an IP address: neither the function nor the migration reads one', () => {
    for (const text of [index, shared]) expect(text).not.toMatch(/x-forwarded-for|x-real-ip|remoteAddr|\bip\b/i);
    expect(migration).not.toMatch(/\binet\b|x-forwarded-for|inet_client_addr/i);
  });

  it('the cron job runs every 15 minutes and is named daily-homework-reminders', () => {
    expect(migration).toMatch(/cron\.schedule\(\s*'daily-homework-reminders',\s*'\*\/15 \* \* \* \*'/);
  });

  it('the README has the setup steps: migration, function secret, deploy without JWT, the two Vault values', () => {
    const readme = fs.readFileSync('README.md', 'utf8');
    const section = readme.slice(readme.indexOf('#### Daily homework reminder (ARU-199)'));
    expect(section).toContain('supabase/migrations/0086_daily_homework_reminder.sql');
    expect(section).toContain('npx supabase secrets set DAILY_REMINDER_SECRET=<secret>');
    expect(section).toContain('npx supabase functions deploy daily-homework-reminder-notifications --no-verify-jwt');
    expect(section).toContain("'daily_reminder_url'");
    expect(section).toContain("'daily_reminder_secret'");
  });
});
