import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";
import { signInErrorCopy } from "~/auth/auth-errors";
import { AuthContext, type AuthContextValue } from "~/auth/AuthProvider";
import { SignInForm } from "~/auth/SignInForm";
import { fakeAuth } from "./fake-auth";

async function renderForm(signIn: AuthContextValue["signIn"]) {
  const auth = fakeAuth({ status: "signed-out" }, { signIn });
  const onForgotPassword = jest.fn();
  await render(
    <AuthContext.Provider value={auth}>
      <SignInForm onForgotPassword={onForgotPassword} />
    </AuthContext.Provider>,
  );
  return { onForgotPassword };
}

async function fill(email: string, password: string) {
  await fireEvent.changeText(screen.getByLabelText(/^Email/), email);
  await fireEvent.changeText(screen.getByLabelText(/^Password/), password);
}

/** Visible words; field errors under a field are hidden from VoiceOver, which hears them in the field's name. */
const shown = { includeHiddenElements: true } as const;

const submit = () => fireEvent.press(screen.getByRole("button", { name: "Sign in" }));

describe("sign-in", () => {
  beforeEach(() => jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it("catches empty and malformed fields before calling Supabase, and says them", async () => {
    const signIn = jest.fn();
    await renderForm(signIn);
    await submit();
    expect(await screen.findByText("Enter your email", shown)).toBeTruthy();
    expect(screen.getByText("Enter your password", shown)).toBeTruthy();
    expect(screen.getByLabelText("Email. Enter your email")).toBeTruthy();
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith("Enter your email");

    await fill("not-an-email", "pw");
    await submit();
    expect(await screen.findByText("Enter a valid email", shown)).toBeTruthy();
    expect(signIn).not.toHaveBeenCalled();
  });

  it("clears a field's error as it's edited", async () => {
    await renderForm(jest.fn());
    await submit();
    expect(await screen.findByText("Enter your email", shown)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(/^Email/), "d");
    expect(screen.queryByText("Enter your email", shown)).toBeNull();
    expect(screen.getByText("Enter your password", shown)).toBeTruthy();
  });

  it("signs in with the trimmed email", async () => {
    const signIn = jest.fn(async () => undefined);
    await renderForm(signIn);
    await fill("  door@example.com ", "Secret123");
    await submit();
    await waitFor(() => expect(signIn).toHaveBeenCalledWith("door@example.com", "Secret123"));
  });

  it("says a wrong email or password once, and marks both fields", async () => {
    await renderForm(jest.fn(async () => Promise.reject(new AuthApiError("Invalid login credentials", 400, "invalid_credentials"))));
    await fill("door@example.com", "wrong");
    await submit();
    expect(await screen.findByText("That email and password don’t match.")).toBeTruthy();
    expect(screen.getAllByText("That email and password don’t match.", shown)).toHaveLength(1);
    expect(screen.getByLabelText("Email. That email and password don’t match.")).toBeTruthy();
    expect(screen.getByLabelText("Password. That email and password don’t match.")).toBeTruthy();
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith("That email and password don’t match.");
  });

  it("clears a refused sign-in's error once a credential is edited", async () => {
    await renderForm(jest.fn(async () => Promise.reject(new AuthApiError("Invalid login credentials", 400, "invalid_credentials"))));
    await fill("door@example.com", "wrong");
    await submit();
    expect(await screen.findByText("That email and password don’t match.")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(/^Password/), "wrong2");
    expect(screen.queryByText("That email and password don’t match.", shown)).toBeNull();
    expect(screen.getByLabelText("Email")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
  });

  it("says when Sheltüh can't be reached, without blaming a field", async () => {
    await renderForm(jest.fn(async () => Promise.reject(new AuthRetryableFetchError("Network request failed", 0))));
    await fill("door@example.com", "Secret123");
    await submit();
    expect(await screen.findByText("Couldn’t reach Sheltüh. Check your connection, then try again.")).toBeTruthy();
    expect(screen.getByLabelText("Email")).toBeTruthy();
  });

  it("offers the reset and the legal pages", async () => {
    const { onForgotPassword } = await renderForm(jest.fn());
    await fireEvent.press(screen.getByRole("link", { name: "Forgot password?" }));
    expect(onForgotPassword).toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Terms of Use" })).toBeTruthy();
  });
});

describe("sign-in error copy", () => {
  it.each([
    [new AuthApiError("Email not confirmed", 400, "email_not_confirmed"), /Confirm your email address first/, ["email"]],
    [new AuthApiError("Request rate limit reached", 429, "over_request_rate_limit"), /Too many tries/, []],
    [new AuthApiError("captcha verification process failed", 400, "captcha_failed"), /^Sign-in from the app isn’t available right now\. Sign in on sheltuh\.com\.au\.$/, []],
    [new AuthApiError("captcha protection: request disallowed (timeout-or-duplicate)", 400, undefined), /^Sign-in from the app isn’t available/, []],
    [new AuthApiError("User is banned", 400, "user_banned"), /can’t sign in/, []],
    // Never the error's own words (they could be anything, in any language).
    [new Error("Something internal: stack at 0x1"), /^Couldn’t sign in\. Try again\.$/, []],
  ])("%s", (error, message, fields) => {
    const copy = signInErrorCopy(error);
    expect(copy.message).toMatch(message);
    expect(copy.fields).toEqual(fields);
  });
});
