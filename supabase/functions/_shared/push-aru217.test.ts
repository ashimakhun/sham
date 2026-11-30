/**
 * @jest-environment node
 */
// ARU-217: a push token, and any free text the push service writes, never reaches a log line or a function's JSON
// answer. Expo's DeviceNotRegistered ticket quotes the dead token in its message; the sender keeps the error code only.
import { handleDailyHomeworkRequest } from './daily-homework';
import { handleHomeworkReminderRequest } from './homework-reminder';
import { handleMeetingNotesRequest } from './meeting-notes';
import { REDACTED, redactPushTokens, sendPushMessages } from './push';
import { pushClient, pushFetch, tokenFor } from './push-test-helpers';
import type { NotificationMessage } from './notification';

const noWait = { sleep: async () => {} };
const msg = (userId: string): NotificationMessage => ({ userId, kind: 'chat_message', text: 'hello' });
const TOKEN = tokenFor('dEaDtOkEn-217_xyz');
/** Expo's real ticket for a phone that uninstalled the app. */
const notRegistered = (token: string) => ({
  status: 'error',
  message: `"${token}" is not a registered push notification recipient`,
  details: { error: 'DeviceNotRegistered' },
});
const APNS = 'a1b2c3d4e5f60718'.repeat(4);
const FCM = `cK9x_Q2wE4r:APA91b${'Zq7-Lm_0pXyT3vB'.repeat(9)}`;

