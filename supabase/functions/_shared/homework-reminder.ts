// ARU-193: the homework-reminder-notifications Edge Function's logic. Called through pg_net by the after-insert
// trigger on homework_reminders (migration 0083) with {"reminder_id": "<id>"} and "Authorization: Bearer <secret>".
// Asks homework_reminder_recipients() for the listeners who still haven't sent the homework (Approved accounts) and
// sends each one "Homework reminder: send «<homework>» for <course>." in their language through the push sender.
// The Homework due soon switch and "no phone registered" are the sender's job (kind homework_reminder → notify_homework_due).
// The title stays "Sham". ARU-198: the push carries the assignment id (and the kind and recipient id) so a tap opens
// Send homework for it, or my homework's details (AC 14: its row in src/lib/notificationTap.ts). No Deno-only imports, so Jest can test it.

import { localizedMessage, type NotificationMessage, type SendResult, withTapData } from './notification.ts';
import { notificationTexts } from './notification-texts.ts';
import { timingSafeEqual } from './timing-safe-equal.ts';

/** One row of homework_reminder_recipients(). */
export type HomeworkReminderRecipient = { user_id: string; assignment_title: string; course_title: string };

export type HomeworkReminderDeps = {
  /** Calls homework_reminder_recipients(reminder) with the service role. Throws on a database error. */
  recipients: (reminderId: string) => Promise<HomeworkReminderRecipient[]>;
  /**
   * ARU-198: the reminder's assignment (service role), for the tap. Null when unknown; a failure is logged and the
   * push goes without a tap target (it just opens the app).
   */
  assignmentOf?: (reminderId: string) => Promise<string | null>;
  /** sendPushMessages() (push.ts, ARU-166) with the service-role client and fetch. */
  send: (messages: NotificationMessage[]) => Promise<SendResult>;
  log?: (line: string) => void;
};

/** What a call returns (and logs), so a run can be checked from net._http_response without a phone. */
export type HomeworkReminderReport = { recipients: number } & SendResult;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One message per recipient (AC 7), in every language; the sender picks each recipient's. Names no person. */
export function homeworkReminderMessages(recipients: HomeworkReminderRecipient[]): NotificationMessage[] {
  return recipients.map((r) =>
    localizedMessage(
      r.user_id,
      'homework_reminder',
      notificationTexts('homeworkReminder', { assignment: r.assignment_title, course: r.course_title }),
    ),
  );
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * The function: 401 without "Authorization: Bearer <secret>", 400 without a valid reminder_id (nothing is read or
 * sent in either case), otherwise one sender call with one message per recipient. Failed messages are logged and
 * dropped: nothing calls the function again for the same reminder. The log names no person (ids only).
 */
export async function handleHomeworkReminderRequest(
  request: Request,
  secret: string,
  deps: HomeworkReminderDeps,
): Promise<Response> {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const given = request.headers.get('authorization') ?? '';
  if (!secret || !timingSafeEqual(given, `Bearer ${secret}`)) return new Response('Unauthorized', { status: 401 });

  let reminderId: unknown;
  try {
    reminderId = ((await request.json()) as { reminder_id?: unknown } | null)?.reminder_id;
  } catch {
    reminderId = undefined;
  }
  if (typeof reminderId !== 'string' || !UUID.test(reminderId)) {
    return json({ error: 'reminder_id must be a uuid' }, 400);
  }

  let recipients: HomeworkReminderRecipient[];
  try {
    recipients = await deps.recipients(reminderId);
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    deps.log?.(`homework-reminder: recipients for ${reminderId} failed: ${error}`);
    return json({ error }, 500);
  }

  const messages = homeworkReminderMessages(recipients);
  if (messages.length && deps.assignmentOf) {
    try {
      const assignmentId = await deps.assignmentOf(reminderId);
      if (assignmentId) withTapData(messages, { assignment_id: assignmentId });
    } catch (e) {
      deps.log?.(`homework-reminder: ${reminderId}: tap target lookup failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const result: SendResult = messages.length
    ? await deps.send(messages)
    : { sent: 0, skipped: 0, failed: [], removed: 0 };
  const failed = result.failed.map((f) => `${f.userId}: ${f.error}`).join('; ');
  deps.log?.(
    `homework-reminder: reminder ${reminderId}, ${recipients.length} recipient(s), sent ${result.sent}, ` +
      `skipped ${result.skipped}, removed ${result.removed}, failed ${result.failed.length}${failed ? ` (${failed})` : ''}`,
  );
  return json({ recipients: recipients.length, ...result } satisfies HomeworkReminderReport);
}
