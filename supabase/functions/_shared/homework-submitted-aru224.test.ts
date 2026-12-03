/**
 * @jest-environment node
 */
// ARU-224: homework_submitted_recipient() now returns one row per recipient (every checker of the course, or its
// owner). The homework-submitted-notifications function needs no change: it already sends one push per row, each
// with its own Homework submitted switch and phone (push.ts). These cases pin that with two checkers.
import {
  handleHomeworkSubmittedRequest,
  type HomeworkSubmittedDeps,
  homeworkSubmittedMessages,
  type HomeworkSubmittedRecipient,
} from './homework-submitted';
import { type NotificationMessage, type SendResult } from './notification';
import { sendPushMessages } from './push';
import { pushClient, pushFetch } from './push-test-helpers';

const SECRET = 'sub-secret-224';
const HW = '0b9a2c3e-1d4f-4a5b-8c6d-7e8f9a0b1c2d';
const post = () =>
  new Request('https://x.supabase.co/functions/v1/homework-submitted-notifications', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${SECRET}` },
    body: JSON.stringify({ homework_id: HW }),
  });
const checker = (userId: string): HomeworkSubmittedRecipient => ({
  course_title: 'Algebra',
  assignment_title: 'Chapter 3',
  sender_name: 'Student Sam',
  user_id: userId,
});
const TEXT = 'New homework to check in Algebra: Chapter 3';
const ok: SendResult = { sent: 0, skipped: 0, failed: [], removed: 0 };

describe('AC 1: one push per checker', () => {
  it('two rows make two messages, one per checker, with the same text', () => {
    const messages = homeworkSubmittedMessages([checker('C1'), checker('C2')]);
    expect(messages.map((m) => m.userId)).toEqual(['C1', 'C2']);
    expect(new Set(messages.map((m) => JSON.stringify({ ...m, userId: '' }))).size).toBe(1);
  });

  it('the function sends both in one call, each opening the homework on tap (ARU-198)', async () => {
    const sent: NotificationMessage[][] = [];
    const logs: string[] = [];
    const d: HomeworkSubmittedDeps = {
      recipient: jest.fn(async () => [checker('C1'), checker('C2')]),
      send: jest.fn(async (messages: NotificationMessage[]) => {
        sent.push(messages);
        return { ...ok, sent: messages.length };
      }),
      log: (line) => logs.push(line),
    };
    const res = await handleHomeworkSubmittedRequest(post(), SECRET, d);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ recipients: 2, sent: 2, skipped: 0 });
    expect(d.recipient).toHaveBeenCalledWith(HW);
    expect(sent).toHaveLength(1);
    expect(sent[0].map((m) => m.userId)).toEqual(['C1', 'C2']);
    for (const m of sent[0]) {
      expect((m as NotificationMessage & { data?: Record<string, string> }).data).toEqual({
        homework_id: HW,
        kind: 'homework_submitted',
        to: m.userId,
      });
    }
    expect(logs.join('\n')).toContain('2 recipient(s), sent 2');
  });

  it('no rows (the only checker is the sender): 200, nothing sent', async () => {
    const d: HomeworkSubmittedDeps = { recipient: jest.fn(async () => []), send: jest.fn(async () => ok) };
    const res = await handleHomeworkSubmittedRequest(post(), SECRET, d);
    expect(await res.json()).toMatchObject({ recipients: 0, sent: 0 });
    expect(d.send).not.toHaveBeenCalled();
  });
});

describe('AC 1: each checker per their own Notifications setting (the real push sender)', () => {
  const run = async (links: Record<string, unknown>[]) => {
    const fetchFn = pushFetch();
    const d: HomeworkSubmittedDeps = {
      recipient: async () => [checker('C1'), checker('C2')],
      send: (messages) => sendPushMessages(pushClient(links).client, fetchFn.fetch, messages),
    };
    const res = await handleHomeworkSubmittedRequest(post(), SECRET, d);
    return { body: await res.json(), fetchFn };
  };

  it('both on: both phones get it', async () => {
    const { body, fetchFn } = await run([
      { user_id: 'C1', chat_id: 11, notify_homework_submitted: true },
      { user_id: 'C2', chat_id: 22, notify_homework_submitted: true },
    ]);
    expect(body).toMatchObject({ recipients: 2, sent: 2 });
    expect(fetchFn.sent()).toEqual([
      [11, TEXT],
      [22, TEXT],
    ]);
  });

  it('C2 turned Homework submitted off: only C1 gets it', async () => {
    const { body, fetchFn } = await run([
      { user_id: 'C1', chat_id: 11, notify_homework_submitted: true },
      { user_id: 'C2', chat_id: 22, notify_homework_submitted: false },
    ]);
    expect(body).toMatchObject({ recipients: 2, sent: 1, skipped: 1 });
    expect(fetchFn.sent()).toEqual([[11, TEXT]]);
  });

  it('C2 has no phone registered: skipped, no error', async () => {
    const { body, fetchFn } = await run([{ user_id: 'C1', chat_id: 11, notify_homework_submitted: true }]);
    expect(body).toMatchObject({ recipients: 2, sent: 1 });
    expect(body.failed).toEqual([]);
    expect(fetchFn.sent()).toEqual([[11, TEXT]]);
  });
});
