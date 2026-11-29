import { useState } from 'react';
import { FlatList, Pressable, View } from 'react-native';

import { Text } from '@/components/AppText';

import { AssignmentCard } from '@/components/AssignmentCard';
import { AuthorFilter } from '@/components/AuthorFilter';
import { HomeworkCard } from '@/components/HomeworkCard';
import { DownloadMyPhotosButton, PhotoDeletionBanner } from '@/components/PhotoDownload';
import { EmptyState, Segmented, styles, UnreadBadge } from '@/components/ui';
import type { TextId } from '@/i18n';
import { useI18n } from '@/i18n/context';
import { deletionWarning, fitsOneZip, hasStoredPdf, storedOwnFiles, storedPhotoCount } from '@/lib/photoRetention';
import { useStore } from '@/lib/store';
import { colors } from '@/lib/theme';
import type { Homework, HomeworkAssignment, HomeworkStatus } from '@/lib/types';
import { listenerTabLabel } from '@/lib/unread';
import { useNow } from '@/lib/useNow';

/** Listener views (ARU-32): New (assignments not sent yet) · Waiting · Checked. Checkers: To check · Checked. */
type Filter = 'new' | HomeworkStatus;
/** ARU-23: mentors switch between homework they check (Owner) and homework they sent (Listener). */
type Tab = 'owner' | 'listener';

/** ARU-80: the course filter's "All courses" entry. Not a uuid, so it can never be a course id. */
const ALL_COURSES = 'all';
/** Homework without a course id: one "No course" entry. Also not a uuid. */
const NO_COURSE = 'none';
const courseKey = (h: Homework) => h.courseId ?? NO_COURSE;

/** The empty-list texts by case; built per render in the app's language (ARU-109), never frozen at module load. */
type Translate = ReturnType<typeof useI18n>['t'];
const EMPTY_IDS: Record<string, { title: TextId; hint: TextId }> = {
  new: { title: 'homework.emptyNewTitle', hint: 'homework.emptyNewHint' },
  newNoCourse: { title: 'homework.emptyNewTitle', hint: 'homework.emptyNoCourseHint' },
  student: { title: 'homework.emptyNoHomeworkTitle', hint: 'homework.emptySentHint' },
  mentor: { title: 'homework.emptyToCheckTitle', hint: 'homework.emptyListenersHint' },
  teacher: { title: 'homework.emptyNoHomeworkTitle', hint: 'homework.emptyListenersHint' },
  mine: { title: 'homework.emptyMineTitle', hint: 'homework.emptySentHint' },
  studentNoCourse: { title: 'homework.emptyNoHomeworkTitle', hint: 'homework.emptyNoCourseHint' },
  mineNoCourse: { title: 'homework.emptyMineTitle', hint: 'homework.emptyNoCourseHint' },
};
const emptyText = (key: string, t: Translate) => ({ title: t(EMPTY_IDS[key].title), hint: t(EMPTY_IDS[key].hint) });

