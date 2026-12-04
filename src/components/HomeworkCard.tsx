import { router } from 'expo-router';

import { Text } from '@/components/AppText';
import { nameColor } from '@/components/PersonName';

import { Card, StatusBadge, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { storedPhotos } from '@/lib/photo';
import { useStore } from '@/lib/store';
import { colors, formatDate } from '@/lib/theme';
import type { Homework } from '@/lib/types';
import { font } from '@/lib/fonts';

/** ARU-90: a checker's comment as one line for the card preview; null when there is nothing to show. */
export function commentPreview(comment: string | null | undefined): string | null {
  const text = (comment ?? '').replace(/\s+/g, ' ').trim();
  return text || null;
}

/**
 * A homework in a list. `showStatus={false}` hides the status badge (the Homework tab, whose lists already name the
 * status: ARU-90 / ARU-91); a checked homework then shows the checker's comment preview instead (ARU-90).
 */
export function HomeworkCard({ item, showStatus = true }: { item: Homework; showStatus?: boolean }) {
  const { currentUser, getUser, getCourse } = useStore();
  const { t } = useI18n();
  const showStudent = currentUser?.role !== 'student';
  const showComment = !showStatus && item.status === 'checked';
  const comment = showComment ? commentPreview(item.mentorComment) : null;
  const photoCount = storedPhotos(item).length;

  return (
    <Card onPress={() => router.push({ pathname: '/homework/[id]', params: { id: item.id } })}>
      <Text style={styles.title} numberOfLines={2}>
        {item.title}
      </Text>
      <Text style={[styles.label, { color: colors.primary }]} numberOfLines={2}>
        {getCourse(item.courseId)?.title ?? t('homework.noCourse')}
      </Text>
      <Text style={styles.muted}>
        {/* ARU-236: the student's name coloured by role. */}
        {showStudent ? (
          <Text style={{ color: nameColor(getUser(item.studentId)?.role, !getUser(item.studentId)) }}>
            {getUser(item.studentId)?.name ?? t('homework.unknownStudent')}
          </Text>
        ) : null}
        {showStudent ? ' · ' : ''}
        {formatDate(item.createdAt)}
        {/* ARU-191 AC 7: how many photos (stored ones: a missing file has no link); one photo keeps "📎 photo". */}
        {/* ARU-192 AC 7: a PDF homework shows "📎 PDF" instead. */}
        {item.pdf
          ? ` · ${t('homework.cardPdf')}`
          : photoCount === 1
          ? ` · ${t('homework.withPhoto')}`
          : photoCount > 1
            ? ` · ${t('homework.cardPhotoCount', { count: photoCount })}`
            : ''}
      </Text>
      {showComment &&
        (comment ? (
          // One Text with the name nested: the 2-line ellipsis covers both, and screen readers hear "Name: comment".
          <Text testID="homework-comment-preview" style={commentStyle} numberOfLines={2} ellipsizeMode="tail">
            <Text style={{ ...font(500) }}>{`${getUser(item.checkedById)?.name ?? t('common.unknown')}:`}</Text>
            {` ${comment}`}
          </Text>
        ) : (
          <Text testID="homework-comment-preview" style={commentStyle} numberOfLines={2}>
            {t('homework.checkedNoCommentCard')}
          </Text>
        ))}
      {showStatus && <StatusBadge status={item.status} />}
    </Card>
  );
}

const commentStyle = [styles.body, { color: colors.muted }];