describe('ARU-217: the sender returns the error code, never the push service message', () => {
  it('DeviceNotRegistered with Expo\'s real message: the error is the code; the registration is still deleted', async () => {
    const { client, deleted } = pushClient([{ user_id: 'A', chat_id: 'dEaDtOkEn-217_xyz' }]);
    const push = pushFetch([() => ({ status: 200, body: { data: [notRegistered(TOKEN)] } })]);
    const result = await sendPushMessages(client, push.fetch, [msg('A')], noWait);
    expect(result).toEqual({ sent: 0, skipped: 0, failed: [{ userId: 'A', error: 'DeviceNotRegistered' }], removed: 1 });
    expect(deleted).toEqual([TOKEN]);
    expect(JSON.stringify(result)).not.toContain('PushToken');
    expect(JSON.stringify(result)).not.toContain('dEaDtOkEn');
  });

  it.each([
    ['ExpoPushToken[...]', 'ExpoPushToken[zzzzzzzzzzzzzzzzzzzzzz]'],
    ['a raw APNs device token', APNS],
    ['a raw FCM device token', FCM],
    ['a token of an unknown shape', 'short-odd.token/1'],
  ])('%s quoted in a ticket message never leaves the sender', async (_name, token) => {
    const rows = [{ user_id: 'A', chat_id: 1 }];
    const { client } = pushClient(rows);
    // The registered phone holds exactly this token.
    const withToken: typeof client = {
      from: (table) => ({
        ...client.from(table),
        select: (columns: string) => ({
          in: async (col: string, ids: string[]) =>
            table === 'push_devices'
              ? { data: [{ user_id: 'A', token }], error: null }
              : client.from(table).select(columns).in(col, ids),
        }),
      }),
    };
    const push = pushFetch([() => ({ status: 200, body: { data: [notRegistered(token)] } })]);
    const result = await sendPushMessages(withToken, push.fetch, [msg('A')], noWait);
    expect(push.requests[0].batch[0].to).toBe(token);
    expect(result.failed).toEqual([{ userId: 'A', error: 'DeviceNotRegistered' }]);
    expect(JSON.stringify(result)).not.toContain(token);
  });

  it('a ticket error without a code, or with a "code" that is not one, is "push error"', async () => {
    const { client, deleted } = pushClient([{ user_id: 'A', chat_id: 1 }, { user_id: 'B', chat_id: 2 }]);
    const push = pushFetch([
      () => ({
        status: 200,
        body: {
          data: [
            { status: 'error', message: `${tokenFor(1)} failed` },
            { status: 'error', message: 'x', details: { error: `bad ${tokenFor(2)}` } },
          ],
        },
      }),
    ]);
    const result = await sendPushMessages(client, push.fetch, [msg('A'), msg('B')], noWait);
    expect(result.failed).toEqual([
      { userId: 'A', error: 'push error' },
      { userId: 'B', error: 'push error' },
    ]);
    expect(deleted).toEqual([]);
  });

  it('a refused request: the status and the error codes, not the messages', async () => {
    const { client } = pushClient([{ user_id: 'A', chat_id: 1 }]);
    const push = pushFetch([
      () => ({
        status: 400,
        body: {
          errors: [
            { code: 'VALIDATION_ERROR', message: `"[0].to" ${tokenFor(1)} is not a valid Expo push token` },
            { code: `oops ${tokenFor(1)}`, message: 'x' },
            { message: `no code, ${tokenFor(1)}` },
          ],
        },
      }),
    ]);
    const result = await sendPushMessages(client, push.fetch, [msg('A')], noWait);
    expect(result.failed).toEqual([{ userId: 'A', error: '400 VALIDATION_ERROR' }]);
  });

  it('a 5xx with a message, three times: the status only', async () => {
    const { client } = pushClient([{ user_id: 'A', chat_id: 1 }]);
    const down = () => ({ status: 502, body: { errors: [{ message: `bad gateway for ${tokenFor(1)}` }] } });
    const push = pushFetch([down, down, down]);
    const result = await sendPushMessages(client, push.fetch, [msg('A')], noWait);
    expect(push.requests).toHaveLength(3);
    expect(result.failed).toEqual([{ userId: 'A', error: '502' }]);
  });

  it('a network error that quotes the token: the token is taken out', async () => {
    const { client } = pushClient([{ user_id: 'A', chat_id: 1 }]);
    const offline = () => new Error(`request with ${tokenFor(1)} timed out`);
    const push = pushFetch([offline, offline, offline]);
    const result = await sendPushMessages(client, push.fetch, [msg('A')], noWait);
    expect(result.failed).toEqual([{ userId: 'A', error: `request with ${REDACTED} timed out` }]);
  });

  it('a database error that quotes a token: the token is taken out, everything else stays', async () => {
    const { client } = pushClient([{ user_id: 'A', chat_id: 1 }], [], { fail: 'push_devices' });
    const result = await sendPushMessages(client, pushFetch().fetch, [msg('A')], noWait);
    expect(result.failed).toEqual([{ userId: 'A', error: 'push_devices down' }]);
    expect(redactPushTokens(`duplicate key (token)=(${TOKEN})`)).toBe(`duplicate key (token)=(${REDACTED})`);
  });

  it('redactPushTokens: every token shape, known tokens, and nothing else', () => {
    expect(redactPushTokens(`a ${TOKEN} b ExpoPushToken[abc] c ExponentPushToken[cut`)).toBe(
      `a ${REDACTED} b ${REDACTED} c ${REDACTED}`,
    );
    expect(redactPushTokens(`apns ${APNS}, fcm ${FCM}.`)).toBe(`apns ${REDACTED}, fcm ${REDACTED}.`);
    expect(redactPushTokens('odd tok.en/1 here', ['tok.en/1'])).toBe(`odd ${REDACTED} here`);
    const plain = 'DeviceNotRegistered; 502; user 11111111-1111-4111-8111-111111111111: push_devices down';
    expect(redactPushTokens(plain, [''])).toBe(plain);
  });
});

