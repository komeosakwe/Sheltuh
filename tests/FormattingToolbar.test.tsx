// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import FormattingToolbar, { formattingHint, useTextFormatting } from "@/components/dashboard/FormattingToolbar";

const onValue = vi.fn();

/** A labelled textarea with the toolbar and hint, as the editor and the profile form wire it. */
function Harness({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const change = (next: string) => {
    onValue(next);
    setValue(next);
  };
  const formatting = useTextFormatting(ref, change);
  return (
    <div>
      <label htmlFor="text">Description</label>
      <FormattingToolbar controls="text" formatting={formatting} />
      <textarea
        ref={ref}
        id="text"
        value={value}
        aria-describedby="hint"
        onChange={(e) => change(e.target.value)}
        onKeyDown={formatting.onKeyDown}
      />
      <p id="hint">{formattingHint(formatting.apple)}</p>
    </div>
  );
}

function setup(initial: string) {
  render(<Harness initial={initial} />);
  const textarea = screen.getByLabelText("Description") as HTMLTextAreaElement;
  return { textarea, select: (word: string) => textarea.setSelectionRange(initial.indexOf(word), initial.indexOf(word) + word.length) };
}

function selected(textarea: HTMLTextAreaElement): string {
  return textarea.value.slice(textarea.selectionStart, textarea.selectionEnd);
}

/** The toolbar's polite announcement. */
function formatStatus(): HTMLElement {
  const status = document.querySelector<HTMLElement>("[data-format-status]");
  if (!status) throw new Error("no format status");
  expect(status).toHaveAttribute("aria-live", "polite");
  return status;
}

/** Pretends to be a Mac (navigator.platform) until the test ends. */
function onMac() {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
}

afterEach(() => {
  cleanup();
  onValue.mockReset();
  vi.restoreAllMocks();
});

describe("FormattingToolbar", () => {
  it("is a named group of three buttons, each with its name, shortcut and tooltip, controlling the field", () => {
    setup("Four bands.");
    const group = screen.getByRole("group", { name: "Format text" });
    const buttons = within(group).getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["Bold", "Italic", "Underline"]);
    expect(buttons.map((b) => b.textContent)).toEqual(["B", "I", "U"]);
    expect(buttons.map((b) => b.getAttribute("aria-keyshortcuts"))).toEqual(["Control+B", "Control+I", "Control+U"]);
    expect(buttons.map((b) => b.getAttribute("title"))).toEqual(["Bold (Ctrl+B)", "Italic (Ctrl+I)", "Underline (Ctrl+U)"]);
    for (const button of buttons) {
      expect(button).toHaveAttribute("type", "button");
      expect(button).toHaveAttribute("aria-controls", "text");
      expect(button).toHaveClass("size-11");
    }
    expect(group).toHaveClass("gap-2");
    // The field keeps its own name: the group's doesn't say "Description".
    expect(screen.getAllByLabelText(/Description/)).toHaveLength(1);
    expect(screen.getByLabelText("Description")).toHaveAccessibleDescription(
      "Select words, then choose Bold, Italic or Underline (Ctrl+B, I, U). Stars and underscores in the text set the style.",
    );
  });

  it("on a Mac: ⌘ in the shortcuts, the tooltips and the hint", () => {
    onMac();
    setup("Four bands.");
    const bold = screen.getByRole("button", { name: "Bold" });
    expect(bold).toHaveAttribute("aria-keyshortcuts", "Meta+B");
    expect(bold).toHaveAttribute("title", "Bold (⌘B)");
    expect(screen.getByLabelText("Description")).toHaveAccessibleDescription(/\(⌘B, I, U\)/);
  });

  it("keeps the textarea's focus and selection when a button is pressed (mousedown does nothing)", () => {
    setup("Four bands.");
    expect(fireEvent.mouseDown(screen.getByRole("button", { name: "Bold" }))).toBe(false);
  });

  it("wraps the selected word, focuses the field with the word selected, and says what it did", () => {
    const { textarea, select } = setup("Four bands, one room.");
    select("bands");
    screen.getByRole("button", { name: "Bold" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(textarea).toHaveValue("Four **bands**, one room.");
    expect(textarea).toHaveFocus();
    expect(selected(textarea)).toBe("bands");
    expect(formatStatus()).toHaveTextContent("Bold on");

    // Italic on top makes three stars; Bold again takes bold off.
    fireEvent.click(screen.getByRole("button", { name: "Italic" }));
    expect(textarea).toHaveValue("Four ***bands***, one room.");
    expect(formatStatus()).toHaveTextContent("Italic on");
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(textarea).toHaveValue("Four *bands*, one room.");
    expect(formatStatus()).toHaveTextContent("Bold off");
    fireEvent.click(screen.getByRole("button", { name: "Underline" }));
    expect(textarea).toHaveValue("Four *__bands__*, one room.");
    expect(selected(textarea)).toBe("bands");
    expect(onValue).toHaveBeenLastCalledWith("Four *__bands__*, one room.");
  });

  it("formats with Ctrl and B, I or U (not ⌘, off a Mac), and keeps the browser's own shortcut from running", () => {
    const { textarea, select } = setup("Doors at seven.");
    select("seven");
    expect(fireEvent.keyDown(textarea, { key: "b", ctrlKey: true })).toBe(false);
    expect(textarea).toHaveValue("Doors at **seven**.");
    expect(fireEvent.keyDown(textarea, { key: "I", ctrlKey: true })).toBe(false);
    expect(textarea).toHaveValue("Doors at ***seven***.");
    expect(fireEvent.keyDown(textarea, { key: "u", ctrlKey: true })).toBe(false);
    expect(textarea).toHaveValue("Doors at ***__seven__***.");
    expect(fireEvent.keyDown(textarea, { key: "u", metaKey: true })).toBe(true);
    expect(textarea).toHaveValue("Doors at ***__seven__***.");
  });

  it("on a Mac, ⌘ only: Ctrl+B is left to the system", () => {
    onMac();
    const { textarea, select } = setup("Doors at seven.");
    select("seven");
    expect(fireEvent.keyDown(textarea, { key: "b", ctrlKey: true })).toBe(true);
    expect(textarea).toHaveValue("Doors at seven.");
    expect(fireEvent.keyDown(textarea, { key: "b", metaKey: true })).toBe(false);
    expect(textarea).toHaveValue("Doors at **seven**.");
  });

  it("works on other keyboard layouts by the key's place (KeyB), but not when a Latin layout puts another letter there", () => {
    const { textarea, select } = setup("Doors at seven.");
    select("seven");
    expect(fireEvent.keyDown(textarea, { key: "и", code: "KeyB", ctrlKey: true })).toBe(false);
    expect(textarea).toHaveValue("Doors at **seven**.");
    // Dvorak: the key in B's place types "x".
    expect(fireEvent.keyDown(textarea, { key: "x", code: "KeyB", ctrlKey: true })).toBe(true);
    expect(textarea).toHaveValue("Doors at **seven**.");
  });

  it("takes the shortcuts while a toolbar button has focus too", () => {
    const { textarea, select } = setup("Doors at seven.");
    select("seven");
    const italic = screen.getByRole("button", { name: "Italic" });
    italic.focus();
    expect(fireEvent.keyDown(italic, { key: "i", ctrlKey: true })).toBe(false);
    expect(textarea).toHaveValue("Doors at *seven*.");
    expect(textarea).toHaveFocus();
  });

  it("leaves other keys alone: with Shift or Alt, without Ctrl, other letters, or while composing", () => {
    const { textarea, select } = setup("Doors at seven.");
    select("seven");
    expect(fireEvent.keyDown(textarea, { key: "B", ctrlKey: true, shiftKey: true })).toBe(true);
    expect(fireEvent.keyDown(textarea, { key: "b", ctrlKey: true, altKey: true })).toBe(true);
    expect(fireEvent.keyDown(textarea, { key: "b" })).toBe(true);
    expect(fireEvent.keyDown(textarea, { key: "z", ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(textarea, { key: "b", ctrlKey: true, isComposing: true })).toBe(true);
    expect(textarea).toHaveValue("Doors at seven.");
    expect(onValue).not.toHaveBeenCalled();
  });

  it("inserts like typing where the browser can (so its undo works), without setting the value again", () => {
    const { textarea, select } = setup("Doors at seven.");
    select("seven");
    // What a browser's insertText does: replaces the selection and fires input.
    const execCommand = vi.fn((command: string, _ui?: boolean, text?: string) => {
      if (command !== "insertText") return false;
      const { selectionStart, selectionEnd, value } = textarea;
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setValue?.call(textarea, value.slice(0, selectionStart) + (text ?? "") + value.slice(selectionEnd));
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    });
    Object.defineProperty(document, "execCommand", { value: execCommand, configurable: true });
    try {
      act(() => {
        fireEvent.click(screen.getByRole("button", { name: "Underline" }));
      });
      expect(execCommand).toHaveBeenCalledWith("insertText", false, "__seven__");
      expect(textarea).toHaveValue("Doors at __seven__.");
      // Once, from the input event: no second set.
      expect(onValue).toHaveBeenCalledTimes(1);
      expect(selected(textarea)).toBe("seven");
    } finally {
      Reflect.deleteProperty(document, "execCommand");
    }
  });

  it("does nothing with a caret that isn't on a word (after a full stop), and says to select words", () => {
    const { textarea } = setup("Doors at seven. ");
    textarea.setSelectionRange(16, 16);
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(textarea).toHaveValue("Doors at seven. ");
    expect(onValue).not.toHaveBeenCalled();
    expect(formatStatus()).toHaveTextContent("Select words to format first.");
  });

  it("changes nothing where stars typed beside the selection would join the markers, and says why", () => {
    const { textarea, select } = setup("A 5* hotel");
    select("5*");
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(textarea).toHaveValue("A 5* hotel");
    expect(formatStatus()).toHaveTextContent("Can't format that: stars or underscores are in the way.");
  });
});
