import { router, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, SectionList, View } from 'react-native';

import { Text } from '@/components/AppText';
import { nameColor, nameLabel } from '@/components/PersonName';

import { listGroupItemStyle, listRowStyle } from '@/components/ListGroup';
import { EmptyState, ErrorText, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { canChangeOwner } from '@/lib/roles';
import { useStore } from '@/lib/store';
import { colors } from '@/lib/theme';
import { useAction } from '@/lib/useAction';

/** Pick a new course owner (ARU-9). Tapping a person changes the owner at once (no confirmation, decision 7). */
export default function ChangeOwnerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { currentUser, users, courseMembers, getCourse, changeCourseOwner } = useStore();
  const { t, lang } = useI18n();
  const { busy, error, run } = useAction();

  const course = getCourse(id);
  if (!course) return <EmptyState title={t('courses.notFound')} />;
  // ARU-223 AC 8: the course's current owner or the teacher.
  if (currentUser && !canChangeOwner(currentUser, course)) {
    const staff = currentUser.role === 'teacher' || currentUser.role === 'mentor';
    return (
      <EmptyState
        title={t('courses.notAllowed')}
        hint={t(staff ? 'courses.ownerOwnerOnlyHint' : 'courses.ownerNotAllowedHint')}
      />
    );
  }

  const courseId = course.id;
  const listenerIds = new Set(courseMembers.filter((m) => m.courseId === courseId).map((m) => m.userId));
  // Every teacher and mentor except the current owner; never students (AC 4).
  const candidates = users
    .filter((u) => (u.role === 'teacher' || u.role === 'mentor') && u.id !== course.createdById)
    .sort((a, b) => a.name.localeCompare(b.name));
  // ARU-233 AC 6: TEACHER then MENTORS, each by name; an empty section is hidden.
  const sections = [
    { key: 'teacher', title: t('roles.sectionTeacher'), data: candidates.filter((u) => u.role === 'teacher') },
    { key: 'mentors', title: t('roles.sectionMentors'), data: candidates.filter((u) => u.role !== 'teacher') },
  ].filter((sec) => sec.data.length > 0);

  function pick(userId: string) {
    run(async () => {
      await changeCourseOwner(courseId, userId);
      if (router.canGoBack()) router.back();
      else router.replace({ pathname: '/courses/[id]', params: { id: courseId } });
    });
  }

  return (
    <SectionList
      style={styles.screen}
      // ARU-233 AC 1: no gap between rows (a section is one block); the spacing sits on the section headers.
      contentContainerStyle={{ padding: 16 }}
      contentInsetAdjustmentBehavior="automatic"
      sections={sections}
      // Section headers count as items too: render a whole school's people at once (as Manage roles does).
      initialNumToRender={60}
      keyExtractor={(u) => u.id}
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={
        <View style={{ gap: 8 }}>
          <Text style={styles.muted} numberOfLines={2}>
            {t('courses.ownerIntro', { title: course.title })}
          </Text>
          <ErrorText error={error} />
        </View>
      }
      renderSectionHeader={({ section }) => (
        <Text
          style={[styles.label, { marginTop: 20, marginBottom: 8 }]}
          accessibilityRole="header"
          testID={`owner-group-${section.key}`}>
          {section.title.toUpperCase()}
        </Text>
      )}
      renderItem={({ item, index, section }) => {
        // A listener of this course can't become its owner (AC 6); also enforced by the database.
        const isListener = listenerIds.has(item.id);
        const disabled = isListener || busy;
        // ARU-233 AC 7 / 8: the name (wraps to 2 lines) and a grey › that screen readers skip; a listener's row is
        // dimmed with its note and can't be picked.
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              isListener
                ? `${nameLabel(item.name, item.role, lang)}, ${t('courses.ownerListenerNote')}`
                : nameLabel(item.name, item.role, lang)
            }
            accessibilityState={{ disabled }}
            disabled={disabled}
            testID={`owner-candidate-${item.id}`}
            onPress={() => pick(item.id)}
            style={({ pressed }) => [
              listGroupItemStyle(index, section.data.length),
              listRowStyle,
              pressed && { backgroundColor: colors.primarySoft },
              disabled && { opacity: 0.5 },
            ]}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.body, { color: nameColor(item.role) }]} numberOfLines={2}>
                {item.name}
              </Text>
              {isListener && <Text style={styles.muted}>{t('courses.ownerListenerNote')}</Text>}
            </View>
            {isListener ? null : (
              <Ionicons
                name="chevron-forward"
                size={18}
                color={colors.muted}
                style={{ marginRight: 8 }}
                accessibilityElementsHidden
                importantForAccessibility="no"
              />
            )}
          </Pressable>
        );
      }}
      ListEmptyComponent={<EmptyState title={t('courses.ownerNoCandidates')} />}
    />
  );
}
