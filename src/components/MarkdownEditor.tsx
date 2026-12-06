import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { isLoaded } from 'expo-font';
import { useRef, useState } from 'react';
import { Keyboard, Pressable, type TextInputInstance, useWindowDimensions, View } from 'react-native';

import { Text } from '@/components/AppText';

import { RichField } from '@/components/RichField';
import { ErrorText, styles } from '@/components/ui';
import { useI18n } from '@/i18n/context';
import { type CountBy, counterFrom, countLength, NOTES_MAX, type Selection, visibleLength } from '@/lib/markdown';
import {
  applyChange,
  BOLD,
  type Change,
  changeBetween,
  formatsAt,
  fromMarkdown,
  isRich,
  ITALIC,
  outOfMarker,
  type RichDoc,
  shortened,
  toggleFormat,
  toggleListKind,
  toMarkdown,
  toolState,
  visibleText,
} from '@/lib/richText';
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

/** ARU-213: the time until which a stale cursor report after a refused edit is ignored, and whether it has passed. */
const soon = () => Date.now() + 500;
const passed = (until: number) => Date.now() >= until;

type Tool = (typeof TOOLS)[number]['key'];

/** Room for everything but the field with the keyboard open: header, topic line, toolbar, gaps and padding, Save. */
const OTHER_CONTENT = 300;
/** The field never gets shorter than about four lines. */
const MIN_OPEN = 96;

