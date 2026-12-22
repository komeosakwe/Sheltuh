import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { AccessibilityInfo, Keyboard, Text, TextInput } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthContext } from "~/auth/AuthProvider";
import { ResetPasswordForm } from "~/auth/ResetPasswordForm";
import { SignInForm } from "~/auth/SignInForm";
import { ManualEntry } from "~/door/ManualEntry";
import { UndoSheet } from "~/door/UndoSheet";
import type { UndoTarget } from "~/shared";
import { keyboardBehaviorFor, keyboardDismissModeFor, Screen } from "~/ui/Screen";
import { EARLIER } from "./door-fixtures";
import { fakeAuth } from "./fake-auth";

/**
 * The on-screen keyboard: what each field asks for (keyboard, autofill, return key), where Return goes, and that a
 * screen's taps and drags work with the keyboard up. Where the keyboard actually lands is for a real phone.
 */

function wrapped(node: ReactElement) {
  return (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 320, height: 568 }, insets: { top: 20, left: 0, right: 0, bottom: 0 } }}>
      {node}
    </SafeAreaProvider>
  );
}

type Element = ReturnType<typeof screen.getByText>;

/** The nearest host element above `node` that has `prop` (the scroll view, for its keyboard props). */
function ancestorWith(node: Element, prop: string): Element {
  let current: Element | null = node;
  while (current && !(prop in current.props)) current = current.parent;
  if (!current) throw new Error(`No element above with ${prop}`);
  return current;
}

/** The accessibility label of each field `focus()` was called on, in order. */
function focusedFields(focus: jest.SpyInstance): unknown[] {
  return focus.mock.contexts.map((field: { props?: { accessibilityLabel?: string } }) => field.props?.accessibilityLabel);
}

