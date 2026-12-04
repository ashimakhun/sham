import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/AppText';
import { styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { confirmAction, notify } from '@/lib/confirm';
import { canBlock, canReport } from '@/lib/roles';
import { useStore } from '@/lib/store';
import { colors } from '@/lib/theme';
import type { ContentKind } from '@/lib/types';

export type MenuAction = {
  key: string;
  label: string;
  destructive?: boolean;
  /** ARU-235: the current choice, shown with a ✓ and read as selected. */
  checked?: boolean;
  onPress: () => void;
};

/** ARU-158: opens the Report screen for one piece of content. */
export function openReport(kind: ContentKind, id: string) {
  router.push({ pathname: '/report', params: { kind, id } });
}

/**
 * ARU-162 AC 1 / 2: the "Block <name>" action for content by `authorId` (null when Block doesn't apply: my own
 * content, a deleted account, or a waiting account). It asks first; a failed block (e.g. offline) shows an alert and
 * changes nothing. `onBlocked` runs after a successful block.
 */
export function useBlockAction() {
  const { currentUser, getUser, blockUser } = useStore();
  const { t, te } = useI18n();
  return (authorId: string | null | undefined, onBlocked?: () => void): MenuAction | null => {
    if (!authorId || !canBlock(currentUser, authorId)) return null;
    const name = getUser(authorId)?.name ?? t('common.unknown');
    return {
      key: 'block',
      label: t('block.menuBlock', { name }),
      destructive: true,
      onPress: () => {
        confirmAction(t('block.confirmTitle', { name }), t('block.confirmMessage', { name }), t('block.confirmButton'), {
          destructive: true,
        }).then(async (ok) => {
          if (!ok) return;
          try {
            await blockUser(authorId);
            onBlocked?.();
          } catch (e) {
            notify(t('block.errorTitle'), (e instanceof Error && te(e.message)) || undefined);
          }
        });
      },
    };
  };
}

/**
 * ARU-158: a small action sheet (Report, Delete; ARU-162 adds Block). The same on iOS, Android and web: a sheet at the
 * bottom over a dimmed backdrop; a tap outside or Cancel closes it. An action closes the sheet, then runs.
 * ARU-230: an optional header (`title`, e.g. a person's name, and `subtitle`, e.g. their @username) above the items;
 * it is not a button, so a tap on it does nothing.
 */
export function ActionMenu({
  visible,
  actions,
  onClose,
  title,
  subtitle,
}: {
  visible: boolean;
  actions: MenuAction[];
  onClose: () => void;
  title?: string;
  subtitle?: string;
}) {
  const { t } = useI18n();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable
        testID="action-menu-backdrop"
        accessibilityRole="button"
        accessibilityLabel={t('report.menuCancel')}
        style={menuStyles.backdrop}
        onPress={onClose}
      />
      <View style={menuStyles.sheet} testID="action-menu">
        {title ? (
          <View style={menuStyles.header} testID="action-menu-header">
            <Text style={[styles.title, { textAlign: 'center' }]} accessibilityRole="header">
              {title}
            </Text>
            {subtitle ? <Text style={[styles.muted, { textAlign: 'center' }]}>{subtitle}</Text> : null}
          </View>
        ) : null}
        {actions.map((a) => (
          <Pressable
            key={a.key}
            testID={`action-${a.key}`}
            accessibilityRole="button"
            accessibilityLabel={a.label}
            accessibilityState={a.checked === undefined ? undefined : { selected: a.checked }}
            onPress={() => {
              onClose();
              a.onPress();
            }}
            style={({ pressed }) => [
              menuStyles.item,
              a.checked !== undefined && { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 },
              pressed && { opacity: 0.6 },
            ]}>
            {a.checked ? (
              <Ionicons
                name="checkmark"
                size={18}
                color={a.destructive ? colors.danger : colors.text}
                accessibilityElementsHidden
                importantForAccessibility="no"
              />
            ) : null}
            <Text style={[menuStyles.itemText, a.destructive && { color: colors.danger }]}>{a.label}</Text>
          </Pressable>
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('report.menuCancel')}
          onPress={onClose}
          style={({ pressed }) => [menuStyles.item, menuStyles.cancel, pressed && { opacity: 0.6 }]}>
          <Text style={[menuStyles.itemText, { color: colors.muted }]}>{t('report.menuCancel')}</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

/** ARU-158 AC 1: the ⋯ button that opens the menu; nothing when there is no action (e.g. my own content).
 *  ARU-230: an optional label (e.g. "More actions for <name>") and `disabled` (dimmed, as the request icons). */
export function MoreButton({
  onPress,
  testID = 'content-menu',
  accessibilityLabel,
  disabled,
}: {
  onPress: () => void;
  testID?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? t('report.moreActions')}
      accessibilityState={disabled === undefined ? undefined : { disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={disabled ? [menuStyles.more, { opacity: 0.4 }] : menuStyles.more}>
      <Ionicons name="ellipsis-horizontal" size={22} color={colors.muted} accessibilityElementsHidden importantForAccessibility="no" />
    </Pressable>
  );
}

/**
 * ARU-158 AC 1: the ⋯ menu on a meeting note, a Blog post, a PDF or a review, with Report on someone else's content
 * (not on my own or a deleted account's). Renders nothing when the menu would be empty. ARU-162: also Block <name>
 * (`onBlocked` runs after blocking, e.g. to leave a Blog post's screen).
 */
export function ReportMenu({
  kind,
  id,
  authorId,
  onBlocked,
}: {
  kind: ContentKind;
  id: string;
  authorId: string | null | undefined;
  onBlocked?: () => void;
}) {
  const { currentUser } = useStore();
  const { t } = useI18n();
  const blockAction = useBlockAction();
  const [open, setOpen] = useState(false);
  const actions: MenuAction[] = [];
  if (canReport(currentUser, authorId)) {
    actions.push({ key: 'report', label: t('report.menuReport'), onPress: () => openReport(kind, id) });
  }
  const block = blockAction(authorId, onBlocked);
  if (block) actions.push(block);
  if (!actions.length) return null;
  return (
    <>
      <MoreButton onPress={() => setOpen(true)} testID={`content-menu-${id}`} />
      <ActionMenu visible={open} actions={actions} onClose={() => setOpen(false)} />
    </>
  );
}

export const menuStyles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 24,
    maxWidth: 520,
    alignSelf: 'center',
    backgroundColor: colors.card,
    borderRadius: 14,
    overflow: 'hidden',
  },
  item: {
    minHeight: 52,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  cancel: { borderBottomWidth: 0 },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  itemText: { ...styles.title, color: colors.primary },
  more: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
