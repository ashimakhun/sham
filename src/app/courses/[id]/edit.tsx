import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/AppText';

import { canChangeCourseDiscipline, EditCourseDisciplineSection } from '@/components/Disciplines';
import { EditCourseDescriptionSection } from '@/components/EditCourseDescription';
import { COURSE_SCHEDULE_MAX, EditCourseScheduleSection } from '@/components/EditCourseSchedule';
import { EditCourseTitleSection } from '@/components/EditCourseTitle';
import { KeyboardForm } from '@/components/KeyboardForm';
import { Button, Card, EmptyState, ErrorText, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { COURSE_DESCRIPTION_MAX, visibleLength } from '@/lib/markdown';
import { canChangeOwner } from '@/lib/roles';
import { useStore } from '@/lib/store';
import { colors } from '@/lib/theme';
import { useAction } from '@/lib/useAction';

/** A second tap within this window is ignored, so a double tap opens the Change owner picker only once. */
const TAP_GUARD_MS = 800;

/**
 * ARU-103: Edit course, opened as a modal from the pencil in the course name card. A Name section (ARU-260), a
 * Description section (ARU-182) and
 * a Discipline section (both: teacher on any course, a mentor on a course they own) and an Owner section whose
 * "Change owner" row opens the existing picker. ARU-182 AC 9: a KeyboardForm, so the keyboard never covers the
 * description field or its Save button and can be dismissed.
 * Everything is derived from the live store at render time, so a role change, an owner change or a deleted course
 * shows up without reopening the screen.
 *
 * ARU-266: one Save at the very bottom saves the name, description and discipline together. Each draft is null while
 * untouched, so the field follows the saved value (a realtime reload from another device, AC 9); Save sends only the
 * changed fields, in order name → description → discipline, and closes the screen on success (AC 6). A field that
 * saved before a failure goes back to following the saved value, so the next Save sends only the rest (AC 7).
 * Change owner stays its own immediate flow (AC 10).
 *
 * ARU-268: a Usual schedule section after the description, saved by the same Save (after the description, before the
 * discipline). Empty removes the schedule.
 */
export default function EditCourseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { currentUser, getCourse, getUser, setCourseTitle, setCourseDescription, setCourseSchedule, setCourseDiscipline } =
    useStore();
  const { t } = useI18n();
  const lastTap = useRef(0);
  const { busy, error, run } = useAction();
  // What I changed; null while untouched. The discipline draft wraps its value, since "no discipline" is undefined.
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [descriptionDraft, setDescriptionDraft] = useState<string | null>(null);
  const [scheduleDraft, setScheduleDraft] = useState<string | null>(null);
  const [disciplineDraft, setDisciplineDraft] = useState<{ id: string | undefined } | null>(null);
  // Blocks a second tap before the busy state has rendered, so a double tap sends one save (AC 8).
  const saving = useRef(false);

  const course = getCourse(id);
  if (!course) return <EmptyState title={t('courses.notFound')} />;
  // ARU-223 AC 8: the course's owner or the teacher (checked on every render, so an owner change shows at once).
  if (currentUser && !canChangeOwner(currentUser, course)) {
    const staff = currentUser.role === 'teacher' || currentUser.role === 'mentor';
    return (
      <EmptyState
        title={t('courses.notAllowed')}
        hint={t(staff ? 'courses.editOwnerOnlyHint' : 'courses.editNotAllowedHint')}
      />
    );
  }

  const canEdit = canChangeCourseDiscipline(currentUser, course);
  const title = titleDraft ?? course.title;
  const description = descriptionDraft ?? course.description;
  const schedule = scheduleDraft ?? course.usualSchedule ?? '';
  const disciplineId = disciplineDraft ? disciplineDraft.id : course.disciplineId;
  const trimmedTitle = title.trim();
  const trimmedDescription = description.trim();
  const titleChanged = trimmedTitle !== course.title;
  const descriptionChanged = trimmedDescription !== course.description;
  const trimmedSchedule = schedule.trim();
  // ARU-268 AC 3: '' and no schedule are the same.
  const scheduleChanged = trimmedSchedule !== (course.usualSchedule ?? '');
  const disciplineChanged = (disciplineId ?? null) !== (course.disciplineId ?? null);
  // AC 3 / AC 4: something changed, the name is not empty and the description fits the limit.
  const canSave =
    canEdit &&
    !busy &&
    (titleChanged || descriptionChanged || scheduleChanged || disciplineChanged) &&
    trimmedTitle.length > 0 &&
    visibleLength(trimmedDescription) <= COURSE_DESCRIPTION_MAX &&
    trimmedSchedule.length <= COURSE_SCHEDULE_MAX;

  const courseId = course.id;
  const save = () => {
    if (!canSave || saving.current) return;
    saving.current = true;
    run(async () => {
      try {
        if (titleChanged) {
          await setCourseTitle(courseId, trimmedTitle);
          setTitleDraft(null);
        }
        if (descriptionChanged) {
          await setCourseDescription(courseId, trimmedDescription);
          setDescriptionDraft(null);
        }
        if (scheduleChanged) {
          await setCourseSchedule(courseId, trimmedSchedule);
          setScheduleDraft(null);
        }
        if (disciplineChanged) {
          await setCourseDiscipline(courseId, disciplineId ?? null);
          setDisciplineDraft(null);
        }
        if (router.canGoBack()) router.back();
        else router.replace({ pathname: '/courses/[id]', params: { id: courseId } });
      } finally {
        saving.current = false;
      }
    });
  };

  const ownerName = getUser(course.createdById)?.name ?? t('common.unknown');
  const ownerLabel = t('courses.ownerA11y', { name: ownerName });
  const openOwnerPicker = () => {
    const now = Date.now();
    if (now - lastTap.current < TAP_GUARD_MS) return;
    lastTap.current = now;
    router.push({ pathname: '/courses/[id]/owner', params: { id: course.id } });
  };

  return (
    <KeyboardForm contentContainerStyle={styles.content}>
      {/* ARU-260: the Name section comes first. */}
      {canEdit ? (
        <>
          <EditCourseTitleSection value={title} onChange={setTitleDraft} disabled={busy} />
          <EditCourseDescriptionSection value={description} onChange={setDescriptionDraft} disabled={busy} />
          <EditCourseScheduleSection value={schedule} onChange={setScheduleDraft} disabled={busy} />
        </>
      ) : null}
      <EditCourseDisciplineSection
        course={course}
        value={disciplineId}
        onChange={(next) => setDisciplineDraft({ id: next })}
        disabled={busy}
      />
      <Card style={{ gap: 8 }}>
        <View style={{ gap: 2 }} accessible accessibilityLabel={ownerLabel}>
          <Text style={styles.label}>{t('courses.ownerLabel')}</Text>
          <Text style={styles.body} numberOfLines={2}>
            {ownerName}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('courses.changeOwner')}
          onPress={openOwnerPicker}
          style={({ pressed }) => [
            styles.input,
            { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 8 },
            pressed && { opacity: 0.7 },
          ]}>
          <Text style={[styles.caps, { fontSize: 14, flex: 1, color: colors.primary }]}>{t('courses.changeOwner')}</Text>
          <Ionicons name="chevron-forward" size={20} color={colors.muted} />
        </Pressable>
      </Card>
      {/* ARU-266 AC 1: the one Save, last on the screen; AC 7: a failed save shows its error just above it. */}
      {canEdit ? (
        <View style={{ gap: 8 }}>
          <ErrorText error={error} />
          <Button
            title={busy ? t('common.saving') : t('common.save')}
            onPress={save}
            disabled={!canSave}
            testID="edit-course-save"
          />
        </View>
      ) : null}
    </KeyboardForm>
  );
}
