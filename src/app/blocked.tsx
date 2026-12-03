import { Pressable, ScrollView, View } from 'react-native';

import { Text } from '@/components/AppText';
import { PersonRow } from '@/components/ListGroup';
import { EmptyState, ErrorText, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { font } from '@/lib/fonts';
import { useStore } from '@/lib/store';
import { colors } from '@/lib/theme';
import { useAction } from '@/lib/useAction';

/**
 * ARU-162 AC 5: Profile → Blocked people. The people I've blocked, each with Unblock; unblocking shows their content
 * again. A person whose account is gone isn't listed (the database removes the block with the account).
 * ARU-233 AC 11 / 12: the light list (one block), with Unblock as a short theme-colour text action on the right
 * (44 pt touch area, "Unblock <name>"); every Unblock is disabled while one runs.
 */
export default function BlockedPeopleScreen() {
  const { blockedUserIds, getUser, unblockUser } = useStore();
  const { t } = useI18n();
  const { busy, error, run } = useAction();

  const people = blockedUserIds
    .map((id) => getUser(id))
    .filter((u) => !!u)
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} contentInsetAdjustmentBehavior="automatic">
      {people.length === 0 ? (
        <EmptyState title={t('block.none')} />
      ) : (
        <View>
          {people.map((u, i) => (
            <PersonRow
              key={u.id}
              index={i}
              count={people.length}
              testID={`blocked-${u.id}`}
              name={u.name}
              role={u.role}
              trailing={
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('block.unblockLabel', { name: u.name })}
                  accessibilityState={{ disabled: busy }}
                  disabled={busy}
                  testID={`unblock-${u.id}`}
                  onPress={() => {
                    run(() => unblockUser(u.id));
                  }}
                  style={({ pressed }) => ({
                    minHeight: 44,
                    minWidth: 44,
                    paddingHorizontal: 8,
                    justifyContent: 'center',
                    opacity: busy ? 0.4 : pressed ? 0.6 : 1,
                  })}>
                  <Text style={{ fontSize: 15, ...font(500), color: colors.primary }}>{t('block.unblock')}</Text>
                </Pressable>
              }
            />
          ))}
        </View>
      )}
      <ErrorText error={error} />
    </ScrollView>
  );
}
