import { fireEvent, render, screen } from "@testing-library/react-native";
import { createRef } from "react";
import { StyleSheet, type TextInputInstance } from "react-native";
import { PaletteScope } from "~/theme/palette";
import { brand, dark, strokeControl } from "~/theme/tokens";
import { TextField } from "~/ui/TextField";

/** The box around the input: its stroke is what a fan sees as the field. */
function boxStyle() {
  const input = screen.getByLabelText(/^Email/);
  return StyleSheet.flatten(input.parent?.props.style);
}

describe("TextField (App v8 A2–A6)", () => {
  it("puts its mono label inside the 1.5pt white stroke, orange and 2pt while focused, and keeps the padding steady", async () => {
    const ref = createRef<TextInputInstance>();
    await render(
      <PaletteScope palette={dark}>
        <TextField ref={ref} label="Email" value="" onChangeText={() => undefined} />
      </PaletteScope>,
    );
    const input = screen.getByLabelText("Email");
    // The label is drawn, but the input says it (once).
    expect(screen.getByText("Email", { includeHiddenElements: true }).props.accessibilityElementsHidden).toBe(true);
    expect(boxStyle()).toMatchObject({ borderColor: dark.foreground, borderWidth: strokeControl, minHeight: 58, paddingHorizontal: 16 });
    await fireEvent(input, "focus");
    expect(boxStyle()).toMatchObject({ borderColor: brand.signal, borderWidth: 2, paddingHorizontal: 16 + strokeControl - 2 });
    await fireEvent(input, "blur");
    expect(boxStyle()).toMatchObject({ borderColor: dark.foreground, borderWidth: strokeControl });
    // The form's ref still reaches the input (to focus a field with an error).
    expect(ref.current).not.toBeNull();
  });

  it("marks an error on the stroke and says it with the name", async () => {
    await render(
      <PaletteScope palette={dark}>
        <TextField label="Email" value="x" onChangeText={() => undefined} error="Enter a valid email" />
      </PaletteScope>,
    );
    expect(screen.getByLabelText("Email. Enter a valid email")).toBeTruthy();
    expect(boxStyle()).toMatchObject({ borderColor: dark.danger, borderWidth: strokeControl });
  });

  it("passes focus and blur on to the form", async () => {
    const onFocus = jest.fn();
    const onBlur = jest.fn();
    await render(
      <PaletteScope palette={dark}>
        <TextField label="Email" value="" onChangeText={() => undefined} onFocus={onFocus} onBlur={onBlur} />
      </PaletteScope>,
    );
    await fireEvent(screen.getByLabelText("Email"), "focus");
    await fireEvent(screen.getByLabelText("Email"), "blur");
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(onBlur).toHaveBeenCalledTimes(1);
  });
});
