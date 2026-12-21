// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fieldsForAuthError } from "@/components/auth/AuthField";
import ForgotPasswordForm from "@/components/auth/ForgotPasswordForm";
import InlineReauth from "@/components/auth/InlineReauth";
import LoginForm from "@/components/auth/LoginForm";
import SignupForm from "@/components/auth/SignupForm";
import VerifyForm from "@/components/auth/VerifyForm";
import { ApiError } from "@/lib/api/client";
import { SessionAlreadyEndedError, SignOutEverywhereError, type AuthContextValue } from "@/lib/auth/AuthContext";
import { NEWSLETTER_INTENT_MAX_AGE_MS, rememberNewsletterIntent } from "@/lib/auth/newsletter-intent";
import { dismissNewsletterOptInNotice, resetNewsletterOptInNoticeForTests } from "@/lib/auth/newsletter-optin-notice";
import NewsletterOptInNotice from "@/components/auth/NewsletterOptInNotice";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

/*
 * The sign-in, sign-up, verify and reset forms (WCAG 3.3.1, 3.3.3, 4.1.2,
 * 2.5.8): required fields are checked before Supabase is called, focus goes
 * to the first invalid field, which is aria-invalid and described by its
 * error, submit buttons stay focusable while busy, and the small text links
 * are 44px tap targets.
 */

const track = vi.fn();
vi.mock("@/lib/analytics", () => ({ track: (...args: unknown[]) => track(...args) }));

const setMyNewsletter = vi.fn();
vi.mock("@/lib/api/newsletter", () => ({ setMyNewsletter: (...args: unknown[]) => setMyNewsletter(...args) }));

const push = vi.fn();
let searchParams = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => searchParams,
}));

