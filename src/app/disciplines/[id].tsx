import { Stack, useLocalSearchParams } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';

import { Text } from '@/components/AppText';
import { PersonName } from '@/components/PersonName';

import { CourseCard } from '@/components/CourseCard';
import { CourseDescriptionText } from '@/components/CourseDescription';
import { DeleteDisciplineButton } from '@/components/DeleteDisciplineButton';
import { EditDisciplineDescriptionSection } from '@/components/EditDisciplineDescription';
import { RatingSummary } from '@/components/RatingSummary';
import { Card, EmptyState, ErrorText, HiddenBadge, styles, ThemedSwitch } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { canManageDisciplines, coursesInDiscipline, disciplineFeedback } from '@/lib/disciplines';
import { isEdited, stars, starsLabel } from '@/lib/feedback';
import { useStore } from '@/lib/store';
import { colors, formatDate } from '@/lib/theme';
import { useAction } from '@/lib/useAction';

/**
 * ARU-63 AC 10 / AC 11: a discipline's rating and all the reviews of its courses the user can read (read-only); the
 * teacher also sees its courses and the hide switch. A discipline hidden from the user is "Discipline not found".
 */
export default function DisciplineScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { getDiscipline, courses, courseFeedback, getUser, getCourse, currentUser, loading, refresh, setDisciplineHidden, isBlocked } =
    useStore();
  const { busy, error, run } = useAction();
  const { t, lang } = useI18n();
  const discipline = getDiscipline(id);
  if (!discipline) return <EmptyState title={t('disciplines.notFound')} />;

  const teacher = canManageDisciplines(currentUser);
  const reviews = disciplineFeedback(discipline.id, courses, courseFeedback);
  // ARU-162 AC 2: review cards of people I've blocked are hidden; the rating still uses every review.
  const cards = reviews.filter((f) => !isBlocked(f.userId));
  const assigned = coursesInDiscipline(discipline.id, courses);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      // Pull to refresh, as on the Courses tab (picks up a discipline the teacher hid, AC 12).
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => refresh().catch(() => {})} />}>
      <Stack.Screen options={{ title: discipline.name }} />
      <Card style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Text style={[styles.h1, { flexShrink: 1 }]}>{discipline.name}</Text>
          {discipline.hidden ? <HiddenBadge /> : null}
        </View>
        <RatingSummary items={reviews} style={styles.title} />
        {/* ARU-196 AC 3: the description, formatted as a course description, for everyone who sees the discipline. */}
        {discipline.description ? <CourseDescriptionText text={discipline.description} /> : null}
        {teacher && (
          <View style={[styles.row, { alignItems: 'flex-start', paddingTop: 4 }]}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.body}>{t('disciplines.hidden')}</Text>
              <Text style={styles.muted}>{t('disciplines.hiddenHint')}</Text>
            </View>
            <ThemedSwitch
              accessibilityLabel={t('disciplines.hidden')}
              value={discipline.hidden}
              disabled={busy}
              onValueChange={(value) => run(() => setDisciplineHidden(discipline.id, value))}
            />
          </View>
        )}
        <ErrorText error={error} />
      </Card>
      {/* ARU-196 AC 2: the teacher's editor, its own card with its own busy state and error. */}
      <EditDisciplineDescriptionSection discipline={discipline} />

      <Card style={{ gap: 8 }}>
        <Text style={styles.label}>{t('disciplines.reviews')}</Text>
        {cards.length === 0 ? <Text style={styles.muted}>{t('disciplines.noReviews')}</Text> : null}
        {cards.map((f, i) => (
          <View
            key={f.id}
            testID={`review-${f.id}`}
            style={[{ gap: 2, paddingTop: 8 }, i > 0 && { borderTopWidth: 1, borderTopColor: colors.border }]}>
            <Text style={[styles.label, { color: colors.primary }]} numberOfLines={2}>
              {getCourse(f.courseId)?.title ?? t('disciplines.courseFallback')}
            </Text>
            <PersonName
              style={styles.body}
              name={getUser(f.userId)?.name ?? t('common.unknown')}
              role={getUser(f.userId)?.role}
              unknown={!getUser(f.userId)}
            />
            <Text style={{ color: colors.star, fontSize: 16 }} accessibilityLabel={starsLabel(f.rating, lang)}>
              {stars(f.rating)}
            </Text>
            <Text style={styles.body}>{f.body}</Text>
            <Text style={styles.muted}>
              {isEdited(f) ? t('disciplines.edited', { date: formatDate(f.updatedAt) }) : formatDate(f.createdAt)}
            </Text>
          </View>
        ))}
      </Card>

      {teacher && (
        <View style={{ gap: 12 }} testID="discipline-courses">
          <Text style={styles.label}>{t('disciplines.courses')}</Text>
          {assigned.length === 0 ? (
            <Text style={styles.muted}>{t('disciplines.noCourses')}</Text>
          ) : (
            assigned.map((c) => <CourseCard key={c.id} course={c} />)
          )}
        </View>
      )}
      {/* ARU-83: below the COURSES list, the teacher only. */}
      <DeleteDisciplineButton discipline={discipline} />
    </ScrollView>
  );
}
