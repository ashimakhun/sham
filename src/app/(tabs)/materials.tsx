import * as DocumentPicker from 'expo-document-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, View } from 'react-native';

import { Text } from '@/components/AppText';
import { PersonLine } from '@/components/PersonName';

import { AuthorFilter } from '@/components/AuthorFilter';
import { LikeRow, likesOf } from '@/components/LikeHeart';
import { CommentCount, commentsOf } from '@/components/MaterialComments';
import { MarkdownText } from '@/components/MarkdownText';
import { Button, Card, EmptyState, ErrorText, Segmented, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { formatSize, isAllowedPdf, PDF_RULE } from '@/lib/files';
import { useStore } from '@/lib/store';
import { colors, formatDate } from '@/lib/theme';

const ALL = 'all';

type Section = 'blog' | 'kb';

export default function MaterialsScreen() {
  const { currentUser, loading, refresh, materials, materialFiles, materialLikes, materialComments, getUser, getCourse } =
    useStore();
  const { t, lang } = useI18n();
  // ARU-113: built on each render (not a module constant), so a language switch relabels it; the choice stays in state.
  const sections: { value: Section; label: string }[] = [
    { value: 'blog', label: t('materials.sectionBlog') },
    { value: 'kb', label: t('materials.sectionKb') },
  ];
  // Teachers and mentors share materials (ARU-26); students only read.
  const canShare = currentUser?.role === 'teacher' || currentUser?.role === 'mentor';
  // Author filter (ARU-29): kept while the tab stays mounted (tab switches, opening a material, sharing one);
  // starts at All after sign-in. Filtering is on the loaded list only: no network call.
  const [selected, setSelected] = useState<string>(ALL);
  // Blog | Knowledge base (ARU-38): kept here like the author filter, so it survives tab switches and opening a post,
  // and starts at Blog after sign-in (signing out unmounts the tabs).
  const [section, setSection] = useState<Section>('blog');
  const blog = section === 'blog';
  // A picked file that isn't a PDF up to 25 MB is rejected here, before the upload screen (ARU-30 AC 4).
  const [pickError, setPickError] = useState<string | null>(null);

  // On a button press, as the web picker requires. Cancelling changes nothing.
  async function uploadPdf() {
    setPickError(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: 'application/pdf',
        copyToCacheDirectory: true,
        // Web: a file URL, not a base64 copy of up to 25 MB.
        base64: false,
      });
      if (result.canceled || !result.assets?.length) return;
      const file = result.assets[0];
      if (!isAllowedPdf(file)) {
        setPickError(PDF_RULE);
        return;
      }
      router.push({
        pathname: '/materials/files/new',
        params: { uri: file.uri, name: file.name ?? '', size: file.size?.toString() ?? '', mimeType: file.mimeType ?? '' },
      });
    } catch (e) {
      setPickError(e instanceof Error ? e.message : t('materials.pickerFailed'));
    }
  }

  const authorName = (id: string) => getUser(id)?.name ?? t('common.unknown');
  // One entry per author of a currently loaded material, by name (case-insensitive); by id, so same names stay apart.
  const authors = [...new Set(materials.map((m) => m.teacherId))]
    .map((id) => ({ value: id, label: authorName(id) }))
    .sort(
      (a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }) || a.value.localeCompare(b.value),
    );
  // An author whose last material is gone falls back to All, whether it went live or after a refresh.
  const filter = authors.some((a) => a.value === selected) ? selected : ALL;
  // ...and stays on All, even if that author shares again later.
  // (Adjusting state while rendering, as React recommends instead of an effect.)
  if (filter !== selected) setSelected(ALL);

  const sorted = materials
    .filter((m) => filter === ALL || m.teacherId === filter)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const header = (
    <View style={{ gap: 12 }}>
      <Segmented<Section> options={sections} value={section} onChange={setSection} />
      {blog && canShare && <Button title={t('materials.shareButton')} onPress={() => router.push('/materials/new')} />}
      {/* ARU-62: one Filter button that opens the author list, in place of the ARU-29 chip row. */}
      {blog && materials.length > 0 && (
        <AuthorFilter options={[{ value: ALL, label: t('homework.filterAll') }, ...authors]} value={filter} onChange={setSelected} />
      )}
      {!blog && canShare && <Button title={t('materials.uploadPdfButton')} onPress={uploadPdf} />}
      {!blog && <ErrorText error={pickError} />}
    </View>
  );

  if (!blog) {
    // Knowledge base (ARU-30): every PDF, newest first; it updates live on every device. Pull-to-refresh stays on
    // Blog only, as ARU-38 set it up.
    return (
      <FlatList
        style={styles.screen}
        contentContainerStyle={styles.content}
        data={materialFiles}
        keyExtractor={(f) => f.id}
        ListHeaderComponent={header}
        renderItem={({ item }) => {
          const course = item.courseId ? getCourse(item.courseId) : undefined;
          return (
            <Card onPress={() => router.push({ pathname: '/materials/files/[id]', params: { id: item.id } })}>
              {item.courseOnly && (
                <View style={[styles.badge, { backgroundColor: '#F3F4F6' }]}>
                  <Text style={[styles.badgeText, { color: colors.muted }]}>{t('materials.courseOnly')}</Text>
                </View>
              )}
              <Text style={styles.title} numberOfLines={2}>
                {item.name}
              </Text>
              {!!item.description && (
                <Text style={styles.body} numberOfLines={2}>
                  {item.description}
                </Text>
              )}
              <PersonLine
                style={styles.muted}
                numberOfLines={1}
                name={authorName(item.authorId)}
                role={getUser(item.authorId)?.role}
                unknown={!getUser(item.authorId)}
                rest={` · ${formatDate(item.createdAt)} · ${formatSize(item.sizeBytes, lang)}`}
              />
              {course && (
                <Text style={styles.muted} numberOfLines={1}>
                  {t('materials.courseLine', { title: course.title })}
                </Text>
              )}
            </Card>
          );
        }}
        ListEmptyComponent={
          <EmptyState title={t('materials.kbEmpty')} hint={canShare ? t('materials.kbEmptyHint') : undefined} />
        }
      />
    );
  }

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.content}
      data={sorted}
      refreshing={loading}
      onRefresh={() => refresh().catch(() => {})}
      keyExtractor={(m) => m.id}
      ListHeaderComponent={header}
      renderItem={({ item }) => {
        // ARU-120: liked and count as on the post page (only likers whose profile loads).
        const { liked, count } = likesOf(item.id, materialLikes, getUser, currentUser?.id);
        const open = () => router.push({ pathname: '/materials/[id]', params: { id: item.id } });
        return (
          // ARU-54: the whole post, formatted as on the post screen. The card doesn't group its content for screen
          // readers (as in ARU-27), so each link in the body is its own element; the title is the button that opens
          // the post. A tap anywhere else that isn't a link opens it too (the card's own onPress).
          <Card onPress={open} accessible={false}>
            {item.title ? (
              <Pressable accessibilityRole="button" onPress={open}>
                <Text style={styles.title}>{item.title}</Text>
              </Pressable>
            ) : (
              // ARU-256 AC 8: a post without a title has no title line. Screen readers still get a button that opens
              // the post as the card's first element: a transparent box over the card's top edge, out of the layout
              // (so no gap), with a real size so VoiceOver and TalkBack can focus it.
              <Pressable
                testID={`open-post-${item.id}`}
                accessibilityRole="button"
                accessibilityLabel={t('materials.openPost')}
                onPress={open}
                style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 16 }}
              />
            )}
            {/* ARU-249: the author · date line under the title, as on the post page. */}
            <PersonLine
              style={styles.muted}
              name={getUser(item.teacherId)?.name ?? ''}
              role={getUser(item.teacherId)?.role}
              rest={` · ${formatDate(item.createdAt)}${item.link ? ` · ${t('materials.hasLink')}` : ''}`}
            />
            <MarkdownText source={item.body} />
            {/* ARU-249: the last row, aligned right: the comment icon and count (ARU-226, a tap opens the post), then
                the heart and count (ARU-120, likes or unlikes without opening the post). */}
            <LikeRow
              materialId={item.id}
              liked={liked}
              count={count}
              extra={
                <CommentCount materialId={item.id} count={commentsOf(item.id, materialComments).length} onPress={open} />
              }
            />
          </Card>
        );
      }}
      ListEmptyComponent={
        <EmptyState
          title={t('materials.empty')}
          hint={
            canShare
              ? t('materials.emptyHintShare')
              : t('materials.emptyHintRead')
          }
        />
      }
    />
  );
}
