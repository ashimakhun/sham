import { useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';

import type { RichFieldProps } from '@/components/RichField';
import { styles } from '@/components/ui';
import { font } from '@/lib/fonts';
import type { Selection } from '@/lib/markdown';
import { BOLD, ITALIC, outOfMarker, prefixOf, type RichDoc } from '@/lib/richText';
import { colors } from '@/lib/theme';

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The field's text as HTML: one block per line, with its bullet or number, then runs of the same formats and link. */
function html(doc: RichDoc): string {
  return doc
    .map((l) => {
      let out = '';
      const pre = prefixOf(l);
      if (pre) out += `<span style="font-family:${font(300).fontFamily}">${escapeHtml(pre)}</span>`;
      for (let k = 0; k < l.text.length; ) {
        let end = k + 1;
        while (end < l.text.length && l.formats[end] === l.formats[k] && l.links[end] === l.links[k]) end++;
        const f = l.formats[k];
        const face = font(f & BOLD ? 600 : 300, !!(f & ITALIC)).fontFamily;
        const link = l.links[k] ? `;color:${colors.primary};text-decoration:underline` : '';
        out += `<span style="font-family:${face}${link}">${escapeHtml(l.text.slice(k, end))}</span>`;
        k = end;
      }
      return `<div>${out || '<br>'}</div>`;
    })
    .join('');
}

/** The text of one line's block (or of a text node the browser left outside the blocks). */
const textOf = (node: Node) => (node.textContent ?? '').replace(/\n/g, '');

/** The field's text as the browser holds it: one line per block. */
function domText(root: HTMLElement): string {
  const lines: string[] = [];
  let loose: string | null = null;
  root.childNodes.forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      loose = (loose ?? '') + textOf(node);
      return;
    }
    if (loose !== null) {
      lines.push(loose);
      loose = null;
    }
    lines.push(textOf(node));
  });
  if (loose !== null) lines.push(loose);
  return lines.join('\n');
}

/** The place in the field's text of a DOM position (node, offset) inside the field. */
function offsetOf(root: HTMLElement, node: Node, offset: number): number {
  if (node === root) {
    let at = 0;
    for (let i = 0; i < offset && i < root.childNodes.length; i++) at += textOf(root.childNodes[i]).length + 1;
    return Math.max(0, at - (offset > 0 && offset >= root.childNodes.length ? 1 : 0));
  }
  // The line block that holds the node.
  let lineNode: Node = node;
  while (lineNode.parentNode && lineNode.parentNode !== root) lineNode = lineNode.parentNode;
  let at = 0;
  for (const child of Array.from(root.childNodes)) {
    if (child === lineNode) break;
    at += textOf(child).length + 1;
  }
  // Text before the position inside the line.
  const range = document.createRange();
  range.setStart(lineNode, 0);
  range.setEnd(node, offset);
  return at + range.toString().replace(/\n/g, '').length;
}

/** The DOM position of a place in the field's text. */
function positionOf(root: HTMLElement, at: number): { node: Node; offset: number } {
  let left = at;
  const lines = Array.from(root.childNodes);
  for (const lineNode of lines) {
    const len = textOf(lineNode).length;
    if (left <= len) {
      const walker = document.createTreeWalker(lineNode, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        const n = (t.textContent ?? '').length;
        if (left <= n) return { node: t, offset: left };
        left -= n;
      }
      return { node: lineNode, offset: 0 };
    }
    left -= len + 1;
  }
  return { node: root, offset: root.childNodes.length };
}

function getSelection(root: HTMLElement): Selection | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) return null;
  const a = offsetOf(root, sel.anchorNode!, sel.anchorOffset);
  const f = offsetOf(root, sel.focusNode!, sel.focusOffset);
  return { start: Math.min(a, f), end: Math.max(a, f) };
}

