/**
 * @jest-environment node
 */
// ARU-193 AC 7 / AC 8: the homework-reminder-notifications function's logic, with the database and the sender mocked,
// and end to end through the real push sender with fetch and the service-role client mocked.
import {
  handleHomeworkReminderRequest,
  homeworkReminderMessages,
  type HomeworkReminderDeps,
  type HomeworkReminderRecipient,
} from './homework-reminder';
import { type NotificationMessage, type SendResult, SWITCH_COLUMN } from './notification';
import { NOTIFICATION_TEXTS } from './notification-texts';
import { PUSH_TITLE, sendPushMessages } from './push';
import { pushClient, pushFetch } from './push-test-helpers';

const SECRET = 'top-secret-value';
const ID = '6f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const EN = 'Homework reminder: send «Essay 1» for Algebra 101.';
const RU = 'Напоминание: отправьте домашнее задание «Essay 1» по курсу Algebra 101.';

function request(body: unknown, auth: string | null = `Bearer ${SECRET}`, method = 'POST') {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (auth !== null) headers.authorization = auth;
  return new Request('https://x.test/functions/v1/homework-reminder-notifications', {
    method,
    headers,
    body: method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function deps(rows: HomeworkReminderRecipient[] = [], result?: Partial<SendResult>) {
  const logs: string[] = [];
  const sent: NotificationMessage[][] = [];
  const asked: string[] = [];
  const d: HomeworkReminderDeps = {
    recipients: jest.fn(async (id: string) => {
      asked.push(id);
      return rows;
    }),
    send: jest.fn(async (messages: NotificationMessage[]) => {
      sent.push(messages);
      return { sent: messages.length, skipped: 0, failed: [], removed: 0, ...result };
    }),
    log: (line) => logs.push(line),
  };
  return { d, logs, sent, asked };
}

const row = (userId: string): HomeworkReminderRecipient => ({
  user_id: userId,
  assignment_title: 'Essay 1',
  course_title: 'Algebra 101',
});

describe('the text and the kind', () => {
  it('AC 7: the exact English and Russian texts, with the homework and course titles as typed', () => {
    expect(NOTIFICATION_TEXTS.homeworkReminder.en).toBe('Homework reminder: send «{assignment}» for {course}.');
    expect(NOTIFICATION_TEXTS.homeworkReminder.ru).toBe(
      'Напоминание: отправьте домашнее задание «{assignment}» по курсу {course}.',
    );
    const [m] = homeworkReminderMessages([{ user_id: 'u1', assignment_title: '*Bold* {course}', course_title: '<b>' }]);
    expect(m.text).toBe('Homework reminder: send «*Bold* {course}» for <b>.');
  });

  it('AC 7: one homework_reminder message per recipient, in both languages', () => {
    const messages = homeworkReminderMessages([row('u1'), row('u2')]);
    expect(messages).toEqual([
      { userId: 'u1', kind: 'homework_reminder', text: EN },
      { userId: 'u2', kind: 'homework_reminder', text: EN },
    ]);
    expect(messages[0].texts).toEqual({ en: EN, ru: RU });
    expect(homeworkReminderMessages([])).toEqual([]);
  });

  it('AC 8: the kind follows the Homework due soon switch', () => {
    expect(SWITCH_COLUMN.homework_reminder).toBe('notify_homework_due');
  });
});

describe('handleHomeworkReminderRequest', () => {
  it.each([
    ['missing', null],
    ['wrong', 'Bearer nope'],
    ['without Bearer', SECRET],
    ['lower-case bearer', `bearer ${SECRET}`],
    ['empty', ''],
  ])('answers 401 and does nothing when the Authorization header is %s', async (_, auth) => {
    const { d, logs } = deps([row('u1')]);
    const res = await handleHomeworkReminderRequest(request({ reminder_id: ID }, auth), SECRET, d);
    expect(res.status).toBe(401);
    expect(d.recipients).not.toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
    expect(logs).toEqual([]);
  });

  it('answers 401 when the function has no secret configured, even to an empty bearer', async () => {
    const { d } = deps([row('u1')]);
    const res = await handleHomeworkReminderRequest(request({ reminder_id: ID }, 'Bearer '), '', d);
    expect(res.status).toBe(401);
    expect(d.send).not.toHaveBeenCalled();
  });

  it('answers 405 to anything but POST', async () => {
    const { d } = deps([row('u1')]);
    const res = await handleHomeworkReminderRequest(request(null, `Bearer ${SECRET}`, 'GET'), SECRET, d);
    expect(res.status).toBe(405);
    expect(d.send).not.toHaveBeenCalled();
  });

  it.each([
    ['bad JSON', '{not json'],
    ['no reminder_id', {}],
    ['reminder_id not a uuid', { reminder_id: 'abc' }],
    ['reminder_id a number', { reminder_id: 42 }],
    ['null body', 'null'],
  ])('answers 400 and sends nothing for %s', async (_, body) => {
    const { d, logs } = deps([row('u1')]);
    const res = await handleHomeworkReminderRequest(request(body), SECRET, d);
    expect(res.status).toBe(400);
    expect(d.recipients).not.toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
    expect(logs).toEqual([]);
  });

  it('sends one message per recipient in a single sender call and logs the result without the secret', async () => {
    const { d, logs, sent, asked } = deps([row('u1'), row('u2')], { sent: 1, skipped: 1 });
    const res = await handleHomeworkReminderRequest(request({ reminder_id: ID }), SECRET, d);
    expect(res.status).toBe(200);
    expect(asked).toEqual([ID]);
    expect(sent).toEqual([
      [
        { userId: 'u1', kind: 'homework_reminder', text: EN },
        { userId: 'u2', kind: 'homework_reminder', text: EN },
      ],
    ]);
    expect(await res.json()).toEqual({ recipients: 2, sent: 1, skipped: 1, failed: [], removed: 0 });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('2 recipient(s), sent 1, skipped 1, removed 0, failed 0');
    expect(logs[0]).not.toContain(SECRET);
  });

  it('logs failed sends and still answers 200 (dropped, not retried)', async () => {
    const { d, logs } = deps([row('u1')], { sent: 0, failed: [{ userId: 'u1', error: '500 down' }] });
    const res = await handleHomeworkReminderRequest(request({ reminder_id: ID }), SECRET, d);
    expect(res.status).toBe(200);
    expect(logs[0]).toContain('failed 1 (u1: 500 down)');
  });

  it('sends nothing when there are no recipients', async () => {
    const { d } = deps([]);
    const res = await handleHomeworkReminderRequest(request({ reminder_id: ID }), SECRET, d);
    expect(res.status).toBe(200);
    expect(d.send).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({ recipients: 0, sent: 0, skipped: 0, failed: [], removed: 0 });
  });

  it('answers 500 and sends nothing when the recipient lookup fails', async () => {
    const { d, logs } = deps([]);
    d.recipients = jest.fn(async () => {
      throw new Error('db down');
    });
    const res = await handleHomeworkReminderRequest(request({ reminder_id: ID }), SECRET, d);
    expect(res.status).toBe(500);
    expect(d.send).not.toHaveBeenCalled();
    expect(logs[0]).toContain('db down');
  });

  it('end to end with the real push sender: title "Sham", each in their language, the switch and no phone respected', async () => {
    const links = [
      { user_id: 'en', chat_id: 101 },
      { user_id: 'ru', chat_id: 102, notify_homework_due: true },
      // AC 8: Homework due soon off → no push. Other switches off don't block it.
      { user_id: 'off', chat_id: 103, notify_homework_due: false },
      { user_id: 'others-off', chat_id: 104, notify_new_homework: false, notify_homework_reviewed: false },
      { user_id: 'device-ru', chat_id: 105 },
    ];
    const profiles = [
      { id: 'en', language: 'en', device_language: 'ru' },
      { id: 'ru', language: 'ru' },
      { id: 'others-off', language: null, device_language: null },
      { id: 'device-ru', language: null, device_language: 'ru' },
    ];
    const { client } = pushClient(links, profiles);
    const fetchMock = pushFetch();
    const res = await handleHomeworkReminderRequest(request({ reminder_id: ID }), SECRET, {
      // 'no-phone' has no registered phone (AC 8).
      recipients: async () => ['en', 'ru', 'off', 'others-off', 'device-ru', 'no-phone'].map(row),
      send: (messages) => sendPushMessages(client, fetchMock.fetch, messages, { sleep: async () => {} }),
    });
    expect(res.status).toBe(200);
    expect(fetchMock.sent()).toEqual([
      [101, EN],
      [102, RU],
      [104, EN],
      [105, RU],
    ]);
    const pushes = fetchMock.requests.flatMap((r) => r.batch);
    expect(pushes.every((p) => p.title === PUSH_TITLE && p.title === 'Sham')).toBe(true);
    // No data payload without the tap target lookup (ARU-198 adds it through assignmentOf), no name, no due date.
    expect(pushes.every((p) => p.data === undefined)).toBe(true);
    expect(await res.json()).toMatchObject({ recipients: 6, sent: 4, skipped: 2 });
  });
});
