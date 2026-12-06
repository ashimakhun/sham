import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { ErrorText, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { type Language, translate } from '@/i18n';
import { useStore } from '@/lib/store';
import { colors } from '@/lib/theme';
import type { MaterialLike, User } from '@/lib/types';
import { useAction } from '@/lib/useAction';
import { Text } from '@/components/AppText';

// User-visible texts of the like heart (ARU-120), from the EN/RU catalog (ARU-132), with Russian plurals.
export const likeTexts = {
  /** "1 like" / "N likes" ("1 лайк" / "2 лайка" / "5 лайков"). */
  count: (n: number, lang: Language = 'en') => translate(lang, 'materials.likes', { count: n }),
  /** Screen reader label of the heart: "Like" at 0, else "Like, N likes" / "Unlike, N likes". */
  label: (liked: boolean, n: number, lang: Language = 'en') =>
    n === 0
      ? translate(lang, 'materials.likeLabel')
      : translate(lang, liked ? 'materials.heartUnlike' : 'materials.heartLike', { count: n }),
};

/**
 * Likes of one post (ARU-52), newest first. Only likers whose profile loads count: the app only loads approved
 * accounts, so likes of accounts that are waiting or declined are not shown. The Blog card and the post page both
 * use this, so they always agree.
 */
export function likesOf(
  materialId: string,
  materialLikes: MaterialLike[],
  getUser: (id: string) => User | undefined,
  currentUserId: string | undefined,
) {
  const likers = materialLikes
    .filter((l) => l.materialId === materialId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((l) => getUser(l.userId))
    .filter((u): u is User => u !== undefined);
  return { likers, count: likers.length, liked: likers.some((u) => u.id === currentUserId) };
}

/** ARU-249: the room kept for a one-digit count after a heart, so the heart doesn't move at 0 ↔ 1 likes. */
export const COUNT_SLOT = 9;

/**
 * ARU-120 / ARU-249: the post's like row, the last row of the Blog card and the post page, aligned right: `extra` (the
 * Blog card's comment icon, ARU-226) about 16 pt left of the heart, then the heart with its count about 4 pt after
 * it, then the like error under the row. The count keeps a one-digit slot even at 0 likes, so hearts line up and
 * don't move when liking. The heart and count are one button (a plain icon, no background or border); the row is
 * 44 pt high and the button has side hitSlop (9 on the left, because Android ignores the right one outside the row), so its touch area is at least 44×44 on iOS and Android. It always
 * takes the touch, even while saving, so a tap on it never falls through to the Blog card and opens the post.
 */
export function LikeRow({
  materialId,
  liked,
  count,
  extra,
}: {
  materialId: string;
  liked: boolean;
  count: number;
  extra?: ReactNode;
}) {
  const { likeMaterial, unlikeMaterial } = useStore();
  const { busy, error, run } = useAction();
  const { lang } = useI18n();
  const color = liked ? colors.primary : colors.muted;

  return (
    <View style={{ gap: 4 }}>
      <View
        testID={`like-row-${materialId}`}
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8, minHeight: 44 }}>
        {extra}
        <Pressable
          testID={`like-${materialId}`}
          accessibilityRole="button"
          accessibilityLabel={likeTexts.label(liked, count, lang)}
          accessibilityState={{ selected: liked, disabled: busy }}
          hitSlop={{ left: 9, right: 8 }}
          onPress={() => {
            if (busy) return;
            run(() => (liked ? unlikeMaterial(materialId) : likeMaterial(materialId)));
          }}
          style={({ pressed }) => [
            { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44 },
            (pressed || busy) && { opacity: busy ? 0.4 : 0.7 },
          ]}>
          <Ionicons name={liked ? 'heart' : 'heart-outline'} size={22} color={color} />
          <Text testID={`like-count-${materialId}`} style={[styles.muted, { color, minWidth: COUNT_SLOT }]}>
            {count > 0 ? count : ''}
          </Text>
        </Pressable>
      </View>
      <ErrorText error={error} />
    </View>
  );
}
