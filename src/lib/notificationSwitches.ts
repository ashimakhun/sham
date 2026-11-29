// ARU-170: the Notifications page's switches: ARU-166's per-role list (today's order and labels, src/lib/notifications.ts),
// plus Homework due soon right after New homework for students and mentors (AC 9). The teacher never sees it.
// ARU-199: plus Daily homework reminder for every role: right after Homework due soon for students and mentors, first
// for the teacher (AC 6).
import { currentLanguage, type Language, translate } from '@/i18n';

import { notificationSwitchesFor as baseSwitchesFor } from './notifications';
import type { NotificationKind, Role } from './types';

export function notificationSwitchesFor(
  role: Role,
  lang: Language = currentLanguage(),
): { kind: NotificationKind; label: string }[] {
  const list: { kind: NotificationKind; label: string }[] = baseSwitchesFor(role, lang);
  const daily = { kind: 'daily_homework' as const, label: translate(lang, 'notifications.switch.daily_homework') };
  if (role === 'teacher') return [daily, ...list];
  const after = list.findIndex((s) => s.kind === 'new_homework');
  list.splice(
    after + 1,
    0,
    { kind: 'homework_due', label: translate(lang, 'notifications.switch.homework_due') },
    daily,
  );
  return list;
}
