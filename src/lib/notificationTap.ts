// ARU-198: what a tap on a Sham notification opens. One shared list, kind → screen (AC 14), used by the server pushes
// (their `data`, supabase/functions/_shared/notification.ts) and the reminders on the phone (src/lib/reminders.ts).
// Pure, tested with Jest; src/components/NotificationTaps.tsx reads the taps and navigates.
//
// A notification's data is { kind, to, ...ids } (strings only): `to` is the account it was sent to (AC 6) and the ids
// are what its screen needs. Never a name, a title or text (AC 11). Data the app doesn't know (an old push with no data,
// a newer kind, a broken id) gives null: Sham just opens (Edge cases).
//
// To add a kind: add its row to TAP_TARGETS (and put its ids in the data where it's sent).
import type { Homework, HomeworkAssignment, Course, Material, MaterialFile, Meeting } from './types';

/** The tab a target belongs to: where back goes when the target opened from a closed app (AC 3). */
export type TapTab = '/courses' | '/homework' | '/materials' | '/profile';

/** The loaded data a target is looked up in (AC 9) and rows 3 / 4 choose with. */
export type TapContext = {
  /** The signed-in account. */
  userId: string;
  courses: Pick<Course, 'id'>[];
  meetings: Pick<Meeting, 'id'>[];
  assignments: Pick<HomeworkAssignment, 'id'>[];
  /** The homework I can see (my own included). */
  homework: Pick<Homework, 'id' | 'studentId' | 'assignmentId'>[];
  materials: Pick<Material, 'id'>[];
  materialFiles: Pick<MaterialFile, 'id'>[];
};

export type TapIds = Record<string, string>;

