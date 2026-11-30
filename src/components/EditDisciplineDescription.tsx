import { useRef, useState } from 'react';
import { View } from 'react-native';

import { DescriptionEditor } from '@/components/DescriptionEditor';
import { Button, Card, ErrorText } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { canManageDisciplines, DISCIPLINE_DESCRIPTION_MAX } from '@/lib/disciplines';
import { visibleLength } from '@/lib/markdown';
import { useStore } from '@/lib/store';
import type { Discipline } from '@/lib/types';
import { useAction } from '@/lib/useAction';

/**
 * ARU-196 AC 2: the teacher's Description card on the discipline page, built like Edit course's (ARU-182). Nothing for
 * anyone else (AC 5). It has its own busy state and error, so the Hidden switch and it never disable or overwrite
 * each other.
 *
 * The field keeps what I typed: a realtime reload (another device saving meanwhile) only replaces the text while I
 * haven't changed it. Save compares against the latest saved description.
 */
export function EditDisciplineDescriptionSection({ discipline }: { discipline: Discipline }) {
  const { currentUser, setDisciplineDescription } = useStore();
  const { t } = useI18n();
  const { busy, error, run } = useAction();
  // What I typed; null while I haven't changed anything, so the field follows the saved value.
  const [draft, setDraft] = useState<string | null>(null);
  // Blocks a second tap before the busy state has rendered, so a double tap sends one save.
  const saving = useRef(false);

  if (!canManageDisciplines(currentUser)) return null;

  const saved = discipline.description ?? '';
  const text = draft ?? saved;
  const trimmed = text.trim();
  // AC 6: a description over the limit (a direct write) opens whole, but Save waits until it fits.
  const canSave = !busy && trimmed !== saved && visibleLength(trimmed) <= DISCIPLINE_DESCRIPTION_MAX;

  const save = () => {
    if (!canSave || saving.current) return;
    saving.current = true;
    run(async () => {
      try {
        await setDisciplineDescription(discipline.id, trimmed);
        // The store has reloaded, so the field shows the saved (trimmed) text and follows it again.
        setDraft(null);
      } finally {
        saving.current = false;
      }
    });
  };

  return (
    <Card style={{ gap: 8 }}>
      <DescriptionEditor
        value={text}
        onChange={setDraft}
        editable={!busy}
        maxLength={DISCIPLINE_DESCRIPTION_MAX}
        placeholder={t('disciplines.descriptionPlaceholder')}
        testID="edit-discipline-description"
      />
      <ErrorText error={error} />
      <View>
        <Button title={busy ? t('common.saving') : t('common.save')} onPress={save} disabled={!canSave} />
      </View>
    </Card>
  );
}
