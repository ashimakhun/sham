import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { Text } from '@/components/AppText';

import { Button, Card, ErrorText, RoleBadge, styles, ThemedSwitch } from '@/components/ui';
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
 * ARU-97: the listeners of a course, with X to remove and "+ Add listeners" for teachers and mentors.
 * ARU-223: X only for the course's owner and the teacher (AC 9); they also get a "Checks homework" switch on each
 * mentor listener (AC 1). The owner, the teacher and the course's checkers see which listeners check homework (AC 2).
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
  const [removingId, setRemovingId] = useState<string>();
  // The switch's value while its save is on the way; it goes back if the save fails (offline edge case).
  const [pendingChecker, setPendingChecker] = useState<Record<string, boolean>>({});

  const canManage = canManageListeners(currentUser?.role);
  const canRemove = canRemoveListeners(currentUser, course);
  const canPick = canPickHomeworkCheckers(currentUser, course);
  const seesCheckers = canPick || isHomeworkChecker(currentUser, course.id, homeworkCheckers);
  const checks = (userId: string) => homeworkCheckers.some((c) => c.courseId === course.id && c.userId === userId);
  const listeners = courseMembers
    .filter((m) => m.courseId === course.id)
    .map((m) => ({ member: m, user: getUser(m.userId) }))
    .sort((a, b) => (a.user?.name ?? '').localeCompare(b.user?.name ?? ''));

  function confirmRemove(userId: string, name: string) {
    run(async () => {
      setRemovingId(userId);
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
        setRemovingId(undefined);
      }
    });
  }

  function toggleChecker(userId: string, value: boolean) {
    setPendingChecker((p) => ({ ...p, [userId]: value }));
    run(async () => {
      try {
        await setHomeworkChecker(course.id, userId, value);
      } finally {
        setPendingChecker((p) => {
          const next = { ...p };
          delete next[userId];
          return next;
        });
      }
    });
  }

  return (
    <Card style={{ gap: 12 }}>
      <Text style={styles.label}>{t('listeners.heading', { n: listeners.length })}</Text>
      {listeners.length === 0 ? (
        <Text style={styles.muted}>{t('listeners.none')}</Text>
      ) : (
        listeners.map(({ member, user }) => (
          <View key={member.userId} style={[styles.row, { alignItems: 'flex-start' }]}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.body} numberOfLines={2}>
                {user?.name ?? t('listeners.unknownUser')}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {user && <RoleBadge role={user.role} />}
                <Text style={styles.muted}>{t('listeners.added', { date: formatDate(member.addedAt) })}</Text>
              </View>
              {/* ARU-223 AC 2: the mark, for those who may know who checks (not on rows that show the switch). */}
              {seesCheckers && !(canPick && user?.role === 'mentor') && checks(member.userId) ? (
                <Text style={[styles.muted, { color: colors.primary }]} testID={`checker-mark-${member.userId}`}>
                  {t('listeners.checksHomework')}
                </Text>
              ) : null}
              {/* ARU-223 AC 1: the switch on mentor listeners' rows, for the owner and the teacher. */}
              {canPick && user?.role === 'mentor' ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={[styles.muted, { flexShrink: 1 }]}>{t('listeners.checksHomework')}</Text>
                  <ThemedSwitch
                    testID={`checker-switch-${member.userId}`}
                    accessibilityLabel={t('listeners.checksHomeworkA11y', { name: user.name })}
                    value={pendingChecker[member.userId] ?? checks(member.userId)}
                    disabled={pendingChecker[member.userId] !== undefined}
                    onValueChange={(v) => toggleChecker(member.userId, v)}
                  />
                </View>
              ) : null}
            </View>
            {canRemove && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={user ? t('listeners.removeA11y', { name: user.name }) : t('listeners.removeThisA11y')}
                accessibilityState={{ disabled: busy, busy: removingId === member.userId }}
                disabled={busy}
                hitSlop={10}
                testID={`remove-listener-${member.userId}`}
                style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center' }}
                onPress={() => confirmRemove(member.userId, user?.name ?? t('listeners.thisListener'))}>
                {removingId === member.userId ? (
                  <ActivityIndicator size="small" color={colors.danger} />
                ) : (
                  <Ionicons name="close" size={22} color={colors.danger} style={{ opacity: busy ? 0.4 : 1 }} />
                )}
              </Pressable>
            )}
          </View>
        ))
      )}
      <ErrorText error={error} />
      {/* ARU-197 AC 7: no new listeners in a completed course; removing (the X above) works as before. */}
      {canManage && !isCourseCompleted(course) && (
        <Button
          title={t('listeners.addMore')}
          variant="secondary"
          onPress={() => router.push({ pathname: '/courses/[id]/listeners', params: { id: course.id } })}
        />
      )}
    </Card>
  );
}