type TargetRow = {
  tab: TapTab;
  /** Row 12: switch to the tab and close the screens above it; there is nothing to go back to (AC 3). */
  resetsToTab?: boolean;
  /** The screen to open, or null when an id it needs is missing or broken (the tap is ignored). */
  href: (ids: TapIds, ctx: TapContext) => string | null;
  /** Is the screen's item already in the loaded data? If not, the app reloads once first (AC 9). */
  loaded: (ids: TapIds, ctx: TapContext) => boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** An id from the data, only if it looks like one (a broken id is never put in a route). */
const id = (ids: TapIds, key: string) => (UUID.test(ids[key] ?? '') ? ids[key] : null);
const has = (list: { id: string }[], value: string | null) => !!value && list.some((x) => x.id === value);
const always = () => true;

/** Rows 3 / 4: Send homework for the assignment, or my homework's details if I already sent it. */
function sendOrMine(ids: TapIds, ctx: TapContext) {
  const assignment = id(ids, 'assignment_id');
  if (!assignment) return null;
  // homework_one_per_assignment (0014): at most one own homework per assignment.
  const mine = ctx.homework.find((h) => h.studentId === ctx.userId && h.assignmentId === assignment);
  return mine ? `/homework/${mine.id}` : `/homework/new?assignmentId=${assignment}`;
}
const assignmentLoaded = (ids: TapIds, ctx: TapContext) => has(ctx.assignments, id(ids, 'assignment_id'));
const homeworkRow: TargetRow = {
  tab: '/homework',
  href: (ids) => (id(ids, 'homework_id') ? `/homework/${id(ids, 'homework_id')}` : null),
  loaded: (ids, ctx) => has(ctx.homework, id(ids, 'homework_id')),
};
const sendHomeworkRow: TargetRow = { tab: '/homework', href: sendOrMine, loaded: assignmentLoaded };

/** AC 1: kind → screen. The kinds are the server's (NotificationKind) and the reminders'. */
export const TAP_TARGETS: Record<string, TargetRow> = {
  // Row 1: that course's chat.
  chat_message: {
    tab: '/courses',
    href: (ids) => (id(ids, 'course_id') ? `/courses/${id(ids, 'course_id')}/chat` : null),
    loaded: (ids, ctx) => has(ctx.courses, id(ids, 'course_id')),
  },
  // Row 2: General chat.
  general_chat: { tab: '/profile', href: () => '/general-chat', loaded: always },
  // Rows 3 / 4: new homework (push) and homework due soon (reminder).
  new_homework: sendHomeworkRow,
  homework_due: sendHomeworkRow,
  // ARU-193's homework reminder push (AC 14): the same screen as rows 3 / 4.
  homework_reminder: sendHomeworkRow,
  // Rows 5 / 6: that homework's details (with the comment, or where it is checked).
  homework_reviewed: homeworkRow,
  homework_submitted: homeworkRow,
  // Rows 7 / 8: the Blog post (material_id) or the Knowledge base file's page (file_id).
  new_material: {
    tab: '/materials',
    href: (ids) =>
      id(ids, 'material_id')
        ? `/materials/${id(ids, 'material_id')}`
        : id(ids, 'file_id')
          ? `/materials/files/${id(ids, 'file_id')}`
          : null,
    loaded: (ids, ctx) =>
      id(ids, 'material_id') ? has(ctx.materials, id(ids, 'material_id')) : has(ctx.materialFiles, id(ids, 'file_id')),
  },
  // ARU-227: a new comment on my post, or a like on my comment: the Blog post's page (material_id). A post that is
  // gone shows the page's own "not found"; a comment that is gone just isn't in the list.
  comments: {
    tab: '/materials',
    href: (ids) => (id(ids, 'material_id') ? `/materials/${id(ids, 'material_id')}` : null),
    loaded: (ids, ctx) => has(ctx.materials, id(ids, 'material_id')),
  },
  // Row 9: that meeting's Notes.
  meeting_notes: {
    tab: '/courses',
    href: (ids) =>
      id(ids, 'course_id') && id(ids, 'meeting_id')
        ? `/courses/${id(ids, 'course_id')}/meetings/${id(ids, 'meeting_id')}/notes`
        : null,
    loaded: (ids, ctx) => has(ctx.courses, id(ids, 'course_id')) && has(ctx.meetings, id(ids, 'meeting_id')),
  },
  // Row 10: the course's details (the meeting and Mark attendance are there).
  meeting_started: {
    tab: '/courses',
    href: (ids) => (id(ids, 'course_id') ? `/courses/${id(ids, 'course_id')}` : null),
    loaded: (ids, ctx) => has(ctx.courses, id(ids, 'course_id')),
  },
  // Row 11: Manage roles (it starts with the Requests list). No id to check, so the requests are reloaded once.
  new_account: { tab: '/profile', href: () => '/roles', loaded: () => false },
  // Row 12: the Homework tab (the warning and Download my photos).
  photo_deletion: { tab: '/homework', resetsToTab: true, href: () => '/homework', loaded: always },
  // ARU-199's daily homework reminder push (AC 14): the Homework tab, handled as row 12.
  daily_homework: { tab: '/homework', resetsToTab: true, href: () => '/homework', loaded: always },
};

/** A tap read from a notification's data. */
export type Tap = { kind: string; to: string; ids: TapIds };

/** The notification's data as a tap, or null when it isn't one of ours (no data, unknown kind, no recipient). */
export function parseTap(data: unknown): Tap | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const raw = data as Record<string, unknown>;
  const { kind, to } = raw;
  if (typeof kind !== 'string' || !Object.prototype.hasOwnProperty.call(TAP_TARGETS, kind)) return null;
  if (typeof to !== 'string' || !to) return null;
  const ids: TapIds = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key !== 'kind' && key !== 'to' && key !== 'sham' && typeof value === 'string') ids[key] = value;
  }
  return { kind, to, ids };
}

export type TapTarget = {
  href: string;
  tab: TapTab;
  resetsToTab: boolean;
  /** The item is in the loaded data: open at once, no reload (AC 9). */
  loaded: boolean;
};

/**
 * Where a tap goes for the signed-in account, or null: another account's notification (AC 6), or ids that are
 * missing or broken. Access is never decided here: every screen keeps its own checks (AC 8, AC 10).
 */
export function tapTarget(tap: Tap, ctx: TapContext): TapTarget | null {
  if (tap.to !== ctx.userId) return null;
  const row = TAP_TARGETS[tap.kind];
  if (!row) return null;
  const href = row.href(tap.ids, ctx);
  if (!href) return null;
  return { href, tab: row.tab, resetsToTab: !!row.resetsToTab, loaded: row.loaded(tap.ids, ctx) };
}

/** AC 4: am I already on exactly this screen? `pathname` and `params` are the current route's (usePathname etc.). */
export function isSameScreen(href: string, pathname: string, params: Record<string, unknown>): boolean {
  const [path, query] = href.split('?');
  if (path !== pathname) return false;
  if (!query) return true;
  // No URLSearchParams: React Native's is incomplete. The hrefs above only carry plain ids.
  for (const pair of query.split('&')) {
    const [key, value = ''] = pair.split('=');
    const current = params[key];
    if ((Array.isArray(current) ? current[0] : current) !== value) return false;
  }
  return true;
}
