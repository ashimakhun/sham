import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { MeetingForm, nextFullHour } from '@/components/MeetingForm';
import { EmptyState } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { isCourseCompleted } from '@/lib/courseCompletion';
import { newId } from '@/lib/id';
import { canManageMeetings } from '@/lib/roles';
import { useStore } from '@/lib/store';
import { useAction } from '@/lib/useAction';

/** Schedule a meeting for a course (ARU-10): the course owner or the teacher. A past time adds a meeting that
 *  already happened straight to Meeting history (ARU-264). */
export default function ScheduleMeetingScreen() {
  const { id: courseId } = useLocalSearchParams<{ id: string }>();
  const { currentUser, getCourse, addMeeting } = useStore();
  // One id per form: a retry after a network error cannot schedule a second meeting.
  const [id] = useState(newId);
  const [initial] = useState(() => ({ startsAt: nextFullHour(), location: '' }));
  const { busy, error, run } = useAction();
  const { t } = useI18n();

  const course = getCourse(courseId);
  if (!course) return <EmptyState title={t('meetings.courseNotFound')} />;
  if (currentUser && !canManageMeetings(currentUser, course)) {
    return <EmptyState title={t('meetings.notAllowed')} hint={t('meetings.onlyScheduleHint')} />;
  }
  // ARU-197 AC 5: a completed course takes no new meetings (an old link, or completed while this form was open).
  if (isCourseCompleted(course)) {
    return <EmptyState title={t('meetings.notAllowed')} hint={t('db.course_completed_no_meetings')} />;
  }

  return (
    <MeetingForm
      initial={initial}
      submitTitle={t('meetings.schedule')}
      busyTitle={t('meetings.scheduling')}
      allowPast={{ pastTitle: t('meetings.addToHistory'), pastBusyTitle: t('meetings.adding') }}
      busy={busy}
      error={error}
      onSubmit={(values) =>
        run(async () => {
          await addMeeting({
            id,
            courseId: course.id,
            startsAt: values.startsAt.toISOString(),
            location: values.location,
            // ARU-264: only a past time adds `past`; a future one is sent exactly as before.
            ...(values.past ? { past: true } : {}),
          });
          if (router.canGoBack()) router.back();
          else router.replace({ pathname: '/courses/[id]', params: { id: course.id } });
        })
      }
    />
  );
}