beforeEach(() => {
  jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
  jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe("a screen with the keyboard up", () => {
  it("lets a tap on a button work first time, and a drag put the keyboard away", async () => {
    await render(
      wrapped(
        <Screen>
          <Text>Inside</Text>
        </Screen>,
      ),
    );
    const scroll = ancestorWith(screen.getByText("Inside"), "keyboardShouldPersistTaps");
    expect(scroll.props.keyboardShouldPersistTaps).toBe("handled");
    // Jest runs as iOS: the scroll view's own insets move the focused field clear.
    expect(scroll.props.keyboardDismissMode).toBe("interactive");
    expect(scroll.props.automaticallyAdjustKeyboardInsets).toBe(true);
  });

  it("pads itself up on Android (edge to edge, the window doesn't shrink); iOS leaves it to the scroll view", () => {
    expect(keyboardBehaviorFor("android")).toBe("padding");
    expect(keyboardBehaviorFor("ios")).toBeUndefined();
    expect(keyboardDismissModeFor("android")).toBe("on-drag");
    expect(keyboardDismissModeFor("ios")).toBe("interactive");
  });
});

describe("sign in with the keyboard", () => {
  async function renderSignIn() {
    const auth = fakeAuth({ status: "signed-out" });
    await render(
      <AuthContext.Provider value={auth}>
        <SignInForm onForgotPassword={jest.fn()} />
      </AuthContext.Provider>,
    );
    return auth;
  }

  it("asks for an email keyboard and the keychain's account and password", async () => {
    await renderSignIn();
    expect(screen.getByLabelText("Email").props).toMatchObject({
      keyboardType: "email-address",
      autoCapitalize: "none",
      autoCorrect: false,
      autoComplete: "email",
      textContentType: "username",
      returnKeyType: "next",
      submitBehavior: "submit",
    });
    expect(screen.getByLabelText("Password").props).toMatchObject({
      secureTextEntry: true,
      autoCapitalize: "none",
      autoComplete: "current-password",
      textContentType: "password",
      returnKeyType: "go",
      submitBehavior: "blurAndSubmit",
    });
  });

  it("Next goes from email to password, and Go signs in", async () => {
    const focus = jest.spyOn(TextInput.prototype, "focus").mockClear();
    const auth = await renderSignIn();
    await fireEvent.changeText(screen.getByLabelText("Email"), "door@example.com");
    await fireEvent(screen.getByLabelText("Email"), "submitEditing");
    expect(focusedFields(focus)).toEqual(["Password"]);
    expect(auth.signIn).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByLabelText("Password"), "correct horse");
    await fireEvent(screen.getByLabelText("Password"), "submitEditing");
    expect(auth.signIn).toHaveBeenCalledWith("door@example.com", "correct horse");
  });

  it("Go with a field missing goes back to that field", async () => {
    const focus = jest.spyOn(TextInput.prototype, "focus").mockClear();
    const auth = await renderSignIn();
    await fireEvent.changeText(screen.getByLabelText("Email"), "door@example.com");
    await fireEvent(screen.getByLabelText("Password"), "submitEditing");
    expect(focusedFields(focus)).toEqual(["Password. Enter your password"]);
    expect(auth.signIn).not.toHaveBeenCalled();
  });
});

describe("password reset with the keyboard", () => {
  it("Send asks for the code; the new password is offered as a new one, and Go sets it", async () => {
    const focus = jest.spyOn(TextInput.prototype, "focus").mockClear();
    const auth = fakeAuth({ status: "signed-out" });
    await render(
      <AuthContext.Provider value={auth}>
        <ResetPasswordForm onDone={jest.fn()} onBack={jest.fn()} />
      </AuthContext.Provider>,
    );
    expect(screen.getByLabelText("Email").props).toMatchObject({
      keyboardType: "email-address",
      autoCapitalize: "none",
      autoComplete: "email",
      returnKeyType: "send",
      submitBehavior: "blurAndSubmit",
    });
    await fireEvent.changeText(screen.getByLabelText("Email"), "door@example.com");
    await fireEvent(screen.getByLabelText("Email"), "submitEditing");
    expect(auth.requestPasswordReset).toHaveBeenCalledWith("door@example.com");
    await screen.findByText("Code sent to door@example.com.");

    expect(screen.getByLabelText("Reset code").props).toMatchObject({ textContentType: "oneTimeCode", autoComplete: "one-time-code" });
    expect(screen.getByLabelText("New password").props).toMatchObject({
      secureTextEntry: true,
      textContentType: "newPassword",
      autoComplete: "new-password",
      returnKeyType: "go",
      submitBehavior: "blurAndSubmit",
    });
    await fireEvent.changeText(screen.getByLabelText("Reset code"), "123456");
    await fireEvent(screen.getByLabelText("Reset code"), "submitEditing");
    expect(focusedFields(focus)).toEqual(["New password"]);
    await fireEvent.changeText(screen.getByLabelText("New password"), "A much longer passphrase 42");
    await fireEvent(screen.getByLabelText("New password"), "submitEditing");
    expect(auth.confirmPasswordReset).toHaveBeenCalledWith("door@example.com", "123456", "A much longer passphrase 42");
  });
});

describe("typing a code at the door", () => {
  it("asks for capitals with no corrections, and a code-sized field", async () => {
    await render(wrapped(<ManualEntry busy={false} onSubmit={jest.fn()} />));
    expect(screen.getByLabelText("Type a code").props).toMatchObject({
      autoCapitalize: "characters",
      autoCorrect: false,
      spellCheck: false,
      autoComplete: "off",
      maxLength: 20,
      returnKeyType: "go",
      submitBehavior: "submit",
    });
  });

  it("Enter checks the code and puts the keyboard away, so the result can be seen", async () => {
    jest.spyOn(Keyboard, "isVisible").mockReturnValue(true);
    const dismiss = jest.spyOn(Keyboard, "dismiss").mockImplementation(() => undefined);
    const onSubmit = jest.fn(async () => "verified" as const);
    await render(wrapped(<ManualEntry busy={false} onSubmit={onSubmit} />));
    await fireEvent.changeText(screen.getByLabelText("Type a code"), "7kqm 2hxd");
    await fireEvent(screen.getByLabelText("Type a code"), "submitEditing");
    expect(onSubmit).toHaveBeenCalledWith("7KQM-2HXD");
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Type a code").props.value).toBe("");
  });

  it("keeps the keyboard up for a code that isn't one, back in the field", async () => {
    jest.spyOn(Keyboard, "isVisible").mockReturnValue(true);
    const dismiss = jest.spyOn(Keyboard, "dismiss").mockImplementation(() => undefined);
    const focus = jest.spyOn(TextInput.prototype, "focus").mockClear();
    const onSubmit = jest.fn();
    await render(wrapped(<ManualEntry busy={false} onSubmit={onSubmit} />));
    await fireEvent.changeText(screen.getByLabelText("Type a code"), "hello");
    await fireEvent(screen.getByLabelText("Type a code"), "submitEditing");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(dismiss).not.toHaveBeenCalled();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("leaves a hardware keyboard's field alone when no on-screen keyboard is up", async () => {
    jest.spyOn(Keyboard, "isVisible").mockReturnValue(false);
    const dismiss = jest.spyOn(Keyboard, "dismiss").mockImplementation(() => undefined);
    const onSubmit = jest.fn(async () => "verified" as const);
    await render(wrapped(<ManualEntry busy={false} onSubmit={onSubmit} />));
    await fireEvent.changeText(screen.getByLabelText("Type a code"), "7KQM-2HXD");
    await fireEvent(screen.getByLabelText("Type a code"), "submitEditing");
    expect(onSubmit).toHaveBeenCalledWith("7KQM-2HXD");
    expect(dismiss).not.toHaveBeenCalled();
  });
});

describe("the undo sheet with the keyboard", () => {
  const target: UndoTarget = { checkInId: "c1", at: EARLIER, codeLast4: "2HXD", ticketTypeName: "General admission" };

  it("Done sends the reason; a suggestion works first tap with the keyboard up", async () => {
    const onSubmit = jest.fn(async () => ({ ok: true as const }));
    await render(wrapped(<UndoSheet target={target} onClose={jest.fn()} onSubmit={onSubmit} onSignIn={jest.fn()} />));
    const reason = screen.getByLabelText("Reason");
    expect(reason.props).toMatchObject({ returnKeyType: "done", submitBehavior: "blurAndSubmit" });
    expect(ancestorWith(reason, "keyboardShouldPersistTaps").props.keyboardShouldPersistTaps).toBe("handled");

    await fireEvent.changeText(reason, "Scanned twice");
    await fireEvent(screen.getByLabelText("Reason"), "submitEditing");
    expect(onSubmit).toHaveBeenCalledWith(target, "Scanned twice");
  });

  it("Done with too short a reason says so and sends nothing", async () => {
    const onSubmit = jest.fn();
    await render(wrapped(<UndoSheet target={target} onClose={jest.fn()} onSubmit={onSubmit} onSignIn={jest.fn()} />));
    await fireEvent.changeText(screen.getByLabelText("Reason"), "x");
    await fireEvent(screen.getByLabelText("Reason"), "submitEditing");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Reason. Give a reason of at least 3 characters.")).toBeTruthy();
  });
});
