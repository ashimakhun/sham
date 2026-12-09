import { Card, Field } from '@/components/ui';
import { useI18n } from '@/i18n/context';

/** ARU-268 AC 4: the usual schedule is at most this many characters (the server's check is the same). */
export const COURSE_SCHEDULE_MAX = 100;

/**
 * ARU-268: the Usual schedule section of Edit course, one line of free text ("Mon and Wed, 19:00"). A controlled field
 * with no Save of its own: the screen's single Save (ARU-266) saves it with the name, description and discipline.
 * Information only: nothing creates meetings or reminders from it.
 */
export function EditCourseScheduleSection({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (text: string) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Card style={{ gap: 8 }}>
      <Field
        label={t('courses.scheduleLabel')}
        placeholder={t('courses.schedulePlaceholder')}
        value={value}
        onChangeText={onChange}
        editable={!disabled}
        maxLength={COURSE_SCHEDULE_MAX}
        returnKeyType="done"
        testID="edit-course-schedule"
      />
    </Card>
  );
}
