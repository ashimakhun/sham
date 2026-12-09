import { Card, Field } from '@/components/ui';
import { useI18n } from '@/i18n/context';

/**
 * ARU-260: the Name section of Edit course, first on the screen. ARU-266: a controlled field with no Save of its own;
 * the screen's single Save at the bottom saves it together with the description and the discipline. The screen only
 * renders it for the people who may edit the course (the course owner, and the teacher on any course).
 */
export function EditCourseTitleSection({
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
        label={t('courses.nameLabel')}
        placeholder={t('courses.titlePlaceholder')}
        value={value}
        onChangeText={onChange}
        editable={!disabled}
        testID="edit-course-title"
      />
    </Card>
  );
}
