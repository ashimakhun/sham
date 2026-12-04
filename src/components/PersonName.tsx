import type { StyleProp, TextStyle } from 'react-native';

import { Text } from '@/components/AppText';
import { type Language, translate } from '@/i18n';
import { useI18n } from '@/i18n/context';
import { colors, roleColor } from '@/lib/theme';
import type { Role } from '@/lib/types';

/**
 * ARU-236 AC 1: the colour of a person's name: mentor dark blue, student dark yellow-brown, the teacher the normal text
 * colour (`roleColor`), a deleted or unknown account muted grey. A known person whose role isn't loaded: normal text.
 */
export function nameColor(role: Role | null | undefined, unknown = false) {
  if (unknown) return colors.muted;
  return role ? roleColor[role] : colors.text;
}

/** ARU-236 AC 2: "<name>, mentor" for screen readers (the role in lower case); just the name when the role is unknown. */
export function nameLabel(name: string, role: Role | null | undefined, lang: Language) {
  return role ? `${name}, ${translate(lang, `role.${role}`).toLocaleLowerCase(lang)}` : name;
}

/**
 * ARU-236: a person's name as its own piece of text, coloured by role and read with the role. Weight, size and
 * wrapping come from `style` / `numberOfLines`, as before. `unknown`: a deleted or unknown account (grey, no role).
 */
export function PersonName({
  name,
  role,
  unknown,
  style,
  numberOfLines,
  testID,
}: {
  name: string;
  role?: Role | null;
  unknown?: boolean;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  testID?: string;
}) {
  const { lang } = useI18n();
  return (
    <Text
      testID={testID}
      style={[style, { color: nameColor(role, unknown) }]}
      numberOfLines={numberOfLines}
      accessibilityLabel={unknown ? name : nameLabel(name, role, lang)}>
      {name}
    </Text>
  );
}

/** ARU-236 AC 2: a row label that starts with the name gets the role right after the name (read once, by the row). */
export function withRole(label: string, name: string, role: Role | null | undefined, lang: Language) {
  return role && label.startsWith(name) ? nameLabel(name, role, lang) + label.slice(name.length) : label;
}

/**
 * ARU-236: a line that starts with a person's name, e.g. "<name> · 5 Nov 2026 · 2 MB": only the name part is coloured
 * (the rest keeps the line's style), and the role is read right after the name.
 */
export function PersonLine({
  name,
  role,
  unknown,
  rest,
  style,
  numberOfLines,
  testID,
}: {
  name: string;
  role?: Role | null;
  unknown?: boolean;
  /** Everything after the name, e.g. " · 5 Nov 2026". */
  rest: string;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  testID?: string;
}) {
  const { lang } = useI18n();
  return (
    <Text
      style={style}
      numberOfLines={numberOfLines}
      testID={testID}
      accessibilityLabel={(unknown ? name : nameLabel(name, role, lang)) + rest}>
      <Text style={{ color: nameColor(role, unknown) }}>{name}</Text>
      {rest}
    </Text>
  );
}

/**
 * ARU-236: a catalog text with a {name} in it (e.g. "Author: {name}"): the text keeps the line's style and only the
 * name is coloured by role. `text(marker)` builds the text with the name replaced by `marker`.
 */
export function TextWithName({
  text,
  name,
  role,
  unknown,
  style,
}: {
  text: (marker: string) => string;
  name: string;
  role?: Role | null;
  unknown?: boolean;
  style?: StyleProp<TextStyle>;
}) {
  const { lang } = useI18n();
  const MARK = '\u0001';
  const [before, after = ''] = text(MARK).split(MARK);
  return (
    <Text style={style} accessibilityLabel={before + (unknown ? name : nameLabel(name, role, lang)) + after}>
      {before}
      <Text style={{ color: nameColor(role, unknown) }}>{name}</Text>
      {after}
    </Text>
  );
}
