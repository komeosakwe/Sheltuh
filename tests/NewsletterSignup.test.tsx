// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NewsletterSignup from "@/components/footer/NewsletterSignup";
import { ApiError } from "@/lib/api/client";
import { currentNewsletterConsent } from "@/lib/newsletter";

/*
 * The footer's weekly email sign-up (docs/architecture.md, "Weekly email
 * (beehiiv)"): labelled field, errors that describe it, the result in a status
 * region, a honeypot nobody can reach, nothing fetched until Sign up, and
 * nothing at all in the demo.
 */

const subscribeToNewsletter = vi.fn();
vi.mock("@/lib/api/newsletter", () => ({
  subscribeToNewsletter: (...args: unknown[]) => subscribeToNewsletter(...args),
}));

const { api, nav } = vi.hoisted(() => ({ api: { configured: true }, nav: { pathname: "/" as string | null } }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  get isApiConfigured() {
    return api.configured;
  },
}));

const fetchSpy = vi.fn();

beforeEach(() => {
  api.configured = true;
  nav.pathname = "/";
  subscribeToNewsletter.mockReset();
  fetchSpy.mockReset();
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const field = () => screen.getByRole("textbox", { name: "Email" });
const signUp = () => screen.getByRole("button", { name: /^Sign(ing)? up/ });

function fillAndSend(value: string) {
  fireEvent.change(field(), { target: { value } });
  fireEvent.click(signUp());
}

/** What the field's aria-describedby reads, in order. */
function description(): string[] {
  return (field().getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? "");
}

describe("NewsletterSignup", () => {
  it("is a section headed What's on each week, with a labelled Email field, Sign up, the registry's small print and the Privacy Policy under it", () => {
    render(<NewsletterSignup />);
    const section = screen.getByRole("region", { name: "What’s on each week" });
    // A label, not a heading: the footer stays out of every page's heading outline.
    expect(within(section).queryByRole("heading")).toBeNull();
    expect(within(section).getByText("What’s on each week")).toHaveClass("font-heading");
    expect(field()).toHaveAttribute("type", "email");
    expect(field()).toHaveAttribute("autocomplete", "email");
    expect(signUp()).toHaveAttribute("type", "submit");
    const small = within(section).getByText("One email a week. Unsubscribe any time.");
    expect(small).toHaveClass("font-mono");
    const privacy = within(section).getByRole("link", { name: "Privacy Policy" });
    expect(privacy).toHaveAttribute("href", "/privacy");
    expect(small.compareDocumentPosition(privacy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(description()).toEqual(["One email a week. Unsubscribe any time."]);
  });

  it("shows the footer's registry wording: what's recorded with the sign-up is what's on screen", () => {
    const consent = currentNewsletterConsent("footer");
    render(<NewsletterSignup />);
    const section = screen.getByRole("region", { name: consent.label });
    expect(within(section).getByRole("button", { name: consent.action })).toHaveAttribute("type", "submit");
    expect(within(section).getByText(consent.hint)).toBeInTheDocument();
    expect(consent.text).toBe(`${consent.label}. ${consent.hint} [${consent.action}]`);
  });

  it.each(["/newsletter/confirm", "/newsletter"])("isn't shown on %s (the confirm page is about this sign-up)", (path) => {
    nav.pathname = path;
    render(<NewsletterSignup />);
    expect(screen.queryByRole("textbox", { name: "Email" })).toBeNull();
  });

  it("a new page starts a fresh form: no earlier result, error or half-typed address", async () => {
    subscribeToNewsletter.mockResolvedValue({ status: "confirmation_sent", expiresInHours: 72 });
    const { rerender } = render(<NewsletterSignup />);
    fillAndSend("mia@example.com");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Check your inbox to confirm."));
    nav.pathname = "/events";
    rerender(<NewsletterSignup />);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    // An error and a typed address go too.
    fillAndSend("mia@");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    nav.pathname = "/about";
    rerender(<NewsletterSignup />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(field()).toHaveValue("");
    expect(field()).not.toHaveAttribute("aria-invalid");
  });

  it("an out-of-date page (the consent version refused) says the field error's words, not the generic line", async () => {
    subscribeToNewsletter.mockRejectedValue(
      new ApiError(400, "Check the highlighted fields.", { consentVersion: "This form is out of date. Reload the page and try again." }),
    );
    render(<NewsletterSignup />);
    fillAndSend("mia@example.com");
    expect(await screen.findByRole("alert")).toHaveTextContent("This form is out of date. Reload the page and try again.");
    expect(field()).not.toHaveAttribute("aria-invalid");
  });

  it.each(["/signup", "/login", "/verify"])("isn't shown on %s, whose own form has an Email field and a Sign up", (path) => {
    nav.pathname = path;
    const { container } = render(<NewsletterSignup />);
    expect(container).toBeEmptyDOMElement();
  });

  it.each(["/", "/events", "/signups", "/forgot-password"])("is shown on %s", (path) => {
    nav.pathname = path;
    render(<NewsletterSignup />);
    expect(screen.getByRole("region", { name: "What’s on each week" })).toBeInTheDocument();
  });

  it("fetches nothing on mount", () => {
    render(<NewsletterSignup />);
    expect(subscribeToNewsletter).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("checks the address first: an empty or malformed one marks and focuses the field, described by the error, and sends nothing", async () => {
    render(<NewsletterSignup />);
    fireEvent.click(signUp());
    await waitFor(() => expect(field()).toHaveFocus());
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter your email address.");
    expect(description()[0]).toBe("Enter your email address.");
    fillAndSend("mia@");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid email address.");
    expect(subscribeToNewsletter).not.toHaveBeenCalled();
    // Typing clears it.
    fireEvent.change(field(), { target: { value: "mia@example.com" } });
    expect(field()).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sends the address, the footer's consent version and the honeypot as left, then says Check your inbox in the status region", async () => {
    let resolve: (value: unknown) => void = () => {};
    subscribeToNewsletter.mockReturnValue(new Promise((r) => (resolve = r)));
    render(<NewsletterSignup />);
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    fillAndSend("  mia@example.com ");
    expect(subscribeToNewsletter).toHaveBeenCalledWith({ email: "mia@example.com", consentVersion: "footer-2026-12", nl_hp: "" });
    // Busy, not disabled: it keeps focus, and a second press sends nothing.
    expect(signUp()).toHaveTextContent("Signing up…");
    expect(signUp()).toHaveAttribute("aria-disabled", "true");
    expect(signUp()).not.toBeDisabled();
    fireEvent.click(signUp());
    expect(subscribeToNewsletter).toHaveBeenCalledTimes(1);
    await act(async () => resolve({ status: "confirmation_sent", expiresInHours: 72 }));
    expect(status).toHaveTextContent("Check your inbox to confirm.");
    expect(field()).toHaveValue("");
    expect(signUp()).toHaveTextContent("Sign up");
  });

  it.each([
    [new ApiError(429, "Too many sign-ups from this connection.", undefined, { code: "rate_limited" }), "Too many tries. Try again later."],
    [new ApiError(503, "busy", undefined, { code: "newsletter_busy" }), "Sign-ups are busy right now. Try again later."],
    [new ApiError(503, "off", undefined, { code: "newsletter_unavailable" }), "Email sign-up isn't available right now. Try again later."],
    [new ApiError(500, "boom"), "Couldn't sign you up just now. Try again in a moment."],
    [new ApiError(0, "Couldn't reach the server. Check your connection and try again."), "Couldn't reach the server. Check your connection and try again."],
  ])("explains %s in an alert, without marking the field", async (err, message) => {
    subscribeToNewsletter.mockRejectedValue(err);
    render(<NewsletterSignup />);
    fillAndSend("mia@example.com");
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(field()).not.toHaveAttribute("aria-invalid");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("the API's field error marks the field: Enter a valid email address.", async () => {
    subscribeToNewsletter.mockRejectedValue(new ApiError(400, "Enter a valid email.", { email: "Enter a valid email." }));
    render(<NewsletterSignup />);
    fillAndSend("mia@example.com");
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a valid email address.");
    expect(field()).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(field()).toHaveFocus());
  });

  it("a mistyped domain (email_typo) offers the server's suggestion; Use this puts it in the field and focus back there", async () => {
    subscribeToNewsletter.mockRejectedValue(
      new ApiError(400, "That email address looks mistyped.", { email: "x" }, { code: "email_typo", suggestion: "mia@gmail.com" }),
    );
    render(<NewsletterSignup />);
    fillAndSend("mia@gmial.com");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("That email looks mistyped. Did you mean mia@gmail.com?");
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(description()[0]).toBe("That email looks mistyped. Did you mean mia@gmail.com?");
    fireEvent.click(screen.getByRole("button", { name: "Use this" }));
    expect(field()).toHaveValue("mia@gmail.com");
    expect(field()).toHaveFocus();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("an address that can't receive email (email_no_mail) says so", async () => {
    subscribeToNewsletter.mockRejectedValue(new ApiError(400, "x", { email: "x" }, { code: "email_no_mail" }));
    render(<NewsletterSignup />);
    fillAndSend("mia@nowhere.example");
    expect(await screen.findByRole("alert")).toHaveTextContent("That email address can't receive email.");
    expect(screen.queryByRole("button", { name: "Use this" })).toBeNull();
  });

  it("the honeypot is off-screen in an aria-hidden wrapper, out of the tab order and autofill, and its value is sent as filled", async () => {
    subscribeToNewsletter.mockResolvedValue({ status: "confirmation_sent", expiresInHours: 72 });
    const { container } = render(<NewsletterSignup />);
    const trap = container.querySelector<HTMLInputElement>('input[name="nl_hp"]');
    expect(trap).not.toBeNull();
    if (!trap) return;
    expect(trap).toHaveAttribute("tabindex", "-1");
    expect(trap).toHaveAttribute("autocomplete", "off");
    expect(trap.closest("[aria-hidden='true']")).toHaveClass("sr-only");
    // Not exposed to assistive technology: only the one Email textbox.
    expect(screen.getAllByRole("textbox")).toEqual([field()]);
    fireEvent.change(trap, { target: { value: "bot was here" } });
    fillAndSend("mia@example.com");
    await waitFor(() => expect(subscribeToNewsletter).toHaveBeenCalled());
    expect(subscribeToNewsletter.mock.calls[0][0]).toMatchObject({ nl_hp: "bot was here" });
  });

  it("demo: the field is disabled, Sign up says why and sends nothing", () => {
    api.configured = false;
    render(<NewsletterSignup />);
    expect(field()).toBeDisabled();
    expect(signUp()).toHaveAttribute("aria-disabled", "true");
    expect(signUp()).toHaveAccessibleDescription(/Not available in this demo\./);
    expect(screen.getByRole("note")).toHaveTextContent("Not available in this demo.");
    fireEvent.click(signUp());
    fireEvent.submit(signUp().closest("form") as HTMLFormElement);
    expect(subscribeToNewsletter).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
