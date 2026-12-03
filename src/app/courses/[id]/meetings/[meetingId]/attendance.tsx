import { Stack, useLocalSearchParams } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';

import { Text } from '@/components/AppText';

import { PersonRow } from '@/components/ListGroup';
import { EmptyState, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { meetingAttendance } from '@/lib/attendance';
import { isOpenForAttendance } from '@/lib/meetings';
import { canSeeAttendance, canSeeMeetings } from '@/lib/roles';
import { useStore } from '@/lib/store';
import { formatDateTime } from '@/lib/theme';
import type { User } from '@/lib/types';
import { useNow } from '@/lib/useNow';

/** Who attended a meeting (ARU-33), from its start time unless canceled (ARU-45): for the course owner, the teacher and mentors who don't listen to the
 *  course. Every current listener is under Attended, Didn't attend (ARU-235) or Not marked; it follows live store updates. */
export default function MeetingAttendanceScreen() {
  const { id: courseId, meetingId } = useLocalSearchParams<{ id: string; meetingId: string }>();
  const { currentUser, courseMembers, getCourse, getUser, meetings, attendance, loading, refresh } = useStore();
  const now = useNow();
  const { t } = useI18n();

  const course = getCourse(courseId);
  const meeting = meetings.find((m) => m.id === meetingId && m.courseId === courseId);
  const title = <Stack.Screen options={{ title: t('meetings.attendanceTitle') }} />;
  if (!course || !meeting || !canSeeMeetings(currentUser, course, courseMembers)) {
    return (
      <>
        {title}
        <EmptyState title={t('meetings.notFound')} />
      </>
    );
  }
  if (!canSeeAttendance(currentUser, course, courseMembers)) {
    return (
      <>
        {title}
        <EmptyState title={t('meetings.attendanceNotAllowed')} />
      </>
    );
  }

  const header = (
    <View style={{ gap: 2 }}>
      {/* ARU-129: the meeting is named by its date and time (no topic). */}
      <Text style={styles.title}>{formatDateTime(meeting.startsAt)}</Text>
    </View>
  );

  if (!isOpenForAttendance(meeting, now)) {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content} contentInsetAdjustmentBehavior="automatic">
        {title}
        {header}
        <EmptyState
          title={
            meeting.status === 'canceled' ? t('meetings.wasCanceled') : t('meetings.attendanceNotStarted')
          }
        />
      </ScrollView>
    );
  }

  const { attended, notAttended, notMarked, total } = meetingAttendance(meeting.id, course.id, courseMembers, attendance);
  const byName = (ids: string[]) =>
    ids
      .map((id) => getUser(id))
      .filter((u): u is User => !!u)
      .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => refresh().catch(() => {})} />}>
      {title}
      {header}
      {total === 0 ? (
        <EmptyState title={t('meetings.noListeners')} />
      ) : (
        [
          { heading: t('meetings.attended'), people: byName(attended) },
          // ARU-235 AC 10: listeners who answered "didn't attend".
          { heading: t('meetings.notAttended'), people: byName(notAttended) },
          { heading: t('meetings.notMarked'), people: byName(notMarked) },
        ]
          .filter((g) => g.people.length > 0)
          // ARU-233 AC 9 / 10: each group's heading above its light-list block (as on Manage roles); no role badge,
          // a mentor gets a muted "Mentor" line (until ARU-236 colours names by role).
          .map((g) => (
            <View key={g.heading} style={{ gap: 8 }}>
              <Text accessibilityRole="header" style={[styles.title, { fontSize: 15 }]}>
                {g.heading}
              </Text>
              <View>
                {g.people.map((u, index) => (
                  <PersonRow
                    key={u.id}
                    index={index}
                    count={g.people.length}
                    testID={`attendance-${u.id}`}
                    name={u.name}
                    accessibilityLabel={u.role === 'mentor' ? `${u.name}, ${t('role.mentor')}` : u.name}
                    secondLine={u.role === 'mentor' ? <Text style={styles.muted}>{t('role.mentor')}</Text> : null}
                  />
                ))}
              </View>
            </View>
          ))
      )}
    </ScrollView>
  );
}