afterEach(() => {
  cleanup();
  push.mockReset();
  track.mockReset();
  setMyNewsletter.mockReset();
  searchParams = new URLSearchParams();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

function renderWith(ui: ReactElement, overrides: Partial<AuthContextValue> = {}) {
  const auth = fakeAuthValue({ status: "signed-out", ...overrides });
  render(<FakeAuthProvider value={auth}>{ui}</FakeAuthProvider>);
  return auth;
}

/** The field's own error line, read through its aria-describedby. */
function describedBy(input: HTMLElement): string {
  return (input.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" | ");
}

const pending = () => new Promise<undefined>(() => {});

describe("usage analytics events from the forms", () => {
  function signInWith(overrides: Partial<AuthContextValue>) {
    renderWith(<LoginForm />, overrides);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "mia@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  }

  it("signed_in is sent once when the password sign-in works, with the method and nothing about the person", async () => {
    signInWith({ signIn: vi.fn().mockResolvedValue(undefined) });
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith("signed_in", { signin_method: "password" });
    expect(JSON.stringify(track.mock.calls)).not.toContain("mia@example.com");
  });

  it("signed_in is not sent when the sign-in fails", async () => {
    signInWith({ signIn: vi.fn().mockRejectedValue(new Error("Invalid login credentials")) });
    await screen.findByRole("alert");
    expect(track).not.toHaveBeenCalled();
  });

  it("sign_up_completed is sent once the emailed code is confirmed, not when it is refused", async () => {
    searchParams = new URLSearchParams({ email: "mia@example.com" });
    renderWith(<VerifyForm />, { confirmSignUp: vi.fn().mockRejectedValue(new Error("Token has expired or is invalid")) });
    fireEvent.change(screen.getByLabelText(/code/i), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: /verify|confirm/i }));
    await screen.findByRole("alert");
    expect(track).not.toHaveBeenCalled();
    cleanup();
    renderWith(<VerifyForm />, { confirmSignUp: vi.fn().mockResolvedValue(undefined) });
    fireEvent.change(screen.getByLabelText(/code/i), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: /verify|confirm/i }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith("sign_up_completed", { signup_method: "email" });
  });
});

describe("LoginForm", () => {
  it("checks for an empty email and password before calling Supabase, and focuses the first", async () => {
    const auth = renderWith(<LoginForm />);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    const email = screen.getByLabelText("Email");
    const password = screen.getByLabelText("Password");
    await waitFor(() => expect(document.activeElement).toBe(email));
    expect(auth.signIn).not.toHaveBeenCalled();
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(describedBy(email)).toBe("Enter your email");
    expect(password).toHaveAttribute("aria-invalid", "true");
    expect(describedBy(password)).toBe("Enter your password");

    // Fixing the email leaves only the password: focus goes there.
    fireEvent.change(email, { target: { value: "mia@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(document.activeElement).toBe(password));
    expect(email).not.toHaveAttribute("aria-invalid");
    expect(auth.signIn).not.toHaveBeenCalled();
  });

  it("a wrong email or password marks both fields, described by the error, and focuses the email", async () => {
    renderWith(<LoginForm />, { signIn: vi.fn().mockRejectedValue(new Error("Invalid login credentials")) });
    const email = screen.getByLabelText("Email");
    const password = screen.getByLabelText("Password");
    fireEvent.change(email, { target: { value: "mia@example.com" } });
    fireEvent.change(password, { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid login credentials");
    for (const field of [email, password]) {
      expect(field).toHaveAttribute("aria-invalid", "true");
      expect(describedBy(field)).toBe("Invalid login credentials");
    }
    await waitFor(() => expect(document.activeElement).toBe(email));
  });

  it("a connection failure is shown but marks no field", async () => {
    renderWith(<LoginForm />, { signIn: vi.fn().mockRejectedValue(new Error("Failed to fetch")) });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "mia@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "hunter22" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Failed to fetch");
    expect(screen.getByLabelText("Email")).not.toHaveAttribute("aria-invalid");
  });

  it("Continue is busy while it works, not disabled, so it keeps focus, and a second press does nothing", async () => {
    const auth = renderWith(<LoginForm />, { signIn: vi.fn(pending) });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "mia@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "hunter22" } });
    const button = screen.getByRole("button", { name: "Continue" });
    button.focus();
    fireEvent.click(button);

    const busy = await screen.findByRole("button", { name: "Signing in…" });
    expect(busy).toBe(button);
    expect(busy).not.toBeDisabled();
    expect(busy).toHaveAttribute("aria-disabled", "true");
    expect(document.activeElement).toBe(busy);
    fireEvent.click(busy);
    fireEvent.submit(busy.closest("form") as HTMLFormElement);
    expect(auth.signIn).toHaveBeenCalledTimes(1);
  });

  it("Forgot password? is a 44px tap target", () => {
    renderWith(<LoginForm />);
    expect(screen.getByRole("link", { name: "Forgot password?" })).toHaveClass("inline-flex", "min-h-11", "items-center");
  });
});

describe("SignupForm", () => {
  it("has no confirm field, and checks every field before calling Supabase, focusing the first invalid one", async () => {
    const auth = renderWith(<SignupForm />);
    expect(screen.queryByLabelText(/confirm/i)).toBeNull();
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "mia@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "short" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign up" }));

    const password = screen.getByLabelText("Password");
    await waitFor(() => expect(document.activeElement).toBe(password));
    expect(password).toHaveAttribute("aria-invalid", "true");
    // Its error first, then the live checklist.
    expect(describedBy(password)).toMatch(/^Password doesn't meet the requirements\. \| .*8\+ characters/);
    expect(screen.getByLabelText("Email")).not.toHaveAttribute("aria-invalid");
    expect(auth.signUp).not.toHaveBeenCalled();
  });

  it("shows an email format error on blur, and clears it once fixed", () => {
    renderWith(<SignupForm />);
    const email = screen.getByLabelText("Email");
    fireEvent.change(email, { target: { value: "mia@" } });
    fireEvent.blur(email);
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(describedBy(email)).toBe("Enter a valid email");
    fireEvent.change(email, { target: { value: "mia@example.com" } });
    expect(email).not.toHaveAttribute("aria-invalid");
  });

  it("doesn't scold an empty field on blur, but does on submit (email first)", async () => {
    renderWith(<SignupForm />);
    fireEvent.blur(screen.getByLabelText("Email"));
    fireEvent.blur(screen.getByLabelText("Password"));
    expect(screen.getByLabelText("Email")).not.toHaveAttribute("aria-invalid");
    fireEvent.click(screen.getByRole("button", { name: "Sign up" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Email")));
    expect(describedBy(screen.getByLabelText("Email"))).toBe("Enter your email");
    expect(describedBy(screen.getByLabelText("Password"))).toMatch(/^Enter your password/);
  });

  it("shows a password rules error on blur", () => {
    renderWith(<SignupForm />);
    const password = screen.getByLabelText("Password");
    fireEvent.change(password, { target: { value: "hunter" } });
    fireEvent.blur(password);
    expect(describedBy(password)).toMatch(/^Password doesn't meet the requirements\./);
  });

  it("ticks the password rules live, and announces what's missing only when that changes", () => {
    renderWith(<SignupForm />);
    const password = screen.getByLabelText("Password");
    const items = () => screen.getAllByRole("listitem").map((li) => li.textContent);
    const live = () => document.querySelector("[aria-live=polite]")?.textContent;
    // Round 2: shown once the field is focused or filled (less small text before then), but its description throughout.
    const list = () => screen.getAllByRole("listitem", { hidden: true })[0].closest("ul");
    expect(list()).not.toBeVisible();
    expect(describedBy(password)).toContain("Needed: 8+ characters");
    fireEvent.focus(password);
    expect(list()).toBeVisible();
    fireEvent.blur(password);
    expect(list()).toBeVisible();
    expect(items()).toEqual(["Needed: 8+ characters", "Needed: Uppercase letter", "Needed: Lowercase letter", "Needed: Number"]);
    expect(live()).toBe("");

    fireEvent.change(password, { target: { value: "hunter" } });
    expect(items()).toEqual(["Needed: 8+ characters", "Needed: Uppercase letter", "Met: Lowercase letter", "Needed: Number"]);
    const before = live();
    expect(before).toBe("Still needed: 8+ characters, uppercase letter, number");
    fireEvent.change(password, { target: { value: "hunterx" } });
    expect(live()).toBe(before);

    fireEvent.change(password, { target: { value: "Hunter22x" } });
    expect(items().every((t) => t?.startsWith("Met: "))).toBe(true);
    expect(live()).toBe("Password meets the requirements");
  });

  it("show/hide password: a toggle button that keeps the value and the input's focus", () => {
    renderWith(<SignupForm />);
    const password = screen.getByLabelText("Password");
    fireEvent.change(password, { target: { value: "Hunter22x" } });
    const show = screen.getByRole("button", { name: "Show password" });
    expect(show).toHaveAttribute("type", "button");
    expect(show).toHaveAttribute("aria-pressed", "false");
    expect(password).toHaveAttribute("type", "password");
    expect(password).toHaveAttribute("autocomplete", "new-password");

    fireEvent.click(show);
    const hide = screen.getByRole("button", { name: "Hide password" });
    expect(hide).toHaveAttribute("aria-pressed", "true");
    expect(password).toHaveAttribute("type", "text");
    expect(password).toHaveValue("Hunter22x");
    fireEvent.click(hide);
    expect(password).toHaveAttribute("type", "password");
    // Pressing it doesn't take focus from the input.
    expect(fireEvent.mouseDown(hide)).toBe(false);
  });

  it("a server error about the account marks the email", async () => {
    renderWith(<SignupForm />, { signUp: vi.fn().mockRejectedValue(new Error("User already registered")) });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "mia@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Hunter222" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign up" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("User already registered");
    const email = screen.getByLabelText("Email");
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Password")).not.toHaveAttribute("aria-invalid");
    await waitFor(() => expect(document.activeElement).toBe(email));
  });

  // Round 2 (the owner's iPhone screenshot): the page's one privacy line, right under Sign up, for the email form and
  // Apple and Google alike.
  it("puts the one privacy line right under the Sign up button", () => {
    renderWith(<SignupForm />);
    const privacy = screen.getByRole("link", { name: "Privacy Policy" });
    const button = screen.getByRole("button", { name: "Sign up" });
    expect(button.compareDocumentPosition(privacy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(privacy).toHaveAttribute("href", "/privacy");
    const form = button.closest("form") as HTMLElement;
    expect(within(form).getByRole("link", { name: "Terms of Use" })).toHaveAttribute("href", "/terms");
    expect(within(form).getAllByRole("link", { name: "Privacy Policy" })).toHaveLength(1);
    expect(privacy.closest("p")).toHaveTextContent("By continuing you agree to the Terms of Use and Privacy Policy.");
  });
});

describe("VerifyForm", () => {
  it("reads ?email= into the field, then takes it out of the address bar, keeping next and the fragment", async () => {
    const before = window.location.href;
    window.history.replaceState(null, "", "/verify?email=mia%40example.com&next=%2Fevents%2Fneon-static#code");
    try {
      searchParams = new URLSearchParams("email=mia%40example.com&next=%2Fevents%2Fneon-static");
      renderWith(<VerifyForm />);
      expect(screen.getByLabelText("Email")).toHaveValue("mia@example.com");
      await waitFor(() => expect(window.location.search).toBe("?next=%2Fevents%2Fneon-static"));
      expect(window.location.pathname).toBe("/verify");
      expect(window.location.hash).toBe("#code");
      expect(window.location.href).not.toContain("mia");
      // Still in the field after the address changed.
      expect(screen.getByLabelText("Email")).toHaveValue("mia@example.com");
    } finally {
      window.history.replaceState(null, "", before);
    }
  });

  it("leaves an address without ?email= alone", () => {
    const before = window.location.href;
    window.history.replaceState(null, "", "/verify?next=%2Faccount");
    const replace = vi.spyOn(window.history, "replaceState");
    try {
      searchParams = new URLSearchParams("next=%2Faccount");
      renderWith(<VerifyForm />);
      expect(replace).not.toHaveBeenCalled();
    } finally {
      replace.mockRestore();
      window.history.replaceState(null, "", before);
    }
  });

  it("asks for the code before calling Supabase", async () => {
    searchParams = new URLSearchParams("email=mia%40example.com");
    const auth = renderWith(<VerifyForm />);
    fireEvent.click(screen.getByRole("button", { name: "Verify email" }));
    const code = screen.getByLabelText("Verification code");
    await waitFor(() => expect(document.activeElement).toBe(code));
    expect(describedBy(code)).toBe("Enter the verification code");
    expect(auth.confirmSignUp).not.toHaveBeenCalled();
  });

  it("a rejected code marks the code field", async () => {
    searchParams = new URLSearchParams("email=mia%40example.com");
    renderWith(<VerifyForm />, { confirmSignUp: vi.fn().mockRejectedValue(new Error("Token has expired or is invalid")) });
    fireEvent.change(screen.getByLabelText("Verification code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify email" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Token has expired or is invalid");
    const code = screen.getByLabelText("Verification code");
    expect(code).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(document.activeElement).toBe(code));
  });

  it("Resend code is a 44px target, asks for the email instead of being disabled, and is busy while sending", async () => {
    let resolve!: () => void;
    const resend = vi.fn(() => new Promise<void>((r) => (resolve = r)));
    renderWith(<VerifyForm />, { resendConfirmationCode: resend });
    const button = screen.getByRole("button", { name: "Resend code" });
    expect(button).toHaveClass("inline-flex", "min-h-11", "items-center");
    expect(button).not.toBeDisabled();

    fireEvent.click(button);
    const email = screen.getByLabelText("Email");
    await waitFor(() => expect(document.activeElement).toBe(email));
    expect(describedBy(email)).toBe("Enter your email");
    expect(resend).not.toHaveBeenCalled();

    fireEvent.change(email, { target: { value: "mia@example.com" } });
    button.focus();
    fireEvent.click(button);
    const busy = await screen.findByRole("button", { name: "Sending…" });
    expect(busy).toBe(button);
    expect(busy).not.toBeDisabled();
    expect(busy).toHaveAttribute("aria-disabled", "true");
    expect(document.activeElement).toBe(busy);
    fireEvent.click(busy);
    expect(resend).toHaveBeenCalledTimes(1);

    resolve();
    expect(await screen.findByText("New code sent.")).toHaveAttribute("role", "status");
  });
});

describe("ForgotPasswordForm", () => {
  it("asks for the email before calling Supabase, then checks the code and new password", async () => {
    const auth = renderWith(<ForgotPasswordForm />);
    fireEvent.click(screen.getByRole("button", { name: "Send reset code" }));
    const email = screen.getByLabelText("Email");
    await waitFor(() => expect(document.activeElement).toBe(email));
    expect(describedBy(email)).toBe("Enter your email");
    expect(auth.forgotPassword).not.toHaveBeenCalled();

    fireEvent.change(email, { target: { value: "mia@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset code" }));
    const code = await screen.findByLabelText("Reset code");
    expect(auth.forgotPassword).toHaveBeenCalledWith("mia@example.com", undefined);

    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
    await waitFor(() => expect(document.activeElement).toBe(code));
    expect(describedBy(code)).toBe("Enter the reset code");
    const newPassword = screen.getByLabelText("New password");
    expect(newPassword).toHaveAttribute("aria-invalid", "true");
    expect(describedBy(newPassword)).toMatch(/^Enter your new password \| .*8\+ characters/);
    expect(auth.confirmForgotPassword).not.toHaveBeenCalled();
  });

  it("the new password has the live rules and a show/hide toggle, and no confirm field", async () => {
    renderWith(<ForgotPasswordForm />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "mia@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset code" }));
    const newPassword = await screen.findByLabelText("New password");
    expect(screen.queryByLabelText(/confirm/i)).toBeNull();
    fireEvent.change(newPassword, { target: { value: "Hunter22x" } });
    expect(screen.getAllByRole("listitem").every((li) => li.textContent?.startsWith("Met: "))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(newPassword).toHaveAttribute("type", "text");
  });

  it("Send reset code is busy while it works, not disabled", async () => {
    renderWith(<ForgotPasswordForm />, { forgotPassword: vi.fn(pending) });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "mia@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset code" }));
    const busy = await screen.findByRole("button", { name: "Sending…" });
    expect(busy).not.toBeDisabled();
    expect(busy).toHaveAttribute("aria-disabled", "true");
  });

  /** Through the request and confirm steps to Reset password, with the code and a new password typed. */
  async function resetTo(press = true) {
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "mia@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset code" }));
    fireEvent.change(await screen.findByLabelText("Reset code"), { target: { value: "123456" } });
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "Hunter22x" } });
    if (press) fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
  }

  const STILL_SIGNED_IN = "We couldn’t sign you out everywhere. You’re still signed in on this device.";

  it("a password changed but not signed out everywhere: the code and password leave the screen; Try signing out again finishes the reset only", async () => {
    const finishPasswordReset = vi
      .fn<AuthContextValue["finishPasswordReset"]>()
      .mockRejectedValueOnce(new SignOutEverywhereError(new Error("Failed to fetch")))
      .mockResolvedValueOnce(undefined);
    const auth = renderWith(<ForgotPasswordForm next="/tickets" />, {
      confirmForgotPassword: vi.fn<AuthContextValue["confirmForgotPassword"]>().mockRejectedValue(new SignOutEverywhereError(new Error("Failed to fetch"))),
      finishPasswordReset,
    });
    await resetTo();
    // "Password changed." first (the reset worked), then what's left; focused, so it's read in full.
    const outcome = await screen.findByRole("alert");
    expect(outcome).toHaveTextContent(`Password changed.${STILL_SIGNED_IN}`);
    expect(within(outcome).getByText("Password changed.")).not.toHaveClass("text-danger");
    expect(within(outcome).getByText(STILL_SIGNED_IN)).not.toHaveClass("text-danger");
    expect(within(outcome).getByText(STILL_SIGNED_IN)).toHaveClass("border-danger");
    await waitFor(() => expect(outcome).toHaveFocus());
    expect(push).not.toHaveBeenCalled();
    // The used code and the new password are gone, from the screen and the form's state.
    expect(screen.queryByLabelText("Reset code")).toBeNull();
    expect(screen.queryByLabelText("New password")).toBeNull();
    expect(document.body).not.toHaveTextContent("Hunter22x");
    expect(document.querySelector("input")).toBeNull();
    const tryAgain = screen.getByRole("button", { name: "Try signing out again" });
    expect(tryAgain).toHaveAccessibleDescription(`Password changed. ${STILL_SIGNED_IN}`);
    expect(screen.getByRole("button", { name: "Sign out of this device only" })).toBeInTheDocument();

    // Still failing: said again (a new alert), still no sign in.
    const first = screen.getByRole("alert");
    fireEvent.click(tryAgain);
    await waitFor(() => expect(finishPasswordReset).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("alert")).not.toBe(first));
    expect(screen.getByRole("alert")).toHaveTextContent(STILL_SIGNED_IN);
    expect(push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Try signing out again" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/login?next=%2Ftickets"));
    expect(finishPasswordReset).toHaveBeenCalledTimes(2);
    // Only the reset's sign-out, never Sign out (which would forget a kept accept link) or the used code again.
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(auth.confirmForgotPassword).toHaveBeenCalledTimes(1);
  });

  it("then Sign out of this device only: this browser only, if it's still the reset account's (finishPasswordResetHere), then sign in", async () => {
    const auth = renderWith(<ForgotPasswordForm />, {
      confirmForgotPassword: vi.fn<AuthContextValue["confirmForgotPassword"]>().mockRejectedValue(new SignOutEverywhereError(new Error("Failed to fetch"))),
    });
    await resetTo();
    fireEvent.click(await screen.findByRole("button", { name: "Sign out of this device only" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/login"));
    expect(auth.finishPasswordResetHere).toHaveBeenCalledTimes(1);
    // Not an unbound local sign-out, which would end another account's session signed in here since.
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(auth.finishPasswordReset).not.toHaveBeenCalled();
  });

  it("the reset code's session had already ended: says the other devices weren't signed out, with Sign in", async () => {
    renderWith(<ForgotPasswordForm next="/tickets" />, {
      confirmForgotPassword: vi.fn<AuthContextValue["confirmForgotPassword"]>().mockRejectedValue(new SessionAlreadyEndedError()),
    });
    await resetTo();
    const outcome = await screen.findByRole("alert");
    expect(outcome).toHaveTextContent(
      "Password changed.You were already signed out on this device, so we couldn’t sign out your other devices. Sign in with your new password, then sign out to end them.",
    );
    await waitFor(() => expect(outcome).toHaveFocus());
    const signIn = screen.getByRole("link", { name: "Sign in" });
    expect(signIn).toHaveAttribute("href", "/login?next=%2Ftickets");
    expect(signIn).toHaveAttribute("aria-describedby", outcome.id);
    expect(document.querySelector("input")).toBeNull();
  });
});

describe("InlineReauth", () => {
  it("asks for the password before calling Supabase, and focuses it", async () => {
    const signIn = vi.fn();
    renderWith(<InlineReauth expectedAccount={{ email: "owner@example.com" }} onSignedIn={vi.fn()} />, { signIn });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    const password = screen.getByLabelText("Password");
    await waitFor(() => expect(document.activeElement).toBe(password));
    expect(describedBy(password)).toBe("Enter your password");
    expect(signIn).not.toHaveBeenCalled();
  });

  it("wrong credentials mark both fields; with the email locked, focus goes to the password", async () => {
    renderWith(<InlineReauth expectedAccount={{ email: "owner@example.com" }} onSignedIn={vi.fn()} />, {
      signIn: vi.fn().mockRejectedValue(new Error("Invalid login credentials")),
    });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid login credentials");
    expect(screen.getByLabelText("Email")).toHaveAttribute("aria-invalid", "true");
    const password = screen.getByLabelText("Password");
    expect(password).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(document.activeElement).toBe(password));
  });

  it("Sign in is busy while it works, not disabled", async () => {
    renderWith(<InlineReauth onSignedIn={vi.fn()} />, { signIn: vi.fn(pending) });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "me@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "hunter2" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    const busy = await screen.findByRole("button", { name: "Signing in…" });
    expect(busy).not.toBeDisabled();
    expect(busy).toHaveAttribute("aria-disabled", "true");
  });
});

