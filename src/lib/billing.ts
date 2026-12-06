import { currentLanguage, type Language, translate } from '@/i18n';

import { formatDate } from './theme';
import type { Course, CourseBilling, CourseMember, CoursePayment, PaymentExemption, PaymentRequest, User } from './types';

/** ARU-65: an approved mentor with Accountant on (mirrors is_accountant() in 0032). */
export function isAccountant(user: User | null | undefined) {
  return !!user && user.role === 'mentor' && !!user.isAccountant && (user.accessStatus ?? 'approved') === 'approved';
}

/** Who sees paid courses and changes their periods: accountants and the teacher. */
export function canSeeBilling(user: User | null | undefined) {
  return isAccountant(user) || user?.role === 'teacher';
}

export type BillingOwnership = 'mine' | 'free' | 'taken';

/** ARU-232: whose a paid course is, seen by `userId`: their own, nobody's (free), or another accountant's. */
export function billingOwnership(
  b: Pick<CourseBilling, 'accountantId' | 'selectedById'>,
  userId: string | null | undefined,
): BillingOwnership {
  const accountant = accountantOf(b);
  if (!accountant) return 'free';
  return accountant === userId ? 'mine' : 'taken';
}

/** ARU-232: the course's accountant id, or null (free). No accountantId at all (data from before 0092): the selector. */
export function accountantOf(b: Pick<CourseBilling, 'accountantId' | 'selectedById'>): string | null {
  return b.accountantId === undefined ? b.selectedById : b.accountantId;
}

/**
 * ARU-232 AC 6: the paid courses `user` works with. An accountant: only the courses they handle. The teacher: all of
 * them (unchanged). Anyone else: none.
 */
export function ownBilling(billing: CourseBilling[], user: User | null | undefined): CourseBilling[] {
  if (user?.role === 'teacher') return billing;
  if (!isAccountant(user)) return [];
  return billing.filter((b) => accountantOf(b) === user!.id);
}

/**
 * ARU-239 AC 3 / AC 6: who the teacher can give `course` to, A–Z: approved mentors with Accountant on in the course's
 * workspace; for a hidden course only its owner and listeners. Mirrors can_handle_billing() (0092), which the database
 * checks again in reassign_paid_course().
 */