/**
 * Multi-line text editor with a formatting toolbar above it (ARU-28; reusable for ARU-30). ARU-250: bold, italic,
 * bullets and numbers show in the field while typing, with no `**`, `_`, `- ` or `1. ` marks; the text is still
 * stored as the Markdown subset of src/lib/markdown.ts (written by src/lib/richText.ts). Bold, Italic, Bulleted list
 * and Numbered list act on the selection or the current line, or, with no selection, on what is typed next; a tool
 * that applies where the cursor is shows on. There is no Link tool (ARU-64); links typed by hand as `[text](url)` are
 * kept as typed and show as links when viewed. A value the user has not edited is handed back unchanged.
 * Typing past `maxLength` is blocked (it counts the stored Markdown), and a counter shows near the limit. ARU-142: a
 * value that is already longer (notes merged by the migration) is never cut: it can only get shorter, and the counter
 * shows red until it fits.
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

  // What the field shows, read from `value`. It is read again whenever the parent hands in a value this editor did
  // not write (a comment sent or loaded for editing), and kept as it is while the value is the one it wrote, so a
  // link typed by hand shows as typed until the text is opened again (AC 8). Until the user edits, nothing is
  // written: the stored text comes back unchanged, character for character (AC 7).
  const [model, setModel] = useState(() => ({ source: value, doc: fromMarkdown(value) }));
  const current = model.source === value ? model : { source: value, doc: fromMarkdown(value) };
  if (current !== model) setModel(current);
  const doc = current.doc;
  const shown = visibleText(doc);

  const selection = useRef<Selection>({ start: shown.length, end: shown.length });
  const [cursor, setCursor] = useState<Selection>({ start: shown.length, end: shown.length });
  // Bold or Italic pressed with no selection: the formats of what is typed next at `at` (AC 1).
  const [pending, setPending] = useState<{ at: number; formats: number } | null>(null);
  // Set only right after the editor moved the cursor; cleared on the next change.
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

  // ARU-142: an over-limit value may shrink but never grow. AC 10: the limit counts the stored text, marks and
  // escapes included (ARU-209: visible characters for descriptions).
  const length = (text: string) => countLength(text, countBy);
  const valueLength = length(value);
  const grows = (text: string) => {
    const n = length(text);
    return n > maxLength && n > valueLength;
  };

  // The field's own limit, as before (ARU-142: never below the value's length, so a prefilled value is not cut). The
  // field holds the shown text, which is never longer than the stored Markdown, so it never cuts what fits. ARU-209:
  // none when counting visible characters; onChangeText keeps what fits.
  const nativeMax = countBy === 'visible' ? undefined : Math.max(maxLength, value.length);

  const place = (sel: Selection) => {
    selection.current = sel;
    setCursor(sel);
    setForced(sel);
  };

  /** Keeps the new text and hands it to the parent. False (and the limit message) when it doesn't fit. */
  function commit(next: RichDoc): boolean {
    const markdown = toMarkdown(next);
    if (grows(markdown)) {
      setError(tooLong);
      return false;
    }
    setError(null);
    setModel({ source: markdown, doc: next });
    if (markdown !== current.source) onChange(markdown);
    return true;
  }

  function onTool(tool: Tool) {
    if (!editable) return;
    const sel = selection.current;
    if (tool === 'bold' || tool === 'italic') {
      const bit = tool === 'bold' ? BOLD : ITALIC;
      if (sel.start === sel.end) {
        // Nothing selected: the tool is for what is typed next here (AC 1, analysis note 3).
        const now = pending?.at === sel.start ? pending.formats : formatsAt(doc, sel.start);
        // AC 10: at the limit, a format that not even one letter could be typed with is not turned on.
        const letter = applyChange(doc, { start: sel.start, end: sel.start, inserted: 'x' }, now ^ bit);
        if (grows(toMarkdown(letter.doc))) {
          setError(tooLong);
          return;
        }
        setPending({ at: sel.start, formats: now ^ bit });
        setError(null);
      } else {
        const next = toggleFormat(doc, sel, bit);
        if (next && commit(next)) place(sel);
      }
    } else {
      const next = toggleListKind(doc, sel, tool);
      if (commit(next.doc)) {
        setPending(null);
        place(next.selection);
      }
    }
    input.current?.focus();
  }

  function onChangeText(text: string) {
    const change = changeBetween(shown, text, selection.current);
    const typing = pending?.at === change.start ? pending.formats : undefined;
    const tryChange = (c: Change) => {
      const applied = applyChange(doc, c, typing);
      return { ...applied, markdown: toMarkdown(applied.doc) };
    };
    let result = tryChange(change);
    let refused = false;
    if (grows(result.markdown)) {
      // Typing or pasting past the limit: keep what fits where it was typed, and say why the rest was not added
      // (ARU-38, ARU-213). The text before and after that place is never cut.
      refused = true;
      let fits: typeof result | null = null;
      let lo = 1;
      // ARU-142: a text already over the limit may only get shorter, so nothing of the new text is added.
      let hi = valueLength > maxLength ? 0 : visibleLength(change.inserted) - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const attempt = tryChange(shortened(change, mid));
        if (grows(attempt.markdown)) hi = mid - 1;
        else {
          fits = attempt;
          lo = mid + 1;
        }
      }
      if (!fits) {
        // Nothing fits: the field keeps its text and the cursor goes back to where the user was typing.
        setError(tooLong);
        const back = { start: change.end, end: change.end };
        refusedAt.current = { stale: change.start + change.inserted.length, cursor: back, until: soon() };
        place(back);
        return;
      }
      result = fits;
    }
    setPending(null);
    // ARU-209: reaching the limit exactly by typing shows the message too (counted in UTF-16 units).
    const n = length(result.markdown);
    const filled = countBy === 'units' && n === maxLength && n > valueLength;
    setError(refused || filled ? tooLong : null);
    setModel({ source: result.markdown, doc: result.doc });
    if (result.markdown !== current.source) onChange(result.markdown);
    const after = { start: result.cursor, end: result.cursor };
    if (refused || visibleText(result.doc) !== text) {
      // The field shows something else than what was typed (a new item's number, a bullet taken out, a refused
      // part): put the cursor where the edit ended.
      if (refused) refusedAt.current = { stale: change.start + change.inserted.length, cursor: after, until: soon() };
      place(after);
    } else {
      refusedAt.current = undefined;
      selection.current = after;
      setCursor(after);
      if (forced) setForced(undefined);
    }
  }

  function onSelectionChange(reported: Selection) {
    const refused = refusedAt.current;
    refusedAt.current = undefined;
    // ARU-213: the report of the cursor behind text that was just refused. The cursor was put back, so the
    // toolbar must not act at the reported place.
    if (
      refused &&
      !passed(refused.until) &&
      reported.start === refused.stale &&
      reported.end === refused.stale
    ) {
      selection.current = refused.cursor;
      return;
    }
    // A tap on a bullet or number (or Home) puts the cursor at the start of the item's text.
    const snapped = reported.start === reported.end ? outOfMarker(doc, reported.start) : null;
    if (snapped !== null && snapped !== reported.start) {
      place({ start: snapped, end: snapped });
      return;
    }
    selection.current = reported;
    setCursor(reported);
    if (forced) setForced(undefined);
  }

  const typing = pending && cursor.start === cursor.end && pending.at === cursor.start ? pending.formats : undefined;
  const on = toolState(doc, cursor, typing);

  // ARU-195: the counter follows this editor's own limit (notes and Share material keep 9,000 / 10,000).
  const counter = valueLength >= counterFrom(maxLength);

  return (
    <View style={{ gap: 8 }}>
      <View
        accessibilityRole="toolbar"
        accessibilityLabel={t('notes.formatting')}
        style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        {TOOLS.map((tool) => {
          // AC 4: a tool that applies where the cursor is shows on: pale yellow fill, border and glyph in primary.
          const active = on[tool.key];
          const ink = active ? colors.primary : colors.text;
          return (
            <Pressable
              key={tool.key}
              accessibilityRole="button"
              accessibilityLabel={t(tool.label)}
              accessibilityState={{ disabled: !editable, selected: active }}
              // The web reads the state from the ARIA attribute.
              aria-selected={active}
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
                borderColor: active ? colors.primary : colors.border,
                backgroundColor: active || pressed ? colors.primarySoft : colors.card,
              })}>
              {/* ARU-252 AC 7: the letter or icon is not read; only the button's label is. */}
              <View
                accessible={false}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                aria-hidden
                style={{ minWidth: ICON_SIZE, minHeight: ICON_SIZE, alignItems: 'center', justifyContent: 'center' }}>
                {tool.icon ? (
                  <MaterialCommunityIcons testID={`tool-icon-${tool.key}`} name={tool.icon} size={ICON_SIZE} color={ink} />
                ) : (
                  <Text style={[{ fontSize: 16, color: ink }, glyphStyle(tool.italic)]}>{tool.glyph}</Text>
                )}
              </View>
            </Pressable>
          );
        })}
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

      <RichField
        inputRef={input}
        testID={testID}
        editable={editable}
        accessibilityLabel={accessibilityLabel ?? t('notes.title')}
        doc={doc}
        shown={shown}
        rich={isRich(doc)}
        placeholder={placeholder}
        selection={forced}
        maxLength={nativeMax}
        onSelectionChange={onSelectionChange}
        onChangeText={onChangeText}
        style={{ minHeight, maxHeight }}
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