function setSelection(root: HTMLElement, sel: Selection) {
  const s = window.getSelection();
  if (!s) return;
  const a = positionOf(root, sel.start);
  const b = positionOf(root, sel.end);
  const range = document.createRange();
  range.setStart(a.node, a.offset);
  range.setEnd(b.node, b.offset);
  s.removeAllRanges();
  s.addRange(range);
}

const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;
const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;

/**
 * ARU-250: the editor's text field on the web. A text field (textarea) can't show bold or italic, so this is an
 * editable block whose content is drawn from the editor's text every time it changes. Typing, Return, Backspace,
 * Delete, cut and paste are taken from the browser's `beforeinput` events and handed to the editor as the new field
 * text, exactly like the native field's onChangeText; pasted text comes in as plain text. Text composed with an
 * input method (some keyboards) is read from the block when the composition ends.
 */
export function RichField({
  doc,
  shown,
  selection,
  editable,
  placeholder,
  accessibilityLabel,
  testID,
  style,
  inputRef,
  onChangeText,
  onSelectionChange,
}: RichFieldProps) {
  const el = useRef<HTMLDivElement>(null);
  /** Where the caret goes once the new text is drawn. */
  const caret = useRef<Selection | null>(null);
  const composing = useRef(false);
  const latest = useRef({ doc, shown, onChangeText, onSelectionChange, editable });
  useLayoutEffect(() => {
    latest.current = { doc, shown, onChangeText, onSelectionChange, editable };
  });

  useImperativeHandle(
    inputRef,
    () => ({ focus: () => el.current?.focus(), blur: () => el.current?.blur() }) as never,
    [],
  );

  // Draw the text whenever it changes, and put the caret back.
  useLayoutEffect(() => {
    const root = el.current;
    if (!root) return;
    const focused = document.activeElement === root;
    const before = focused ? getSelection(root) : null;
    root.innerHTML = html(doc);
    const to = caret.current ?? before;
    caret.current = null;
    if (focused && to) setSelection(root, { start: Math.min(to.start, shown.length), end: Math.min(to.end, shown.length) });
  }, [doc, shown]);

  // The editor moved the cursor (a toolbar edit, Return in a list, a refused edit).
  useLayoutEffect(() => {
    const root = el.current;
    if (root && selection && document.activeElement === root) setSelection(root, selection);
  }, [selection]);

  useEffect(() => {
    const root = el.current;
    if (!root) return;

    const hand = (start: number, end: number, inserted: string) => {
      const { shown: text, onChangeText: change, onSelectionChange: select } = latest.current;
      // The editor works out the change from the selection just before it and the new text.
      select({ start, end });
      caret.current = { start: start + inserted.length, end: start + inserted.length };
      change(text.slice(0, start) + inserted + text.slice(end));
    };

    const onBeforeInput = (event: Event) => {
      const e = event as InputEvent;
      if (!latest.current.editable) {
        e.preventDefault();
        return;
      }
      if (e.inputType === 'insertCompositionText' || composing.current) return;
      const sel = getSelection(root);
      if (!sel) return;
      const text = latest.current.shown;
      let { start, end } = sel;
      // A caret in a bullet or number (the selection event may not have come yet) is at the start of the text.
      if (start === end) start = end = outOfMarker(latest.current.doc, start) ?? start;
      let inserted = '';
      switch (e.inputType) {
        case 'insertText':
        case 'insertReplacementText':
        case 'insertFromPaste':
        case 'insertFromDrop':
        case 'insertFromYank':
          // Plain text only (AC 9).
          inserted = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
          break;
        case 'insertParagraph':
        case 'insertLineBreak':
          inserted = '\n';
          break;
        case 'deleteContentBackward':
          if (start === end) {
            if (start === 0) return e.preventDefault();
            start -= start > 1 && isLow(text.charCodeAt(start - 1)) && isHigh(text.charCodeAt(start - 2)) ? 2 : 1;
          }
          break;
        case 'deleteContentForward':
          if (start === end) {
            if (end >= text.length) return e.preventDefault();
            end += isHigh(text.charCodeAt(end)) && isLow(text.charCodeAt(end + 1)) ? 2 : 1;
          }
          break;
        case 'deleteWordBackward':
          if (start === end) {
            while (start > 0 && /\s/.test(text[start - 1])) start--;
            while (start > 0 && !/\s/.test(text[start - 1])) start--;
          }
          break;
        case 'deleteWordForward':
          if (start === end) {
            while (end < text.length && /\s/.test(text[end])) end++;
            while (end < text.length && !/\s/.test(text[end])) end++;
          }
          break;
        case 'deleteSoftLineBackward':
        case 'deleteHardLineBackward':
          if (start === end) start = text.lastIndexOf('\n', start - 1) + 1;
          break;
        case 'deleteByCut':
        case 'deleteByDrag':
        case 'deleteContent':
          break;
        default:
          // Formatting shortcuts, undo and the rest: the toolbar formats; nothing else changes the text.
          e.preventDefault();
          return;
      }
      e.preventDefault();
      if (start === end && inserted === '') return;
      hand(start, end, inserted.replace(/\r\n?/g, '\n'));
    };

    // Text the browser changed itself (an input method's composition): read it from the block.
    const onInput = () => {
      if (composing.current) return;
      const next = domText(root);
      if (next !== latest.current.shown) {
        caret.current = getSelection(root);
        latest.current.onChangeText(next);
      }
    };
    const onCompositionStart = () => {
      composing.current = true;
    };
    const onCompositionEnd = () => {
      composing.current = false;
      onInput();
    };
    const onSelection = () => {
      const sel = getSelection(root);
      if (sel) latest.current.onSelectionChange(sel);
    };

    root.addEventListener('beforeinput', onBeforeInput);
    root.addEventListener('input', onInput);
    root.addEventListener('compositionstart', onCompositionStart);
    root.addEventListener('compositionend', onCompositionEnd);
    document.addEventListener('selectionchange', onSelection);
    return () => {
      root.removeEventListener('beforeinput', onBeforeInput);
      root.removeEventListener('input', onInput);
      root.removeEventListener('compositionstart', onCompositionStart);
      root.removeEventListener('compositionend', onCompositionEnd);
      document.removeEventListener('selectionchange', onSelection);
    };
  }, []);

  const flat = StyleSheet.flatten([styles.input, style]) as Record<string, number | string | undefined>;
  return (
    <div style={{ position: 'relative' }}>
      <div
        ref={el}
        data-testid={testID}
        role="textbox"
        aria-multiline
        aria-label={accessibilityLabel}
        aria-disabled={!editable}
        aria-placeholder={placeholder}
        contentEditable={editable}
        suppressContentEditableWarning
        spellCheck
        style={{
          boxSizing: 'border-box',
          background: flat.backgroundColor as string,
          border: `${flat.borderWidth ?? 1}px solid ${flat.borderColor as string}`,
          borderRadius: flat.borderRadius as number,
          padding: `${flat.paddingVertical ?? 10}px ${flat.paddingHorizontal ?? 12}px`,
          fontSize: flat.fontSize as number,
          lineHeight: '22px',
          color: flat.color as string,
          fontFamily: font(300).fontFamily,
          minHeight: flat.minHeight as number,
          maxHeight: flat.maxHeight as number,
          overflowY: 'auto',
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere',
          outline: 'none',
          opacity: editable ? 1 : 0.7,
        }}
      />
      {shown === '' && placeholder ? (
        <div
          aria-hidden
          style={{
            position: 'absolute',
            top: (flat.paddingVertical as number | undefined) ?? 10,
            left: ((flat.paddingHorizontal as number | undefined) ?? 12) + 1,
            right: 12,
            pointerEvents: 'none',
            color: colors.muted,
            fontSize: flat.fontSize as number,
            lineHeight: '22px',
            fontFamily: font(300).fontFamily,
          }}>
          {placeholder}
        </div>
      ) : null}
    </div>
  );
}
