/**
 * @jest-environment node
 */
// ARU-198 AC 1 / AC 11 / AC 12: every server push carries what a tap opens (its kind, the ids of its screen and the
// recipient's own account id), and nothing else: no name, title, message text or comment. Recipients, texts, title
// and counts are unchanged. End to end through each function's logic and the real push sender, fetch mocked.
import { handleChatMessageRequest } from './chat-message';
import { handleHomeworkReminderRequest } from './homework-reminder';
import { handleHomeworkReviewedRequest } from './homework-reviewed';
import { handleHomeworkSubmittedRequest } from './homework-submitted';
import { handleMeetingNotesRequest } from './meeting-notes';
import { handleNewAccountRequest } from './new-account';
import { handleNewHomeworkRequest } from './new-homework';
import { handleNewMaterialRequest } from './new-material';
import { type NotificationMessage, withTapData } from './notification';
import { PUSH_TITLE, sendPushMessages } from './push';
import { pushClient, pushFetch } from './push-test-helpers';

const SECRET = 's3cret';
const ID = '6f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const COURSE = '11111111-1111-4111-8111-111111111111';
const MEETING = '22222222-2222-4222-8222-222222222222';
const ASSIGNMENT = '33333333-3333-4333-8333-333333333333';
// Names and texts that must never be in the data (AC 11).
const SECRETS = ['Aigerim', 'Nurlanovna', 'Algebra', 'Fractions', 'Tips', 'Guide.pdf', 'Dana'];

