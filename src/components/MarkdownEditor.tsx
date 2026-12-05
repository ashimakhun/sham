import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { isLoaded } from 'expo-font';
import { useRef, useState } from 'react';
import { Keyboard, Pressable, type TextInputInstance, useWindowDimensions, View } from 'react-native';

import { Text, TextInput } from '@/components/AppText';

import { ErrorText, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import {
  type CountBy,
  counterFrom,
  countLength,
  type Edit,
  fitEdit,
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
// ARU-252: Bold is «B» (Inter SemiBold) and Italic a slanted «A» (Inter Light Italic), both 16 pt; the two list
// buttons show list icons (MaterialCommunityIcons, coloured from code so ARU-250 can recolour them).
const TOOLS = [
  { key: 'bold', label: 'notes.bold', glyph: 'B', italic: false, icon: null },
  { key: 'italic', label: 'notes.italic', glyph: 'A', italic: true, icon: null },
  { key: 'bullets', label: 'notes.bullets', glyph: null, italic: false, icon: 'format-list-bulleted' },
  { key: 'numbers', label: 'notes.numbers', glyph: null, italic: false, icon: 'format-list-numbered' },
] as const;
const ICON_SIZE = 22;

/** The letter on a text button: «B» SemiBold, or «A» Light Italic, hidden from screen readers (the label is read). */
function glyphStyle(italic: boolean) {
  if (!italic) return font(600);
  const face = font(300, true);
  // ARU-252: if Inter didn't load, the system font draws it; only then ask for a slant, so it is never slanted twice.
  return isLoaded(face.fontFamily) ? face : { ...face, fontStyle: 'italic' as const };
}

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
  // ARU-213: after an edit was refused, the field may still report the cursor where the refused text left it. That
  // one report (`stale`, soon after) is not where the cursor is: it is at `cursor`.
  const refusedAt = useRef<{ stale: number; cursor: Selection; until: number } | undefined>(undefined);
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
            {/* ARU-252 AC 7: the letter or icon is not read; only the button's label is. */}
            <View
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              aria-hidden
              style={{ minWidth: ICON_SIZE, minHeight: ICON_SIZE, alignItems: 'center', justifyContent: 'center' }}>
              {tool.icon ? (
                <MaterialCommunityIcons testID={`tool-icon-${tool.key}`} name={tool.icon} size={ICON_SIZE} color={colors.text} />
              ) : (
                <Text style={[{ fontSize: 16, color: colors.text }, glyphStyle(tool.italic)]}>{tool.glyph}</Text>
              )}
            </View>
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
          const reported = e.nativeEvent.selection;
          const refused = refusedAt.current;
          refusedAt.current = undefined;
          // ARU-213: the report of the cursor behind text that was just refused. The cursor was put back, so the
          // toolbar must not act at the reported place.
          if (
            refused &&
            Date.now() < refused.until &&
            reported.start === refused.stale &&
            reported.end === refused.stale
          ) {
            selection.current = refused.cursor;
            return;
          }
          selection.current = reported;
          if (forced) setForced(undefined);
        }}
        onChangeText={(text) => {
          // Typing or pasting past the limit: keep what fits and say why the rest was not added (ARU-38). The native
          // maxLength already cuts on iOS / Android; this also covers web and reaching the limit exactly.
          // ARU-209: with no native limit (visible counting) nothing is cut before this point, so reaching the limit
          // exactly refuses nothing and shows no message.
          // ARU-213: what does not fit is left out where it was typed or pasted. The text before and after that
          // place is never cut, so adding text in the middle at the limit cannot push the end of the text out; when
          // nothing fits, and for a text already over the limit (ARU-142), the field keeps its text.
          // ARU-209: the kept part never ends inside an emoji, in any editor.
          const fitted = fitEdit(value, text, maxLength, countBy, selection.current);
          const filled = countBy === 'units' && text.length === maxLength && text.length > value.length;
          setError(fitted.refused || filled ? tooLong : null);
          if (fitted.refused && fitted.cursor !== undefined) {
            // The field shows the refused text until it takes this value back; put the cursor after the kept part,
            // where the user was typing, instead of wherever the field leaves it (the end of the text on the web).
            const cursor = { start: fitted.cursor, end: fitted.cursor };
            selection.current = cursor;
            refusedAt.current = { stale: fitted.attempted ?? fitted.cursor, cursor, until: Date.now() + 500 };
            setForced(cursor);
          } else {
            refusedAt.current = undefined;
            if (forced) setForced(undefined);
          }
          onChange(fitted.text);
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
