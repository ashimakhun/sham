import Ionicons from '@expo/vector-icons/Ionicons';
import { useRef } from 'react';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/AppText';
import { COUNT_SLOT, likeTexts } from '@/components/LikeHeart';
import { styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { useStore } from '@/lib/store';
import { colors } from '@/lib/theme';
import type { MaterialComment, MaterialCommentLike, User } from '@/lib/types';

/**
 * ARU-227: the likes of one comment, newest first. The post's rule (likesOf, ARU-52): only likers whose profile
 * loads count.
 */
export function commentLikesOf(
  commentId: string,
  likes: MaterialCommentLike[],
  getUser: (id: string) => User | undefined,
  currentUserId: string | undefined,
) {
  const likers = likes
    .filter((l) => l.commentId === commentId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((l) => getUser(l.userId))
    .filter((u): u is User => u !== undefined);
  return { likers, count: likers.length, liked: likers.some((u) => u.id === currentUserId) };
}

/**
 * ARU-227 / ARU-249: a comment's like row, the last row of its card, aligned right: the heart, then the count about
 * 4 pt after it (hidden at 0, but its one-digit slot stays so hearts line up and don't move). The heart likes or
 * unlikes someone else's comment; on my own comment it is only decoration (no button, no action). The count is plain
 * text with no action (no Liked by list, ARU-249 AC 8). The row is 44 pt high and the heart has side hitSlop, so its
 * touch area is at least 44×44 on iOS and Android. A failed like or unlike leaves the heart as it was; the error shows
 * on the comment (its own action state).
 */
export function CommentLikes({
  comment,
  busy,
  run,
}: {
  comment: Pick<MaterialComment, 'id' | 'authorId'>;
  /** The comment card's own action state, so its error line shows a failed like. */
  busy: boolean;
  run: (action: () => Promise<void>) => void;
}) {
  const { currentUser, getUser, materialCommentLikes, likeComment, unlikeComment } = useStore();
  const { lang } = useI18n();
  // A second tap before the first render with `busy` saves nothing twice.
  const saving = useRef(false);
  const { liked, count } = commentLikesOf(comment.id, materialCommentLikes, getUser, currentUser?.id);
  const own = !!currentUser && comment.authorId === currentUser.id;
  const color = liked ? colors.primary : colors.muted;
  const heart = <Ionicons name={liked ? 'heart' : 'heart-outline'} size={22} color={color} />;

  function toggle() {
    if (busy || saving.current) return;
    saving.current = true;
    run(async () => {
      try {
        await (liked ? unlikeComment(comment.id) : likeComment(comment.id));
      } finally {
        saving.current = false;
      }
    });
  }

  return (
    <View
      testID={`comment-like-row-${comment.id}`}
      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, minHeight: 44 }}>
      {own ? (
        <View
          testID={`comment-like-${comment.id}`}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants">
          {heart}
        </View>
      ) : (
        <Pressable
          testID={`comment-like-${comment.id}`}
          accessibilityRole="button"
          accessibilityLabel={likeTexts.label(liked, count, lang)}
          accessibilityState={{ selected: liked, disabled: busy }}
          hitSlop={{ top: 11, bottom: 11, left: 11, right: 11 }}
          onPress={toggle}
          style={({ pressed }) => [(pressed || busy) && { opacity: busy ? 0.4 : 0.7 }]}>
          {heart}
        </Pressable>
      )}
      {/* On someone else's comment the heart's label already says the count, so the number isn't read twice. On my
          own comment it is the only thing read: "N likes". At 0 nothing is read. */}
      <View
        testID={count > 0 ? `comment-likes-${comment.id}` : undefined}
        accessible={own && count > 0}
        accessibilityLabel={own && count > 0 ? likeTexts.count(count, lang) : undefined}
        accessibilityElementsHidden={!own || count === 0}
        importantForAccessibility={own && count > 0 ? 'yes' : 'no-hide-descendants'}
        style={{ minWidth: COUNT_SLOT }}>
        {count > 0 && <Text style={[styles.muted, { color }]}>{count}</Text>}
      </View>
    </View>
  );
}
