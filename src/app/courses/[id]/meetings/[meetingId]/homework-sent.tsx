import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native';

import { Text } from '@/components/AppText';
import { PersonName } from '@/components/PersonName';
import { Button, Card, EmptyState, ErrorText, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { confirmAction } from '@/lib/confirm';
import {
  HomeworkReminderError,
  type HomeworkSentData,
  loadHomeworkSent,
  reminderSentText,
  remindMissingHomework,
  splitListeners,
} from '@/lib/homeworkSent';
import { canSeeHomeworkSent, canSeeMeetings } from '@/lib/roles';
import { useStore } from '@/lib/store';
import { colors, formatDateTime } from '@/lib/theme';

/**
 * ARU-193: who sent a meeting's homework and who didn't, with one push reminder to everyone who didn't (at most once
 * every 24 hours per homework). For the teacher, the course owner and the course's homework checkers (ARU-224); the
 * database checks the same rule (0090). A checker is a listener too: they are listed like everyone else, but a
 * reminder never goes to the person who sends it. Loaded each time the screen opens or gets focus and
 * after a reminder; it doesn't update live while open (AC 3).
 */
export default function HomeworkSentScreen() {
  const { id: courseId, meetingId } = useLocalSearchParams<{ id: string; meetingId: string }>();
  const { currentUser, courseMembers, getCourse, getUser, meetings, assignments, homeworkCheckers } = useStore();
  const { t, lang } = useI18n();

  const course = getCourse(courseId);
  const meeting = meetings.find((m) => m.id === meetingId && m.courseId === courseId);
  const assignment = meeting?.status === 'completed' ? assignments.find((a) => a.meetingId === meeting.id) : undefined;
  const allowed =
    !!course && canSeeMeetings(currentUser, course, courseMembers) && canSeeHomeworkSent(currentUser, course, homeworkCheckers);
  const assignmentId = allowed ? assignment?.id : undefined;

  const [data, setData] = useState<HomeworkSentData | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  // A second tap on the confirmation (or on the button while the first call runs) sends nothing (AC 5).
  const inFlight = useRef(false);
  const request = useRef(0);

  const load = useCallback(async () => {
    if (!assignmentId) return;
    const mine = ++request.current;
    setLoading(true);
    try {
      const fresh = await loadHomeworkSent(assignmentId);
      if (mine !== request.current) return;
      setData(fresh);
      setLoadFailed(false);
    } catch {
      if (mine !== request.current) return;
      setLoadFailed(true);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [assignmentId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const title = <Stack.Screen options={{ title: t('homeworkSent.title') }} />;
  if (!course || !meeting || !canSeeMeetings(currentUser, course, courseMembers) || !assignment) {
    return (
      <>
        {title}
        <EmptyState title={t('meetings.notFound')} />
      </>
    );
  }
  if (!allowed) {
    return (
      <>
        {title}
        <EmptyState title={t('homeworkSent.notAllowed')} />
      </>
    );
  }

  async function remind(count: number) {
    if (inFlight.current || !assignmentId) return;
    inFlight.current = true;
    try {
      const ok = await confirmAction(
        t('homeworkSent.confirmTitle', { count }),
        t('homeworkSent.confirmMessage'),
        t('homeworkSent.confirmSend'),
      );
      if (!ok) return;
      setSending(true);
      setSendError(null);
      try {
        await remindMissingHomework(assignmentId);
      } catch (e) {
        const reason = e instanceof HomeworkReminderError ? e.reason : 'offline';
        // AC 11: offline: nothing was recorded and the button stays. Someone else just sent one (or everyone has
        // sent meanwhile): no error, the reload below shows what is true now.
        if (reason === 'offline') {
          setSendError(t('homeworkSent.sendFailed'));
          return;
        }
        if (reason === 'refused') setSendError((e as Error).message || t('common.genericError'));
      }
      await load();
    } finally {
      setSending(false);
      inFlight.current = false;
    }
  }

  const header = (
    <View style={{ gap: 2 }}>
      <Text accessibilityRole="header" style={styles.title}>
        {assignment.title}
      </Text>
      <Text style={styles.muted}>{formatDateTime(meeting.startsAt)}</Text>
    </View>
  );

  // AC 11: the list couldn't load (and there is nothing older to show).
  if (!data) {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content} contentInsetAdjustmentBehavior="automatic">
        {title}
        {header}
        {loadFailed ? (
          <View style={{ gap: 12 }} testID="homework-sent-load-error">
            <ErrorText error={t('homeworkSent.loadError')} />
            <Button title={t('common.tryAgain')} variant="secondary" disabled={loading} onPress={load} />
          </View>
        ) : (
          <ActivityIndicator color={colors.primary} accessibilityLabel={t('common.pleaseWait')} />
        )}
      </ScrollView>
    );
  }

  const { missing, sent } = splitListeners(data.listeners);
  const sentText = reminderSentText(lang, data.reminder);
  // ARU-224: a checker is a listener too and may be in the list themselves; a reminder never goes to its sender, so
  // the button counts (and is offered for) the others only. The server counts the same way (0090).
  const remindable = missing.filter((l) => l.userId !== currentUser?.id).length;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}>
      {title}
      {header}
      {/* A reload that failed keeps the last list and says so. */}
      {loadFailed ? (
        <View style={{ gap: 12 }} testID="homework-sent-load-error">
          <ErrorText error={t('homeworkSent.loadError')} />
          <Button title={t('common.tryAgain')} variant="secondary" disabled={loading} onPress={load} />
        </View>
      ) : null}
      {data.listeners.length === 0 ? (
        <EmptyState title={t('homeworkSent.noListeners')} />
      ) : (
        <>
          <Card style={{ gap: 10 }} testID="homework-sent-missing">
            <Text accessibilityRole="header" style={[styles.title, { fontSize: 15 }]}>
              {t('homeworkSent.didntSend', { n: missing.length })}
            </Text>
            {missing.length === 0 ? (
              <Text style={styles.body}>{t('homeworkSent.everyoneSent')}</Text>
            ) : (
              <>
                {/* Long names wrap, never cut off. */}
                {missing.map((l) => (
                  <PersonName
                    key={l.userId}
                    style={styles.body}
                    name={l.name || t('common.unknown')}
                    role={getUser(l.userId)?.role}
                    unknown={!l.name}
                  />
                ))}
                <ErrorText error={sendError} />
                {data.reminder.canRemind ? (
                  remindable > 0 ? (
                    <Button
                      testID="homework-sent-remind"
                      title={sending ? t('homeworkSent.sending') : t('homeworkSent.remindAll', { n: remindable })}
                      disabled={sending || loading}
                      onPress={() => remind(remindable)}
                    />
                  ) : null
                ) : sentText ? (
                  // AC 6: instead of the button, for everyone who opens the screen.
                  <Text style={styles.muted} testID="homework-sent-reminder">
                    {sentText}
                  </Text>
                ) : null}
              </>
            )}
          </Card>
          <Card style={{ gap: 10 }} testID="homework-sent-sent">
            <Text accessibilityRole="header" style={[styles.title, { fontSize: 15 }]}>
              {t('homeworkSent.sent', { n: sent.length })}
            </Text>
            {sent.map((l) => (
              <PersonName
                key={l.userId}
                style={styles.body}
                name={l.name || t('common.unknown')}
                role={getUser(l.userId)?.role}
                unknown={!l.name}
              />
            ))}
          </Card>
        </>
      )}
    </ScrollView>
  );
}
