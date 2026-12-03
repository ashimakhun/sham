import Ionicons from '@expo/vector-icons/Ionicons';
import { useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';

import { Text } from '@/components/AppText';
import { menuStyles } from '@/components/ContentMenu';
import { LikerRow, likeTexts } from '@/components/LikeHeart';
import { styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { useStore } from '@/lib/store';
import { colors } from '@/lib/theme';
import type { MaterialComment, MaterialCommentLike, User } from '@/lib/types';

/**
 * ARU-227: the likes of one comment, newest first. The post's rule (likesOf, ARU-52): only likers whose profile
 * loads count, so the number and the Liked by list always agree.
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
 * ARU-227 AC 1-4: a comment's heart and like count, at the right of its author · date line, looking like the post's
 * heart (ARU-120). Two tap targets: the heart likes or unlikes someone else's comment; the count (hidden at 0) opens
 * Liked by. On my own comment the heart is only decoration: no button, no action; the count still opens the list.
 * A failed like or unlike leaves the heart as it was; the error shows on the comment (its own action state).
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
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  // A second tap before the first render with `busy` saves nothing twice.
  const saving = useRef(false);
  const { likers, liked, count } = commentLikesOf(comment.id, materialCommentLikes, getUser, currentUser?.id);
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
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {own ? (
        <View
          testID={`comment-like-${comment.id}`}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={target}>
          {heart}
        </View>
      ) : (
        <Pressable
          testID={`comment-like-${comment.id}`}
          accessibilityRole="button"
          accessibilityLabel={likeTexts.label(liked, count, lang)}
          accessibilityState={{ selected: liked, disabled: busy }}
          hitSlop={{ top: 8, bottom: 8, left: 8 }}
          onPress={toggle}
          style={({ pressed }) => [target, (pressed || busy) && { opacity: busy ? 0.4 : 0.7 }]}>
          {heart}
        </Pressable>
      )}
      {count > 0 && (
        <Pressable
          testID={`comment-likes-${comment.id}`}
          accessibilityRole="button"
          accessibilityLabel={t('comments.likedByOpen', { count })}
          hitSlop={{ top: 8, bottom: 8, right: 8 }}
          onPress={() => setOpen(true)}
          style={({ pressed }) => [target, pressed && { opacity: 0.7 }]}>
          <Text style={[styles.muted, { color }]}>{count}</Text>
        </Pressable>
      )}
      <LikedBySheet visible={open && count > 0} likers={likers} onClose={() => setOpen(false)} />
    </View>
  );
}

/** A 44-point touch area around the icon or the number. */
const target = { minWidth: 36, minHeight: 44, alignItems: 'center', justifyContent: 'center' } as const;

/**
 * ARU-227 AC 4: who liked a comment, newest first, each with a filled heart (LikerRow, as on the post page). A bottom
 * sheet in the style of the ⋯ menu (ActionMenu): a tap outside or Close closes it.
 */
function LikedBySheet({ visible, likers, onClose }: { visible: boolean; likers: User[]; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable
        testID="liked-by-backdrop"
        accessibilityRole="button"
        accessibilityLabel={t('comments.likedByClose')}
        style={menuStyles.backdrop}
        onPress={onClose}
      />
      <View style={[menuStyles.sheet, { maxHeight: '70%' }]} testID="comment-liked-by">
        <View style={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 }}>
          <Text style={styles.label} accessibilityRole="header">
            {t('comments.likedBy')}
          </Text>
        </View>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 12, gap: 12 }}>
          {likers.map((u) => (
            <LikerRow key={u.id} name={u.name} role={u.role} />
          ))}
        </ScrollView>
        <Pressable
          testID="liked-by-close"
          accessibilityRole="button"
          accessibilityLabel={t('comments.likedByClose')}
          onPress={onClose}
          style={({ pressed }) => [
            menuStyles.item,
            menuStyles.cancel,
            { borderTopWidth: menuStyles.item.borderBottomWidth },
            pressed && { opacity: 0.6 },
          ]}>
          <Text style={[menuStyles.itemText, { color: colors.muted }]}>{t('comments.likedByClose')}</Text>
        </Pressable>
      </View>
    </Modal>
  );
}
