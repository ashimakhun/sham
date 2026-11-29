import { View } from 'react-native';

import { Text } from '@/components/AppText';

import { MarkdownEditor } from '@/components/MarkdownEditor';
import { styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { COURSE_DESCRIPTION_MAX } from '@/lib/markdown';

/**
 * ARU-195: the course description field on New course and Edit course, with the meeting-notes formatting toolbar.
 * The visible "Description (optional)" label stays above the toolbar and is also what screen readers call the field.
 * The text is stored as the notes Markdown subset; at most `maxLength` characters, in the app only. Reusable for
 * discipline descriptions (ARU-196).
 */
export function DescriptionEditor({
  value,
  onChange,
  editable = true,
  testID,
  maxLength = COURSE_DESCRIPTION_MAX,
}: {
  value: string;
  onChange: (text: string) => void;
  editable?: boolean;
  testID?: string;
  maxLength?: number;
}) {
  const { t, formatNumber } = useI18n();
  const label = t('courses.descriptionLabel');
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      <MarkdownEditor
        value={value}
        onChange={onChange}
        placeholder={t('courses.descriptionPlaceholder')}
        accessibilityLabel={label}
        maxLength={maxLength}
        limitMessage={t('courses.descriptionTooLong', { max: formatNumber(maxLength) })}
        editable={editable}
        testID={testID}
      />
    </View>
  );
}
