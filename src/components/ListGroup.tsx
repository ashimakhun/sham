import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';

import { Text } from '@/components/AppText';
import { nameColor, withRole } from '@/components/PersonName';
import { styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { colors } from '@/lib/theme';
import type { Role } from '@/lib/types';

const RADIUS = 12;

/**
 * ARU-230: the light list (iOS Settings style). The rows of one section form one white block: rounded corners on the
 * first and last row, a hairline divider between rows, no gap. `index` is the row's position in its section and
 * `count` the section's number of rows. Shared with the other people lists (ARU-231, ARU-233).
 */
export function listGroupItemStyle(index: number, count: number): ViewStyle {
  const first = index === 0;
  const last = index === count - 1;
  return {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderTopWidth: first ? StyleSheet.hairlineWidth : 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderTopLeftRadius: first ? RADIUS : 0,
    borderTopRightRadius: first ? RADIUS : 0,
    borderBottomLeftRadius: last ? RADIUS : 0,
    borderBottomRightRadius: last ? RADIUS : 0,
  };
}

/** The padding and layout of a row in a light list: content on the left, an optional trailing control on the right. */
export const listRowStyle: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: 10,
  minHeight: 52,
  paddingVertical: 9,
  paddingLeft: 12,
  paddingRight: 4,
};

/**
 * ARU-230: one person in a light list. The name (wraps to two lines), an optional second line (e.g. "@username ·
 * Accountant") and an optional trailing control (e.g. the ⋯ button). The name and second line are read together as
 * one element; the trailing control stays its own button.
 * ARU-236: the name is coloured by `role` (muted when `unknown`) and the role is read right after the name.
 */
export function PersonRow({
  index,
  count,
  name,
  secondLine,
  accessibilityLabel,
  trailing,
  testID,
  role,
  unknown,
}: {
  index: number;
  count: number;
  name: string;
  role?: Role | null;
  unknown?: boolean;
  secondLine?: ReactNode;
  accessibilityLabel?: string;
  trailing?: ReactNode;
  testID?: string;
}) {
  const { lang } = useI18n();
  const label = unknown ? (accessibilityLabel ?? name) : withRole(accessibilityLabel ?? name, name, role, lang);
  return (
    <View testID={testID} style={[listGroupItemStyle(index, count), listRowStyle]}>
      <View style={{ flex: 1, gap: 2 }} accessible accessibilityLabel={label}>
        <Text style={[styles.body, { color: nameColor(role, unknown) }]} numberOfLines={2}>
          {name}
        </Text>
        {secondLine}
      </View>
      {trailing}
    </View>
  );
}
