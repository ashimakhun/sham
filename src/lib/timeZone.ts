// ARU-199 AC 7: the phone's (or, on web, the browser's) time zone as an IANA name such as "Asia/Almaty", saved on the
// account so the daily homework reminder comes at the user's local 18:00. From the device's own settings only: no
// location and no network address is read.
import { getCalendars } from 'expo-localization';

/** A name worth sending: non-empty, at most 64 characters (the column's limit), no spaces. The server knows the rest. */
function usable(zone: unknown): string | null {
  if (typeof zone !== 'string') return null;
  const name = zone.trim();
  return name.length > 0 && name.length <= 64 && !/\s/.test(name) ? name : null;
}

/**
 * The device's time zone: expo-localization's calendar first (it follows the phone's setting while the app runs; it
 * can be null on web), then Intl. Null when neither gives one: nothing is saved then.
 */
export function phoneTimeZone(): string | null {
  try {
    const fromCalendar = usable(getCalendars?.()[0]?.timeZone);
    if (fromCalendar) return fromCalendar;
  } catch {
    // Fall through to Intl.
  }
  try {
    return usable(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return null;
  }
}
