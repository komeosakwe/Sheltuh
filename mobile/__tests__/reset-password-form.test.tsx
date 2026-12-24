import { AuthApiError } from "@supabase/supabase-js";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";
import { AuthContext, type AuthContextValue } from "~/auth/AuthProvider";
import { ResetPasswordForm } from "~/auth/ResetPasswordForm";
import { fakeAuth } from "./fake-auth";

/** Visible words; field errors under a field are hidden from VoiceOver, which hears them in the field's name. */
const shown = { includeHiddenElements: true } as const;

async function renderForm(overrides: Partial<AuthContextValue> = {}) {
  const auth = fakeAuth({ status: "signed-out" }, overrides);
  const onDone = jest.fn();
  const onBack = jest.fn();
  const view = await render(
    <AuthContext.Provider value={auth}>
      <ResetPasswordForm onDone={onDone} onBack={onBack} />
    </AuthContext.Provider>,
  );
  return { auth, onDone, onBack, view };
}

async function toConfirmStep() {
  await fireEvent.changeText(screen.getByLabelText(/^Email/), " door@example.com ");
  await fireEvent.press(screen.getByRole("button", { name: "Send reset code" }));
  await screen.findByText("Code sent to door@example.com.");
}

async function confirm(code: string, password: string) {
  await fireEvent.changeText(screen.getByLabelText(/^Reset code/), code);
  await fireEvent.changeText(screen.getByLabelText(/^New password/), password);
  await fireEvent.press(screen.getByRole("button", { name: "Reset password" }));
}

describe("password reset form", () => {
  beforeEach(() => jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it("sends a code to the trimmed address, then sets the password and is done", async () => {
    const { auth, onDone } = await renderForm();
    await toConfirmStep();
    expect(auth.requestPasswordReset).toHaveBeenCalledWith("door@example.com");
    // No rules up front: they're said only after a try that misses them.
    expect(screen.queryByText(/characters/, shown)).toBeNull();
    await confirm(" 123456 ", "NewSecret1");
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(auth.confirmPasswordReset).toHaveBeenCalledWith("door@example.com", "123456", "NewSecret1");
  });

  it("checks the fields with the web's rules before calling Supabase, and clears a field's error as it's edited", async () => {
    const { auth } = await renderForm();
    await fireEvent.press(screen.getByRole("button", { name: "Send reset code" }));
    expect(await screen.findByText("Enter your email", shown)).toBeTruthy();
    expect(auth.requestPasswordReset).not.toHaveBeenCalled();
    await toConfirmStep();
    await confirm("", "short");
    expect(await screen.findByText("Enter the reset code", shown)).toBeTruthy();
    expect(screen.getByText("Your password needs at least 8 characters, an uppercase letter and a number.", shown)).toBeTruthy();
    expect(auth.confirmPasswordReset).not.toHaveBeenCalled();
    // As they type, it says what's still missing, then goes.
    await fireEvent.changeText(screen.getByLabelText(/^New password/), "shortPass");
    expect(screen.getByText("Your password needs a number.", shown)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(/^New password/), "shortPass1");
    expect(screen.queryByText(/^Your password needs/, shown)).toBeNull();
    await fireEvent.changeText(screen.getByLabelText(/^Reset code/), "1");
    expect(screen.queryByText("Enter the reset code", shown)).toBeNull();
  });

  it("says a refused password in fixed words, on the password field, and lets the retry go", async () => {
    const confirmPasswordReset = jest
      .fn()
      .mockRejectedValueOnce(new AuthApiError("Password is known to be weak and easy to guess", 422, "weak_password"))
      .mockResolvedValueOnce(undefined);
    const { onDone } = await renderForm({ confirmPasswordReset });
    await toConfirmStep();
    await confirm("123456", "Password1");
    const message = "Choose a stronger password: 8+ characters, uppercase letter, lowercase letter, number, and not a common one.";
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByLabelText(`New password. ${message}`)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(/^New password/), "L0nger-and-rarer");
    await fireEvent.press(screen.getByRole("button", { name: "Reset password" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(confirmPasswordReset).toHaveBeenLastCalledWith("door@example.com", "123456", "L0nger-and-rarer");
  });

  it("clears the service's error about a field once that field is edited, and keeps one about another", async () => {
    const confirmPasswordReset = jest.fn().mockRejectedValue(new AuthApiError("Token has expired or is invalid", 403, "otp_expired"));
    await renderForm({ confirmPasswordReset });
    await toConfirmStep();
    await confirm("123456", "NewSecret1");
    const expired = "That code is wrong or has expired. Check it, or ask for a new one.";
    expect(await screen.findByText(expired)).toBeTruthy();
    // The new password isn't what the error is about: it stays.
    await fireEvent.changeText(screen.getByLabelText(/^New password/), "NewSecret2");
    expect(screen.getByText(expired)).toBeTruthy();
    expect(screen.getByLabelText(`Reset code. ${expired}`)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(/^Reset code/), "654321");
    expect(screen.queryByText(expired, shown)).toBeNull();
    expect(screen.getByLabelText("Reset code")).toBeTruthy();
  });

  it("doesn't go on to sign-in when the screen has left before the new password was set", async () => {
    let finish: () => void = () => undefined;
    const confirmPasswordReset = jest.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const { onDone, view } = await renderForm({ confirmPasswordReset });
    await toConfirmStep();
    await confirm("123456", "NewSecret1");
    await view.unmount();
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onDone).not.toHaveBeenCalled();
  });

  it("explains a CAPTCHA refusal and points to the website", async () => {
    await renderForm({ requestPasswordReset: jest.fn().mockRejectedValue(new AuthApiError("captcha verification process failed", 400, "captcha_failed")) });
    await fireEvent.changeText(screen.getByLabelText(/^Email/), "door@example.com");
    await fireEvent.press(screen.getByRole("button", { name: "Send reset code" }));
    expect(await screen.findByText("Password reset from the app isn’t available right now. Reset it on sheltuh.com.au.")).toBeTruthy();
  });

  it("ends the checked code on Send a new code, never while busy, and when the screen goes", async () => {
    let finish: () => void = () => undefined;
    const confirmPasswordReset = jest.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const { auth, view } = await renderForm({ confirmPasswordReset });
    await toConfirmStep();
    await confirm("123456", "NewSecret1");
    const sendNew = screen.getByRole("button", { name: "Send a new code" });
    expect(sendNew.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(sendNew);
    expect(screen.getByText("Code sent to door@example.com.")).toBeTruthy();
    expect(auth.endPasswordReset).not.toHaveBeenCalled();

    finish();
    await waitFor(() => expect(screen.getByRole("button", { name: "Send a new code" }).props.accessibilityState).toMatchObject({ disabled: false }));
    await fireEvent.press(screen.getByRole("button", { name: "Send a new code" }));
    expect(await screen.findByRole("button", { name: "Send reset code" })).toBeTruthy();
    expect(auth.endPasswordReset).toHaveBeenCalledTimes(1);

    await view.unmount();
    expect(auth.endPasswordReset).toHaveBeenCalledTimes(2);
  });
});
