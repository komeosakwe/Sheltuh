import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo, StyleSheet } from "react-native";
import { confirmSignUpErrorCopy, resendSignUpCodeErrorCopy, signUpErrorCopy } from "~/auth/auth-errors";
import { AuthContext, type AuthContextValue } from "~/auth/AuthProvider";
import { SignInForm } from "~/auth/SignInForm";
import { passwordMissing } from "~/auth/password-hint";
import { SignUpForm, WEEKLY_EMAIL_LABEL } from "~/auth/SignUpForm";
import { VerifyEmailForm } from "~/auth/VerifyEmailForm";
import { fakeAuth } from "./fake-auth";

/** Visible words; field errors under a field are hidden from VoiceOver, which hears them in the field's name. */
const shown = { includeHiddenElements: true } as const;

function withAuth(overrides: Partial<AuthContextValue>, children: React.ReactNode) {
  const auth = fakeAuth({ status: "signed-out" }, overrides);
  return { auth, tree: <AuthContext.Provider value={auth}>{children}</AuthContext.Provider> };
}

beforeEach(() => jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined));
afterEach(() => jest.restoreAllMocks());

describe("creating an account", () => {
  async function renderForm(signUp: AuthContextValue["signUp"] = jest.fn(async () => undefined)) {
    const onCodeSent = jest.fn();
    const { auth, tree } = withAuth({ signUp }, <SignUpForm onCodeSent={onCodeSent} />);
    await render(tree);
    return { auth, onCodeSent };
  }

  async function fill(email: string, password: string) {
    await fireEvent.changeText(screen.getByLabelText(/^Email/), email);
    await fireEvent.changeText(screen.getByLabelText(/^Password/), password);
  }

  const submit = () => fireEvent.press(screen.getByRole("button", { name: "Create account" }));

  it("shows no password rules up front, and says exactly what's missing only after a failed submit", async () => {
    const { auth } = await renderForm();
    expect(screen.queryByText(/characters|uppercase|number/, shown)).toBeNull();
    await submit();
    expect(await screen.findByText("Enter your email", shown)).toBeTruthy();
    expect(screen.getByText("Enter a password", shown)).toBeTruthy();
    expect(screen.queryByText(/characters|uppercase|number/, shown)).toBeNull();
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith("Enter your email");
    // After that failed submit, the password's line says what's missing as they type.
    await fill("fan@example.com", "password");
    expect(screen.getByText("Your password needs an uppercase letter and a number.", shown)).toBeTruthy();
    await submit();
    expect(await screen.findByText("Your password needs an uppercase letter and a number.", shown)).toBeTruthy();
    expect(auth.signUp).not.toHaveBeenCalled();
    // Once said, it follows the typing, then goes when the password is fine.
    await fireEvent.changeText(screen.getByLabelText(/^Password/), "Password");
    expect(screen.getByText("Your password needs a number.", shown)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(/^Password/), "Password1");
    expect(screen.queryByText(/^Your password needs/, shown)).toBeNull();
  });

  it("says nothing while typing before a submit", async () => {
    await renderForm();
    await fill("fan@example.com", "pass");
    expect(screen.queryByText(/^Your password needs/, shown)).toBeNull();
  });

  it("says nothing about a password that meets the rules", async () => {
    const { auth } = await renderForm();
    await fill("fan@example.com", "Correct-horse-1");
    await submit();
    await waitFor(() => expect(auth.signUp).toHaveBeenCalled());
    expect(screen.queryByText(/^Your password needs/, shown)).toBeNull();
  });

  it("names each missing part of a password", () => {
    expect(passwordMissing("")).toBeUndefined();
    expect(passwordMissing("Abcdefg1")).toBeUndefined();
    expect(passwordMissing("abc")).toBe("Your password needs at least 8 characters, an uppercase letter and a number.");
    expect(passwordMissing("ABCDEFG1")).toBe("Your password needs a lowercase letter.");
    expect(passwordMissing("Abc1")).toBe("Your password needs at least 8 characters.");
  });

  it("offers the weekly email unticked, and it can be ticked", async () => {
    const { auth } = await renderForm();
    const box = screen.getByRole("checkbox", { name: WEEKLY_EMAIL_LABEL });
    expect(WEEKLY_EMAIL_LABEL).toBe("Send me what’s on each week");
    expect(box.props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent.press(box);
    expect(screen.getByRole("checkbox", { name: WEEKLY_EMAIL_LABEL }).props.accessibilityState).toMatchObject({ checked: true });
    // It isn't sent with the account (no API stores the consent yet).
    await fill("fan@example.com", "Correct-horse-1");
    await submit();
    await waitFor(() => expect(auth.signUp).toHaveBeenCalledWith("fan@example.com", "Correct-horse-1"));
  });

  it("makes the account with the trimmed email, then goes on to the code step with it", async () => {
    const { auth, onCodeSent } = await renderForm();
    await fill("  fan@example.com ", "Correct-horse-1");
    await submit();
    await waitFor(() => expect(onCodeSent).toHaveBeenCalledWith("fan@example.com"));
    expect(auth.signUp).toHaveBeenCalledWith("fan@example.com", "Correct-horse-1");
  });

  it("says a refusal once, on its field", async () => {
    const { onCodeSent } = await renderForm(jest.fn(async () => Promise.reject(new AuthApiError("User already registered", 422, "user_already_exists"))));
    await fill("fan@example.com", "Correct-horse-1");
    await submit();
    expect(await screen.findByText("There’s already an account with this email. Sign in instead.")).toBeTruthy();
    expect(screen.getByLabelText("Email. There’s already an account with this email. Sign in instead.")).toBeTruthy();
    expect(onCodeSent).not.toHaveBeenCalled();
  });

  it("keeps the terms line with its two links", async () => {
    await renderForm();
    expect(screen.getByText(/^By signing up you agree to the/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Terms of Use" })).toBeTruthy();
    // A2 draws them in the line's grey; the underline is kept as their non-colour cue (WCAG 1.4.1).
    for (const name of ["Terms of Use", "Privacy Policy"]) {
      const style = StyleSheet.flatten(screen.getByRole("link", { name }).props.style);
      expect(style).toMatchObject({ textDecorationLine: "underline" });
      expect(style.color).toBeUndefined();
    }
  });
});

describe("confirming the email", () => {
  async function renderForm(overrides: Partial<AuthContextValue> = {}, initialEmail = "fan@example.com") {
    const { auth, tree } = withAuth(overrides, <VerifyEmailForm initialEmail={initialEmail} onBack={jest.fn()} />);
    await render(tree);
    return auth;
  }

  it("doesn't claim a code was just emailed unless one was (from sign-in it may be an older one)", async () => {
    await renderForm();
    expect(screen.getByText("Enter the code we emailed you, or send a new one.")).toBeTruthy();
    expect(screen.queryByText(/We’ve emailed you a code/)).toBeNull();
    await render(withAuth({}, <VerifyEmailForm initialEmail="fan@example.com" onBack={jest.fn()} codeJustSent />).tree);
    expect(screen.getByText("We’ve emailed you a code. Enter it here to confirm your email.")).toBeTruthy();
  });

  it("calls onConfirmed once the code is accepted", async () => {
    const onConfirmed = jest.fn();
    await render(withAuth({}, <VerifyEmailForm initialEmail="fan@example.com" onBack={jest.fn()} onConfirmed={onConfirmed} />).tree);
    await fireEvent.changeText(screen.getByLabelText("Code"), "123456");
    await fireEvent.press(screen.getByRole("button", { name: "Confirm email" }));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
  });

  it("confirms with the address and the trimmed code", async () => {
    const auth = await renderForm();
    expect(screen.getByDisplayValue("fan@example.com")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Code"), " 123456 ");
    await fireEvent.press(screen.getByRole("button", { name: "Confirm email" }));
    await waitFor(() => expect(auth.confirmSignUp).toHaveBeenCalledWith("fan@example.com", "123456"));
  });

  it("asks for the code before calling Supabase, and says a wrong one on the code field", async () => {
    const auth = await renderForm({
      confirmSignUp: jest.fn(async () => Promise.reject(new AuthApiError("Token has expired or is invalid", 403, "otp_expired"))),
    });
    await fireEvent.press(screen.getByRole("button", { name: "Confirm email" }));
    expect(await screen.findByText("Enter the code", shown)).toBeTruthy();
    expect(auth.confirmSignUp).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText(/^Code/), "000000");
    await fireEvent.press(screen.getByRole("button", { name: "Confirm email" }));
    expect(await screen.findByText("That code is wrong or has expired. Check it, or send a new one.")).toBeTruthy();
    expect(screen.getByLabelText("Code. That code is wrong or has expired. Check it, or send a new one.")).toBeTruthy();
  });

  it("sends a new code to the address in the field, and says so", async () => {
    const auth = await renderForm();
    await fireEvent.press(screen.getByRole("button", { name: "Send a new code" }));
    await waitFor(() => expect(auth.resendSignUpCode).toHaveBeenCalledWith("fan@example.com"));
    expect(await screen.findByText("New code sent.")).toBeTruthy();
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith("New code sent.");
  });

  it("keeps Send a new code focusable while it sends: busy, never disabled, and a second tap sends nothing", async () => {
    let sent: () => void = () => undefined;
    const auth = await renderForm({ resendSignUpCode: jest.fn(() => new Promise<void>((resolve) => (sent = resolve))) });
    await fireEvent.press(screen.getByRole("button", { name: "Send a new code" }));
    const sending = screen.getByRole("button", { name: "Sending…" });
    expect(sending.props.accessibilityState).toMatchObject({ busy: true, disabled: false });
    await fireEvent.press(sending);
    expect(auth.resendSignUpCode).toHaveBeenCalledTimes(1);
    await act(async () => sent());
    expect(await screen.findByRole("button", { name: "Send a new code" })).toBeTruthy();
  });

  it("says New code sent once: announced, the line not a live region too", async () => {
    jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear();
    await renderForm();
    await fireEvent.press(screen.getByRole("button", { name: "Send a new code" }));
    const line = await screen.findByText("New code sent.");
    expect(line.props.accessibilityLiveRegion).toBeUndefined();
    expect(jest.mocked(AccessibilityInfo.announceForAccessibility).mock.calls.filter(([message]) => message === "New code sent.")).toHaveLength(1);
  });

  it("takes a code of at most 10 digits", async () => {
    await renderForm();
    expect(screen.getByLabelText("Code").props.maxLength).toBe(10);
  });

  it("asks for the email before sending a new code when there's none", async () => {
    const auth = await renderForm({}, "");
    await fireEvent.press(screen.getByRole("button", { name: "Send a new code" }));
    expect(await screen.findByText("Enter your email", shown)).toBeTruthy();
    expect(auth.resendSignUpCode).not.toHaveBeenCalled();
  });
});

describe("a fan sign-in refused for an unconfirmed email", () => {
  const unconfirmed = () => Promise.reject(new AuthApiError("Email not confirmed", 400, "email_not_confirmed"));

  async function signIn(onConfirmEmail?: (email: string) => void) {
    const { tree } = withAuth({ signIn: jest.fn(unconfirmed) }, <SignInForm onForgotPassword={jest.fn()} onConfirmEmail={onConfirmEmail} />);
    await render(tree);
    await fireEvent.changeText(screen.getByLabelText(/^Email/), " fan@example.com ");
    await fireEvent.changeText(screen.getByLabelText(/^Password/), "Correct-horse-1");
    await fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
  }

  it("offers the app's own code step, with the address", async () => {
    const onConfirmEmail = jest.fn();
    await signIn(onConfirmEmail);
    expect(await screen.findByText("Confirm your email address first, with the code we emailed you.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("link", { name: "Enter your code" }));
    expect(onConfirmEmail).toHaveBeenCalledWith("fan@example.com");
  });

  it("at the door (no code step), says where to confirm, as before", async () => {
    await signIn();
    expect(await screen.findByText(/on sheltuh\.com\.au\.$/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Enter your code" })).toBeNull();
  });
});

describe("sign-up error copy", () => {
  it.each([
    [signUpErrorCopy(new AuthApiError("Password is known to be weak", 422, "weak_password")), /^Choose a stronger password/, ["password"]],
    [signUpErrorCopy(new AuthApiError("Unable to validate email address: invalid format", 400, "email_address_invalid")), /Check the email address/, ["email"]],
    [signUpErrorCopy(new AuthApiError("Signups not allowed for this instance", 422, "signup_disabled")), /isn’t available right now/, []],
    [signUpErrorCopy(new AuthApiError("captcha verification process failed", 400, "captcha_failed")), /isn’t available right now/, []],
    [signUpErrorCopy(new AuthApiError("Email rate limit exceeded", 429, "over_email_send_rate_limit")), /Too many tries/, []],
    [signUpErrorCopy(new AuthRetryableFetchError("Network request failed", 0)), /Couldn’t reach Sheltüh/, []],
    [signUpErrorCopy(new Error("internal 0x1")), /^Couldn’t create your account\. Try again\.$/, []],
    [confirmSignUpErrorCopy(new AuthApiError("Token has expired or is invalid", 403, "otp_expired")), /That code is wrong or has expired/, ["code"]],
    [confirmSignUpErrorCopy(new Error("internal")), /^Couldn’t confirm your email/, []],
    [resendSignUpCodeErrorCopy(new AuthApiError("captcha protection", 400, undefined)), /isn’t available right now/, []],
    [resendSignUpCodeErrorCopy(new Error("internal")), /^Couldn’t send a new code/, ["email"]],
  ])("%#: %o", (copy, message, fields) => {
    expect(copy.message).toMatch(message);
    expect(copy.fields).toEqual(fields);
  });
});
