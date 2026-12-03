import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Linking, View } from 'react-native';

import { Text } from '@/components/AppText';

import { Button, ErrorText, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { deletionWarningText, PHOTOS_ZIP_ERROR } from '@/lib/photoRetention';
import { useStore } from '@/lib/store';
import { colors } from '@/lib/theme';

/** A second tap within this window is ignored, so a double tap asks for one link only. */
const TAP_GUARD_MS = 800;

/**
 * ARU-107 AC 5 / AC 6 / AC 9: download a ZIP of the user's own photos (ARU-192: and PDFs). When the stored files don't
 * fit in one ZIP (`oneZip` false: fitsOneZip()) and no course is given, opens Download by course instead. The link
 * opens the same way as a photo's Download (ARU-18).
 */
export function usePhotoZipDownload(oneZip: boolean) {
  const { requestPhotoZip } = useStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastTap = useRef(0);

  async function download(input?: { courseId: string; part: number }) {
    const now = Date.now();
    if (busy || now - lastTap.current < TAP_GUARD_MS) return;
    lastTap.current = now;
    if (!input && !oneZip) {
      router.push('/homework/photos');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const url = await requestPhotoZip(input);
      await Linking.openURL(url);
    } catch {
      setError(PHOTOS_ZIP_ERROR);
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, download };
}

/** AC 5: "Download my photos" on the Checked list. Hidden without stored files. ARU-192: "…photos and files" when
 *  a stored PDF is among them (`files`). */
export function DownloadMyPhotosButton({ totalPhotos, oneZip, files = false }: { totalPhotos: number; oneZip: boolean; files?: boolean }) {
  const { busy, error, download } = usePhotoZipDownload(oneZip);
  const { t } = useI18n();
  if (totalPhotos === 0) return null;
  return (
    <View style={{ gap: 6 }}>
      <Button
        title={busy ? t('homework.photosPreparing') : files ? t('homework.downloadMyFiles') : t('homework.downloadMyPhotos')}
        variant="secondary"
        disabled={busy}
        onPress={() => void download()}
      />
      <ErrorText error={error} />
    </View>
  );
}

/** AC 4: the warning banner with its own Download photos button. */
export function PhotoDeletionBanner({
  warning,
  oneZip,
  files = false,
}: {
  warning: { count: number; date: string; files?: boolean };
  oneZip: boolean;
  /** ARU-192: the user has a stored PDF (the button says "Download photos and files"). */
  files?: boolean;
}) {
  const { busy, error, download } = usePhotoZipDownload(oneZip);
  const { t, lang } = useI18n();
  return (
    <View
      testID="photo-deletion-banner"
      accessibilityRole="alert"
      style={[styles.card, { gap: 10, borderColor: colors.dangerBorder, backgroundColor: colors.card }]}>
      <Text style={styles.body}>{deletionWarningText(warning, lang)}</Text>
      <Button
        title={busy ? t('homework.photosPreparing') : files ? t('homework.downloadFiles') : t('homework.downloadPhotos')}
        disabled={busy}
        onPress={() => void download()}
      />
      <ErrorText error={error} />
    </View>
  );
}
