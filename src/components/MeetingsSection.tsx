import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { type ComponentProps, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/AppText';

import { Button, Card, ErrorText, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import type { TextId } from '@/i18n';
import { meetingAttendance } from '@/lib/attendance';
import { confirmAction } from '@/lib/confirm';
import {
  type MeetingBadgeInfo,
  groupMeetings,
  hasStarted,
  historyAccent,
  isLink,
  isOpenForAttendance,
  linkSite,
  meetingAccent,
  meetingBadge,
  type MeetingGroup,
} from '@/lib/meetings';
import { isCourseCompleted } from '@/lib/courseCompletion';
import {
  canCheckMeetingHomework,
  canManageMeetings,
  canMarkAttendance,
  canSeeAttendance,
  canSeeHomeworkSent,
  canSeeMeetings,
  canWriteNotes,
} from '@/lib/roles';
import { useStore } from '@/lib/store';
import { colors, formatDateTime } from '@/lib/theme';
import type { Course, Meeting, MeetingStatus } from '@/lib/types';
import { useAction } from '@/lib/useAction';
import { useNow } from '@/lib/useNow';
import { font } from '@/lib/fonts';

/** ARU-109: `meetingBadge` gives the English label; the catalog text for it. ARU-234 AC 3: no badge is drawn any more;
 *  the text is read with the date. */
const BADGE_TEXT: Record<MeetingBadgeInfo['label'], TextId> = {
  'In progress': 'meetings.badgeInProgress',
  Scheduled: 'meetings.badgeScheduled',
  Completed: 'meetings.badgeCompleted',
  Canceled: 'meetings.badgeCanceled',
};

/** Pills are about 30 pt tall; the vertical hit slop makes the tap target at least 44 pt (ARU-88 AC 6). */
const PILL_HIT_SLOP = { top: 8, bottom: 8, left: 4, right: 4 };

/** ARU-126: a round icon-only pill is 30 pt across; this slop makes its tap target 44 × 44 pt. */
const ICON_HIT_SLOP = { top: 7, bottom: 7, left: 7, right: 7 };

const TONE = {
  primary: { fg: colors.primary, bg: colors.primarySoft },
  success: { fg: colors.success, bg: colors.successSoft },
  danger: { fg: colors.danger, bg: colors.dangerSoft },
} as const;

/** ARU-88: a compact action pill in a meeting tile's footer. Red (`danger`) for Cancel meeting and attendance Undo.
 *  `disabled` is passed only by actions that were disabled while saving before.
 *  ARU-126: with an `icon` and no `title` it's a round icon-only pill (✓, ✕, pencil); with both, the icon comes before
 *  the text (the people count). `label` is what screen readers say. */
function ActionPill({
  title,
  label = title,
  icon,
  role = 'button',
  tone = 'primary',
  disabled,
  onPress,
  testID,
}: {
  title?: string;
  label?: string;
  icon?: ComponentProps<typeof Ionicons>['name'];
  role?: 'button' | 'link';
  tone?: keyof typeof TONE;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const { fg, bg } = TONE[tone];
  const round = !!icon && !title;
  return (
    <Pressable
      testID={testID}
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={disabled === undefined ? undefined : { disabled }}
      disabled={disabled}
      hitSlop={round ? ICON_HIT_SLOP : PILL_HIT_SLOP}
      onPress={onPress}
      style={({ pressed }) => [
        tile.pill,
        { backgroundColor: bg },
        round && tile.iconPill,
        !!icon && !!title && tile.iconTextPill,
        pressed && { opacity: 0.7 },
      ]}>
      {icon ? <Ionicons name={icon} size={round ? 18 : 15} color={fg} style={{ opacity: disabled ? 0.4 : 1 }} /> : null}
      {title ? <Text style={[tile.pillText, { color: fg, opacity: disabled ? 0.4 : 1 }]}>{title}</Text> : null}
    </Pressable>
  );
}

type Target = Exclude<MeetingStatus, 'scheduled'>;

/** Meetings of a course (ARU-10): visible to the teacher, mentors and the course's listeners; the owner and the
 *  teacher schedule meetings and mark them completed or canceled.
 *  ARU-60: `part="current"` is the MEETINGS card under Chat (In progress, Upcoming, Awaiting homework check);
 *  `part="history"` is MEETING HISTORY at the bottom of the page (checked and canceled meetings), hidden when empty.
 *  Each part has its own error text. */
export function MeetingsSection({ course, part = 'current' }: { course: Course; part?: 'current' | 'history' }) {
  const {
    currentUser,
    courseMembers,
    meetings,
    assignments,
    attendance,
    meetingListenerNotes,
    assignmentSentCounts,
    homeworkCheckers,
    setMeetingStatus,
    setMeetingHomeworkChecked,
    markAttendance,
    unmarkAttendance,
  } = useStore();
  const { busy, error, run } = useAction();
  const { t } = useI18n();
  const [changing, setChanging] = useState<string>();
  const now = useNow();

  if (!canSeeMeetings(currentUser, course, courseMembers)) return null;
  const canManage = canManageMeetings(currentUser, course);
  // ARU-197 AC 5 / AC 6: a completed course takes no new meeting or homework assignment (the database refuses too).
  const completed = isCourseCompleted(course);
  const seesAttendance = canSeeAttendance(currentUser, course, courseMembers);
  // ARU-224: the Homework sent list is for the owner, the course's checkers and the teacher (not the attendance rule).
  const seesHomeworkSent = canSeeHomeworkSent(currentUser, course, homeworkCheckers);
  const canCheck = canCheckMeetingHomework(currentUser, course, courseMembers);
  // ARU-190: meetings and assignments are loaded together (one load()), so this set is always current.
  const withHomework = new Set(assignments.map((a) => a.meetingId));
  const { inProgress, upcoming, awaitingCheck, history } = groupMeetings(
    meetings.filter((m) => m.courseId === course.id),
    now,
    withHomework,
  );
  const current = [...inProgress, ...upcoming, ...awaitingCheck];
  // ARU-125: `mine` opens a listener's editor for their own notes.
  // ARU-142: `edit=1` is my own notes editor.
  const openNotes = (m: Meeting, mode: 'view' | 'edit') =>
    router.push({
      pathname: '/courses/[id]/meetings/[meetingId]/notes',
      params: mode === 'edit' ? { id: course.id, meetingId: m.id, edit: '1' } : { id: course.id, meetingId: m.id },
    });

  function changeStatus(meeting: Meeting, status: Target) {
    const completed = status === 'completed';
    run(async () => {
      const values = { when: formatDateTime(meeting.startsAt) };
      const confirmed = await confirmAction(
        t(completed ? 'meetings.markCompleted' : 'meetings.cancelMeeting'),
        t(completed ? 'meetings.confirmCompleted' : 'meetings.confirmCanceled', values),
        t(completed ? 'meetings.markCompleted' : 'meetings.markCanceled'),
        { destructive: status === 'canceled', cancelText: t('meetings.notNow') },
      );
      if (!confirmed) return;
      setChanging(meeting.id);
      try {
        await setMeetingStatus(meeting.id, status);
      } finally {
        setChanging(undefined);
      }
    });
  }

  // ARU-60: mark a Completed meeting's homework checked (moves it to MEETING HISTORY). ARU-126 AC 8: there is no
  // undo in the app any more, which is why the confirmation stays.
  function markChecked(meeting: Meeting) {
    run(async () => {
      const values = { when: formatDateTime(meeting.startsAt) };
      const confirmed = await confirmAction(
        t('meetings.markHomeworkChecked'),
        t('meetings.confirmChecked', values),
        t('meetings.markChecked'),
        { cancelText: t('meetings.notNow') },
      );
      if (!confirmed) return;
      setChanging(meeting.id);
      try {
        await setMeetingHomeworkChecked(meeting.id, true);
      } finally {
        setChanging(undefined);
      }
    });
  }

  // Attendance (ARU-33): a listener marks or undoes their own attendance once a meeting has started (ARU-45).
  function markAttended(meeting: Meeting) {
    run(async () => {
      setChanging(meeting.id);
      try {
        await markAttendance(meeting.id);
      } finally {
        setChanging(undefined);
      }
    });
  }

  function undoAttended(meeting: Meeting) {
    run(async () => {
      const confirmed = await confirmAction(
        t('meetings.undoAttendance'),
        t('meetings.confirmUndoAttendance', { when: formatDateTime(meeting.startsAt) }),
        t('meetings.remove'),
        { destructive: true, cancelText: t('meetings.notNow') },
      );
      if (!confirmed) return;
      setChanging(meeting.id);
      try {
        await unmarkAttendance(meeting.id);
      } finally {
        setChanging(undefined);
      }
    });
  }

  if (part === 'history') {
    if (history.length === 0) return null;
    return (
      <View testID="meeting-history" style={{ paddingTop: 12 }}>
        <Card style={{ gap: 12 }}>
          <Text accessibilityRole="header" style={styles.label}>
            {t('meetings.historyHeading', { n: history.length })}
          </Text>
          <View style={tile.list}>{history.map((m) => renderMeeting(m, 'history'))}</View>
          <ErrorText error={error} />
        </Card>
      </View>
    );
  }

  return (
    <Card style={{ gap: 12 }}>
      <Text style={styles.label}>{t('meetings.heading', { n: current.length })}</Text>
      {current.length === 0 ? (
        <Text style={styles.muted}>{t(history.length > 0 ? 'meetings.noCurrent' : 'meetings.noneYet')}</Text>
      ) : (
        (
          [
            { group: 'inProgress', heading: t('meetings.groupInProgress'), items: inProgress },
            { group: 'upcoming', heading: t('meetings.groupUpcoming'), items: upcoming },
            // ARU-234 AC 4: "Homework check".
            { group: 'awaitingCheck', heading: t('meetings.groupHomeworkCheck'), items: awaitingCheck },
          ] as const
        )
          .filter((g) => g.items.length > 0)
          .map((g) => (
            // ARU-88 AC 5: small uppercase muted headings with the group's count, and 8 pt more space above each
            // group than between tiles, so a heading can't be mistaken for a meeting.
            <View key={g.group} style={[tile.list, { marginTop: 8 }]}>
              <Text accessibilityRole="header" style={styles.label}>
                {`${g.heading.toUpperCase()} (${g.items.length})`}
              </Text>
              {g.items.map((m) => renderMeeting(m, g.group))}
            </View>
          ))
      )}
      <ErrorText error={error} />
      {canManage && !completed && (
        <Button
          title={t('meetings.scheduleButton')}
          variant="secondary"
          onPress={() => router.push({ pathname: '/courses/[id]/meetings/new', params: { id: course.id } })}
        />
      )}
    </Card>
  );

  function renderMeeting(m: Meeting, group: MeetingGroup) {
    const started = hasStarted(m, now);
    const canEdit = canManage && m.status === 'scheduled';
    // ARU-126 AC 9 / 10: Mark completed (once started) is a ✓ icon; Cancel meeting / Mark canceled one ✕ icon.
    const actions: { label: string; status: Target }[] =
      !canManage || m.status !== 'scheduled'
        ? []
        : started
          ? [
              { label: t('meetings.markCompleted'), status: 'completed' },
              { label: t('meetings.cancelMeeting'), status: 'canceled' },
            ]
          : [{ label: t('meetings.cancelMeeting'), status: 'canceled' }];
    // ARU-142: one kind of notes. The Notes link shows once the meeting has a note (the ones the store has are the ones
    // this user may read); a listener, the owner or the teacher gets one pencil (no text, AC 3) for their own notes.
    const meetingNotes = (meetingListenerNotes ?? []).filter((n) => n.meetingId === m.id);
    const hasMine = !!currentUser && meetingNotes.some((n) => n.authorId === currentUser.id);
    const notesActions: { title: string; mode: 'view' | 'edit' }[] =
      m.status !== 'completed'
        ? []
        : [
            ...(meetingNotes.length > 0 ? [{ title: t('notes.title'), mode: 'view' as const }] : []),
            // AC 11: hidden label "Add notes" / "Edit notes" by whether I have notes on the meeting.
            ...(canWriteNotes(currentUser, course, courseMembers, m)
              ? [{ title: t(hasMine ? 'notes.edit' : 'notes.add'), mode: 'edit' as const }]
              : []),
          ];
    // Homework (ARU-32): one assignment per completed meeting, shown to everyone who sees the meeting.
    const assignment = assignments.find((a) => a.meetingId === m.id);
    const canAssign = canManage && !completed && m.status === 'completed' && !assignment;
    // Attendance (ARU-33): listeners mark their own; the owner, the teacher and non-listener mentors see the count.
    // From the start time until the meeting is canceled (ARU-45); `now` ticks, so it appears without a refresh.
    const canMark = canMarkAttendance(currentUser, course, courseMembers, m, now);
    const attended = canMark && attendance.some((a) => a.meetingId === m.id && a.userId === currentUser?.id);
    // ARU-60: completed meetings awaiting the check only (ARU-126 AC 8: no undo, so nothing once it's in history).
    // ARU-190 AC 6: a no-homework meeting that moved to history by itself gets no Mark checked either.
    const canMarkChecked = canCheck && group !== 'history' && m.status === 'completed' && !m.homeworkCheckedAt;
    const counts =
      seesAttendance && isOpenForAttendance(m, now)
        ? meetingAttendance(m.id, course.id, courseMembers, attendance)
        : null;

    // ARU-234 AC 14: the status actions (✓ Mark homework checked, ✓ Mark completed, ✕ Cancel meeting) sit together at
    // the right end of the footer; every other pill stays on the left in its old order (the attendance Undo too, until
    // ARU-235).
    const footerLeft = [
      ...(canEdit
        ? [
            <ActionPill
              key="edit"
              icon="create-outline"
              label={t('meetings.editMeeting')}
              disabled={busy}
              onPress={() =>
                router.push({ pathname: '/courses/[id]/meetings/[meetingId]', params: { id: course.id, meetingId: m.id } })
              }
            />,
          ]
        : []),
      ...notesActions.map((a) =>
        a.mode === 'edit' ? (
          <ActionPill key="notes-edit" icon="create-outline" label={a.title} onPress={() => openNotes(m, 'edit')} />
        ) : (
          <ActionPill key="notes" title={a.title} role="link" onPress={() => openNotes(m, 'view')} />
        ),
      ),
      ...(canAssign
        ? [
            <ActionPill
              key="assign"
              title={t('meetings.assignHomework')}
              onPress={() =>
                router.push({
                  pathname: '/courses/[id]/meetings/[meetingId]/assign-homework',
                  params: { id: course.id, meetingId: m.id },
                })
              }
            />,
          ]
        : []),
      ...(canMark && !attended
        ? [<ActionPill key="attend" title={t('meetings.iAttended')} disabled={busy} onPress={() => markAttended(m)} />]
        : []),
      // ARU-88 AC 7: a status chip, not a button, so it doesn't look tappable.
      ...(attended
        ? [
            <View key="attended" style={[tile.pill, { backgroundColor: colors.successSoft }]}>
              <Text style={[tile.pillText, { color: colors.success }]}>{t('meetings.youAttended')}</Text>
            </View>,
          ]
        : []),
      ...(counts
        ? [
            <ActionPill
              key="count"
              role="link"
              icon="people-outline"
              title={t('meetings.attendedOf', { n: counts.attended.length, total: counts.total })}
              label={t('meetings.attendedCountLabel', { n: counts.attended.length, total: counts.total })}
              onPress={() =>
                router.push({
                  pathname: '/courses/[id]/meetings/[meetingId]/attendance',
                  params: { id: course.id, meetingId: m.id },
                })
              }
            />,
          ]
        : []),
      ...(attended
        ? [
            <ActionPill
              key="undo"
              title={t('meetings.undo')}
              label={t('meetings.undoAttendance')}
              tone="danger"
              disabled={busy}
              onPress={() => undoAttended(m)}
            />,
          ]
        : []),
    ];
    const footerRight = [
      ...(canMarkChecked
        ? [
            <ActionPill
              key="check"
              icon="checkmark"
              tone="success"
              label={t('meetings.markHomeworkChecked')}
              disabled={busy}
              onPress={() => markChecked(m)}
            />,
          ]
        : []),
      ...actions
        .filter((a) => a.status === 'completed')
        .map((a) => (
          <ActionPill
            key="complete"
            icon="checkmark"
            tone="success"
            label={a.label}
            disabled={busy}
            onPress={() => changeStatus(m, a.status)}
          />
        )),
      ...actions
        .filter((a) => a.status === 'canceled')
        .map((a) => (
          <ActionPill
            key="cancel"
            icon="close"
            tone="danger"
            label={a.label}
            disabled={busy}
            onPress={() => changeStatus(m, a.status)}
          />
        )),
    ];
    const hasFooter = footerLeft.length + footerRight.length > 0;

    // ARU-130 / ARU-234: the sent count ("sent 5 of 8"); hidden when it didn't load (ARU-130 AC 6), so a wrong number
    // is never shown.
    const sent = m.status === 'completed' && assignment ? assignmentSentCounts[assignment.id] : undefined;
    const openHomeworkSent = () =>
      router.push({
        pathname: '/courses/[id]/meetings/[meetingId]/homework-sent',
        params: { id: course.id, meetingId: m.id },
      });
    // ARU-234 AC 15: in history, "sent n of m" under the date; for the teacher, the owner and the course's checkers it
    // is a link to Homework sent with a ›, for everyone else plain text.
    const historySent = !sent ? null : seesHomeworkSent ? (
      <Pressable
        testID={`homework-sent-${m.id}`}
        accessibilityRole="link"
        accessibilityLabel={t('meetings.homeworkSentLabel', { sent: sent.sent, count: sent.listeners })}
        hitSlop={8}
        onPress={openHomeworkSent}
        style={({ pressed }) => [tile.sent, pressed && { opacity: 0.6 }]}>
        <Text style={styles.muted}>{t('meetings.sentShort', { sent: sent.sent, listeners: sent.listeners })}</Text>
        <Ionicons name="chevron-forward" size={14} color={colors.muted} />
      </Pressable>
    ) : (
      <View
        testID={`homework-sent-${m.id}`}
        accessible
        accessibilityLabel={t('meetings.homeworkSentLabel', { sent: sent.sent, count: sent.listeners })}
        style={tile.sent}>
        <Text style={styles.muted}>{t('meetings.sentShort', { sent: sent.sent, listeners: sent.listeners })}</Text>
      </View>
    );

    // ARU-234 AC 10–13: the homework in one grey inset block: the deadline (or "No deadline") and "sent 5 of 8", no
    // title. Read as one element with the title. For the teacher, the owner and the checkers the whole block opens
    // Homework sent (also when the count didn't load: that screen loads its own data), with a › on the right.
    const homeworkBlock = (() => {
      if (!assignment || group === 'history') return null;
      const when = assignment.dueAt ? formatDateTime(assignment.dueAt) : t('meetings.noDeadlineShort');
      const spokenWhen = assignment.dueAt ? when : when.toLowerCase();
      const label = sent
        ? t('meetings.homeworkBlockLabel', { title: assignment.title, when: spokenWhen, sent: sent.sent, listeners: sent.listeners })
        : t('meetings.homeworkBlockLabelNoCount', { title: assignment.title, when: spokenWhen });
      const content = (
        <>
          <View style={tile.blockText}>
            <View style={tile.sent}>
              <Ionicons name="time-outline" size={14} color={colors.muted} />
              <Text style={styles.muted} testID={`assignment-due-${m.id}`}>
                {when}
              </Text>
            </View>
            {sent ? (
              <Text style={[styles.muted, { ...font(500), color: colors.text }]}>
                {t('meetings.sentShort', { sent: sent.sent, listeners: sent.listeners })}
              </Text>
            ) : null}
          </View>
          {seesHomeworkSent ? <Ionicons name="chevron-forward" size={20} color={colors.muted} /> : null}
        </>
      );
      // `homework-sent-<id>` is on the block only while the count is shown (as the old line was).
      const blockID = sent ? `homework-sent-${m.id}` : undefined;
      return (
        <View testID={`assignment-${m.id}`}>
          {seesHomeworkSent ? (
            <Pressable
              testID={blockID}
              accessibilityRole="link"
              accessibilityLabel={label}
              onPress={openHomeworkSent}
              style={({ pressed }) => [tile.block, pressed && { opacity: 0.6 }]}>
              {content}
            </Pressable>
          ) : (
            <View testID={blockID} accessible accessibilityLabel={label} style={tile.block}>
              {content}
            </View>
          )}
        </View>
      );
    })();

    // ARU-234 AC 5–9: a link shows as a small "🔗 site" pill on the date row, only on meetings that haven't happened
    // yet or are in progress (none on completed ones, ARU-149 in history; the stored location is untouched). A room or
    // an address stays plain muted text under the date.
    const location = m.location?.trim();
    const link = location && isLink(location) ? location : undefined;
    const showLinkPill = !!link && m.status === 'scheduled' && group !== 'history';
    const site = link ? (linkSite(link) ?? t('meetings.linkFallback')) : '';
    const linkPill = showLinkPill ? (
      <Pressable
        testID={`meeting-link-${m.id}`}
        accessibilityRole="link"
        accessibilityLabel={t('meetings.openLinkLabel', { site })}
        hitSlop={PILL_HIT_SLOP}
        onPress={() => Linking.openURL(link!).catch(() => {})}
        style={({ pressed }) => [tile.pill, tile.iconTextPill, pressed && { opacity: 0.7 }]}>
        <Ionicons name="link-outline" size={15} color={colors.primary} />
        <Text style={{ fontSize: 13, ...font(500), color: colors.primary }}>{site}</Text>
      </Pressable>
    ) : null;
    const statusText = t(BADGE_TEXT[meetingBadge(m, now).label]);
    const when = formatDateTime(m.startsAt);
    const accent = group === 'history' ? historyAccent(m.status) : meetingAccent[group];

    // ARU-88 AC 1/2: its own tile, with a left bar in the group's colour (ARU-234: white, no status badge). Not
    // `accessible` as a whole, so screen readers still reach each action (ARU-27).
    return (
      <View key={m.id} testID={`meeting-${m.id}`} style={[tile.tile, { borderLeftColor: accent }]}>
        {/* ARU-129 AC 4: the date and time is the title. ARU-234 AC 2 / AC 3 / AC 6: regular weight, grey when canceled,
            read with its status; the link pill on the right, moving under the date when they don't fit. */}
        <View style={tile.dateRow}>
          <Text
            style={[tile.title, m.status === 'canceled' && { color: colors.muted }]}
            accessibilityLabel={`${when}, ${statusText}`}
            testID={`meeting-date-${m.id}`}>
            {when}
          </Text>
          {linkPill}
        </View>
        {m.rescheduledAt ? (
          <Text style={tile.rescheduled} testID={`rescheduled-${m.id}`}>
            {t('meetings.rescheduled')}
          </Text>
        ) : null}
        {group === 'history' ? historySent : null}
        {location && !link ? (
          <Text style={styles.muted} numberOfLines={2}>
            {location}
          </Text>
        ) : null}
        {homeworkBlock}
        {/* AC 6: no divider and no footer when the meeting has no actions. "Saving…" replaces the footer. */}
        {hasFooter && (
          <View testID={`actions-${m.id}`} style={tile.footer}>
            {changing === m.id ? (
              <Text style={styles.muted}>{t('common.saving')}</Text>
            ) : (
              <>
                {footerLeft}
                {footerRight.length > 0 ? (
                  <View testID={`actions-right-${m.id}`} style={tile.footerRight}>
                    {footerRight}
                  </View>
                ) : null}
              </>
            )}
          </View>
        )}
      </View>
    );
  }
}

const tile = StyleSheet.create({
  list: { gap: 10 },
  // An icon and its text on one line.
  sent: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  // ARU-234 AC 10: the homework's grey inset block; its texts wrap rather than get cut (large text size).
  block: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  },
  blockText: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 2 },
  // ARU-234 AC 5 / AC 6: the date on the left, the link pill on the right; the pill wraps under the date when needed.
  dateRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
    rowGap: 4,
  },
  // AC 1: rounded, white (ARU-234), 1 pt outline; AC 2: a 4 pt left bar (its colour is set per tile).
  tile: {
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    borderLeftWidth: 4,
    padding: 12,
    gap: 4,
  },
  // ARU-234 AC 2: regular weight (the app's body weight, Inter 300: there is no 400 face), 15 pt.
  title: { flexShrink: 1, fontSize: 15, ...font(300), color: colors.text },
  rescheduled: { fontSize: 12, color: colors.muted },
  // AC 6: a thin divider above the actions, which wrap in rows with 8 pt gaps.
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  // ARU-234 AC 14: ✓ / ✕ together at the right end of the (last) row.
  footerRight: { flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 'auto' },
  pill: {
    minHeight: 30,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    justifyContent: 'center',
    backgroundColor: colors.primarySoft,
  },
  // ARU-126: round icon-only pills (✓, ✕, pencil), the same 30 pt height as the text pills.
  iconPill: { width: 30, minWidth: 30, paddingHorizontal: 0, alignItems: 'center' },
  // The people count: icon then "7 of 8".
  iconTextPill: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  // ARU-122: action pills and the attended chip are upper case by style (labels stay as written).
  pillText: { fontSize: 12, ...font(500), letterSpacing: 0.5, textTransform: 'uppercase' },
});
