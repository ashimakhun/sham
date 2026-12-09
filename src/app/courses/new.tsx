import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Text } from '@/components/AppText';

import { DescriptionEditor } from '@/components/DescriptionEditor';
import { DisciplinePicker } from '@/components/Disciplines';
import { KeyboardForm } from '@/components/KeyboardForm';
import { Button, EmptyState, ErrorText, Field, styles, ThemedSwitch } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { newId } from '@/lib/id';
import { COURSE_DESCRIPTION_MAX, visibleLength } from '@/lib/markdown';
import { canCreateCourse } from '@/lib/roles';
import { useStore } from '@/lib/store';
import { useAction } from '@/lib/useAction';

export default function NewCourseScreen() {
  const { addCourse, currentUser, disciplines } = useStore();
  const { t } = useI18n();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  // ARU-40: off by default; kept on an error so a retry creates the same course.
  const [hidden, setHidden] = useState(false);
  // ARU-63 AC 4: optional; "No discipline" by default.
  const [disciplineId, setDisciplineId] = useState<string>();
  // One id per form: a retry after a network error cannot create a second course.
  const [id] = useState(newId);
  const { busy, error, run } = useAction();

  if (currentUser && !canCreateCourse(currentUser.role)) {
    return <EmptyState title={t('courses.notAllowed')} hint={t('courses.createNotAllowedHint')} />;
  }

  function submit() {
    run(async () => {
      // Off and no discipline: exactly today's call (a visible course with no discipline).
      await addCourse({
        id,
        title,
        description,
        ...(hidden ? { hidden } : {}),
        ...(disciplineId ? { disciplineId } : {}),
      });
      // ARU-263: the new course's details replace this form, with Add listeners on top. Adding or closing there goes
      // back to the course's details (Courses → Course details → Add listeners); New course is no longer in the stack.
      router.replace({ pathname: '/courses/[id]', params: { id } });
      router.push({ pathname: '/courses/[id]/listeners', params: { id } });
    });
  }

  return (
    <KeyboardForm>
      <Field
        label={t('courses.titleLabel')}
        placeholder={t('courses.titlePlaceholder')}
        value={title}
        onChangeText={setTitle}
      />
      {/* ARU-195: formatted with the notes toolbar, at most 10,000 characters. */}
      <DescriptionEditor value={description} onChange={setDescription} testID="new-course-description" />
      <View style={[styles.row, { alignItems: 'flex-start' }]}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={styles.body}>{t('courses.hiddenCourse')}</Text>
          <Text style={styles.muted}>{t('courses.hiddenCourseHint')}</Text>
        </View>
        <ThemedSwitch
          accessibilityLabel={t('courses.hiddenCourse')}
          accessibilityHint={t('courses.hiddenCourseHint')}
          value={hidden}
          onValueChange={setHidden}
          disabled={busy}
        />
      </View>
      {/* Only when there is something to pick; with no disciplines every course has none. */}
      {disciplines.length > 0 && <DisciplinePicker value={disciplineId} onChange={setDisciplineId} disabled={busy} />}
      <ErrorText error={error} />
      <Button
        title={busy ? t('courses.creating') : t('courses.create')}
        onPress={submit}
        disabled={!title.trim() || visibleLength(description.trim()) > COURSE_DESCRIPTION_MAX || busy}
      />
    </KeyboardForm>
  );
}
