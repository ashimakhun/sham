import { useRef, useState } from 'react';
import { Keyboard, Pressable, type TextInputInstance, useWindowDimensions, View } from 'react-native';

import { Text, TextInput } from '@/components/AppText';

import { ErrorText, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import {
  type CountBy,
  counterFrom,
  countLength,
  cutToLimit,
  type Edit,
  NOTES_MAX,
  type Selection,
  toggleList,
  toggleWrap,
} from '@/lib/markdown';
import { colors } from '@/lib/theme';
import { useKeyboardHeight } from '@/lib/useKeyboardHeight';
import { font } from '@/lib/fonts';

type Props = {
  value: string;
  onChange: (text: string) => void;
  placeholder?: string;
  maxLength?: number;
  /**
   * ARU-209: how `maxLength` is counted. 'units' (the default; notes and Share material) counts like `text.length`,
   * so an emoji is 2 or more. 'visible' (course descriptions) counts what the user sees: an emoji is 1.
   */
  countBy?: CountBy;
  /** What the screen reader calls the text field (ARU-38: "Content" on Share material). */
  accessibilityLabel?: string;
  /** Shown when an edit would go past `maxLength`; defaults to the meeting-notes wording. */
  limitMessage?: string;
  /** ARU-195: false while a save runs; disables the field and every toolbar button. */
  editable?: boolean;
  testID?: string;
};

// ARU-109: `label` is a catalog ID, translated when rendered.
const TOOLS = [
  { key: 'bold', label: 'notes.bold', glyph: 'B', glyphStyle: { ...font(600) } },
  {
    key: 'italic',
    label: 'notes.italic',
    glyph: 'I',
    glyphStyle: { fontStyle: 'italic' as const, fontFamily: 'serif' },
  },
  { key: 'bullets', label: 'notes.bullets', glyph: '•', glyphStyle: { fontSize: 22 } },
  { key: 'numbers', label: 'notes.numbers', glyph: '1.', glyphStyle: {} },
] as const;
type Tool = (typeof TOOLS)[number]['key'];

/** Room for everything but the field with the keyboard open: header, topic line, toolbar, gaps and padding, Save. */
const OTHER_CONTENT = 300;
/** The field never gets shorter than about four lines. */
const MIN_OPEN = 96;

/**
 * Multi-line text editor with a formatting toolbar above it (ARU-28; reusable for ARU-30): Bold, Italic, Bulleted
 * list and Numbered list act on the selection or the current line and store Markdown (src/lib/markdown.ts). There is
 * no Link tool (ARU-64); links typed by hand as `[text](url)` are kept as plain text and still render when viewed.
 * Typing past `maxLength` is blocked, and a counter shows near the limit. ARU-142: a value that is already longer
 * (notes merged by the migration) is never cut: it can only get shorter, and the counter shows red until it fits.
 */
export function MarkdownEditor({
  value,
  onChange,
  placeholder,
  maxLength = NOTES_MAX,
  countBy = 'units',
  accessibilityLabel,
  limitMessage,
  editable = true,
  testID,
}: Props) {
  const { t, formatNumber } = useI18n();
  const tooLong = limitMessage ?? t('notes.tooLong', { max: formatNumber(maxLength) });
  const selection = useRef<Selection>({ start: value.length, end: value.length });
  // Set only right after a toolbar edit, so the cursor lands where the edit put it; cleared on the next change.
  const [forced, setForced] = useState<Selection>();
  const [error, setError] = useState<string | null>(null);
  const input = useRef<TextInputInstance>(null);
  // Bounded, so the field never pushes Save off screen; longer text scrolls inside it (ARU-58). While the keyboard is
  // open, the field only takes the room left above it after the header, toolbar and Save, so a 4-line note
  // on an iPhone still leaves Save and some form to drag (which closes the keyboard) above the keyboard.
  const { height: windowHeight } = useWindowDimensions();
  const keyboardHeight = useKeyboardHeight();
  const closedMax = Math.round(windowHeight * 0.4);
  const maxHeight =
    keyboardHeight > 0
      ? Math.min(closedMax, Math.max(MIN_OPEN, windowHeight - keyboardHeight - OTHER_CONTENT))
      : Math.max(160, closedMax);
  const minHeight = Math.min(160, maxHeight);

  // ARU-142: an over-limit value may shrink but never grow, and the native field must not cut it (Android cuts a
  // prefilled value to maxLength).
  // ARU-209: the native limit counts UTF-16 units. When this editor counts visible characters it would refuse an
  // emoji early and without a message, so there is no native limit then: onChangeText below keeps what fits.
  const nativeMax = countBy === 'visible' ? undefined : Math.max(maxLength, value.length);
  const length = (text: string) => countLength(text, countBy);
  const valueLength = length(value);
  const grows = (text: string) => {
    const n = length(text);
    return n > maxLength && n > valueLength;
  };

  function apply(edit: Edit) {
    if (grows(edit.text)) {
      setError(tooLong);
      return;
    }
    setError(null);
    selection.current = edit.selection;
    setForced(edit.selection);
    onChange(edit.text);
    input.current?.focus();
  }

  function onTool(tool: Tool) {
    if (!editable) return;
    const sel = selection.current;
    if (tool === 'bold') apply(toggleWrap(value, sel, '**'));
    else if (tool === 'italic') apply(toggleWrap(value, sel, '_'));
    else apply(toggleList(value, sel, tool));
  }

  // ARU-195: the counter follows this editor's own limit (notes and Share material keep 9,000 / 10,000).
  const counter = valueLength >= counterFrom(maxLength);

  return (
    <View style={{ gap: 8 }}>
      <View
        accessibilityRole="toolbar"
        accessibilityLabel={t('notes.formatting')}
        style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        {TOOLS.map((tool) => (
          <Pressable
            key={tool.key}
            accessibilityRole="button"
            accessibilityLabel={t(tool.label)}
            accessibilityState={{ disabled: !editable }}
            disabled={!editable}
            onPress={() => onTool(tool.key)}
            style={({ pressed }) => ({
              opacity: editable ? 1 : 0.5,
              minWidth: 44,
              height: 44,
              paddingHorizontal: 10,
              borderRadius: 10,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.primarySoft : colors.card,
            })}>
            <Text style={[{ fontSize: 16, color: colors.text }, tool.glyphStyle]}>{tool.glyph}</Text>
          </Pressable>
        ))}
        {/* Return adds a line in a multiline field, so this is the explicit way out while typing (ARU-58). */}
        {keyboardHeight > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('notes.hideKeyboard')}
            onPress={() => Keyboard.dismiss()}
            style={({ pressed }) => ({
              height: 44,
              paddingHorizontal: 12,
              borderRadius: 10,
              alignItems: 'center',
              justifyContent: 'center',
              marginLeft: 'auto',
              backgroundColor: pressed ? colors.primarySoft : 'transparent',
            })}>
            <Text style={[styles.caps, { fontSize: 15, color: colors.primary }]}>{t('notes.done')}</Text>
          </Pressable>
        )}
      </View>

      <TextInput
        ref={input}
        testID={testID}
        editable={editable}
        accessibilityLabel={accessibilityLabel ?? t('notes.title')}
        multiline
        value={value}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        maxLength={nativeMax}
        selection={forced}
        onSelectionChange={(e) => {
          selection.current = e.nativeEvent.selection;
          if (forced) setForced(undefined);
        }}
        onChangeText={(text) => {
          if (forced) setForced(undefined);
          // Typing or pasting past the limit: keep what fits and say why the rest was not added (ARU-38). The native
          // maxLength already cuts on iOS / Android; this also covers web and reaching the limit exactly.
          // ARU-209: with no native limit (visible counting) nothing is cut before this point, so reaching the limit
          // exactly refuses nothing and shows no message.
          const tooMuch = grows(text);
          const filled = countBy === 'units' && text.length === maxLength && text.length > value.length;
          setError(tooMuch || filled ? tooLong : null);
          // Growing past the limit keeps what fits (or, over the limit already, the text as it was); shrinking is
          // always accepted, so a migrated over-limit note can be shortened (ARU-142).
          // ARU-209: the cut never ends inside an emoji, in any editor.
          if (!tooMuch) onChange(text);
          else onChange(valueLength > maxLength ? value : cutToLimit(text, maxLength, countBy));
        }}
        scrollEnabled
        textAlignVertical="top"
        style={[styles.input, { minHeight, maxHeight }]}
      />
      {counter && (
        <Text
          accessibilityLabel={t('notes.counterLabel', { n: valueLength, max: maxLength })}
          style={[
            styles.muted,
            { textAlign: 'right', color: valueLength >= maxLength ? colors.danger : colors.muted },
          ]}>
          {/* ARU-109: the counter's "9,500 / 10,000" with the numbers in the app language ("9 500 / 10 000"). */}
          {`${formatNumber(valueLength)} / ${formatNumber(maxLength)}`}
        </Text>
      )}
      <ErrorText error={error} />
    </View>
  );
}
