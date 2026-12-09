import { useState } from 'react';

import { Text } from '@/components/AppText';

import { DateTimeField } from '@/components/DateTimeField';
import { KeyboardForm } from '@/components/KeyboardForm';
import { Button, ErrorText, Field } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { colors } from '@/lib/theme';
import { useNow } from '@/lib/useNow';

/** No topic (ARU-129): a meeting is named by its date and time. */
export type MeetingFormValues = { startsAt: Date; location: string };
/** `past` (ARU-264): only with `allowPast`, when the time shown as past (device clock) was submitted. */
export type MeetingFormResult = MeetingFormValues & { timeChanged: boolean; past: boolean };

type Props = {
  initial: MeetingFormValues;
  submitTitle: string;
  busyTitle: string;
  busy: boolean;
  error: string | null;
  onSubmit: (values: MeetingFormResult) => void;
  /** Edit (ARU-15): the future-time rule applies only when the date or time was changed. */
  checkTimeOnlyWhenChanged?: boolean;
  /** Schedule meeting (ARU-264): a past time is allowed; the meeting is then added to Meeting history, with a hint
   *  under the date and `pastTitle` / `pastBusyTitle` on the button. Edit meeting never passes it (AC 9). */
  allowPast?: { pastTitle: string; pastBusyTitle: string };
};

/** The next full hour: the default start of a new meeting (always in the future). */
export function nextFullHour(now = new Date()) {
  const d = new Date(now);
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return d;
}

/** Date and start time and link/place of a meeting: "Schedule meeting" (ARU-10) and "Edit meeting"
 *  (ARU-15). The start must be in the future (device clock here; the database checks again with its own); when
 *  editing, only if it was changed. */
export function MeetingForm({
  initial,
  submitTitle,
  busyTitle,
  busy,
  error,
  onSubmit,
  checkTimeOnlyWhenChanged,
  allowPast,
}: Props) {
  const { t } = useI18n();
  const [startsAt, setStartsAt] = useState(initial.startsAt);
  const [location, setLocation] = useState(initial.location);
  const now = useNow(15_000);
  const timeChanged = startsAt.getTime() !== initial.startsAt.getTime();
  const inFuture = startsAt.getTime() > now;
  // ARU-264 AC 1–2: on Schedule meeting a past time is fine and adds the meeting to the history.
  const past = !!allowPast && !inFuture;
  const timeOk = past || (checkTimeOnlyWhenChanged && !timeChanged) || inFuture;

  return (
    <KeyboardForm>
      <DateTimeField label={t('meetings.dateTimeLabel')} value={startsAt} onChange={setStartsAt} />
      {!timeOk && <Text style={{ color: colors.warning, fontSize: 14 }}>{t('meetings.pickFuture')}</Text>}
      {past && (
        <Text testID="meeting-past-hint" style={{ color: colors.muted, fontSize: 14 }}>
          {t('meetings.pastHint')}
        </Text>
      )}
      <Field
        label={t('meetings.locationLabel')}
        placeholder={t('meetings.locationPlaceholder')}
        value={location}
        onChangeText={setLocation}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={500}
      />
      <ErrorText error={error} />
      <Button
        title={past ? (busy ? allowPast.pastBusyTitle : allowPast.pastTitle) : busy ? busyTitle : submitTitle}
        onPress={() => onSubmit({ startsAt, location, timeChanged, past })}
        disabled={!timeOk || busy}
      />
    </KeyboardForm>
  );
}