const request = (body: unknown) =>
  new Request('https://x.test/fn', {
    method: 'POST',
    headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

/** Runs a function through the real sender; returns every push sent. */
async function pushesOf(run: (send: (m: NotificationMessage[]) => ReturnType<typeof sendPushMessages>) => Promise<Response>) {
  const { client } = pushClient([
    { user_id: 'U1', chat_id: 1 },
    { user_id: 'U2', chat_id: 2 },
  ]);
  const f = pushFetch();
  const res = await run((messages) => sendPushMessages(client, f.fetch, messages, { sleep: async () => {} }));
  expect(res.status).toBe(200);
  const pushes = f.requests.flatMap((r) => r.batch);
  for (const p of pushes) {
    expect(p.title).toBe(PUSH_TITLE);
    const data = JSON.stringify(p.data ?? {});
    for (const s of SECRETS) expect(data).not.toContain(s);
  }
  return { pushes, report: await res.json() };
}

const dataOf = (pushes: { to: string; data?: unknown }[]) =>
  Object.fromEntries(pushes.map((p) => [p.to.replace(/^ExponentPushToken\[(.*)\]$/, '$1'), p.data]));

describe('each kind carries its ids and the recipient (rows 1-3, 5-9, 11, ARU-193)', () => {
  it('row 1: course chat → kind, course id, recipient', async () => {
    const { pushes } = await pushesOf((send) =>
      handleChatMessageRequest(request({ message_id: ID }), SECRET, {
        recipients: async () => ({ course_title: 'Algebra', recipient_ids: ['U1', 'U2'] }),
        courseOf: async () => COURSE,
        send,
      }),
    );
    expect(dataOf(pushes)).toEqual({
      1: { kind: 'chat_message', to: 'U1', course_id: COURSE },
      2: { kind: 'chat_message', to: 'U2', course_id: COURSE },
    });
    // The text is unchanged (AC 11).
    expect(pushes[0].body).toBe('New message in the Algebra chat');
  });

  it('row 1: the course lookup fails → still sent, without data (a tap just opens Sham)', async () => {
    const logs: string[] = [];
    const { pushes, report } = await pushesOf((send) =>
      handleChatMessageRequest(request({ message_id: ID }), SECRET, {
        recipients: async () => ({ course_title: 'Algebra', recipient_ids: ['U1'] }),
        courseOf: async () => {
          throw new Error('db down');
        },
        send,
        log: (l) => logs.push(l),
      }),
    );
    expect(pushes).toHaveLength(1);
    expect(pushes[0].data).toBeUndefined();
    expect(report).toMatchObject({ recipients: 1, sent: 1 });
    expect(logs.join('\n')).toContain('db down');
  });

  it('row 2: general chat → kind and recipient only', async () => {
    const { pushes } = await pushesOf((send) =>
      handleChatMessageRequest(request({ general_message_id: ID }), SECRET, {
        recipients: async () => null,
        generalRecipients: async () => ({ recipient_ids: ['U1'] }),
        send,
      }),
    );
    expect(pushes[0].data).toEqual({ kind: 'general_chat', to: 'U1' });
  });

  it('row 3: new homework → the assignment id', async () => {
    const { pushes } = await pushesOf((send) =>
      handleNewHomeworkRequest(request({ assignment_id: ID }), SECRET, {
        recipients: async () => [{ user_id: 'U1', course_title: 'Algebra' }],
        send,
      }),
    );
    expect(pushes[0].data).toEqual({ kind: 'new_homework', to: 'U1', assignment_id: ID });
  });

  it('row 5: homework reviewed → the homework id', async () => {
    const { pushes } = await pushesOf((send) =>
      handleHomeworkReviewedRequest(request({ homework_id: ID }), SECRET, {
        recipient: async () => [{ user_id: 'U1', course_title: 'Algebra' }],
        send,
      }),
    );
    expect(pushes[0].data).toEqual({ kind: 'homework_reviewed', to: 'U1', homework_id: ID });
  });

  it('row 6: homework submitted → the homework id, never the sender\'s name', async () => {
    const { pushes } = await pushesOf((send) =>
      handleHomeworkSubmittedRequest(request({ homework_id: ID }), SECRET, {
        recipient: async () => [
          { user_id: 'U2', course_title: 'Algebra', assignment_title: 'Fractions', sender_name: 'Aigerim Nurlanovna' },
        ],
        send,
      }),
    );
    expect(pushes[0].data).toEqual({ kind: 'homework_submitted', to: 'U2', homework_id: ID });
  });

  it('rows 7 / 8: a Blog post → material_id; a Knowledge base file → file_id', async () => {
    const blog = await pushesOf((send) =>
      handleNewMaterialRequest(request({ type: 'blog', id: ID }), SECRET, {
        recipients: async () => [{ user_id: 'U1', author_name: 'Aigerim', item_title: 'Tips' }],
        send,
      }),
    );
    expect(blog.pushes[0].data).toEqual({ kind: 'new_material', to: 'U1', material_id: ID });
    const file = await pushesOf((send) =>
      handleNewMaterialRequest(request({ type: 'file', id: ID }), SECRET, {
        recipients: async () => [{ user_id: 'U1', author_name: 'Aigerim', item_title: 'Guide.pdf' }],
        send,
      }),
    );
    expect(file.pushes[0].data).toEqual({ kind: 'new_material', to: 'U1', file_id: ID });
  });

  it('row 9: meeting notes → course and meeting ids, not the note\'s author', async () => {
    const { pushes } = await pushesOf((send) =>
      handleMeetingNotesRequest(request({ id: ID }), SECRET, {
        recipients: async () => [{ user_id: 'U1', author_name: 'Aigerim', course_title: 'Algebra' }],
        noteTarget: async () => ({ course_id: COURSE, meeting_id: MEETING }),
        send,
      }),
    );
    expect(pushes[0].data).toEqual({ kind: 'meeting_notes', to: 'U1', course_id: COURSE, meeting_id: MEETING });
  });

  it('row 9: the note is gone by now → still sent, without data', async () => {
    const { pushes } = await pushesOf((send) =>
      handleMeetingNotesRequest(request({ id: ID }), SECRET, {
        recipients: async () => [{ user_id: 'U1', author_name: 'Aigerim', course_title: 'Algebra' }],
        noteTarget: async () => null,
        send,
      }),
    );
    expect(pushes).toHaveLength(1);
    expect(pushes[0].data).toBeUndefined();
  });

  it('row 11: new account → kind and recipient only (never the new account\'s id)', async () => {
    const NEW = '44444444-4444-4444-8444-444444444444';
    const { pushes } = await pushesOf((send) =>
      handleNewAccountRequest(request({ user_id: NEW }), SECRET, {
        recipient: async () => [{ user_id: 'U1', account_name: 'Dana' }],
        send,
      }),
    );
    expect(pushes[0].data).toEqual({ kind: 'new_account', to: 'U1' });
    expect(JSON.stringify(pushes[0].data)).not.toContain(NEW);
  });

  it('ARU-193 homework reminder (AC 14) → the assignment id', async () => {
    const { pushes, report } = await pushesOf((send) =>
      handleHomeworkReminderRequest(request({ reminder_id: ID }), SECRET, {
        recipients: async () => [
          { user_id: 'U1', assignment_title: 'Fractions', course_title: 'Algebra' },
          { user_id: 'U2', assignment_title: 'Fractions', course_title: 'Algebra' },
        ],
        assignmentOf: async () => ASSIGNMENT,
        send,
      }),
    );
    expect(dataOf(pushes)).toEqual({
      1: { kind: 'homework_reminder', to: 'U1', assignment_id: ASSIGNMENT },
      2: { kind: 'homework_reminder', to: 'U2', assignment_id: ASSIGNMENT },
    });
    expect(report).toMatchObject({ recipients: 2, sent: 2 });
  });
});

describe('withTapData()', () => {
  it('adds kind, ids and the recipient as a hidden field: the message still compares as before', () => {
    const m: NotificationMessage = { userId: 'U1', kind: 'new_homework', text: 'x' };
    withTapData([m], { assignment_id: ID, empty: '', missing: undefined });
    expect(m.data).toEqual({ kind: 'new_homework', to: 'U1', assignment_id: ID });
    expect(m).toEqual({ userId: 'U1', kind: 'new_homework', text: 'x' });
    expect(Object.keys(m)).toEqual(['userId', 'kind', 'text']);
  });

  it('the kind and recipient can\'t be overwritten by an id', () => {
    const m: NotificationMessage = { userId: 'U1', kind: 'general_chat', text: 'x' };
    withTapData([m], { kind: 'new_account', to: 'U2' });
    expect(m.data).toEqual({ kind: 'general_chat', to: 'U1' });
  });

  it('null ids (unknown target) adds nothing', () => {
    const m: NotificationMessage = { userId: 'U1', kind: 'chat_message', text: 'x' };
    withTapData([m], null);
    expect(m.data).toBeUndefined();
  });
});
