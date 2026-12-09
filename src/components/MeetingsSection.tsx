import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { type ComponentProps, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/AppText';
import { ActionMenu, type MenuAction, MoreButton } from '@/components/ContentMenu';

import { Button, Card, ErrorText, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import type { TextId } from '@/i18n';
import { meetingAttendance, myAttendance } from '@/lib/attendance';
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
  isCourseListener,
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
    setAttendance,
    deleteMeeting,
  } = useStore();
  const { busy, error, run } = useAction();
  const { t } = useI18n();
  const [changing, setChanging] = useState<string>();
  // ARU-235: the answer being saved (shown at once, AC 3; dropped when the save ends, so a failure goes back to the
  // saved answer, AC 5), the meeting whose answer is saving (both icons disabled, AC 6), and the history ⋯ sheet.
  const [pendingAnswer, setPendingAnswer] = useState<{ meetingId: string; attended: boolean }>();
  const [answerMenu, setAnswerMenu] = useState<Meeting>();
  // ARU-265: the owner's / teacher's ⋯ sheet (Delete meeting) and the meeting being deleted (its ⋯ turns into a
  // spinner, AC 6).
  const [manageMenu, setManageMenu] = useState<Meeting>();
  const [deleting, setDeleting] = useState<string>();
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

  // ARU-235: a listener answers "attended" / "didn't attend" once a meeting has started (ARU-45). The same answer
  // again sends nothing (AC 4); there is no way back to "not answered".
  const savedAnswer = (meetingId: string) => myAttendance(meetingId, currentUser?.id, attendance);
  function answer(meeting: Meeting, attended: boolean) {
    if (pendingAnswer || savedAnswer(meeting.id) === attended) return;
    setPendingAnswer({ meetingId: meeting.id, attended });
    run(async () => {
      try {
        await setAttendance(meeting.id, attended);
      } finally {
        setPendingAnswer(undefined);
      }
    });
  }

  // ARU-235 AC 8: the history ⋯ sheet: the date as its header, the two answers (the current one ticked), Cancel.
  const menuAnswer = answerMenu ? savedAnswer(answerMenu.id) : null;
  const answerMenuSheet = (
    <ActionMenu
      visible={!!answerMenu}
      title={answerMenu ? formatDateTime(answerMenu.startsAt) : undefined}
      onClose={() => setAnswerMenu(undefined)}
      actions={
        answerMenu
          ? [
              { key: 'attend-yes', label: t('meetings.attendYes'), checked: menuAnswer === true, onPress: () => answer(answerMenu, true) },
              {
                key: 'attend-no',
                label: t('meetings.attendNo'),
                destructive: true,
                checked: menuAnswer === false,
                onPress: () => answer(answerMenu, false),
              },
            ]
          : []
      }
    />
  );

  // ARU-265 AC 3–7: delete a meeting added by mistake. Sent homework blocks it (AC 5): the loaded "sent n of m" count
  // catches most cases before asking; the database refuses the rest with the same text.
  function removeMeeting(meeting: Meeting) {
    if (deleting) return;
    run(async () => {
      const a = assignments.find((x) => x.meetingId === meeting.id);
      const sentCount = a ? assignmentSentCounts[a.id] : undefined;
      if (sentCount && sentCount.sent > 0) throw new Error(t('db.meeting_delete_has_homework'));
      const values = { when: formatDateTime(meeting.startsAt) };
      const confirmed = await confirmAction(
        t('meetings.confirmDeleteTitle', values),
        t('meetings.confirmDeleteMessage'),
        t('meetings.deleteButton'),
        { destructive: true },
      );
      if (!confirmed) return;
      setDeleting(meeting.id);
      try {
        await deleteMeeting(meeting.id);
      } finally {
        setDeleting(undefined);
      }
    });
  }

  // ARU-265 AC 2: the owner's / teacher's ⋯ sheet: the date as its header, the ARU-235 answers first when this person
  // also answers attendance on a history tile, then Delete meeting (warning colour), Cancel.
  const manageAnswer = manageMenu ? savedAnswer(manageMenu.id) : null;
  const manageAnswers =
    manageMenu && canMarkAttendance(currentUser, course, courseMembers, manageMenu, now) && history.some((h) => h.id === manageMenu.id)
      ? [
          { key: 'attend-yes', label: t('meetings.attendYes'), checked: manageAnswer === true, onPress: () => answer(manageMenu, true) },
          {
            key: 'attend-no',
            label: t('meetings.attendNo'),
            destructive: true,
            checked: manageAnswer === false,
            onPress: () => answer(manageMenu, false),
          },
        ]
      : [];
  const manageMenuSheet = (
    <ActionMenu
      visible={!!manageMenu}
      title={manageMenu ? formatDateTime(manageMenu.startsAt) : undefined}
      onClose={() => setManageMenu(undefined)}
      actions={
        manageMenu
          ? ([
              ...manageAnswers,
              { key: 'delete-meeting', label: t('meetings.deleteMeeting'), destructive: true, onPress: () => removeMeeting(manageMenu) },
            ] as MenuAction[])
          : []
      }
    />
  );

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
        {answerMenuSheet}
        {manageMenuSheet}
      </View>
    );
  }

  return (
    <Card style={{ gap: 12 }}>
      {answerMenuSheet}
      {manageMenuSheet}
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
    // ARU-235: my answer (the one being saved first); its colour is the tile's border on every meeting I listen to
    // that isn't canceled (AC 3, AC 7, AC 9; a meeting rescheduled into the future keeps it).
    const listener = isCourseListener(currentUser, course, courseMembers);
    const myAnswer =
      pendingAnswer?.meetingId === m.id ? pendingAnswer.attended : listener ? savedAnswer(m.id) : null;
    const answerBorder = listener && m.status !== 'canceled' && myAnswer !== null ? (myAnswer ? colors.success : colors.dangerBorder) : null;
    // AC 1 / AC 2: the question and ✓ / ✕ on current meetings once started; AC 7: a ⋯ on the date row in history.
    const asksAnswer = canMark && group !== 'history';
    // ARU-265 AC 1: the owner and the teacher get a ⋯ on every tile (Delete meeting); it also holds the attendance
    // answers when they would have had the ARU-235 ⋯ (AC 2), so a tile never shows two. A spinner while deleting.
    const manageMenuButton = !canManage ? null : deleting === m.id ? (
      <View style={tile.spinner} testID={`meeting-deleting-${m.id}`}>
        <ActivityIndicator size="small" color={colors.muted} accessibilityLabel={t('common.saving')} />
      </View>
    ) : (
      <MoreButton
        testID={`meeting-menu-${m.id}`}
        accessibilityLabel={t('meetings.moreActionsLabel', { when: formatDateTime(m.startsAt) })}
        disabled={busy || !!deleting}
        onPress={() => setManageMenu(m)}
      />
    );
    const answerMenuButton =
      canManage ? null : canMark && group === 'history' ? (
        <MoreButton
          testID={`attend-menu-${m.id}`}
          accessibilityLabel={t('meetings.attendMenuLabel', { when: formatDateTime(m.startsAt) })}
          disabled={!!pendingAnswer}
          onPress={() => setAnswerMenu(m)}
        />
      ) : null;
    // ARU-60: completed meetings awaiting the check only (ARU-126 AC 8: no undo, so nothing once it's in history).
    // ARU-190 AC 6: a no-homework meeting that moved to history by itself gets no Mark checked either.
    const canMarkChecked = canCheck && group !== 'history' && m.status === 'completed' && !m.homeworkCheckedAt;
    const counts =
      seesAttendance && isOpenForAttendance(m, now)
        ? meetingAttendance(m.id, course.id, courseMembers, attendance)
        : null;

    // ARU-234 AC 14: the status actions (✓ Mark homework checked, ✓ Mark completed, ✕ Cancel meeting) sit together at
    // the right end of the footer; every other pill stays on the left in its old order. ARU-235: the attendance
    // question on the left, its ✓ / ✕ on the right.
    // ARU-248: when the question is asked, it and its ✓ / ✕ get their own row at the bottom of the footer, so nothing
    // sits between the question and its answers; every other item goes on the row above.
    const attendQuestion = asksAnswer ? (
      <Text style={[styles.muted, tile.attendQuestion]} testID={`attend-question-${m.id}`}>
        {t('meetings.attendQuestion')}
      </Text>
    ) : null;
    const attendIcons = asksAnswer
      ? [
          <AnswerIcon key="attend-yes" meetingId={m.id} yes answer={myAnswer} saving={!!pendingAnswer} onPress={() => answer(m, true)} />,
          <AnswerIcon key="attend-no" meetingId={m.id} yes={false} answer={myAnswer} saving={!!pendingAnswer} onPress={() => answer(m, false)} />,
        ]
      : [];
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
    const hasOtherActions = footerLeft.length + footerRight.length > 0;
    const hasFooter = asksAnswer || hasOtherActions;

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
      <View
        key={m.id}
        testID={`meeting-${m.id}`}
        style={[tile.tile, answerBorder ? answerBorderStyle(answerBorder) : null, { borderLeftColor: accent }]}>
        {/* ARU-129 AC 4: the date and time is the title. ARU-234 AC 2 / AC 3 / AC 6: regular weight, grey when canceled,
            read with its status; the link pill on the right, moving under the date when they don't fit. */}
        <View style={tile.dateRow}>
          <Text
            style={[tile.title, m.status === 'canceled' && { color: colors.muted }]}
            accessibilityLabel={`${when}, ${statusText}`}
            testID={`meeting-date-${m.id}`}>
            {when}
          </Text>
          {manageMenuButton ? (
            <View style={tile.dateRight}>
              {linkPill}
              {manageMenuButton}
            </View>
          ) : (
            <>
              {linkPill}
              {answerMenuButton}
            </>
          )}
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
          <View
            testID={`actions-${m.id}`}
            style={[
              tile.footer,
              asksAnswer && changing !== m.id && (hasOtherActions ? tile.footerColumn : tile.attendRow),
            ]}>
            {changing === m.id ? (
              <Text style={styles.muted}>{t('common.saving')}</Text>
            ) : asksAnswer && !hasOtherActions ? (
              // ARU-248 AC 4: no other actions (an In progress meeting): the footer is the attendance row alone, as
              // today (question left, ✓ / ✕ right), but it never wraps (AC 10).
              <>
                {attendQuestion}
                <View testID={`actions-right-${m.id}`} style={tile.footerRight}>
                  {attendIcons}
                </View>
              </>
            ) : asksAnswer ? (
              // ARU-248 AC 1–3: one divider, then the other actions on top and the attendance row below, 8 pt apart.
              // The natural order gives the screen-reader order of AC 11.
              <>
                <View style={tile.footerRow}>
                  {footerLeft}
                  {footerRight.length > 0 ? <View style={tile.footerRight}>{footerRight}</View> : null}
                </View>
                <View testID={`attend-row-${m.id}`} style={tile.attendRow}>
                  {attendQuestion}
                  <View testID={`actions-right-${m.id}`} style={tile.footerRight}>
                    {attendIcons}
                  </View>
                </View>
              </>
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

/** ARU-235 AC 3 / AC 7: a thin border all round in the answer's colour; the left bar (ARU-234) keeps its width. */
function answerBorderStyle(color: string) {
  return {
    borderTopColor: color,
    borderRightColor: color,
    borderBottomColor: color,
    borderTopWidth: 1.5,
    borderRightWidth: 1.5,
    borderBottomWidth: 1.5,
  };
}

/**
 * ARU-235 AC 1 / AC 3: a 30 pt round ✓ (green tint) or ✕ (red tint) with a 44 pt touch area. The chosen one fills
 * with its colour and a white mark; once an answer is chosen the other fades. Disabled while an answer saves (AC 6).
 */
function AnswerIcon({
  meetingId,
  yes,
  answer,
  saving,
  onPress,
}: {
  meetingId: string;
  yes: boolean;
  answer: boolean | null;
  saving: boolean;
  onPress: () => void;
}) {
  const { t } = useI18n();
  const chosen = answer === yes;
  const faded = answer !== null && !chosen;
  // The red fill is the warning border colour (ARU-225: the brick text colour is never a fill); the mark is white.
  const strong = yes ? colors.success : colors.dangerBorder;
  const soft = yes ? colors.successSoft : colors.dangerSoft;
  return (
    <Pressable
      testID={`attend-${yes ? 'yes' : 'no'}-${meetingId}`}
      accessibilityRole="button"
      accessibilityLabel={t(yes ? 'meetings.attendYes' : 'meetings.attendNo')}
      accessibilityState={{ selected: chosen, disabled: saving }}
      disabled={saving}
      hitSlop={7}
      onPress={onPress}
      style={({ pressed }) => [
        tile.answer,
        { backgroundColor: chosen ? strong : soft, opacity: faded || saving ? 0.4 : 1 },
        pressed && { opacity: 0.7 },
      ]}>
      <Ionicons name={yes ? 'checkmark' : 'close'} size={18} color={chosen ? colors.card : yes ? colors.success : colors.danger} />
    </Pressable>
  );
}

const tile = StyleSheet.create({
  answer: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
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
  // ARU-265 AC 6: the spinner takes the ⋯ button's place (same 44 pt touch area).
  spinner: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  // ARU-265 AC 1: the link pill and the ⋯ together at the right end of the date row.
  dateRight: { flexDirection: 'row', alignItems: 'center', columnGap: 4, marginLeft: 'auto' },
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
  // ARU-248: with the attendance question the footer is a column of rows (8 pt apart) under the one divider.
  footerColumn: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'stretch' },
  footerRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  // ARU-248 AC 10: never wraps, so ✓ / ✕ stay at the right; the question wraps onto more lines instead.
  attendRow: { flexDirection: 'row', flexWrap: 'nowrap', alignItems: 'center', gap: 8 },
  attendQuestion: { flexShrink: 1 },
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
