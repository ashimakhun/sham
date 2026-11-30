import { View } from 'react-native';

import { Text } from '@/components/AppText';

import { MarkdownEditor } from '@/components/MarkdownEditor';
import { styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { COURSE_DESCRIPTION_MAX } from '@/lib/markdown';

/**
 * ARU-195: the course description field on New course and Edit course, with the meeting-notes formatting toolbar.
 * The visible "Description (optional)" label stays above the toolbar and is also what screen readers call the field.
 * The text is stored as the notes Markdown subset; at most `maxLength` characters, in the app only. ARU-209: a
 * character here is what the user sees as one (an emoji counts as 1). Reusable for discipline descriptions (ARU-196).
 */
export function DescriptionEditor({
  value,
  onChange,
  editable = true,
  testID,
  maxLength = COURSE_DESCRIPTION_MAX,
  placeholder,
}: {
  value: string;
  onChange: (text: string) => void;
  editable?: boolean;
  testID?: string;
  maxLength?: number;
  /** ARU-196: the discipline forms pass their own; the default is the course one. */
  placeholder?: string;
}) {
  const { t, formatNumber } = useI18n();
  const label = t('courses.descriptionLabel');
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      <MarkdownEditor
        value={value}
        onChange={onChange}
        placeholder={placeholder ?? t('courses.descriptionPlaceholder')}
        accessibilityLabel={label}
        maxLength={maxLength}
        countBy="visible"
        limitMessage={t('courses.descriptionTooLong', { max: formatNumber(maxLength) })}
        editable={editable}
        testID={testID}
      />
    </View>
  );
}
