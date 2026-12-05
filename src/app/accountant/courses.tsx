import { useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';

import { Text } from '@/components/AppText';

import { ExemptList, PeriodEditor } from '@/components/Accountant';
import { Button, Card, EmptyState, ErrorText, HiddenBadge, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { accountantOf, billingOwnership, DEFAULT_PERIOD, isAccountant, listenersOf, periodText } from '@/lib/billing';
import { confirmAction } from '@/lib/confirm';
import { useStore } from '@/lib/store';
import { useAction } from '@/lib/useAction';
import type { Course, CourseBilling } from '@/lib/types';

/**
 * ARU-65 AC 3 / AC 5: an accountant selects paid courses (any course they can see) and unselects them. Selecting
 * asks for the payment period (default 1-5). The list is shared: another accountant's selections show here too.
 * ARU-232: each paid course has one accountant. Four kinds of card: own («ведёте вы» + Unselect), free («без
 * бухгалтера» + Take over), another accountant's (dimmed, «ведёт <name>», no button) and unpaid (Select).
 * ARU-254: selecting also picks who is exempt from payment, and an own course's exemptions can be changed here.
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
  const {
    currentUser,
    getUser,
    courseMembers,
    paymentExemptions,
    selectPaidCourse,
    takePaidCourse,
    unselectPaidCourse,
    setExempt,
  } = useStore();
  const [choosing, setChoosing] = useState(false);
  // ARU-254: the switches the accountant changed in the open list (listener id → on). Untouched switches follow the
  // saved exemptions live, so a change made elsewhere meanwhile is shown and never undone (ANALYSIS note 3).
  const [touched, setTouched] = useState<Map<string, boolean>>(new Map());
  const [editing, setEditing] = useState(false);
  const { busy, error, run } = useAction();
  const { t, lang } = useI18n();
  const own = billing ? billingOwnership(billing, currentUser?.id) : null;
  // A taken course whose accountant isn't loaded yet shows only "Paid course · <period>", never "undefined".
  const accountant = billing ? accountantOf(billing) : null;
  const takenBy = own === 'taken' && accountant ? getUser(accountant)?.name : undefined;
  const period = billing ? periodText(billing, lang) : '';
  // ARU-254 AC 6: only current listeners count, as on the payments page.
  const listeners = listenersOf(course.id, courseMembers, getUser);
  const isExempt = (userId: string) => paymentExemptions.some((x) => x.courseId === course.id && x.userId === userId);
  const exemptCount = listeners.filter((l) => isExempt(l.id)).length;
  const switchedOn = new Set(listeners.filter((l) => touched.get(l.id) ?? isExempt(l.id)).map((l) => l.id));
  const toggle = (userId: string, on: boolean) => setTouched((m) => new Map(m).set(userId, on));
  const closeList = () => {
    setTouched(new Map());
    setEditing(false);
    setChoosing(false);
  };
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
          {exemptCount > 0 ? (
            <Text style={styles.muted} testID={`exempt-count-${course.id}`}>
              {t('accountant.exemptCount', { count: exemptCount })}
            </Text>
          ) : null}
          {editing ? (
            <View style={{ gap: 8 }}>
              <ExemptList courseId={course.id} listeners={listeners} exempt={switchedOn} onChange={toggle} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <Button
                    title={t('common.save')}
                    onPress={() => {
                      // AC 8: only switches the accountant changed, compared with the exemptions as they are now
                      // (not when the list opened). One call at a time, so a part-way failure (AC 11) leaves a clear
                      // saved state.
                      const changes = listeners
                        .filter((l) => touched.has(l.id))
                        .map((l) => ({ id: l.id, on: touched.get(l.id)! }))
                        .filter((c) => c.on !== isExempt(c.id));
                      closeList();
                      run(async () => {
                        for (const c of changes) await setExempt(course.id, c.id, c.on);
                      });
                    }}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Button title={t('common.cancel')} variant="secondary" onPress={closeList} />
                </View>
              </View>
            </View>
          ) : (
            <Button
              title={busy ? t('common.saving') : t('accountant.changeExemptions')}
              variant="secondary"
              disabled={busy}
              onPress={() => {
                setTouched(new Map());
                setEditing(true);
              }}
            />
          )}
          {editing ? null : (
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
          )}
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
          onCancel={closeList}
          onSave={async (s, e) => {
            // ARU-254 AC 2: the switched-on listeners, taken now (the card changes once the course is selected).
            const chosen = listeners.filter((l) => touched.get(l.id)).map((l) => l.id);
            try {
              await selectPaidCourse(course.id, s, e);
            } catch (err) {
              // ARU-232 AC 5: another accountant was first. The card now shows the course as taken, so the editor
              // closes and the error shows under the card. ARU-254 AC 5: no exemption is written.
              if ((err as Error)?.message !== t('db.billing_taken')) throw err;
              closeList();
              await run(async () => {
                throw err;
              });
              return;
            }
            // Exemptions only after selecting: before that, RLS refuses them (the accountant isn't the course's yet).
            // The card is an own card now and the editor is gone, so errors show under the card (AC 11).
            closeList();
            if (chosen.length > 0) {
              await run(async () => {
                for (const id of chosen) await setExempt(course.id, id, true);
              });
            }
          }}>
          {(saving) => (
            <ExemptList
              courseId={course.id}
              listeners={listeners}
              exempt={switchedOn}
              onChange={toggle}
              disabled={saving}
            />
          )}
        </PeriodEditor>
      ) : (
        <Button
          title={t('accountant.select')}
          variant="secondary"
          onPress={() => {
            setTouched(new Map());
            setChoosing(true);
          }}
        />
      )}
      <ErrorText error={error} />
    </Card>
    </View>
  );
}
