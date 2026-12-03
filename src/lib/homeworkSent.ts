// ARU-193: the Homework sent screen's data. The names and the reminder never go through the store: only the teacher,
// the course owner and the course's homework checkers may read them (ARU-224), the database decides that (migrations
// 0083 and 0090), and the screen reloads them each time it opens, so nothing is kept between visits.
import { dbErrorMessage, type Language, translate } from '@/i18n';

import { supabase } from './supabase';

export type HomeworkSentListener = { userId: string; name: string; sent: boolean };

/** The last reminder for a homework and whether another can be sent now (the server's clock decides, AC 6). */
export type HomeworkReminderStatus = { sentAt?: string; nextAt?: string; canRemind: boolean };

export type HomeworkSentData = { listeners: HomeworkSentListener[]; reminder: HomeworkReminderStatus };

type DbError = { message: string; code?: string | null; hint?: string | null; details?: string | null };
type RpcResult = { data: unknown; error: DbError | null };
/** The one call this module makes; a test passes its own. */
export type HomeworkSentRpc = (fn: string, args: Record<string, unknown>) => PromiseLike<RpcResult>;

const defaultRpc: HomeworkSentRpc = (fn, args) => supabase.rpc(fn, args);

type ListRow = { user_id: string; full_name: string | null; sent: boolean };
type StatusRow = { sent_at: string | null; next_at: string | null; can_remind: boolean };

/** AC 2 / AC 3: every current listener with sent / not sent, and the reminder status. Throws when either can't load. */
export async function loadHomeworkSent(assignmentId: string, rpc: HomeworkSentRpc = defaultRpc): Promise<HomeworkSentData> {
  const [list, status] = await Promise.all([
    rpc('homework_sent_list', { assignment: assignmentId }),
    rpc('homework_reminder_status', { assignment: assignmentId }),
  ]);
  const failed = list.error ?? status.error;
  if (failed) throw new Error(dbErrorMessage(failed));
  const row = ((status.data as StatusRow[] | null) ?? [])[0];
  return {
    listeners: ((list.data as ListRow[] | null) ?? []).map((r) => ({
      userId: r.user_id,
      name: r.full_name ?? '',
      sent: r.sent === true,
    })),
    // No status row: the caller isn't allowed (the list is empty too), so no button.
    reminder: row
      ? { sentAt: row.sent_at ?? undefined, nextAt: row.next_at ?? undefined, canRemind: row.can_remind === true }
      : { canRemind: false },
  };
}

/**
 * Why a reminder wasn't sent (AC 11): `offline` (nothing reached the server, nothing recorded), `stale` (someone
 * else just sent one, or everyone has sent meanwhile: the screen reloads and shows what is true now), or `refused`
 * (any other answer of the database, with its message in the user's language).
 */
export class HomeworkReminderError extends Error {
  constructor(
    readonly reason: 'offline' | 'stale' | 'refused',
    message = '',
  ) {
    super(message);
    this.name = 'HomeworkReminderError';
  }
}

const STALE_HINTS = new Set(['sham:homework_reminder_too_soon', 'sham:homework_reminder_nobody']);

/** AC 5: asks the server to remind everyone who hasn't sent. Returns how many listeners it reminded. */
export async function remindMissingHomework(assignmentId: string, rpc: HomeworkSentRpc = defaultRpc): Promise<number> {
  let res: RpcResult;
  try {
    res = await rpc('remind_missing_homework', { assignment: assignmentId });
  } catch {
    throw new HomeworkReminderError('offline');
  }
  if (res.error) {
    // A request that never reached the database has neither a code nor a hint (as the store's other calls tell it).
    if (!res.error.hint && !res.error.code) throw new HomeworkReminderError('offline');
    if (STALE_HINTS.has(res.error.hint ?? '')) throw new HomeworkReminderError('stale');
    throw new HomeworkReminderError('refused', dbErrorMessage(res.error));
  }
  return Number(res.data ?? 0) || 0;
}

/** AC 2: "Didn't send" and "Sent", each sorted by name (the server sorts too; this keeps the order in the app's own rule). */
export function splitListeners(listeners: HomeworkSentListener[]) {
  const byName = (a: HomeworkSentListener, b: HomeworkSentListener) => a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId);
  return {
    missing: listeners.filter((l) => !l.sent).sort(byName),
    sent: listeners.filter((l) => l.sent).sort(byName),
  };
}

const LOCALE: Record<Language, string> = { en: 'en-GB', ru: 'ru-RU' };

function parts(lang: Language, date: Date, options: Intl.DateTimeFormatOptions) {
  const out: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat(LOCALE[lang], options).formatToParts(date)) out[p.type] = p.value;
  return out;
}

/** "14:05", 24-hour in both languages, as the app's other times. `timeZone` defaults to the phone's. */
export function formatTimeIn(lang: Language, date: Date, timeZone?: string) {
  const p = parts(lang, date, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone });
  return `${p.hour}:${p.minute}`;
}

/** "27 Nov" / "27 ноября": the app's date without the year. */
export function formatDayMonthIn(lang: Language, date: Date, timeZone?: string) {
  const p = parts(lang, date, { day: 'numeric', month: lang === 'ru' ? 'long' : 'short', timeZone });
  return `${p.day} ${p.month}`;
}

/** The calendar day of a moment in a time zone, as a comparable number of days. */
function dayNumber(date: Date, timeZone?: string) {
  const p = parts('en', date, { year: 'numeric', month: 'numeric', day: 'numeric', timeZone });
  return Math.round(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)) / 86_400_000);
}

/**
 * AC 6 (and AC 5, ANALYSIS note 4): "Reminder sent at 14:05 · next one possible at 14:05 tomorrow", or, for a
 * reminder sent on an earlier day, "Reminder sent on 27 Nov at 14:05 · next one possible today at 14:05". Times are
 * in the viewer's time zone. Null when no reminder was sent.
 */
export function reminderSentText(
  lang: Language,
  reminder: HomeworkReminderStatus,
  now: Date = new Date(),
  timeZone?: string,
): string | null {
  if (!reminder.sentAt) return null;
  const sentAt = new Date(reminder.sentAt);
  if (Number.isNaN(sentAt.getTime())) return null;
  const today = dayNumber(now, timeZone);
  const time = formatTimeIn(lang, sentAt, timeZone);
  const sent =
    dayNumber(sentAt, timeZone) === today
      ? translate(lang, 'homeworkSent.reminderSentAt', { time })
      : translate(lang, 'homeworkSent.reminderSentOn', { date: formatDayMonthIn(lang, sentAt, timeZone), time });
  const nextAt = reminder.nextAt ? new Date(reminder.nextAt) : null;
  if (!nextAt || Number.isNaN(nextAt.getTime())) return sent;
  const nextTime = formatTimeIn(lang, nextAt, timeZone);
  const nextDay = dayNumber(nextAt, timeZone) - today;
  const next =
    nextDay === 0
      ? translate(lang, 'homeworkSent.nextToday', { time: nextTime })
      : nextDay === 1
        ? translate(lang, 'homeworkSent.nextTomorrow', { time: nextTime })
        : translate(lang, 'homeworkSent.nextOn', { date: formatDayMonthIn(lang, nextAt, timeZone), time: nextTime });
  return `${sent} · ${next}`;
}
