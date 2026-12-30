"use client";

import { useState, useSyncExternalStore, type KeyboardEvent, type RefObject } from "react";
import { flushSync } from "react-dom";
import { UNDERLINE_CLASS } from "@/components/ui/FormattedText";
import { applyTextEdit, toggleFormat, type FormatKind } from "@/lib/formatted-text";

const NAMES: Record<FormatKind, string> = { bold: "Bold", italic: "Italic", underline: "Underline" };
const LETTERS: Record<FormatKind, string> = { bold: "B", italic: "I", underline: "U" };
const KIND_OF_LETTER: Partial<Record<string, FormatKind>> = { b: "bold", i: "italic", u: "underline" };
/** The key's place on the keyboard, for layouts whose B, I and U keys type other letters (Cyrillic, Greek…). */
const LETTER_OF_CODE: Partial<Record<string, string>> = { KeyB: "b", KeyI: "i", KeyU: "u" };

function isApplePlatform(): boolean {
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
}

function subscribeNever(): () => void {
  return () => {};
}

/**
 * Whether the shortcuts are ⌘ (Mac, iPhone, iPad) rather than Ctrl. Read once in
 * the browser; the server (and the first render after it) says Ctrl.
 */
export function useApplePlatform(): boolean {
  return useSyncExternalStore(subscribeNever, isApplePlatform, () => false);
}

/** "Ctrl+B", or "⌘B" on Apple devices. */
function shortcutText(kind: FormatKind, apple: boolean): string {
  return apple ? `⌘${LETTERS[kind]}` : `Ctrl+${LETTERS[kind]}`;
}

/** How to format with the toolbar, with the platform's shortcuts (the buttons say the rest, so Settings reads it out only). */
export function formattingShortcutsHint(apple: boolean): string {
  return `Select words, then choose Bold, Italic or Underline (${apple ? "⌘B" : "Ctrl+B"}, I, U).`;
}

/** What typed stars and underscores do: shown, since it changes the text itself. */
export const FORMATTING_MARKERS_HINT = "Stars and underscores in the text set the style.";

/** The field's hint: how to format, with the platform's shortcuts. Never says "Description" or "Bio" (tests find the fields by those). */
export function formattingHint(apple: boolean): string {
  return `${formattingShortcutsHint(apple)} ${FORMATTING_MARKERS_HINT}`;
}

/**
 * Puts `text` in place of the textarea's selection the way typing does, so the
 * browser's own undo (Ctrl/⌘+Z) takes it back. False where that isn't
 * supported (or in jsdom), and the caller sets the value itself.
 */
function insertLikeTyping(text: string): boolean {
  if (typeof document.execCommand !== "function") return false;
  try {
    return document.execCommand(text ? "insertText" : "delete", false, text);
  } catch {
    return false;
  }
}

export interface TextFormatting {
  apply: (kind: FormatKind) => void;
  /** For the textarea and the toolbar: Ctrl+B, I, U (⌘ on Apple devices). */
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  apple: boolean;
  /** What the last press did ("Bold on"), for the toolbar's polite status; `id` changes with each press. */
  status: { id: number; text: string };
}

/**
 * Bold, italic and underline for a plain textarea, as markers in its text
 * (lib/formatted-text.ts). `onChange` is the textarea's own change handler
 * (the new value), used where the browser can't insert like typing. After a
 * change the textarea has focus, with the formatted text selected.
 */
export function useTextFormatting(textareaRef: RefObject<HTMLTextAreaElement | null>, onChange: (value: string) => void): TextFormatting {
  const apple = useApplePlatform();
  const [status, setStatus] = useState({ id: 0, text: "" });

  function announce(text: string) {
    setStatus((previous) => ({ id: previous.id + 1, text }));
  }

  function apply(kind: FormatKind) {
    const el = textareaRef.current;
    if (!el) return;
    const before = el.value;
    const result = toggleFormat(before, el.selectionStart, el.selectionEnd, kind);
    if (result.status === "no-word") {
      announce("Select words to format first.");
      return;
    }
    if (result.status === "unsupported") {
      announce("Can't format that: stars or underscores are in the way.");
      return;
    }
    const { edit, on } = result;
    el.focus();
    if (edit.start !== edit.end || edit.insert) {
      const next = applyTextEdit(before, edit);
      el.setSelectionRange(edit.start, edit.end);
      if (!insertLikeTyping(edit.insert) || el.value !== next) {
        flushSync(() => onChange(next));
      }
    }
    el.setSelectionRange(edit.selectionStart, edit.selectionEnd);
    announce(`${NAMES[kind]} ${on ? "on" : "off"}`);
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.altKey || event.shiftKey || event.nativeEvent.isComposing) return;
    // Apple: ⌘ only (Ctrl+B moves the caret there). Elsewhere: Ctrl only.
    if (apple ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return;
    const key = event.key.toLowerCase();
    const letter = /^[a-z]$/.test(key) ? key : LETTER_OF_CODE[event.code];
    const kind = letter ? KIND_OF_LETTER[letter] : undefined;
    if (!kind) return;
    event.preventDefault();
    apply(kind);
  }

  return { apply, onKeyDown, apple, status };
}

const KINDS: readonly FormatKind[] = ["bold", "italic", "underline"];
const GLYPH_CLASS: Record<FormatKind, string> = { bold: "font-bold", italic: "italic", underline: UNDERLINE_CLASS };

/**
 * The B, I and U buttons above a description or bio (44px each, the Secondary
 * button's 1.5px stroke, filled on hover), with their shortcuts, which also
 * work while a button has focus. Pressing one doesn't take focus from the
 * textarea (so its selection stays put, on WebKit too); from the keyboard,
 * focus goes back to the textarea with the formatted text selected. What a
 * press did is said in a polite status. The group's name must not contain
 * "Description" or "Bio": the fields are found by those labels.
 */
export default function FormattingToolbar({ controls, formatting }: { controls: string; formatting: TextFormatting }) {
  const { apple, status } = formatting;
  return (
    <>
      <div role="group" aria-label="Format text" onKeyDown={formatting.onKeyDown} className="flex gap-2">
        {KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            aria-label={NAMES[kind]}
            title={`${NAMES[kind]} (${shortcutText(kind, apple)})`}
            aria-keyshortcuts={`${apple ? "Meta" : "Control"}+${LETTERS[kind]}`}
            aria-controls={controls}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => formatting.apply(kind)}
            className="inline-flex size-11 items-center justify-center rounded-control border-control border-foreground text-base text-foreground motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out hover:bg-foreground hover:text-background"
          >
            <span aria-hidden="true" className={GLYPH_CLASS[kind]}>
              {LETTERS[kind]}
            </span>
          </button>
        ))}
      </div>
      {/* aria-live without role="status": the forms have their own status line, and this one only speaks. */}
      <p aria-live="polite" data-format-status="" className="sr-only">
        {status.text && <span key={status.id}>{status.text}</span>}
      </p>
    </>
  );
}