describe("fieldsForAuthError", () => {
  it.each<[string, string[]]>([
    ["Invalid login credentials", ["email", "password"]],
    ["Password should be at least 6 characters.", ["password"]],
    ["Token has expired or is invalid", ["code"]],
    ["User already registered", ["email"]],
    ["Email not confirmed", ["email"]],
    ["Failed to fetch", []],
    ["Email rate limit exceeded", []],
    // A refused CAPTCHA token (lib/auth/turnstile.ts) is about no field, whatever the form.
    ["Couldn’t confirm you’re human. Try again.", []],
    ["captcha protection: request disallowed (timeout-or-duplicate)", []],
  ])("%s → %j", (message, fields) => {
    expect(fieldsForAuthError(message, ["email"])).toEqual(fields);
  });

  it("falls back to the form's guess for anything else", () => {
    expect(fieldsForAuthError("Something odd", ["code"])).toEqual(["code"]);
  });
});

describe("the weekly email at sign-up (web)", () => {
  const INTENT_KEY = "sheltuh:newsletter-intent";

  // Switched on (NEXT_PUBLIC_NEWSLETTER), as it will be once launched; the "switched off" tests below turn it off.
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_NEWSLETTER", "1");
    act(() => dismissNewsletterOptInNotice());
    resetNewsletterOptInNoticeForTests();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  const stored = () => {
    const raw = sessionStorage.getItem(INTENT_KEY);
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  };

  async function signUp(tick: boolean, email = "Mia@Example.com") {
    const auth = renderWith(<SignupForm />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: email } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Hunter222" } });
    if (tick) fireEvent.click(screen.getByRole("checkbox", { name: "Send me what's on each week" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign up" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    return auth;
  }

  async function verify(overrides: Partial<AuthContextValue> = {}, email = "mia@example.com") {
    searchParams = new URLSearchParams({ email });
    const auth = renderWith(<VerifyForm />, overrides);
    fireEvent.change(screen.getByLabelText(/code/i), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify email" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    return auth;
  }

  it("is an unticked box before Sign up, labelled and described from the registry, a 44px row with a 20px box", () => {
    renderWith(<SignupForm />);
    const box = screen.getByRole("checkbox", { name: "Send me what's on each week" });
    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleDescription("One email a week. Unsubscribe any time.");
    expect(box).toHaveClass("size-5");
    expect(box.closest("label")).toHaveClass("min-h-11");
    const button = screen.getByRole("button", { name: "Sign up" });
    expect(box.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a ticked sign-up keeps {email, version, at} for /verify; nothing is sent before the email is verified", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    await signUp(true);
    expect(stored()).toEqual({ email: "Mia@Example.com", version: "web_signup-2026-12", at: 1_800_000_000_000 });
    expect(setMyNewsletter).not.toHaveBeenCalled();
  });

  it("an unticked sign-up clears an earlier tick", async () => {
    rememberNewsletterIntent("mia@example.com", "web_signup-2026-12");
    await signUp(false);
    expect(stored()).toBeNull();
  });

  it("a refused sign-up keeps nothing", async () => {
    renderWith(<SignupForm />, { signUp: vi.fn().mockRejectedValue(new Error("User already registered")) });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "mia@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Hunter222" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Send me what's on each week" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign up" }));
    await screen.findByRole("alert");
    expect(stored()).toBeNull();
  });

  it("once verified, the same address (any case) is opted in with the version shown, for the verified account's own token, and the tick is cleared", async () => {
    setMyNewsletter.mockResolvedValue({ subscribed: true });
    rememberNewsletterIntent("Mia@Example.com", "web_signup-2026-12");
    const getAccessTokenFor = vi.fn().mockResolvedValue("new-account-token");
    await verify({ getAccessTokenFor });
    expect(setMyNewsletter).toHaveBeenCalledTimes(1);
    const [input, getToken] = setMyNewsletter.mock.calls[0] as [unknown, () => Promise<string>];
    expect(input).toEqual({ subscribed: true, consentVersion: "web_signup-2026-12" });
    await expect(getToken()).resolves.toBe("new-account-token");
    expect(getAccessTokenFor).toHaveBeenCalledWith({ email: "mia@example.com" });
    expect(stored()).toBeNull();
  });

  it("another address's tick opts nobody in, and is cleared", async () => {
    rememberNewsletterIntent("someone@example.com", "web_signup-2026-12");
    await verify();
    expect(setMyNewsletter).not.toHaveBeenCalled();
    expect(stored()).toBeNull();
  });

  it("a tick 24 hours old or more, or with a version that isn't a sign-up's, opts nobody in", async () => {
    rememberNewsletterIntent("mia@example.com", "web_signup-2026-12", Date.now() - NEWSLETTER_INTENT_MAX_AGE_MS);
    await verify();
    expect(setMyNewsletter).not.toHaveBeenCalled();
    cleanup();
    push.mockReset();
    rememberNewsletterIntent("mia@example.com", "footer-2026-12");
    await verify();
    expect(setMyNewsletter).not.toHaveBeenCalled();
  });

  it("no tick: nothing is sent", async () => {
    await verify();
    expect(setMyNewsletter).not.toHaveBeenCalled();
  });

  it("a failed opt-in is said on the page they land on, once, with Settings; Dismiss takes it away", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    setMyNewsletter.mockRejectedValue(new ApiError(500, "boom"));
    rememberNewsletterIntent("mia@example.com", "web_signup-2026-12");
    await verify();
    cleanup();
    // The next page's main content (components/SiteFrame.tsx renders the notice there).
    render(<NewsletterOptInNotice />);
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("We couldn’t turn on the weekly email. You can turn it on in Settings.");
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/account");
    // Kept for a full page load too, but only until it's read: a reload shows it once more, then never.
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(sessionStorage.getItem("sheltuh:newsletter-optin-failed")).toBeNull();
  });

  it("a successful opt-in says nothing", async () => {
    setMyNewsletter.mockResolvedValue({ subscribed: true });
    rememberNewsletterIntent("mia@example.com", "web_signup-2026-12");
    await verify();
    await waitFor(() => expect(setMyNewsletter).toHaveBeenCalled());
    cleanup();
    render(<NewsletterOptInNotice />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("switched off (NEXT_PUBLIC_NEWSLETTER not 1): no tick box, nothing noted, and /verify sends nothing even for a tick left from before", async () => {
    vi.stubEnv("NEXT_PUBLIC_NEWSLETTER", "");
    await signUp(false);
    expect(screen.queryByRole("checkbox", { name: /what's on/i })).toBeNull();
    expect(stored()).toBeNull();
    cleanup();
    push.mockReset();
    rememberNewsletterIntent("mia@example.com", "web_signup-2026-12");
    await verify();
    expect(setMyNewsletter).not.toHaveBeenCalled();
    // And the old tick is dropped.
    expect(stored()).toBeNull();
  });

  it("a failed opt-in never holds them up: they go on at once, and the warning has no address in it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setMyNewsletter.mockRejectedValue(new ApiError(503, "unavailable", undefined, { code: "newsletter_unavailable" }));
    rememberNewsletterIntent("mia@example.com", "web_signup-2026-12");
    await verify();
    expect(push).toHaveBeenCalledWith("/events");
    await waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/mia|example\.com/i);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("an opt-in still in flight doesn't hold up the navigation either", async () => {
    setMyNewsletter.mockReturnValue(pending());
    rememberNewsletterIntent("mia@example.com", "web_signup-2026-12");
    await verify();
    expect(setMyNewsletter).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledTimes(1);
  });
});
