import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, SectionList, View } from 'react-native';

import { Text } from '@/components/AppText';
import { nameColor, nameLabel } from '@/components/PersonName';

import { listGroupItemStyle, listRowStyle } from '@/components/ListGroup';
import { Button, EmptyState, ErrorText, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { isCourseCompleted } from '@/lib/courseCompletion';
import { canManageListeners } from '@/lib/roles';
import { useStore } from '@/lib/store';
import { colors } from '@/lib/theme';
import { useAction } from '@/lib/useAction';

export default function AddListenersScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { currentUser, users, courseMembers, getCourse, addListeners } = useStore();
  const { t, lang } = useI18n();
  const [selected, setSelected] = useState<string[]>([]);
  const { busy, error, run } = useAction();

  const course = getCourse(id);
  if (currentUser && !canManageListeners(currentUser.role)) {
    return <EmptyState title={t('courses.notAllowed')} hint={t('listeners.addNotAllowedHint')} />;
  }
  if (!course) return <EmptyState title={t('courses.notFound')} />;
  // ARU-197 AC 7: a completed course takes no new listeners (an old link, or completed while this screen was open).
  if (isCourseCompleted(course)) {
    return <EmptyState title={t('courses.notAllowed')} hint={t('db.course_completed_no_listeners')} />;
  }

  const inCourse = new Set(courseMembers.filter((m) => m.courseId === course.id).map((m) => m.userId));
  // Students and mentors who are not yet listeners; never the owner or the teacher (also enforced by RLS).
  const candidates = users
    .filter((u) => (u.role === 'student' || u.role === 'mentor') && u.id !== course.createdById && !inCourse.has(u.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  // ARU-233 AC 3: MENTORS then STUDENTS, each by name; an empty section is hidden.
  const sections = [
    { key: 'mentors', title: t('roles.sectionMentors'), data: candidates.filter((u) => u.role === 'mentor') },
    { key: 'students', title: t('roles.sectionStudents'), data: candidates.filter((u) => u.role !== 'mentor') },
  ].filter((sec) => sec.data.length > 0);
  // Someone may have been added by another user meanwhile: only send ids that are still candidates.
  const toAdd = selected.filter((uid) => candidates.some((c) => c.id === uid));

  function toggle(uid: string) {
    setSelected((s) => (s.includes(uid) ? s.filter((x) => x !== uid) : [...s, uid]));
  }

  const courseId = course.id;

  function submit() {
    run(async () => {
      await addListeners(courseId, toAdd);
      if (router.canGoBack()) router.back();
      else router.replace({ pathname: '/courses/[id]', params: { id: courseId } });
    });
  }

  return (
    <View style={styles.screen}>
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
          <Text style={styles.muted} numberOfLines={2}>
            {t('listeners.addIntro', { title: course.title })}
          </Text>
        }
        renderSectionHeader={({ section }) => (
          <Text
            style={[styles.label, { marginTop: 20, marginBottom: 8 }]}
            accessibilityRole="header"
            testID={`add-listeners-group-${section.key}`}>
            {section.title.toUpperCase()}
          </Text>
        )}
        renderItem={({ item, index, section }) => {
          const isSelected = selected.includes(item.id);
          // AC 4: the whole row is the checkbox; selected rows get the light theme background (no role badge).
          return (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isSelected }}
              accessibilityLabel={nameLabel(item.name, item.role, lang)}
              testID={`candidate-${item.id}`}
              onPress={() => toggle(item.id)}
              style={[
                listGroupItemStyle(index, section.data.length),
                listRowStyle,
                isSelected && { backgroundColor: colors.primarySoft },
              ]}>
              <Text style={{ color: isSelected ? colors.primary : colors.muted, fontSize: 18 }}>
                {isSelected ? '☑' : '☐'}
              </Text>
              <Text style={[styles.body, { flex: 1, color: nameColor(item.role) }]} numberOfLines={2}>
                {item.name}
              </Text>
            </Pressable>
          );
        }}
        ListEmptyComponent={<EmptyState title={t('listeners.everyoneIn')} />}
      />
      <View style={[styles.content, { paddingTop: 0 }]}>
        <ErrorText error={error} />
        <Button
          title={
            busy
              ? t('listeners.adding')
              : toAdd.length > 1
                ? t('listeners.addCount', { count: toAdd.length })
                : t('listeners.addOne')
          }
          onPress={submit}
          disabled={!toAdd.length || busy}
        />
      </View>
    </View>
  );
}
