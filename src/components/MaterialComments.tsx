import Ionicons from '@expo/vector-icons/Ionicons';
import { useRef, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/AppText';
import { PersonName } from '@/components/PersonName';
import { CommentLikes } from '@/components/CommentLikes';
import { ActionMenu, type MenuAction, MoreButton, openReport, useBlockAction } from '@/components/ContentMenu';
import { MarkdownEditor } from '@/components/MarkdownEditor';
import { MarkdownText } from '@/components/MarkdownText';
import { Button, Card, ErrorText, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { type Language, translate } from '@/i18n';
import { confirmDestructive } from '@/lib/confirm';
import { font } from '@/lib/fonts';
import { NOTES_MAX } from '@/lib/markdown';
import { canDeleteComment, canEditComment, canReport } from '@/lib/roles';
import { useStore } from '@/lib/store';
import { colors } from '@/lib/theme';
import type { Material, MaterialComment } from '@/lib/types';
import { useAction } from '@/lib/useAction';

/** ARU-226: one post's comments, oldest first. The store already leaves out blocked authors (AC 11), so the Blog
 *  card's count and the post page always agree. */
export function commentsOf(materialId: string, comments: MaterialComment[]) {
  return comments
    .filter((c) => c.materialId === materialId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** Screen reader label of the Blog card's comment icon: "Comments" at 0, else "N comments". */
export const commentsLabel = (n: number, lang: Language = 'en') =>
  n === 0 ? translate(lang, 'comments.openLabel') : translate(lang, 'comments.count', { count: n });

/**
 * ARU-226 AC 8: the comment icon and count on a Blog card, left of the like heart. The number is hidden at 0, like
 * the heart's. A tap opens the post.
 */
export function CommentCount({ materialId, count, onPress }: { materialId: string; count: number; onPress: () => void }) {
  const { lang } = useI18n();
  return (
    <Pressable
      testID={`comments-${materialId}`}
      accessibilityRole="button"
      accessibilityLabel={commentsLabel(count, lang)}
      hitSlop={12}
      onPress={onPress}
      style={({ pressed }) => [
        { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 24, minWidth: 24, marginRight: 8 },
        pressed && { opacity: 0.7 },
      ]}>
      <Ionicons name="chatbubble-outline" size={20} color={colors.muted} />
      {count > 0 && <Text style={styles.muted}>{count}</Text>}
    </Pressable>
  );
}

/**
 * ARU-226: the Comments section of a Blog post page: the list (AC 1), then the editor with Send (AC 2, 3). Edit in a
 * comment's ⋯ menu loads it into the same editor, with Save and Cancel in place of Send (AC 4); one comment is edited
 * at a time. Other people's new comments show when the page opens again or is pulled to refresh (no live updates).
 */
export function MaterialComments({ post }: { post: Material }) {
  const { materialComments, addMaterialComment, updateMaterialComment } = useStore();
  const { t, formatNumber } = useI18n();
  const { busy, error, run, clearError } = useAction();
  const [text, setText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  // A new editor whenever its text is replaced from outside (Edit, Cancel, sent), so its cursor starts at the end.
  const [editorKey, setEditorKey] = useState(0);
  // A second tap on Send before the first render with `busy` adds nothing.
  const sending = useRef(false);

  const comments = commentsOf(post.id, materialComments);
  // A comment that is gone (deleted meanwhile, or its author blocked) is no longer being edited; the text stays.
  const editing = editingId ? comments.find((c) => c.id === editingId) : undefined;
  const blank = text.trim().length === 0;

  function submit() {
    if (blank || busy || sending.current) return;
    sending.current = true;
    run(async () => {
      try {
        if (editing) await updateMaterialComment(editing.id, text);
        else await addMaterialComment(post.id, text);
        // Saved: the editor clears. A refusal (offline, a listed word, deleted meanwhile) keeps the text.
        setText('');
        setEditingId(null);
        setEditorKey((k) => k + 1);
      } finally {
        sending.current = false;
      }
    });
  }

  function startEdit(comment: MaterialComment) {
    clearError();
    setEditingId(comment.id);
    setText(comment.body);
    setEditorKey((k) => k + 1);
  }

  function cancelEdit() {
    clearError();
    setEditingId(null);
    setText('');
    setEditorKey((k) => k + 1);
  }

  return (
    <View style={{ gap: 12 }} testID="comments">
      <Text style={styles.title} accessibilityRole="header">
        {t('comments.title')}
      </Text>
      {comments.length === 0 ? (
        <Text style={styles.muted}>{t('comments.none')}</Text>
      ) : (
        comments.map((c) => (
          <CommentCard
            key={c.id}
            post={post}
            comment={c}
            onEdit={() => startEdit(c)}
            onDeleted={() => {
              if (editingId === c.id) cancelEdit();
            }}
          />
        ))
      )}
      <MarkdownEditor
        key={editorKey}
        testID="comment-editor"
        value={text}
        onChange={setText}
        maxLength={NOTES_MAX}
        editable={!busy}
        accessibilityLabel={t('comments.fieldLabel')}
        placeholder={t('comments.placeholder')}
        limitMessage={t('comments.tooLong', { max: formatNumber(NOTES_MAX) })}
      />
      <ErrorText error={error} />
      {editing ? (
        <View style={{ gap: 8 }}>
          <Button title={busy ? t('common.saving') : t('common.save')} disabled={busy || blank} onPress={submit} />
          <Button title={t('common.cancel')} variant="secondary" disabled={busy} onPress={cancelEdit} />
        </View>
      ) : (
        <Button title={busy ? t('comments.sending') : t('comments.send')} disabled={busy || blank} onPress={submit} />
      )}
    </View>
  );
}

/**
 * One comment (AC 1): the author, the date and time, "Edited <date and time>" once changed, and the formatted text.
 * Its ⋯ menu: Edit and Delete on my own comment; Delete, Report and Block for the post's author and the teacher on
 * someone else's; Report and Block for anyone else; only Delete (post's author, teacher) on a deleted account's.
 * ARU-249: the ⋯ menu stays at the top right; the like heart and count sit in the last row, aligned right; a failed
 * like shows in the card's error line under it.
 */
function CommentCard({
  post,
  comment,
  onEdit,
  onDeleted,
}: {
  post: Material;
  comment: MaterialComment;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const { currentUser, getUser, deleteMaterialComment } = useStore();
  const { t, formatDateTime } = useI18n();
  const { busy, error, run } = useAction();
  // ARU-227: liking has its own state, so the ⋯ menu stays while a like is saved.
  const like = useAction();
  const blockAction = useBlockAction();
  const [open, setOpen] = useState(false);
  const own = canEditComment(currentUser, comment);
  // AC 12: no author any more means they deleted their account.
  const authorUser = comment.authorId ? getUser(comment.authorId) : undefined;
  const author = comment.authorId ? (authorUser?.name ?? t('common.unknown')) : t('common.deletedAccount');
  const edited = new Date(comment.updatedAt).getTime() > new Date(comment.createdAt).getTime();

  function remove() {
    confirmDestructive(
      t('comments.deleteTitle'),
      own ? t('comments.deleteMine') : t('comments.deleteOther', { name: author }),
      t('comments.delete'),
    ).then((ok) => {
      if (!ok) return;
      run(async () => {
        await deleteMaterialComment(comment.id);
        onDeleted();
      });
    });
  }

  const actions: MenuAction[] = [];
  if (own) actions.push({ key: 'edit', label: t('comments.edit'), onPress: onEdit });
  if (canDeleteComment(currentUser, post, comment)) {
    actions.push({ key: 'delete', label: t('comments.delete'), destructive: true, onPress: remove });
  }
  if (canReport(currentUser, comment.authorId)) {
    actions.push({ key: 'report', label: t('report.menuReport'), onPress: () => openReport('blog_comment', comment.id) });
  }
  const block = blockAction(comment.authorId);
  if (block) actions.push(block);

  return (
    <Card testID={`comment-${comment.id}`}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <View style={{ gap: 2, flex: 1 }}>
          <PersonName style={{ ...font(600) }} name={author} role={authorUser?.role} unknown={!authorUser} />
          <Text style={styles.muted}>{formatDateTime(comment.createdAt)}</Text>
          {edited ? (
            <Text style={styles.muted}>{t('notes.edited', { when: formatDateTime(comment.updatedAt) })}</Text>
          ) : null}
        </View>
        {actions.length > 0 && !busy && (
          <>
            <MoreButton onPress={() => setOpen(true)} testID={`comment-menu-${comment.id}`} />
            <ActionMenu visible={open} actions={actions} onClose={() => setOpen(false)} />
          </>
        )}
      </View>
      <MarkdownText source={comment.body} />
      {/* ARU-249: the heart and like count, in their own last row at the bottom right (nothing on the name line). */}
      <CommentLikes comment={comment} busy={like.busy} run={like.run} />
      <ErrorText error={error} />
      <ErrorText error={like.error} />
    </Card>
  );
}
