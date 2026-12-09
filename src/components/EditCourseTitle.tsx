import { useRef, useState } from 'react';
import { View } from 'react-native';

import { canChangeCourseDiscipline } from '@/components/Disciplines';
import { Button, Card, ErrorText, Field } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { useStore } from '@/lib/store';
import type { Course } from '@/lib/types';
import { useAction } from '@/lib/useAction';

/**
 * ARU-260: the Name section of Edit course, first on the screen. Shown to the same people who can change the
 * description and the discipline (the course owner, and the teacher on any course); everyone else gets nothing.
 * Everything else is the live store, so losing ownership hides the section on the next update.
 *
 * The field keeps what I typed: a realtime reload (someone else saving meanwhile) only replaces the text while I haven't
 * changed it (AC 10). A name is required, as on New course (AC 4), and has no length limit (AC 6).
 */
export function EditCourseTitleSection({ course }: { course: Course }) {
  const { currentUser, setCourseTitle } = useStore();
  const { t } = useI18n();
  const { busy, error, run } = useAction();
  // What I typed; null while I haven't changed anything, so the field follows the saved name.
  const [draft, setDraft] = useState<string | null>(null);
  // Blocks a second tap before the busy state has rendered, so a double tap sends one save (AC 8).
  const saving = useRef(false);

  if (!canChangeCourseDiscipline(currentUser, course)) return null;

  const text = draft ?? course.title;
  const trimmed = text.trim();
  // AC 4 and 5: a name is required, and an unchanged name (after trimming) has nothing to save.
  const canSave = !busy && trimmed.length > 0 && trimmed !== course.title;

  const save = () => {
    if (!canSave || saving.current) return;
    saving.current = true;
    run(async () => {
      try {
        await setCourseTitle(course.id, trimmed);
        // AC 3: the store has reloaded, so the field shows the saved (trimmed) name and follows it again.
        setDraft(null);
      } finally {
        saving.current = false;
      }
    });
  };

  return (
    <Card style={{ gap: 8 }}>
      <Field
        label={t('courses.nameLabel')}
        placeholder={t('courses.titlePlaceholder')}
        value={text}
        onChangeText={setDraft}
        editable={!busy}
        testID="edit-course-title"
      />
      {/* AC 7: a failed save keeps what I typed and shows the error, in my language. */}
      <ErrorText error={error} />
      <View>
        <Button
          title={busy ? t('common.saving') : t('common.save')}
          // Its own label, so it isn't confused with the Description section's Save.
          accessibilityLabel={busy ? t('common.saving') : t('courses.saveNameA11y')}
          onPress={save}
          disabled={!canSave}
        />
      </View>
    </Card>
  );
}