export default function HomeworkScreen() {
  const { currentUser, courses, courseMembers, loading, refresh, visibleHomework, assignments, getCourse, photoDeletionStart } =
    useStore();
  const { t } = useI18n();
  const role = currentUser?.role ?? 'student';
  const me = currentUser?.id;
  const now = useNow();
  // Mentors and the teacher check homework (ARU-14: any course, never their own); students see their own.
  const isChecker = role === 'mentor' || role === 'teacher';
  // Courses I am a listener of (loaded), as in the Add homework rules (ARU-19, ARU-23 analysis note 2).
  const myCourseIds = new Set(
    courses.filter((c) => courseMembers.some((m) => m.courseId === c.id && m.userId === me)).map((c) => c.id),
  );
  const inLoadedCourse = myCourseIds.size > 0;

  const mine = visibleHomework.filter((h) => h.studentId === me);
  // For checkers the Owner lists cover homework they can check, i.e. not their own.
  const base = isChecker ? visibleHomework.filter((h) => h.studentId !== me) : visibleHomework;
  // New (ARU-32): assignments of my courses I haven't sent homework for, newest first. The teacher has none.
  const sentFor = new Set(mine.map((h) => h.assignmentId).filter(Boolean));
  const fresh =
    role === 'teacher'
      ? []
      : assignments
          .filter((a) => myCourseIds.has(a.courseId) && !sentFor.has(a.id))
          .sort((x, y) => y.createdAt.localeCompare(x.createdAt));

  // Owner | Listener only for mentors who attend a course or have sent homework (AC 1, AC 7).
  const showSwitcher = role === 'mentor' && (inLoadedCourse || mine.length > 0);
  const [selectedTab, setSelectedTab] = useState<Tab>('owner');
  const [filter, setFilter] = useState<Filter>(isChecker ? 'submitted' : 'new');
  const tab: Tab = showSwitcher ? selectedTab : 'owner';
  // ARU-80 AC 8: the Checked list's course choice, kept per tab while the app is open (students and the teacher use
  // only the 'owner' slot). Switching tabs resets the status list, never this.
  const [courseChoice, setCourseChoice] = useState<Record<Tab, string>>({ owner: ALL_COURSES, listener: ALL_COURSES });

  // The switcher disappeared while on Listener (last course and homework gone): back to Owner / To check
  // (analysis note 3), so a Listener filter never stays applied to the Owner list. Adjusted during render.
  const [hadSwitcher, setHadSwitcher] = useState(showSwitcher);
  if (hadSwitcher !== showSwitcher) {
    setHadSwitcher(showSwitcher);
    if (!showSwitcher && selectedTab === 'listener') {
      setSelectedTab('owner');
      setFilter('submitted');
    }
  }

  function switchTab(next: Tab) {
    setSelectedTab(next);
    // Each tab opens on its default filter: Listener on New (ARU-32), Owner on To check.
    setFilter(next === 'listener' ? 'new' : 'submitted');
  }

  const onListener = isChecker && tab === 'listener';
  const listenerView = !isChecker || onListener;
  const list = onListener ? mine : base;
  const waiting = list.filter((h) => h.status === 'submitted').length;
  // A checker never has "new" (e.g. right after the switcher went away); show their default list.
  const shown: Filter = filter === 'new' && !listenerView ? 'submitted' : filter;
  const byStatus: (Homework | HomeworkAssignment)[] =
    shown === 'new' ? fresh : list.filter((h) => h.status === shown);

  // ARU-80: course filter on Checked only (AC 3, AC 4). Options are the courses of the current Checked list, by
  // course id (same-title courses stay separate), sorted by title case-insensitively (AC 5). Filtering narrows the
  // loaded list only, in its existing order (AC 6). A choice whose course left the list counts as All courses during
  // render, so there is never an empty filtered list (AC 7), and the choice itself is reset to All courses then, so
  // the old course coming back later doesn't silently re-apply the filter.
  const checked = list.filter((h) => h.status === 'checked');
  const courseOptions = [...new Set(checked.map(courseKey))]
    .map((id) => ({ value: id, label: (id === NO_COURSE ? undefined : getCourse(id)?.title) ?? t('homework.noCourse') }))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }) || a.value.localeCompare(b.value));
  const chosen = courseChoice[tab];
  const courseFilter = courseOptions.some((o) => o.value === chosen) ? chosen : ALL_COURSES;
  if (courseFilter !== chosen) setCourseChoice((c) => ({ ...c, [tab]: ALL_COURSES }));
  const filterByCourse = shown === 'checked';
  const data: (Homework | HomeworkAssignment)[] =
    filterByCourse && courseFilter !== ALL_COURSES
      ? checked.filter((h) => courseKey(h) === courseFilter)
      : byStatus;

  const options: { value: Filter; label: string }[] = listenerView
    ? [
        { value: 'new', label: t('homework.filterNew', { n: fresh.length }) },
        { value: 'submitted', label: t('homework.filterWaiting', { n: waiting }) },
        { value: 'checked', label: t('homework.filterChecked') },
      ]
    : [
        { value: 'submitted', label: t('homework.filterToCheck', { n: waiting }) },
        { value: 'checked', label: t('homework.filterChecked') },
      ];

  // ARU-107: the user's own stored photos (any status), the 30-day warning (AC 4) and Download my photos (AC 5). Only
  // in the sender's views: students' lists, and mentors' Listener side. All courses, whatever the course filter.
  // ARU-192: and stored PDFs. One ZIP only when every stored file fits in one part (else Download by course).
  const myPhotos = listenerView ? storedOwnFiles(visibleHomework, me) : [];
  const myPdfs = hasStoredPdf(myPhotos);
  const myFileCount = storedPhotoCount(myPhotos) + myPhotos.filter((h) => !!h.pdf?.url).length;
  const oneZip = fitsOneZip(myPhotos);
  const warning = listenerView ? deletionWarning(visibleHomework, me, photoDeletionStart, new Date(now)) : null;

  const empty = emptyText(
    shown === 'new'
      ? inLoadedCourse
        ? 'new'
        : 'newNoCourse'
      : onListener
        ? inLoadedCourse
          ? 'mine'
          : 'mineNoCourse'
        : role === 'student' && !inLoadedCourse
          ? 'studentNoCourse'
          : role,
    t,
  );

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.content}
      data={data}
      refreshing={loading}
      onRefresh={() => refresh().catch(() => {})}
      keyExtractor={(h) => h.id}
      renderItem={({ item }) =>
        'meetingId' in item ? (
          <AssignmentCard item={item} now={now} />
        ) : (
          // ARU-90 / ARU-91: every list here already names the status, so cards never show the badge; Checked cards
          // show the checker's comment instead.
          <HomeworkCard item={item} showStatus={false} />
        )
      }
      ListHeaderComponent={
        <View style={{ gap: 12 }}>
          {showSwitcher && <TabSwitch value={tab} onChange={switchTab} newCount={fresh.length} />}
          {warning && <PhotoDeletionBanner warning={warning} oneZip={oneZip} files={myPdfs} />}
          <Segmented<Filter> value={shown} onChange={setFilter} options={options} />
          {listenerView && shown === 'checked' && <DownloadMyPhotosButton totalPhotos={myFileCount} oneZip={oneZip} files={myPdfs} />}
          {filterByCourse && (
            <AuthorFilter
              noun="course"
              options={[{ value: ALL_COURSES, label: t('homework.allCourses') }, ...courseOptions]}
              value={courseFilter}
              onChange={(v) => setCourseChoice((c) => ({ ...c, [tab]: v }))}
            />
          )}
        </View>
      }
      ListEmptyComponent={<EmptyState {...empty} />}
    />
  );
}

