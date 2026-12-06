// ARU-250: the formatting editor shows formatted text as styled pieces (TextInput children) with no `**`, `_`, `- `
// or `1. ` marks; plain text is still passed as the field's value. These helpers read what the field shows, so older
// tests can check the field instead of its Markdown `props.value` (the Markdown is what the editor hands to onChange
// and what the screen saves).
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';

type Node = { props: { value?: string; children?: ReactNode } };

/** The gap between a list item's bullet or number and its text in the field (as `visibleText` writes it). */
export const GAP = ' ';

/** The text the field shows: its value, or the text of its styled pieces. */
export function fieldText(field: Node): string {
  if (field.props.value !== undefined) return field.props.value;
  const walk = (n: ReactNode): string => {
    if (typeof n === 'string') return n;
    if (Array.isArray(n)) return n.map(walk).join('');
    if (n && typeof n === 'object' && 'props' in n) return walk((n.props as { children?: ReactNode }).children);
    return '';
  };
  return walk(field.props.children);
}

/** The flattened style of the piece of the field that shows exactly `text`, or undefined. */
export function pieceStyle(field: Node, text: string): Record<string, unknown> | undefined {
  let found: Record<string, unknown> | undefined;
  const walk = (n: ReactNode) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (n && typeof n === 'object' && 'props' in n) {
      const props = n.props as { children?: ReactNode; style?: object };
      if (props.children === text && found === undefined)
        found = (StyleSheet.flatten(props.style as object) as Record<string, unknown> | undefined) ?? {};
      walk(props.children);
    }
  };
  walk(field.props.children);
  return found;
}

/** The font family of the piece that shows `text` (Inter SemiBold for bold, Inter Light Italic for italic). */
export const pieceFont = (field: Node, text: string) => pieceStyle(field, text)?.fontFamily as string | undefined;
