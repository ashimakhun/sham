import type { ReactNode, Ref } from 'react';
import { Text as RNText, type StyleProp, type TextInputInstance, type TextStyle } from 'react-native';

import { TextInput } from '@/components/AppText';

import { styles } from '@/components/ui';
import { font } from '@/lib/fonts';
import type { Selection } from '@/lib/markdown';
import { BOLD, ITALIC, prefixOf, type RichDoc } from '@/lib/richText';
import { colors } from '@/lib/theme';

export type RichFieldProps = {
  doc: RichDoc;
  /** The field's text: the lines with their bullets and numbers (`visibleText(doc)`). */
  shown: string;
  /** Does the text have any bold, italic, link or list? Plain text is shown as a plain value. */
  rich: boolean;
  /** Set only right after the editor moved the cursor (a toolbar edit, Return in a list, a refused edit). */
  selection?: Selection;
  maxLength?: number;
  editable: boolean;
  placeholder?: string;
  accessibilityLabel: string;
  testID?: string;
  style: StyleProp<TextStyle>;
  inputRef: Ref<TextInputInstance>;
  onChangeText: (text: string) => void;
  onSelectionChange: (selection: Selection) => void;
};

/** Bold is Inter SemiBold 600 and italic Inter Light Italic, as in the read view (`MarkdownText`). */
export const faceOf = (f: number) => font(f & BOLD ? 600 : 300, !!(f & ITALIC));
export const LINK_STYLE = { color: colors.primary, textDecorationLine: 'underline' } as const;

/** The field's text as styled pieces: bullets and numbers, then runs of the same formats and link. */
function styled(doc: RichDoc): ReactNode[] {
  const out: ReactNode[] = [];
  doc.forEach((l, i) => {
    if (i > 0) out.push('\n');
    const pre = prefixOf(l);
    if (pre)
      out.push(
        <RNText key={`m${i}`} style={faceOf(0)}>
          {pre}
        </RNText>,
      );
    for (let k = 0; k < l.text.length; ) {
      let end = k + 1;
      while (end < l.text.length && l.formats[end] === l.formats[k] && l.links[end] === l.links[k]) end++;
      out.push(
        <RNText key={`${i}-${k}`} style={[faceOf(l.formats[k]), l.links[k] ? LINK_STYLE : null]}>
          {l.text.slice(k, end)}
        </RNText>,
      );
      k = end;
    }
  });
  return out;
}

/**
 * ARU-250: the editor's text field on iOS and Android. A plain React Native TextInput whose text is given as styled
 * pieces (TextInput children), so bold, italic, links, bullets and numbers show while typing and the system keyboard,
 * autocorrect, dictation, selection handles and Copy / Paste work as in any field. Pasted text arrives as plain text.
 */
export function RichField({
  shown,
  doc,
  rich,
  selection,
  maxLength,
  editable,
  placeholder,
  accessibilityLabel,
  testID,
  style,
  inputRef,
  onChangeText,
  onSelectionChange,
}: RichFieldProps) {
  return (
    <TextInput
      ref={inputRef}
      testID={testID}
      editable={editable}
      accessibilityLabel={accessibilityLabel}
      multiline
      // A field can't take both a value and styled pieces: plain text (and the placeholder) uses the value.
      value={rich ? undefined : shown}
      placeholder={placeholder}
      placeholderTextColor={colors.muted}
      selection={selection}
      maxLength={maxLength}
      onSelectionChange={(e) => onSelectionChange(e.nativeEvent.selection)}
      onChangeText={onChangeText}
      scrollEnabled
      textAlignVertical="top"
      style={[styles.input, style]}>
      {/* One Text around the pieces: the line breaks between them are strings, which must be inside a Text. */}
      {rich ? <RNText style={faceOf(0)}>{styled(doc)}</RNText> : undefined}
    </TextInput>
  );
}
