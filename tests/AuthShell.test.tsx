// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ForgotPasswordPage from "@/app/forgot-password/page";
import HelpPage from "@/app/help/page";
import LoginPage from "@/app/login/page";
import SignupPage from "@/app/signup/page";
import VerifyPage from "@/app/verify/page";
import { AUTH_PHOTO, AUTH_PHOTO_PAIR } from "@/components/auth/AuthShell";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import { FakeAuthProvider, fakeAuthValue } from "./test-utils/fakeAuth";

/**
 * The account pages in the redesign's sign-in frame (PR 6; the owner's sign-in mock): a licensed
 * photo with the page's own colour as a card on it, and in the card the wordmark, "Account", the
 * h1 and the page's own content. Sign-in's behaviour is tested in LoginForm, AuthForms,
 * AuthReturnPath and OAuthButtons; this is its anatomy.
 */

vi.mock("next/navigation", () => ({
  usePathname: () => "/login",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const signedOut: Partial<AuthContextValue> = { status: "signed-out", email: undefined, accessToken: undefined };

async function renderLogin({ flag = "google,apple", auth = {}, next }: { flag?: string; auth?: Partial<AuthContextValue>; next?: string } = {}) {
  vi.stubEnv("NEXT_PUBLIC_AUTH_PROVIDERS", flag);
  const element = await LoginPage({ searchParams: Promise.resolve(next ? { next } : {}) } as PageProps<"/login">);
  return render(<FakeAuthProvider value={fakeAuthValue({ ...signedOut, ...auth })}>{element}</FakeAuthProvider>);
}

const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

/** The backdrop photo's path (next/image wraps it in /_next/image?url=…). */
const photoSrc = (container: HTMLElement) => decodeURIComponent(container.querySelector("img")?.getAttribute("src") ?? "");

describe("/login on the way to accept a ticket (Latte's 1201 \"2 Sign in (from Accept)\")", () => {
  it("says so (Accept your ticket, Sign in to accept), over two photos, and keeps every way in: email and password, Apple, Google", async () => {
    const { container } = await renderLogin({ next: "/tickets/accept" });
    expect(screen.getByRole("heading", { level: 1, name: "Sign in to accept" })).toBeInTheDocument();
    expect(screen.getByText("Accept your ticket")).toBeInTheDocument();
    expect(screen.getByText("Sign in or create an account, then accept the ticket to get your own QR code.")).toBeInTheDocument();
    const backdrop = container.querySelector("[data-auth-backdrop='pair']") as HTMLElement;
    expect(backdrop.querySelectorAll("img")).toHaveLength(2);
    // On phones, the first photo as a strip (the frame's); the pair from 1024.
    expect(backdrop).toHaveClass("grid-cols-1", "lg:grid-cols-2");
    expect(backdrop.children[1]).toHaveClass("max-lg:hidden");
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Apple/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Google/ })).toBeInTheDocument();
  });

  it("any other next: the usual page", async () => {
    await renderLogin({ next: "/tickets" });
    expect(screen.getByRole("heading", { level: 1, name: "Welcome to Sheltüh" })).toBeInTheDocument();
    expect(screen.queryByText("Accept your ticket")).toBeNull();
  });
});

