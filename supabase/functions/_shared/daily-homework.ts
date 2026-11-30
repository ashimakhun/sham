// ARU-199: the daily-homework-reminder-notifications Edge Function's logic. Called every 15 minutes by a pg_cron job
// (migration 0086) with the secret in the x-cron-secret header. One run asks claim_daily_homework_reminders() for the
// accounts whose local time is 18:00–18:14 right now and that have something to report; the database records each of
// them as sent for their local day in that same call, so a second or overlapping run gets nobody twice. Each gets one
// push: "You have n homework to send." and / or "n homework are waiting for checking.", in their language.
// The Daily homework reminder switch and "no phone registered" are checked by the database when it chooses, and again
// by the push sender (kind daily_homework → notify_daily_homework). The title stays "Sham". ARU-198: the push carries
// only its kind and the recipient's id, so a tap opens the Homework tab (its row in src/lib/notificationTap.ts).
// Nothing is retried: a failed send is logged (ids only) and dropped.
// No Deno-only imports, so Jest can test it.

import { localizedMessage, type NotificationMessage, type SendResult, withTapData } from './notification.ts';
import { type NotificationLanguage, notificationText } from './notification-texts.ts';
import { timingSafeEqual } from './timing-safe-equal.ts';

/** One row of claim_daily_homework_reminders(). */
export type DailyHomeworkRow = { user_id: string; to_send: number; to_check: number };

export type DailyHomeworkDeps = {
  /** Calls claim_daily_homework_reminders() with the service role and no arguments. Throws on a database error. */
  claim: () => Promise<DailyHomeworkRow[]>;
  /** sendPushMessages() (push.ts, ARU-166) with the service-role client and fetch. */
  send: (messages: NotificationMessage[]) => Promise<SendResult>;
  log?: (line: string) => void;
};

/** What a run returns (and logs), so it can be checked from net._http_response without a phone. */
export type DailyHomeworkReport = { recipients: number } & SendResult;

const LANGUAGES: NotificationLanguage[] = ['en', 'ru'];

/** A whole number of homework, at least 0; anything else (null, a fraction, text) counts as 0. */
function count(value: unknown): number {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : 0;
}

/**
 * AC 4: the body in one language: only the lines that apply, "to send" first, joined by a line break. '' when both
 * counts are 0. Numbers are shown as they are (no cap).
 */
export function dailyHomeworkText(lang: NotificationLanguage, toSend: unknown, toCheck: unknown): string {
  const send = count(toSend);
  const check = count(toCheck);
  const lines: string[] = [];
  if (send > 0) {
    lines.push(notificationText(lang, send === 1 ? 'dailyHomeworkToSendOne' : 'dailyHomeworkToSendOther', { n: String(send) }));
  }
  if (check > 0) {
    lines.push(
      notificationText(lang, check === 1 ? 'dailyHomeworkToCheckOne' : 'dailyHomeworkToCheckOther', { n: String(check) }),
    );
  }
  return lines.join('\n');
}

/**
 * One message per account with something to report (AC 5: none for 0 and 0), in every language; the sender picks each
 * recipient's. An account listed twice gets one message (its first row).
 */
export function dailyHomeworkMessages(rows: DailyHomeworkRow[]): NotificationMessage[] {
  const seen = new Set<string>();
  const messages: NotificationMessage[] = [];
  for (const row of rows) {
    if (typeof row?.user_id !== 'string' || !row.user_id || seen.has(row.user_id)) continue;
    if (count(row.to_send) === 0 && count(row.to_check) === 0) continue;
    seen.add(row.user_id);
    const texts = Object.fromEntries(
      LANGUAGES.map((lang) => [lang, dailyHomeworkText(lang, row.to_send, row.to_check)]),
    ) as Record<NotificationLanguage, string>;
    messages.push(localizedMessage(row.user_id, 'daily_homework', texts));
  }
  return messages;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * The function: 405 unless POST, 401 without the secret in x-cron-secret (nothing is read or sent in either case),
 * otherwise one claim and one sender call. A database error answers 500 and sends nothing. Failed messages are logged
 * and dropped (AC 10): the accounts are already recorded for today, so no later run sends to them again.
 */
export async function handleDailyHomeworkRequest(
  request: Request,
  secret: string,
  deps: DailyHomeworkDeps,
): Promise<Response> {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const given = request.headers.get('x-cron-secret') ?? '';
  if (!secret || !timingSafeEqual(given, secret)) return new Response('Unauthorized', { status: 401 });

  let rows: DailyHomeworkRow[];
  try {
    rows = (await deps.claim()) ?? [];
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    deps.log?.(`daily-homework: claim failed: ${error}`);
    return json({ error }, 500);
  }

  const messages = withTapData(dailyHomeworkMessages(rows), {});
  let result: SendResult = { sent: 0, skipped: 0, failed: [], removed: 0 };
  if (messages.length) {
    try {
      result = await deps.send(messages);
    } catch (e) {
      // The sender doesn't throw for a message; if it throws at all, every message of this run failed.
      const error = e instanceof Error ? e.message : String(e);
      result = { sent: 0, skipped: 0, failed: messages.map((m) => ({ userId: m.userId, error })), removed: 0 };
    }
  }
  const failed = result.failed.map((f) => `${f.userId}: ${f.error}`).join('; ');
  deps.log?.(
    `daily-homework: ${messages.length} recipient(s), sent ${result.sent}, skipped ${result.skipped}, ` +
      `removed ${result.removed}, failed ${result.failed.length}${failed ? ` (${failed})` : ''}`,
  );
  return json({ recipients: messages.length, ...result } satisfies DailyHomeworkReport);
}
