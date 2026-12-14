// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fieldsForAuthError } from "@/components/auth/AuthField";
import ForgotPasswordForm from "@/components/auth/ForgotPasswordForm";
import InlineReauth from "@/components/auth/InlineReauth";
import LoginForm from "@/components/auth/LoginForm";
import SignupForm from "@/components/auth/SignupForm";
import VerifyForm from "@/components/auth/VerifyForm";
import { LinkTryAgainError, SessionAlreadyEndedError, SignOutEverywhereError, type AuthContextValue } from "@/lib/auth/AuthContext";
import { clearPendingSignup, hasFreshPendingSignup, isPendingSignupFor, rememberPendingSignup } from "@/lib/auth/pending-signup";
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
  searchParams = new URLSearchParams();
  clearPendingSignup();
  window.history.replaceState(null, "", "/");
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

  it("a sign-up that sent a code marks this browser for the email's Verify email button, then goes to /verify", async () => {
    renderWith(<SignupForm />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "Mia@Example.com " } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Hunter222" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign up" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(await isPendingSignupFor("mia@example.com")).toBe(true);
    expect(await isPendingSignupFor("other@example.com")).toBe(false);
    // The address itself isn't stored, only its hash.
    expect(JSON.stringify(localStorage)).not.toContain("example.com");
  });

  it("an address that already has an account: says so, with Sign in and reset links, and stays on the page", async () => {
    const auth = renderWith(<SignupForm next="/events/x" />, { signUp: vi.fn().mockResolvedValue({ existing: true }) });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "mia@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Hunter222" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign up" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("You already have an account with this email. Sign in or reset your password.");
    expect(within(alert).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Fevents%2Fx");
    expect(within(alert).getByRole("link", { name: "reset your password" })).toHaveAttribute("href", "/forgot-password?next=%2Fevents%2Fx");
    expect(auth.signUp).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    const email = screen.getByLabelText("Email");
    expect(email).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(document.activeElement).toBe(email));
    // Editing the address clears it.
    fireEvent.change(email, { target: { value: "new@example.com" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(email).not.toHaveAttribute("aria-invalid", "true");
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
  const HASH = "a".repeat(56);
  /** The one-tap view's button (the code form shows first, for a moment, while the fragment is read). */
  const oneTapButton = async () => {
    await screen.findByText("Tap below to finish creating your account.");
    return screen.getByRole("button", { name: "Verify email" });
  };
  /** As SignupForm leaves it after a sign-up in this browser. */
  const markSignedUpHere = (email = "mia@example.com") => rememberPendingSignup(email);

  it("the email's one-tap link in the browser that signed up: one button, the fragment gone, then signed in and on", async () => {
    await markSignedUpHere();
    window.history.replaceState(null, "", `/verify?next=%2Fevents%2Fx#token_hash=${HASH}`);
    searchParams = new URLSearchParams("next=%2Fevents%2Fx");
    const auth = renderWith(<VerifyForm />);
    const button = (await oneTapButton());
    expect(screen.queryByLabelText("Verification code")).toBeNull();
    expect(window.location.hash).toBe("");
    expect(window.location.search).toBe("?next=%2Fevents%2Fx");
    // Nothing is used up until it's tapped.
    expect(auth.confirmSignUpLink).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/events/x"));
    expect(auth.confirmSignUpLink).toHaveBeenCalledWith(HASH);
    expect(auth.signOut).not.toHaveBeenCalled();
    // The marker is used up.
    expect(hasFreshPendingSignup()).toBe(false);
  });

  it("the link in another browser (no sign-up here): the code form, saying the button works only where they signed up", async () => {
    clearPendingSignup();
    window.history.replaceState(null, "", `/verify#token_hash=${HASH}`);
    const auth = renderWith(<VerifyForm />);
    expect(await screen.findByText(/only works in the browser you signed up in/)).toBeInTheDocument();
    expect(screen.getByLabelText("Verification code")).toBeInTheDocument();
    expect(auth.confirmSignUpLink).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("");
  });

  it("a link that confirms a different address than the one signed up here: signs this browser out again", async () => {
    await markSignedUpHere("mia@example.com");
    window.history.replaceState(null, "", `/verify#token_hash=${HASH}`);
    const auth = renderWith(<VerifyForm />, { confirmSignUpLink: vi.fn().mockResolvedValue("someone@else.com") });
    fireEvent.click((await oneTapButton()));
    expect(await screen.findByRole("alert")).toHaveTextContent("That link is for a different sign-up.");
    expect(auth.signOut).toHaveBeenCalledWith("local");
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Verification code")).toBeInTheDocument();
  });

  it("offline or rate limited: says so and keeps the button (the link may still work)", async () => {
    await markSignedUpHere();
    window.history.replaceState(null, "", `/verify#token_hash=${HASH}`);
    renderWith(<VerifyForm />, { confirmSignUpLink: vi.fn().mockRejectedValue(new LinkTryAgainError()) });
    fireEvent.click((await oneTapButton()));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t reach Sheltüh.");
    expect(screen.getByRole("button", { name: "Verify email" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Verification code")).toBeNull();
  });

  it("says how long codes last, and Paste code fills in the clipboard's code", async () => {
    const readText = vi.fn().mockResolvedValue("Your code is 4843 9188");
    vi.stubGlobal("navigator", { ...navigator, clipboard: { readText } });
    try {
      renderWith(<VerifyForm />);
      const code = screen.getByLabelText("Verification code");
      expect(describedBy(code)).toContain("Codes last 10 minutes.");
      fireEvent.click(await screen.findByRole("button", { name: "Paste code" }));
      await waitFor(() => expect(code).toHaveValue("48439188"));
      // Nothing code-like on the clipboard: says so, and leaves the field alone.
      readText.mockResolvedValueOnce("hello");
      fireEvent.click(screen.getByRole("button", { name: "Paste code" }));
      await waitFor(() => expect(describedBy(code)).toContain("No code to paste. Copy the code from the email first."));
      expect(code).toHaveValue("48439188");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a used or expired link: back to the code form, saying why", async () => {
    await markSignedUpHere();
    window.history.replaceState(null, "", `/verify#token_hash=${HASH}`);
    renderWith(<VerifyForm />, { confirmSignUpLink: vi.fn().mockRejectedValue(new Error("Email link is invalid or has expired")) });
    fireEvent.click((await oneTapButton()));
    expect(await screen.findByRole("alert")).toHaveTextContent("That link has expired or was already used.");
    expect(screen.getByLabelText("Verification code")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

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
    expect(describedBy(code)).toBe("Enter the verification code | Codes last 10 minutes.");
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
    expect(await screen.findByText("If this email still needs verifying, a new code is on its way.")).toHaveAttribute("role", "status");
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
    expect(describedBy(code)).toBe("Enter the reset code | Codes last 10 minutes.");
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