export function eligibleAccountants(
  course: Pick<Course, 'id' | 'hidden' | 'createdById'>,
  users: User[],
  members: CourseMember[],
): User[] {
  return users
    .filter(isAccountant)
    .filter(
      (u) =>
        !course.hidden || u.id === course.createdById || members.some((m) => m.courseId === course.id && m.userId === u.id),
    )
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** "Pays 1–5 of each month" (one day: "Pays 5 of each month"). */
export function periodText(b: Pick<CourseBilling, 'startDay' | 'endDay'>, lang: Language = currentLanguage()) {
  const days = b.startDay === b.endDay ? `${b.startDay}` : `${b.startDay}–${b.endDay}`;
  return translate(lang, 'billing.period', { days });
}

export const DEFAULT_PERIOD = { startDay: 1, endDay: 5 };
export const BILLING_DAY_MIN = 1;
export const BILLING_DAY_MAX = 28;

/** A payment period problem, or null. Days 1-28 (every month has them), start <= end (mirrors 0032's checks). */
export function periodProblem(startDay: number, endDay: number) {
  const ok = (d: number) => Number.isInteger(d) && d >= BILLING_DAY_MIN && d <= BILLING_DAY_MAX;
  if (!ok(startDay) || !ok(endDay)) return 'Payment days must be between 1 and 28.';
  if (startDay > endDay) return 'The first payment day must come before the last one.';
  return null;
}

// ARU-66: payments. "Today" and the month always come from the device's local date, never UTC.

const pad = (n: number) => String(n).padStart(2, '0');

/** The device-local date as YYYY-MM-DD. */
export function localDay(now: number | Date = Date.now()) {
  const d = new Date(now);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The first day of the device-local month as YYYY-MM-01 (the `month` of a Paid mark). */
export function localMonth(now: number | Date = Date.now()) {
  return `${localDay(now).slice(0, 8)}01`;
}

/** Whether the device-local day of `now` is within the payment period (inclusive). */
export function inPeriod(b: Pick<CourseBilling, 'startDay' | 'endDay'>, now: number | Date = Date.now()) {
  const day = new Date(now).getDate();
  return day >= b.startDay && day <= b.endDay;
}

/** A YYYY-MM-DD date shown like formatDate ("5 Nov 2026"), built from local parts so it never shifts a day. */
export function formatDay(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  return formatDate(new Date(y, m - 1, d).toISOString());
}

/** "Payment due by 5 Nov 2026" (AC 7), in the app's language (ARU-109: shown on the Courses tab's card). */
export function paymentDueText(deadline: string, lang: Language = currentLanguage()) {
  return translate(lang, 'courses.paymentDueBy', { date: formatDay(deadline) });
}

/** ARU-148 AC 1: "Payment overdue: was due 5 Nov 2026", in the app's language (same date format as above). */
export function paymentOverdueText(deadline: string, lang: Language = currentLanguage()) {
  return translate(lang, 'courses.paymentOverdue', { date: formatDay(deadline) });
}

export type PaymentStatus = { kind: 'exempt' } | { kind: 'paid'; payment: CoursePayment } | { kind: 'unpaid' };

/** A listener's state for a course and month. Exempt wins over a Paid mark (ANALYSIS note 2). */
export function paymentStatus(
  courseId: string,
  userId: string,
  month: string,
  payments: CoursePayment[],
  exemptions: PaymentExemption[],
): PaymentStatus {
  if (exemptions.some((e) => e.courseId === courseId && e.userId === userId)) return { kind: 'exempt' };
  const payment = payments.find((p) => p.courseId === courseId && p.userId === userId && p.month === month);
  return payment ? { kind: 'paid', payment } : { kind: 'unpaid' };
}

/** Current listeners of a course with their names, sorted by name. */
export function listenersOf(courseId: string, members: CourseMember[], getUser: (id: string) => User | undefined) {
  return members
    .filter((m) => m.courseId === courseId)
    .map((m) => ({ id: m.userId, name: getUser(m.userId)?.name ?? translate(currentLanguage(), 'common.unknown') }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export type UnpaidCourse = { courseId: string; title: string; names: string[] };

/**
 * ARU-253: whether a course's unpaid names show today: from its first payment day of the device-local month through
 * the month's last day (during the payment days and after them, overdue), like the listener's due / overdue rule.
 */
export function paymentStarted(b: Pick<CourseBilling, 'startDay'>, now: number | Date = Date.now()) {
  return new Date(now).getDate() >= b.startDay;
}

/**
 * ARU-253 (replaces ARU-66 AC 3): the paid courses whose payment has started this month (paymentStarted) and that have
 * unpaid listeners (not Exempt, no Paid mark this month), sorted by title, each with the names sorted A–Z. A course the
 * user can't read (hidden, ARU-40) is left out. Shown under each course's row in the Accountant section.
 */
export function unpaidThisMonth(input: {
  billing: CourseBilling[];
  getCourse: (id: string) => Course | undefined;
  members: CourseMember[];
  getUser: (id: string) => User | undefined;
  payments: CoursePayment[];
  exemptions: PaymentExemption[];
  now: number | Date;
}): UnpaidCourse[] {
  const month = localMonth(input.now);
  return input.billing
    .map((b) => ({ b, course: input.getCourse(b.courseId) }))
    .filter((x): x is { b: CourseBilling; course: Course } => !!x.course && paymentStarted(x.b, input.now))
    .map(({ course }) => ({
      courseId: course.id,
      title: course.title,
      names: listenersOf(course.id, input.members, input.getUser)
        .filter((l) => paymentStatus(course.id, l.id, month, input.payments, input.exemptions).kind === 'unpaid')
        .map((l) => l.name),
    }))
    .filter((c) => c.names.length > 0)
    .sort((a, b) => a.title.localeCompare(b.title) || a.courseId.localeCompare(b.courseId));
}

/**
 * ARU-99 AC 6 / AC 9 / AC 10: payment requests still waiting for the accountant in `month`: the sender is a current
 * listener of the course and Unpaid (no Paid mark, not Exempt). Same helpers as the unpaid names (ARU-253), so the two can
 * never disagree. Requests of other months are never shown (AC 11).
 */
export function waitingRequests(input: {
  courseId: string;
  month: string;
  requests: PaymentRequest[];
  members: CourseMember[];
  payments: CoursePayment[];
  exemptions: PaymentExemption[];
}): PaymentRequest[] {
  return input.requests.filter(
    (r) =>
      r.courseId === input.courseId &&
      r.month === input.month &&
      input.members.some((m) => m.courseId === r.courseId && m.userId === r.userId) &&
      paymentStatus(r.courseId, r.userId, input.month, input.payments, input.exemptions).kind === 'unpaid',
  );
}

/**
 * ARU-124 AC 1: the payments page group of a listener: 0 unpaid with a waiting request, 1 unpaid, 2 paid, 3 exempt
 * (Exempt wins over Paid, as in paymentStatus).
 */
export function paymentRank(status: PaymentStatus, hasRequest: boolean) {
  if (status.kind === 'exempt') return 3;
  if (status.kind === 'paid') return 2;
  return hasRequest ? 0 : 1;
}

/** ARU-124 AC 1 / AC 5: listeners (already by name) ordered by paymentRank; sort() is stable, so A–Z stays. */
export function byPaymentRank<T extends { id: string }>(listeners: T[], rankOf: (id: string) => number): T[] {
  return [...listeners].sort((a, b) => rankOf(a.id) - rankOf(b.id));
}

/**
 * ARU-124 AC 2: keep a frozen order of ids. Listeners still present keep their place, gone ones are dropped and new
 * ones go at the end (in the order given).
 */
export function inFrozenOrder<T extends { id: string }>(listeners: T[], frozenIds: string[]): T[] {
  const byId = new Map(listeners.map((l) => [l.id, l]));
  const kept = frozenIds.flatMap((id) => {
    const l = byId.get(id);
    return l ? [l] : [];
  });
  const known = new Set(frozenIds);
  return [...kept, ...listeners.filter((l) => !known.has(l.id))];
}

/** "1 request" / "2 requests" (AC 6); "2 запроса" in Russian (ARU-113 AC 4). */
export function requestCountText(n: number, lang: Language = currentLanguage()) {
  return translate(lang, 'accountant.requestCount', { count: n });
}