describe("/login (the sign-in mock)", () => {
  it("the mock's copy: the wordmark, Account, Welcome to Sheltüh and its line", async () => {
    const { container } = await renderLogin();
    const h1 = screen.getByRole("heading", { level: 1, name: "Welcome to Sheltüh" });
    expect(screen.getByText("Find your place, find your people.")).toBeInTheDocument();
    expect(screen.getByText("Account")).toBeInTheDocument();
    // The wordmark is decorative: the h1 names the page.
    const wordmark = container.querySelector("svg[aria-hidden='true']");
    expect(wordmark).not.toBeNull();
    expect(follows(wordmark as Element, h1)).toBe(true);
    // Round 2: not on phones (the header shows the mark), so Apple and Google fit the first screen.
    expect(wordmark).toHaveClass("hidden", "sm:block");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("in the mock's order: email, Continue, Or continue with, the buttons, the one privacy line, then Create an account and Find my tickets", async () => {
    await renderLogin();
    const order = [
      screen.getByRole("heading", { level: 1 }),
      screen.getByLabelText("Email"),
      screen.getByRole("button", { name: "Continue" }),
      screen.getByText("Or continue with"),
      screen.getByRole("button", { name: "Continue with Apple" }),
      screen.getByRole("button", { name: "Continue with Google" }),
      screen.getByText(/^By continuing you agree to the/),
      screen.getByRole("link", { name: "Create an account" }),
      screen.getByRole("link", { name: "Find my tickets" }),
    ];
    for (let i = 1; i < order.length; i++) expect(follows(order[i - 1], order[i])).toBe(true);
    expect(screen.getByText(/^New here\?/)).toContainElement(screen.getByRole("link", { name: "Create an account" }));
  });

  it("keeps the vendors' own titles (never a bare Google or Apple) and the email placeholder", async () => {
    await renderLogin();
    expect(screen.queryByRole("button", { name: "Google" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Apple" })).toBeNull();
    expect(screen.getByLabelText("Email")).toHaveAttribute("placeholder", "you@example.com");
  });

  it("the card fits its content (Round 2): 480px at most, 40px padding from 1024px (32px above and below under it), the h1 24/32 then 32/40, groups 24px apart", async () => {
    const { container } = await renderLogin();
    const card = container.querySelector("[data-auth-card]");
    // Phones (Round 2, the owner's iPhone screenshot): 24px above and below, groups 20px apart.
    expect(card).toHaveClass("max-w-120", "py-6", "sm:py-8", "lg:p-10");
    expect(card?.className).not.toMatch(/\bmd:max-w-|\bh-\d|\bmin-h-/);
    expect(screen.getByRole("heading", { level: 1 })).toHaveClass("heading-section-l");
    expect(screen.getByRole("heading", { level: 1 })).not.toHaveClass("heading-xl");
    // The page's own groups (form, social, links): 24px apart, 24px below the heading.
    const groups = card?.lastElementChild;
    expect(groups).toHaveClass("mt-5", "sm:mt-6", "flex", "flex-col", "gap-5", "sm:gap-6");
    // Fields: the label 14/20 Medium, 8px above its field; 16px between fields and Continue.
    const label = (screen.getByLabelText("Email") as HTMLInputElement).labels?.[0];
    expect(label).toHaveClass("body-s", "font-medium");
    expect(label?.parentElement).toHaveClass("gap-2");
    expect(label?.closest("form")).toHaveClass("gap-4");
    // Continue: M 48 with the 16 SemiBold label (.btn), neither size class; Apple's and Google's keep their vendor rules.
    const submit = screen.getByRole("button", { name: "Continue" });
    expect(submit).not.toHaveClass("btn-sm");
    expect(submit).not.toHaveClass("btn-lg");
    expect(screen.getByRole("button", { name: "Continue with Google" })).toHaveClass("btn-oauth", "btn-oauth-google");
    expect(screen.getByRole("button", { name: "Continue with Apple" })).toHaveClass("btn-oauth", "btn-oauth-apple");
  });

  it("Continue is the page's one orange action, its arrow decorative", async () => {
    const { container } = await renderLogin();
    const submit = screen.getByRole("button", { name: "Continue" });
    expect(submit).toHaveAttribute("type", "submit");
    expect(submit).toHaveClass("btn-signal");
    expect(submit.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelectorAll(".btn-signal")).toHaveLength(1);
  });

  it("the backdrop is the two Sheltüh brand photos, decorative, the second from 1024px only", async () => {
    const { container } = await renderLogin();
    expect(photoSrc(container)).toContain(AUTH_PHOTO);
    expect(AUTH_PHOTO).toMatch(/^\/brand\//);
    const backdrop = container.querySelector("[data-auth-backdrop='single']") as HTMLElement;
    const imgs = backdrop.querySelectorAll("img");
    expect(Array.from(imgs, (img) => decodeURIComponent(img.getAttribute("src") ?? ""))).toEqual([
      expect.stringContaining(AUTH_PHOTO_PAIR[0]),
      expect.stringContaining(AUTH_PHOTO_PAIR[1]),
    ]);
    imgs.forEach((img) => expect(img).toHaveAttribute("alt", ""));
    expect(backdrop.children[1]).toHaveClass("max-lg:hidden");
  });

  it("in the demo: no buttons, the email form's own notice and privacy line, Find my tickets but no Create an account", async () => {
    await renderLogin({ auth: { configured: false } });
    expect(screen.getByRole("alert")).toHaveTextContent("Accounts aren’t configured in this environment yet.");
    expect(screen.queryByRole("button", { name: /Continue with/ })).toBeNull();
    expect(screen.queryByText("Or continue with")).toBeNull();
    expect(screen.getAllByRole("link", { name: "Privacy Policy" })).toHaveLength(1);
    // No accounts in the demo: nothing to create, but tickets can still be found.
    expect(screen.queryByRole("link", { name: "Create an account" })).toBeNull();
    expect(screen.queryByText(/New here\?/)).toBeNull();
    expect(screen.getByRole("link", { name: "Find my tickets" })).toBeInTheDocument();
  });
});

describe("the other account pages share the frame", () => {
  it.each([
    ["/signup", "Create an account", () => SignupPage({ searchParams: Promise.resolve({}) } as PageProps<"/signup">)],
    [
      "/forgot-password",
      "Reset your password",
      () => ForgotPasswordPage({ searchParams: Promise.resolve({}) } as PageProps<"/forgot-password">),
    ],
    ["/verify", "Verify your email", () => VerifyPage()],
  ] as const)("%s: the photo, Account and its own h1", async (_path, title, page) => {
    const { container } = render(
      <FakeAuthProvider value={fakeAuthValue(signedOut)}>{await page()}</FakeAuthProvider>,
    );
    expect(screen.getByRole("heading", { level: 1, name: title })).toHaveClass("heading-section-l");
    expect(screen.getByText("Account")).toBeInTheDocument();
    expect(photoSrc(container)).toContain(AUTH_PHOTO);
    // The same fitted card, and its fields' 14/20 labels 8px above them, 16px apart.
    expect(container.querySelector("[data-auth-card]")).toHaveClass("max-w-120", "py-6", "sm:py-8", "lg:p-10");
    // A field whose label stands alone (no "Forgot password?" row beside it): its wrapper is the 8px gap.
    const label = Array.from(container.querySelectorAll("form label")).find((el) => !el.parentElement?.classList.contains("justify-between"));
    expect(label).toHaveClass("body-s", "font-medium");
    expect(label?.parentElement).toHaveClass("flex", "flex-col", "gap-2");
    expect(label?.closest("form")).toHaveClass("gap-4");
  });

  it("/signup's Sign up is the same orange M button as /login's Continue", async () => {
    vi.stubEnv("NEXT_PUBLIC_AUTH_PROVIDERS", "");
    render(
      <FakeAuthProvider value={fakeAuthValue(signedOut)}>
        {await SignupPage({ searchParams: Promise.resolve({}) } as PageProps<"/signup">)}
      </FakeAuthProvider>,
    );
    const submit = screen.getByRole("button", { name: "Sign up" });
    expect(submit).toHaveClass("btn", "btn-signal");
    expect(submit).not.toHaveClass("btn-lg");
  });
});

describe("Find my tickets' destination", () => {
  it("Help's Where are my tickets? has the anchor", () => {
    const { container } = render(<HelpPage />);
    const section = container.querySelector("#where-are-my-tickets");
    expect(section).not.toBeNull();
    expect(within(section as HTMLElement).getByRole("heading", { level: 2 })).toHaveTextContent("Where are my tickets?");
    // Signed in with the buying email, they're in My tickets too.
    expect(within(section as HTMLElement).getByRole("link", { name: "My tickets" })).toHaveAttribute("href", "/tickets");
  });

  it("Help's How do I delete my account? links to the delete page and names the app's way", () => {
    vi.stubEnv("ACCOUNT_DELETION", "1");
    const { container } = render(<HelpPage />);
    const section = container.querySelector<HTMLElement>("#delete-account");
    if (!section) throw new Error("no #delete-account");
    expect(within(section).getByRole("heading", { level: 2 })).toHaveTextContent("How do I delete my account?");
    expect(within(section).getByRole("link", { name: "Delete your account" })).toHaveAttribute("href", "/account/delete");
    expect(section).toHaveTextContent("If you have the Sheltüh app, you can also open Me, then the menu (⋯), Account and Delete account");
  });
});
