import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Pressable, View, type ViewInstance } from 'react-native';

import { Text } from '@/components/AppText';

import {
  CourseDescriptionDialog,
  DescriptionPreview,
  ShowDescriptionButton,
  focusAfterClose,
} from '@/components/CourseDescription';
import { RatingSummary } from '@/components/RatingSummary';
import { Card, ErrorText, HiddenBadge, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { disciplineFeedback } from '@/lib/disciplines';
import { ratingSummaryLabel } from '@/lib/feedback';
import { markdownToPlainText } from '@/lib/markdown';
import { useStore } from '@/lib/store';
import { colors } from '@/lib/theme';
import type { Course, Discipline, User } from '@/lib/types';
import { useAction } from '@/lib/useAction';
import { font } from '@/lib/fonts';

/** ARU-63 AC 6: "Discipline: <name>" when the course has a discipline the viewer can see; nothing otherwise. */
export function DisciplineLabel({ course }: { course: Course }) {
  const { getDiscipline } = useStore();
  const { t } = useI18n();
  const discipline = getDiscipline(course.disciplineId);
  if (!discipline) return null;
  return (
    <Text style={styles.muted} numberOfLines={2} accessibilityLabel={t('disciplines.a11yLabel', { name: discipline.name })}>
      {t('disciplines.courseLine', { name: discipline.name })}
    </Text>
  );
}

type DisciplineOption = { id: string | undefined; label: string; hidden?: boolean };

/**
 * ARU-63 AC 4 / AC 5: "No discipline", then "Hidden discipline" when `value` is a discipline hidden from the user (so
 * they can keep it), then the disciplines they can see (hidden ones only exist for the teacher, marked Hidden).
 */
function useDisciplineOptions(value: string | undefined) {
  const { disciplines, getDiscipline } = useStore();
  const { t } = useI18n();
  const hiddenFromMe = !!value && !getDiscipline(value);
  const options: DisciplineOption[] = [
    { id: undefined, label: t('disciplines.none') },
    ...(hiddenFromMe ? [{ id: value, label: t('disciplines.hidden') }] : []),
    ...disciplines.map((d) => ({ id: d.id, label: d.name, hidden: d.hidden })),
  ];
  const current = options.find((o) => o.id === value) ?? options[0];
  return { options, current };
}

/** The radio list of discipline options; `value` is checked. */
function DisciplineOptions({
  options,
  value,
  onChange,
  disabled,
}: {
  options: DisciplineOption[];
  value: string | undefined;
  onChange: (disciplineId: string | undefined) => void;
  disabled?: boolean;
}) {
  return (
    <View accessibilityRole="radiogroup" style={{ gap: 6 }}>
      {options.map((o) => {
        const selected = o.id === value;
        return (
          <Pressable
            key={o.id ?? 'none'}
            accessibilityRole="radio"
            accessibilityLabel={o.label}
            accessibilityState={{ checked: selected, disabled }}
            disabled={disabled}
            onPress={() => onChange(o.id)}
            style={({ pressed }) => [
              styles.input,
              { flexDirection: 'row', alignItems: 'center', gap: 8 },
              selected && { borderColor: colors.primary, backgroundColor: colors.primarySoft },
              pressed && { opacity: 0.7 },
            ]}>
            <Text style={[styles.body, { flexShrink: 1 }, selected && { color: colors.primary, ...font(500) }]}>
              {o.label}
            </Text>
            {o.hidden ? <HiddenBadge /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** ARU-63 AC 4: the full discipline list with its label, used on the Create course form. */
export function DisciplinePicker({
  value,
  onChange,
  disabled,
}: {
  value: string | undefined;
  onChange: (disciplineId: string | undefined) => void;
  disabled?: boolean;
}) {
  const { options, current } = useDisciplineOptions(value);
  const { t } = useI18n();
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label} accessibilityLabel={t('disciplines.a11yLabel', { name: current.label })}>
        {t('disciplines.fieldLabel')}
      </Text>
      <DisciplineOptions options={options} value={value} onChange={onChange} disabled={disabled} />
    </View>
  );
}

/** ARU-70: who can change a course's discipline: the teacher (any course) or the course's current owner. */
export function canChangeCourseDiscipline(user: User | null | undefined, course: Course) {
  return !!user && (user.role === 'teacher' || course.createdById === user.id);
}

/** ARU-70 / ARU-71: the edit (pencil) icon, the same on course details and the Profile name. */
export const EDIT_ICON = 'create-outline' as const;

/** A second tap on the pencil within this window is ignored, so a double tap opens Edit course only once (ARU-103). */
export const TOGGLE_GUARD_MS = 500;

/**
 * ARU-103 AC 1 / AC 3: the pencil on the right of the course name card. A 44×44 "Edit course" button that opens the
 * Edit course modal; a double tap opens it only once.
 */
export function EditCoursePencil({ courseId }: { courseId: string }) {
  const { t } = useI18n();
  const lastTap = useRef(0);
  const open = () => {
    const now = Date.now();
    if (now - lastTap.current < TOGGLE_GUARD_MS) return;
    lastTap.current = now;
    router.push({ pathname: '/courses/[id]/edit', params: { id: courseId } });
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('disciplines.editCourse')}
      onPress={open}
      style={({ pressed }) => [
        { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
        pressed && { opacity: 0.6 },
      ]}>
      <Ionicons name={EDIT_ICON} size={22} color={colors.primary} />
    </Pressable>
  );
}

/**
 * ARU-103 (was ARU-70 / ARU-63 AC 5 on course details): the Discipline section of Edit course. The teacher (any
 * course) or the current owner sees the current value and the option list; picking another option saves at once,
 * picking the current one saves nothing. Permission is worked out at render time, so a mentor who hands the course
 * to someone else loses the section on the next update.
 */
export function EditCourseDisciplineSection({ course }: { course: Course }) {
  const { currentUser, disciplines, getDiscipline, setCourseDiscipline } = useStore();
  const { busy, error, run } = useAction();
  const saving = useRef(false);
  const { options, current } = useDisciplineOptions(course.disciplineId);
  const { t } = useI18n();
  if (!canChangeCourseDiscipline(currentUser, course)) return null;
  // Nothing to pick and nothing set: no section (as on the Create course form); it appears once a discipline exists.
  if (disciplines.length === 0 && !course.disciplineId) return null;

  const pick = (id: string | undefined) => {
    // Keeping the current value (also a hidden one) saves nothing.
    if (id === course.disciplineId) return;
    if (saving.current) return; // a second tap before the first save finished
    saving.current = true;
    run(async () => {
      await setCourseDiscipline(course.id, id ?? null);
    }).finally(() => {
      saving.current = false;
    });
  };
  const hidden = !!getDiscipline(course.disciplineId)?.hidden;

  return (
    <Card style={{ gap: 8 }}>
      <View style={{ gap: 2 }} accessible accessibilityLabel={t('disciplines.a11yLabel', { name: current.label })}>
        <Text style={styles.label}>{t('disciplines.fieldLabel')}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={[styles.body, { flexShrink: 1 }]} numberOfLines={2}>
            {current.label}
          </Text>
          {hidden ? <HiddenBadge /> : null}
        </View>
      </View>
      <DisciplineOptions options={options} value={course.disciplineId} onChange={pick} disabled={busy} />
      {busy ? <Text style={styles.muted}>{t('common.saving')}</Text> : null}
      <ErrorText error={error} />
    </Card>
  );
}

/** A second tap within this window is ignored, so a quick double tap opens only one screen. */
const TAP_GUARD_MS = 800;

/**
 * ARU-63 AC 9: a discipline in the Disciplines view: its name, Hidden badge (teacher) and rating summary.
 * ARU-196 AC 4 / AC 4a: under the name, the description as plain text cut at 2 lines; when it is cut short, the
 * "Show description" button and the pop-up of the course card (ARU-194), with the same card structure.
 */
export function DisciplineCard({ discipline, onOpen }: { discipline: Discipline; onOpen?: () => void }) {
  const { courses, courseFeedback } = useStore();
  const { t, lang } = useI18n();
  const feedback = disciplineFeedback(discipline.id, courses, courseFeedback);
  const lastTap = useRef(0);
  // No marks; a description of only marks gives an empty preview, so no preview and no button.
  const preview = useMemo(() => markdownToPlainText(discipline.description ?? ''), [discipline.description]);
  const [cutShort, setCutShort] = useState(false);
  const showMore = cutShort && !!preview;
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const showButton = useRef<ViewInstance>(null);
  const closeDescription = () => {
    setDescriptionOpen(false);
    focusAfterClose(showButton);
  };
  const open = () => {
    const now = Date.now();
    if (now - lastTap.current < TAP_GUARD_MS) return;
    lastTap.current = now;
    onOpen?.();
    router.push({ pathname: '/disciplines/[id]', params: { id: discipline.id } });
  };
  const top = (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={[styles.title, { flexShrink: 1 }]} numberOfLines={2}>
          {discipline.name}
        </Text>
        {discipline.hidden ? <HiddenBadge /> : null}
      </View>
      {preview ? <DescriptionPreview text={preview} onTruncatedChange={setCutShort} /> : null}
    </>
  );
  const rating = <RatingSummary items={feedback} style={styles.muted} />;

  // The description fits (or there is none): one grouped card with the button role (ARU-205), as before.
  if (!showMore) {
    return (
      <Card onPress={open}>
        {top}
        {rating}
      </Card>
    );
  }

  // As the course card's showMore branch (ARU-194): the card opts out of grouping, so it has no role and is no Tab
  // stop (ARU-204, ARU-205); the top is the open button, and its label reads the whole card; Show description sits
  // outside every open Pressable, so its tap opens only the pop-up; the rating still opens the discipline by touch
  // but is no screen reader or keyboard stop (ARU-201).
  const label = [
    discipline.name,
    discipline.hidden ? t('common.hidden') : undefined,
    preview,
    ratingSummaryLabel(feedback, lang),
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <>
      <Card onPress={open} accessible={false}>
        <Pressable
          testID="discipline-card-open"
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={open}
          style={{ gap: 8 }}>
          {top}
        </Pressable>
        <ShowDescriptionButton ref={showButton} onPress={() => setDescriptionOpen(true)} />
        {feedback.length > 0 ? (
          <Pressable
            onPress={open}
            accessible={false}
            focusable={false}
            tabIndex={-1}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            aria-hidden
            style={{ gap: 8 }}>
            {rating}
          </Pressable>
        ) : null}
      </Card>
      {/* Outside the card, so no touch inside the pop-up can reach the card's onPress. */}
      <CourseDescriptionDialog
        visible={descriptionOpen}
        title={discipline.name}
        description={discipline.description ?? ''}
        onClose={closeDescription}
      />
    </>
  );
}
