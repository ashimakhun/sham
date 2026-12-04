import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, RefreshControl } from 'react-native';

import { ReportMenu } from '@/components/ContentMenu';
import { KeyboardForm } from '@/components/KeyboardForm';
import { LikerRow, LikeRow, likesOf } from '@/components/LikeHeart';
import { MaterialComments } from '@/components/MaterialComments';
import { MarkdownText } from '@/components/MarkdownText';
import { Button, Card, EmptyState, ErrorText, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { useStore } from '@/lib/store';
import { useAction } from '@/lib/useAction';
import { formatDate } from '@/lib/theme';
import { Text } from '@/components/AppText';
import { PersonLine } from '@/components/PersonName';

export default function MaterialDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { materials, materialLikes, currentUser, getUser, deleteMaterial, refresh, refreshMaterialComments } = useStore();
  const { busy, error, run } = useAction();
  const { t } = useI18n();
  const [refreshing, setRefreshing] = useState(false);

  // ARU-226: comments aren't live, so other people's new ones are fetched whenever the page opens.
  useFocusEffect(
    useCallback(() => {
      refreshMaterialComments().catch(() => {});
    }, [refreshMaterialComments]),
  );

  // ...and on pull to refresh, with the post itself (a post deleted meanwhile shows "not found").
  async function onRefresh() {
    setRefreshing(true);
    try {
      await refresh();
    } catch {
      // Offline: what is loaded stays.
    } finally {
      setRefreshing(false);
    }
  }

  const item = materials.find((m) => m.id === id);
  if (!item) return <EmptyState title={t('materials.notFound')} />;
  // Only the author, and only while they are still a teacher or mentor (a mentor made student can't delete).
  const canDelete =
    currentUser?.id === item.teacherId && (currentUser.role === 'teacher' || currentUser.role === 'mentor');
  // Likes (ARU-52), newest first, counting only likers whose profile loads (AC 8); same helper as the Blog card.
  const { likers, liked, count } = likesOf(item.id, materialLikes, getUser, currentUser?.id);

  return (
    // ARU-226: a KeyboardForm, so the comment editor and Send stay above the keyboard and it can be closed.
    <KeyboardForm
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
      {/* ARU-158 AC 1: the ⋯ menu (Report) at the header's right, on someone else's post. */}
      <Stack.Screen
        options={{
          // ARU-162: after blocking the author the post is hidden, so go back to the list.
          headerRight: () => (
            <ReportMenu kind="blog_post" id={item.id} authorId={item.teacherId} onBlocked={() => router.back()} />
          ),
        }}
      />
      <Card>
        <Text style={styles.h1}>{item.title}</Text>
        {/* ARU-120: the like heart and count sit at the right of the author · date line; its error shows here. */}
        <LikeRow materialId={item.id} liked={liked} count={count}>
          <PersonLine
            style={styles.muted}
            name={getUser(item.teacherId)?.name ?? ''}
            role={getUser(item.teacherId)?.role}
            rest={` · ${formatDate(item.createdAt)}`}
          />
        </LikeRow>
        {/* Formatted (ARU-38); old plain-text posts keep their text and line breaks. */}
        <MarkdownText source={item.body} />
      </Card>
      {/* ARU-120: who liked it, newest first, each with a filled heart; hidden at 0 likes. */}
      {count > 0 && (
        <Card testID="liked-by">
          {likers.map((u) => (
            <LikerRow key={u.id} name={u.name} role={u.role} />
          ))}
        </Card>
      )}
      {item.link && <Button title={t('materials.openLink')} variant="secondary" onPress={() => Linking.openURL(item.link!)} />}
      <ErrorText error={error} />
      {canDelete && (
        <Button
          title={busy ? t('materials.deleting') : t('materials.deleteMaterial')}
          variant="danger"
          disabled={busy}
          onPress={() =>
            run(async () => {
              await deleteMaterial(item.id);
              if (router.canGoBack()) router.back();
              else router.replace('/materials');
            })
          }
        />
      )}
      {/* ARU-226: the comments, below the post and its likers. */}
      <MaterialComments post={item} />
    </KeyboardForm>
  );
}
