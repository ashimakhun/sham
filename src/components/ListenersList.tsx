import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { Text } from '@/components/AppText';

import { ActionMenu, MoreButton, type MenuAction } from '@/components/ContentMenu';
import { PersonRow } from '@/components/ListGroup';
import { Button, ErrorText, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { confirmDestructive } from '@/lib/confirm';
import { isCourseCompleted } from '@/lib/courseCompletion';
import { canManageListeners, canPickHomeworkCheckers, canRemoveListeners, isHomeworkChecker } from '@/lib/roles';
import { useStore } from '@/lib/store';
import { colors, formatDate } from '@/lib/theme';
import type { Course, CourseMember, User } from '@/lib/types';
import { useAction } from '@/lib/useAction';

/** Teachers and mentors, or a listener of the course, can see its listeners (ARU-7; RLS enforces it too). */
export function canSeeListeners(user: User | null | undefined, courseId: string, courseMembers: CourseMember[]) {
  if (!user) return false;
  return canManageListeners(user.role) || courseMembers.some((m) => m.courseId === courseId && m.userId === user.id);
}

/**
 * ARU-97: the listeners of a course, with "+ Add listeners" for teachers and mentors.
 * ARU-223: removing and picking checkers are for the course's owner and the teacher; the owner, the teacher and the
 * course's checkers see which listeners check homework.
 * ARU-231: the light list (ARU-230): MENTORS first, then STUDENTS (an unknown account last), each one block sorted by
 * name; no role badge, switch or ✕. The owner and the teacher get one ⋯ per row with Make / Stop homework checker
 * (mentors) and Remove from course.
 */
export function ListenersList({ course }: { course: Course }) {
  const {
    currentUser,
    courseMembers,
    homeworkCheckers,
    getUser,
    countListenerHomework,
    removeListener,
    setHomeworkChecker,
  } = useStore();
  const { t } = useI18n();
  const { busy, error, run } = useAction();
  // AC 12: the row whose change is running (its ⋯ turns into a spinner).
  const [workingId, setWorkingId] = useState<string>();
  // The row whose sheet is open, as it was when the sheet opened (a live update meanwhile doesn't change the items).
  // `name` is what the row shows ("Unknown user" for an account that can't be loaded); `confirmName` is the name in
  // today's removal confirmation ("this listener" for that account).
  const [menuFor, setMenuFor] = useState<{
    userId: string;
    name: string;
    confirmName: string;
    mentor: boolean;
    checker: boolean;
  } | null>(null);

  const canManage = canManageListeners(currentUser?.role);
  const canRemove = canRemoveListeners(currentUser, course);
  const canPick = canPickHomeworkCheckers(currentUser, course);
  const hasMenu = canRemove || canPick;
  const seesCheckers = canPick || isHomeworkChecker(currentUser, course.id, homeworkCheckers);
  const checks = (userId: string) => homeworkCheckers.some((c) => c.courseId === course.id && c.userId === userId);
  const byName = (a: { user?: User }, b: { user?: User }) => (a.user?.name ?? '').localeCompare(b.user?.name ?? '');
  const listeners = courseMembers
    .filter((m) => m.courseId === course.id)
    .map((m) => ({ member: m, user: getUser(m.userId) }));
  // AC 1 / AC 4: mentors, then students (any other role too), then accounts that can't be loaded.
  const mentors = listeners.filter((l) => l.user?.role === 'mentor').sort(byName);
  const students = [
    ...listeners.filter((l) => l.user && l.user.role !== 'mentor').sort(byName),
    ...listeners.filter((l) => !l.user),
  ];
  const groups = [
    { key: 'mentors', title: t('roles.sectionMentors'), rows: mentors },
    { key: 'students', title: t('roles.sectionStudents'), rows: students },
  ].filter((g) => g.rows.length > 0);

  function confirmRemove(userId: string, name: string) {
    // AC 11 / 12: inside run(), so every ⋯ stays disabled while the confirmation is open.
    run(async () => {
      setWorkingId(userId);
      try {
        const n = await countListenerHomework(course.id, userId);
        // ARU-109: one sentence per case, so the Russian homework count agrees with its verb.
        const message =
          n > 0
            ? t('listeners.removeWithHomework', { name, title: course.title, count: n })
            : t('listeners.removeMessage', { name, title: course.title });
        const confirmed = await confirmDestructive(t('listeners.removeTitle'), message, t('listeners.remove'));
        if (confirmed) await removeListener(course.id, userId);
      } finally {
        setWorkingId(undefined);
      }
    });
  }

  // AC 10: at once, without a confirmation, as the switch did; a failure shows under the list and changes nothing.
  function setChecker(userId: string, value: boolean) {
    run(async () => {
      setWorkingId(userId);
      try {
        await setHomeworkChecker(course.id, userId, value);
      } finally {
        setWorkingId(undefined);
      }
    });
  }

  // AC 9: the sheet's items, in order (Cancel is added by the sheet).
  function menuActions(m: NonNullable<typeof menuFor>): MenuAction[] {
    const actions: MenuAction[] = [];
    if (m.mentor && canPick) {
      actions.push(
        m.checker
          ? { key: 'stop-checker', label: t('listeners.stopChecker'), onPress: () => setChecker(m.userId, false) }
          : { key: 'make-checker', label: t('listeners.makeChecker'), onPress: () => setChecker(m.userId, true) },
      );
    }
    if (canRemove) {
      actions.push({
        key: 'remove-listener',
        label: t('listeners.removeFromCourse'),
        destructive: true,
        onPress: () => confirmRemove(m.userId, m.confirmName),
      });
    }
    return actions;
  }

  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.label}>{t('listeners.heading', { n: listeners.length })}</Text>
      {listeners.length === 0 ? <Text style={styles.muted}>{t('listeners.none')}</Text> : null}
      {groups.map((g) => (
        <View key={g.key} style={{ marginTop: 8 }}>
          <Text
            style={[styles.label, { marginBottom: 8 }]}
            accessibilityRole="header"
            testID={`listeners-group-${g.key}`}>
            {g.title.toUpperCase()}
          </Text>
          {g.rows.map(({ member, user }, index) => {
            const name = user?.name ?? t('listeners.unknownUser');
            const added = t('listeners.added', { date: formatDate(member.addedAt) });
            // AC 7: the mark, for those who may know who checks.
            const checker = seesCheckers && checks(member.userId);
            return (
              <PersonRow
                key={member.userId}
                index={index}
                count={g.rows.length}
                testID={`listener-${member.userId}`}
                name={name}
                role={user?.role}
                unknown={!user}
                accessibilityLabel={[name, added, checker ? t('listeners.checksHomework') : null].filter(Boolean).join(', ')}
                secondLine={
                  <>
                    <Text style={styles.muted}>{added}</Text>
                    {checker ? (
                      <Text style={[styles.muted, { color: colors.primary }]} testID={`checker-mark-${member.userId}`}>
                        {t('listeners.checksHomework')}
                      </Text>
                    ) : null}
                  </>
                }
                trailing={
                  !hasMenu ? null : workingId === member.userId ? (
                    <View
                      testID={`listener-busy-${member.userId}`}
                      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                      <ActivityIndicator size="small" color={colors.muted} />
                    </View>
                  ) : (
                    <MoreButton
                      testID={`listener-menu-${member.userId}`}
                      // AC 15: named as its row is ("Unknown user" for an account that can't be loaded).
                      accessibilityLabel={t('roles.moreActionsLabel', { name })}
                      disabled={busy}
                      onPress={() =>
                        setMenuFor({
                          userId: member.userId,
                          name,
                          confirmName: user?.name ?? t('listeners.thisListener'),
                          mentor: user?.role === 'mentor',
                          checker: checks(member.userId),
                        })
                      }
                    />
                  )
                }
              />
            );
          })}
        </View>
      ))}
      <ErrorText error={error} />
      {/* ARU-197 AC 7: no new listeners in a completed course; the ⋯ actions work as before. */}
      {canManage && !isCourseCompleted(course) && (
        <Button
          title={t('listeners.addMore')}
          variant="secondary"
          onPress={() => router.push({ pathname: '/courses/[id]/listeners', params: { id: course.id } })}
        />
      )}
      {/* AC 9–13: an item closes the sheet first, then runs (so the removal confirmation isn't a second modal). */}
      <ActionMenu
        visible={!!menuFor}
        title={menuFor?.name}
        actions={menuFor ? menuActions(menuFor) : []}
        onClose={() => setMenuFor(null)}
      />
    </View>
  );
}
