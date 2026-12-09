import { DescriptionEditor } from '@/components/DescriptionEditor';
import { Card } from '@/components/ui';

/**
 * ARU-182: the Description section of Edit course, formatted with the notes toolbar (ARU-195). ARU-266: a controlled
 * field with no Save of its own; the screen's single Save at the bottom saves it. The field and toolbar are disabled
 * while saving.
 */
export function EditCourseDescriptionSection({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (text: string) => void;
  disabled?: boolean;
}) {
  return (
    <Card style={{ gap: 8 }}>
      <DescriptionEditor value={value} onChange={onChange} editable={!disabled} testID="edit-course-description" />
    </Card>
  );
}
