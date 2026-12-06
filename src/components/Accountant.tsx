import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/AppText';

import { Button, Card, ErrorText, styles, ThemedSwitch } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import {
  accountantOf,
  BILLING_DAY_MAX,
  BILLING_DAY_MIN,
  canSeeBilling,
  isAccountant,
  localMonth,
  ownBilling,
  periodProblem,
  unpaidThisMonth,
  waitingRequests,
} from '@/lib/billing';
import { useStore } from '@/lib/store';
import { colors } from '@/lib/theme';
import type { CourseBilling } from '@/lib/types';
import { useAction } from '@/lib/useAction';
import { useNow } from '@/lib/useNow';
import { font } from '@/lib/fonts';

/** One day of the month, 1-28, with − / + buttons (works with screen readers; no free text). */
function DayStepper({ label, value, onChange, disabled }: {
  label: string;
  value: number;
  onChange: (day: number) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const step = (by: number) => onChange(Math.min(BILLING_DAY_MAX, Math.max(BILLING_DAY_MIN, value + by)));
  const box = (enabled: boolean) => ({
    width: 44,
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    opacity: enabled ? 1 : 0.4,
  });
  const canDown = !disabled && value > BILLING_DAY_MIN;
  const canUp = !disabled && value < BILLING_DAY_MAX;
  return (
    <View style={{ gap: 4 }}>
      <Text style={styles.muted}>{label}</Text>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min: BILLING_DAY_MIN, max: BILLING_DAY_MAX, now: value, text: t('accountant.day', { day: value }) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => {
          if (disabled) return;
          if (e.nativeEvent.actionName === 'increment') step(1);
          if (e.nativeEvent.actionName === 'decrement') step(-1);
        }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('accountant.dayEarlier', { label })}
          disabled={!canDown}
          onPress={() => step(-1)}
          style={box(canDown)}>
          <Text style={[styles.title, { color: colors.primary }]}>−</Text>
        </Pressable>
        <Text style={[styles.title, { minWidth: 28, textAlign: 'center' }]}>{value}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('accountant.dayLater', { label })}
          disabled={!canUp}
          onPress={() => step(1)}
          style={box(canUp)}>
          <Text style={[styles.title, { color: colors.primary }]}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * ARU-65: a payment period editor (start and end day, 1-28) with Save and Cancel. ARU-254: `children` renders more
 * fields under the steppers (given whether it is saving, so they can be disabled meanwhile).
 */
export function PeriodEditor({
  initial,
  saveTitle,
  onSave,
  onCancel,
  children,
}: {
  initial: { startDay: number; endDay: number };
  saveTitle: string;
  onSave: (startDay: number, endDay: number) => Promise<void>;
  onCancel: () => void;
  children?: (busy: boolean) => ReactNode;
}) {
  const [startDay, setStartDay] = useState(initial.startDay);
  const [endDay, setEndDay] = useState(initial.endDay);
  const { busy, error, run } = useAction();
  const { t, te } = useI18n();
  const problem = periodProblem(startDay, endDay);
  return (
    <View style={{ gap: 8, paddingTop: 4 }}>
      <View style={{ flexDirection: 'row', gap: 24, flexWrap: 'wrap' }}>
        <DayStepper label={t('accountant.firstDay')} value={startDay} onChange={setStartDay} disabled={busy} />
        <DayStepper label={t('accountant.lastDay')} value={endDay} onChange={setEndDay} disabled={busy} />
      </View>
      {children?.(busy)}
      {problem ? <Text style={{ color: colors.danger }}>{te(problem)}</Text> : null}
      <ErrorText error={error} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Button
            title={busy ? t('common.saving') : saveTitle}
            disabled={!!problem || busy}
            onPress={() => run(() => onSave(startDay, endDay))}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button title={t('common.cancel')} variant="secondary" disabled={busy} onPress={onCancel} />
        </View>
      </View>
    </View>
  );
}

/**
 * ARU-254 AC 1 / AC 7 / AC 12: «Освобождены от оплаты» with one switch per current listener (A–Z, as given). On =
 * exempt. «Слушателей пока нет» when the course has none. Each row is at least 44 pt; long names wrap, the switch
 * stays on the right.
 */
export function ExemptList({
  courseId,
  listeners,
  exempt,
  onChange,
  disabled,
}: {
  courseId: string;
  listeners: { id: string; name: string }[];
  exempt: ReadonlySet<string>;
  onChange: (userId: string, on: boolean) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <View style={{ gap: 2, paddingTop: 4 }} testID={`exempt-list-${courseId}`}>
      <Text style={styles.muted} accessibilityRole="header">
        {t('accountant.exemptListTitle')}
      </Text>
      {listeners.length === 0 ? (
        <Text style={styles.muted}>{t('accountant.noListeners')}</Text>
      ) : (
        listeners.map((l) => (
          <View key={l.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
            <Text style={{ flex: 1, color: colors.text }}>{l.name}</Text>
            <ThemedSwitch
              testID={`exempt-switch-${l.id}`}
              accessibilityLabel={t('accountant.exemptSwitchLabel', { name: l.name })}
              value={exempt.has(l.id)}
              disabled={disabled}
              onValueChange={(on) => onChange(l.id, on)}
            />
          </View>
        ))
      )}
    </View>
  );
}

/** ARU-65 AC 2 / AC 6 / AC 7: the Accountant section on the Profile tab (accountants and the teacher). */
export function AccountantSection() {
  const { currentUser, courseBilling, getCourse, courseMembers, getUser, coursePayments, paymentExemptions } = useStore();
  const { t } = useI18n();
  const now = useNow();
  if (!canSeeBilling(currentUser)) return null;
  const accountant = isAccountant(currentUser);
  // A billing row whose course the user can't read isn't listed (RLS already hides those, ARU-40). ARU-232 AC 6: an
  // accountant sees only the courses they handle; the teacher all of them.
  const own = ownBilling(courseBilling, currentUser);
  // ARU-253: each row's unpaid names, from the course's first payment day to the end of the month.
  const unpaid = unpaidThisMonth({
    billing: own,
    getCourse,
    members: courseMembers,
    getUser,
    payments: coursePayments,
    exemptions: paymentExemptions,
    now,
  });
  const paid = own
    .map((b) => ({ billing: b, course: getCourse(b.courseId) }))
    .filter((p): p is { billing: CourseBilling; course: NonNullable<typeof p.course> } => !!p.course)
    .sort((a, b) => a.course.title.localeCompare(b.course.title));
  return (
    <View testID="accountant-section">
    <Card style={{ gap: 10 }}>
      <Text style={styles.label} accessibilityRole="header">
        {t('accountant.header')}
      </Text>
      {paid.length === 0 ? (
        <View style={{ gap: 2 }}>
          <Text style={styles.muted}>{t('accountant.noPaidCourses')}</Text>
          {accountant ? <Text style={styles.muted}>{t('accountant.selectHint')}</Text> : null}
        </View>
      ) : (
        paid.map(({ billing, course }) => (
          <PaidCourseRow
            key={billing.courseId}
            billing={billing}
            title={course.title}
            now={now}
            unpaidNames={unpaid.find((u) => u.courseId === billing.courseId)?.names ?? []}
          />
        ))
      )}
      {accountant && <Button title={t('accountant.selectCourses')} variant="secondary" onPress={() => router.push('/accountant/courses')} />}
    </Card>
    </View>
  );
}

/**
 * ARU-253 (replaces ARU-66 AC 3 / AC 6's block): a course's unpaid listeners this month, comma-separated A–Z, in red,
 * under its row. Outside the row's button (like «ведёт …»), and read as one element with a prefix, since red alone
 * means nothing to a screen reader.
 */
function UnpaidNames({ courseId, names }: { courseId: string; names: string[] }) {
  const { t } = useI18n();
  const text = names.join(', ');
  return (
    <View
      testID={`unpaid-${courseId}`}
      accessible
      accessibilityLabel={t('accountant.unpaidNames', { names: text })}
      style={{ paddingBottom: 4 }}>
      <Text style={{ color: colors.danger }}>{text}</Text>
    </View>
  );
}

/**
 * ARU-239 AC 2: for the teacher, a muted line under a paid course's title: «ведёт <name>» / «без бухгалтера». Outside
 * the row's button, so the button keeps its label and screen readers read the line on its own.
 */
function HandledByLine({ billing, name }: { billing: CourseBilling; name: (id: string) => { name: string } | undefined }) {
  const { t } = useI18n();
  const id = accountantOf(billing);
  return (
    <Text style={[styles.muted, { paddingBottom: 4 }]} testID={`handled-by-${billing.courseId}`}>
      {id ? t('accountant.handledBy', { name: name(id)?.name ?? t('common.unknown') }) : t('accountant.handledByNobody')}
    </Text>
  );
}

/**
 * ARU-99 AC 5 / AC 6: one row per paid course: the title with ">" at the right edge; the whole row opens the course's
 * payments page (period, Change period and Unselect live there now). A badge counts this month's waiting requests,
 * live, with the same rule as the unpaid names under the row (ARU-253).
 */
function PaidCourseRow({
  billing,
  title,
  now,
  unpaidNames,
}: {
  billing: CourseBilling;
  title: string;
  now: number;
  unpaidNames: string[];
}) {
  const { currentUser, getUser, paymentRequests, courseMembers, coursePayments, paymentExemptions } = useStore();
  const { t } = useI18n();
  const waiting = waitingRequests({
    courseId: billing.courseId,
    month: localMonth(now),
    requests: paymentRequests,
    members: courseMembers,
    payments: coursePayments,
    exemptions: paymentExemptions,
  }).length;
  const label =
    waiting > 0 ? t('accountant.requestsLabel', { title, count: waiting }) : t('accountant.paymentsFor', { title });
  return (
    <View testID={`paid-${billing.courseId}`}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={t('accountant.rowHint')}
        onPress={() => router.push({ pathname: '/accountant/[id]', params: { id: billing.courseId } })}
        style={({ pressed }) => [
          { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingTop: 4 },
          pressed && { opacity: 0.6 },
        ]}>
        <Text style={[styles.title, { fontSize: 15, flex: 1 }]}>{title}</Text>
        {waiting > 0 ? (
          <View
            testID={`requests-${billing.courseId}`}
            style={{ backgroundColor: colors.primaryFill, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 }}>
            <Text style={{ color: colors.onPrimary, fontSize: 12, ...font(600) }}>{t('accountant.requestCount', { count: waiting })}</Text>
          </View>
        ) : null}
        <Ionicons name="chevron-forward" size={20} color={colors.muted} />
      </Pressable>
      {unpaidNames.length > 0 ? <UnpaidNames courseId={billing.courseId} names={unpaidNames} /> : null}
      {currentUser?.role === 'teacher' ? <HandledByLine billing={billing} name={getUser} /> : null}
    </View>
  );
}
