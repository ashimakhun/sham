import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef } from 'react';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/AppText';

import { EditCourseDisciplineSection } from '@/components/Disciplines';
import { EditCourseDescriptionSection } from '@/components/EditCourseDescription';
import { EditCourseTitleSection } from '@/components/EditCourseTitle';
import { KeyboardForm } from '@/components/KeyboardForm';
import { Card, EmptyState, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { canChangeOwner } from '@/lib/roles';
import { useStore } from '@/lib/store';
import { colors } from '@/lib/theme';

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
 */
export default function EditCourseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { currentUser, getCourse, getUser } = useStore();
  const { t } = useI18n();
  const lastTap = useRef(0);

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
      <EditCourseTitleSection key={`title-${course.id}`} course={course} />
      <EditCourseDescriptionSection key={course.id} course={course} />
      <EditCourseDisciplineSection course={course} />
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
    </KeyboardForm>
  );
}
