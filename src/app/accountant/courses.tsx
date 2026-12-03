import { useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';

import { Text } from '@/components/AppText';

import { PeriodEditor } from '@/components/Accountant';
import { Button, Card, EmptyState, ErrorText, HiddenBadge, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { accountantOf, billingOwnership, DEFAULT_PERIOD, isAccountant, periodText } from '@/lib/billing';
import { confirmAction } from '@/lib/confirm';
import { useStore } from '@/lib/store';
import { useAction } from '@/lib/useAction';
import type { Course, CourseBilling } from '@/lib/types';

/**
 * ARU-65 AC 3 / AC 5: an accountant selects paid courses (any course they can see) and unselects them. Selecting
 * asks for the payment period (default 1-5). The list is shared: another accountant's selections show here too.
 * ARU-232: each paid course has one accountant. Four kinds of card: own («ведёте вы» + Unselect), free («без
 * бухгалтера» + Take over), another accountant's (dimmed, «ведёт <name>», no button) and unpaid (Select).
 */
export default function SelectPaidCoursesScreen() {
  const { currentUser, courses, courseBilling, loading, refresh } = useStore();
  const { t } = useI18n();
  if (!isAccountant(currentUser)) {
    return <EmptyState title={t('courses.notAllowed')} hint={t('accountant.selectNotAllowedHint')} />;
  }
  const sorted = [...courses].sort((a, b) => a.title.localeCompare(b.title));
  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={[styles.content, { gap: 12 }]}
      data={sorted}
      keyExtractor={(c) => c.id}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => refresh().catch(() => {})} />}
      renderItem={({ item }) => <CourseRow course={item} billing={courseBilling.find((b) => b.courseId === item.id)} />}
      ListEmptyComponent={<EmptyState title={t('accountant.noCourses')} />}
    />
  );
}

function CourseRow({ course, billing }: { course: Course; billing?: CourseBilling }) {
  const { currentUser, getUser, selectPaidCourse, takePaidCourse, unselectPaidCourse } = useStore();
  const [choosing, setChoosing] = useState(false);
  const { busy, error, run } = useAction();
  const { t, lang } = useI18n();
  const own = billing ? billingOwnership(billing, currentUser?.id) : null;
  // A taken course whose accountant isn't loaded yet shows only "Paid course · <period>", never "undefined".
  const accountant = billing ? accountantOf(billing) : null;
  const takenBy = own === 'taken' && accountant ? getUser(accountant)?.name : undefined;
  const period = billing ? periodText(billing, lang) : '';
  return (
    <View
      testID={`select-${course.id}`}
      style={own === 'taken' ? { opacity: 0.55 } : undefined}
      accessible={own === 'taken' && !!takenBy}
      accessibilityLabel={own === 'taken' && takenBy ? t('accountant.takenLabel', { title: course.title, name: takenBy }) : undefined}>
    <Card style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Text style={[styles.title, { flexShrink: 1 }]}>{course.title}</Text>
        {course.hidden ? <HiddenBadge /> : null}
      </View>
      {own === 'mine' ? (
        <>
          <Text style={styles.muted} testID={`billing-state-${course.id}`}>
            {t('accountant.paidCourseMine', { period })}
          </Text>
          <Button
            title={busy ? t('common.saving') : t('accountant.unselect')}
            variant="secondary"
            disabled={busy}
            onPress={() =>
              run(async () => {
                const ok = await confirmAction(
                  t('accountant.unselectTitle'),
                  t('accountant.unselectMessage', { title: course.title }),
                  t('accountant.unselect'),
                  { destructive: true, cancelText: t('accountant.keep') },
                );
                if (ok) await unselectPaidCourse(course.id);
              })
            }
          />
        </>
      ) : own === 'free' ? (
        <>
          <Text style={styles.muted} testID={`billing-state-${course.id}`}>
            {t('accountant.paidCourseFree', { period })}
          </Text>
          <Button
            title={busy ? t('common.saving') : t('accountant.takeOver')}
            variant="secondary"
            disabled={busy}
            onPress={() => run(() => takePaidCourse(course.id))}
          />
        </>
      ) : own === 'taken' ? (
        <Text style={styles.muted} testID={`billing-state-${course.id}`}>
          {takenBy ? t('accountant.paidCourseTaken', { name: takenBy }) : t('accountant.paidCourse', { period })}
        </Text>
      ) : choosing ? (
        <PeriodEditor
          initial={DEFAULT_PERIOD}
          saveTitle={t('accountant.select')}
          onCancel={() => setChoosing(false)}
          onSave={async (s, e) => {
            try {
              await selectPaidCourse(course.id, s, e);
            } catch (err) {
              // ARU-232 AC 5: another accountant was first. The card now shows the course as taken, so the editor
              // closes and the error shows under the card.
              if ((err as Error)?.message !== t('db.billing_taken')) throw err;
              setChoosing(false);
              await run(async () => {
                throw err;
              });
              return;
            }
            setChoosing(false);
          }}
        />
      ) : (
        <Button title={t('accountant.select')} variant="secondary" onPress={() => setChoosing(true)} />
      )}
      <ErrorText error={error} />
    </Card>
    </View>
  );
}