describe('ARU-217: neither the function log nor its JSON answer holds the token', () => {
  const SECRET = 'aru217-secret';
  const request = (body: unknown) =>
    new Request('https://x.test/fn', {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}` },
      body: JSON.stringify(body),
    });
  const setup = () => {
    const db = pushClient([
      { user_id: 'GONE', chat_id: 'dEaDtOkEn-217_xyz' },
      { user_id: 'OK', chat_id: 'alive' },
    ]);
    const push = pushFetch([
      (batch) => ({
        status: 200,
        body: { data: batch.map((p) => (p.to === TOKEN ? notRegistered(p.to) : { status: 'ok', id: 'x' })) },
      }),
    ]);
    const logs: string[] = [];
    return { db, push, logs };
  };
  const expectClean = (text: string) => {
    expect(text).not.toContain('PushToken');
    expect(text).not.toContain('dEaDtOkEn');
    expect(text).not.toContain('not a registered');
  };

  it('meeting-notes-notifications (called by a trigger)', async () => {
    const { db, push, logs } = setup();
    const res = await handleMeetingNotesRequest(request({ id: '11111111-1111-4111-8111-111111111111' }), SECRET, {
      recipients: async () => [
        { user_id: 'GONE', author_name: 'Aigerim', course_title: 'Algebra' },
        { user_id: 'OK', author_name: 'Aigerim', course_title: 'Algebra' },
      ],
      send: (m) => sendPushMessages(db.client, push.fetch, m, noWait),
      log: (line) => logs.push(line),
    });
    expect(res.status).toBe(200);
    const answer = await res.text();
    expect(JSON.parse(answer)).toEqual({
      recipients: 2,
      sent: 1,
      skipped: 0,
      failed: [{ userId: 'GONE', error: 'DeviceNotRegistered' }],
      removed: 1,
    });
    expect(logs.join('\n')).toContain('removed 1, failed 1 (GONE: DeviceNotRegistered)');
    expectClean(answer);
    expectClean(logs.join('\n'));
    expect(db.deleted).toEqual([TOKEN]);
  });

  it('homework-reminder-notifications (called through pg_net, which stores the answer in the database)', async () => {
    const { db, push, logs } = setup();
    const res = await handleHomeworkReminderRequest(request({ reminder_id: '11111111-1111-4111-8111-111111111111' }), SECRET, {
      recipients: async () => [
        { user_id: 'GONE', assignment_title: 'Essay', course_title: 'Algebra' },
        { user_id: 'OK', assignment_title: 'Essay', course_title: 'Algebra' },
      ],
      send: (m) => sendPushMessages(db.client, push.fetch, m, noWait),
      log: (line) => logs.push(line),
    } as unknown as Parameters<typeof handleHomeworkReminderRequest>[2]);
    const answer = await res.text();
    expect(res.status).toBe(200);
    expect(JSON.parse(answer)).toMatchObject({ sent: 1, removed: 1, failed: [{ userId: 'GONE', error: 'DeviceNotRegistered' }] });
    expect(logs.join('\n')).toContain('GONE: DeviceNotRegistered');
    expectClean(answer);
    expectClean(logs.join('\n'));
    expect(db.deleted).toEqual([TOKEN]);
  });

  it('daily-homework-reminder-notifications (called by cron every 15 minutes)', async () => {
    const { db, push, logs } = setup();
    const res = await handleDailyHomeworkRequest(
      new Request('https://x.test/fn', { method: 'POST', headers: { 'x-cron-secret': SECRET } }),
      SECRET,
      {
        claim: async () => [
          { user_id: 'GONE', to_send: 1, to_check: 0 },
          { user_id: 'OK', to_send: 0, to_check: 2 },
        ],
        send: (m) => sendPushMessages(db.client, push.fetch, m, noWait),
        log: (line) => logs.push(line),
      },
    );
    const answer = await res.text();
    expect(res.status).toBe(200);
    expect(JSON.parse(answer)).toMatchObject({ sent: 1, removed: 1, failed: [{ userId: 'GONE', error: 'DeviceNotRegistered' }] });
    expect(logs.join('\n')).toContain('GONE: DeviceNotRegistered');
    expectClean(answer);
    expectClean(logs.join('\n'));
    expect(db.deleted).toEqual([TOKEN]);
  });
});