/**
 * "Owner" / "Listener" switch for mentors (ARU-23), styled like the Courses tab's view switch. ARU-73: Listener shows
 * the New (N) count as a badge right after its label, on both tabs; none at 0. Inline (not absolute), so it never
 * overlaps the label or gets clipped by the segment's corners.
 */
function TabSwitch({ value, onChange, newCount }: { value: Tab; onChange: (v: Tab) => void; newCount: number }) {
  const { t, lang } = useI18n();
  const owner = t('homework.tabOwner');
  const options: { value: Tab; label: string; badge: number; a11y: string }[] = [
    { value: 'owner', label: owner, badge: 0, a11y: owner },
    { value: 'listener', label: t('unread.listener'), badge: newCount, a11y: listenerTabLabel(newCount, lang) },
  ];
  return (
    <View style={styles.segmented} accessibilityRole="tablist">
      {options.map((o) => {
        const selected = value === o.value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityLabel={o.a11y}
            accessibilityState={{ selected }}
            onPress={() => onChange(o.value)}
            style={[
              styles.segment,
              // ARU-144: the shared side padding (no override), so this switch matches the others.
              { flexDirection: 'row', justifyContent: 'center', gap: 6 },
              selected && styles.segmentActive,
            ]}>
            {/* One line, so the badge stays right after the label (ARU-73). The labels are single short words, so with
                ARU-144's content-sized tabs they fit even at iPhone SE width. */}
            <Text style={[styles.segmentText, { flexShrink: 1 }, selected && { color: colors.text }]} numberOfLines={1}>
              {o.label}
            </Text>
            {/* Negative margin: the 20 pt badge doesn't make the segment taller than its neighbour. */}
            <UnreadBadge count={o.badge} style={{ marginVertical: -2 }} />
          </Pressable>
        );
      })}
    </View>
  );
}
