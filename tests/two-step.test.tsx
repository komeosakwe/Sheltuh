// @vitest-environment jsdom
import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError } from "@supabase/supabase-js";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminShell from "@/components/admin/AdminShell";
import { AdminSummaryProvider } from "@/components/admin/AdminSummaryProvider";
import TwoStepSettings from "@/components/admin/TwoStepSettings";
import { ApiError } from "@/lib/api/client";
import { TwoStepError, twoStepFailure } from "@/lib/auth/two-step";
import { isMfaRequiredBody, twoStepCodeDigits } from "@/lib/two-step";
import { adminSummary, FakeAdminSummaryProvider } from "./test-utils/fakeAdminSummary";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

/**
 * Two-step sign-in for admins in the browser: which of Supabase Auth's answers mean what
 * (lib/auth/two-step.ts), its page (TwoStepSettings), and the step AdminShell shows in place of the admin
 * pages when the API answers `mfa_required`. Supabase Auth's calls are stand-ins here; e2e/admin-two-step.spec.ts
 * runs the real client against a mocked Auth.
 */

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin",
  useRouter: () => ({ push: vi.fn() }),
}));

const getTwoStepStatus = vi.fn();
const startTwoStepSetup = vi.fn();
const verifyTwoStepCode = vi.fn();
const removeTwoStep = vi.fn();
vi.mock("@/lib/auth/two-step", async (original) => ({
  ...(await original<typeof import("@/lib/auth/two-step")>()),
  getTwoStepStatus: () => getTwoStepStatus(),
  startTwoStepSetup: () => startTwoStepSetup(),
  verifyTwoStepCode: (...args: unknown[]) => verifyTwoStepCode(...args),
  removeTwoStep: (...args: unknown[]) => removeTwoStep(...args),
}));

const adminGetSummary = vi.fn();
vi.mock("@/lib/api/admin", () => ({ adminGetSummary: (...args: unknown[]) => adminGetSummary(...args) }));
// The frame's own parts (the nav, the drawer) aren't what's tested here.
vi.mock("@/components/admin/AdminFrame", () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div data-admin-main="" tabIndex={-1}>
      {children}
    </div>
  ),
}));

const SETUP = { factorId: "factor-new", secret: "JBSWY3DPEHPK3PXP", uri: "otpauth://totp/Sheltuh:admin@sheltuh.example?secret=JBSWY3DPEHPK3PXP&issuer=Sheltuh" };

beforeEach(() => {
  for (const mock of [getTwoStepStatus, startTwoStepSetup, verifyTwoStepCode, removeTwoStep, adminGetSummary]) mock.mockReset();
  removeTwoStep.mockResolvedValue(undefined);
});
afterEach(cleanup);

const codeField = () => screen.getByRole("textbox", { name: "6-digit code" });
const type = (value: string) => fireEvent.change(codeField(), { target: { value } });

describe("what Supabase Auth's answers mean", () => {
  const api = (status: number, code: string) => new AuthApiError("message", status, code);

  it.each([
    [api(422, "mfa_verification_failed"), "wrong-code"],
    [api(422, "mfa_challenge_expired"), "expired"],
    [api(404, "mfa_factor_not_found"), "expired"],
    [api(429, "over_request_rate_limit"), "too-many"],
    [api(429, "something_new"), "too-many"],
    [api(422, "mfa_totp_enroll_not_enabled"), "not-enabled"],
    [api(403, "session_not_found"), "signed-out"],
    [api(401, "something_new"), "signed-out"],
    [new AuthSessionMissingError(), "signed-out"],
    [new AuthRetryableFetchError("Failed to fetch", 0), "offline"],
    [api(500, "unexpected_failure"), "failed"],
    [new Error("anything"), "failed"],
    [null, "failed"],
  ])("%s is %s", (error, kind) => {
    expect(twoStepFailure(error)).toBe(kind);
  });

  it("only a 403 with the code is the API asking for a two-step code", () => {
    expect(isMfaRequiredBody(403, { error: "…", code: "mfa_required" })).toBe(true);
    expect(isMfaRequiredBody(403, { error: "Admin access required." })).toBe(false);
    expect(isMfaRequiredBody(401, { code: "mfa_required" })).toBe(false);
    expect(isMfaRequiredBody(403, undefined)).toBe(false);
  });

  it("a typed code is its digits", () => {
    expect(twoStepCodeDigits(" 123 456 ")).toBe("123456");
    expect(twoStepCodeDigits("12-34a")).toBe("1234");
  });
});

describe("the Two-step sign-in page", () => {
  it("off: sets up with the QR code and the key, refuses a short and a wrong code at the field, then says it's on", async () => {
    getTwoStepStatus.mockResolvedValueOnce({ factorId: null }).mockResolvedValue({ factorId: "factor-new" });
    startTwoStepSetup.mockResolvedValue(SETUP);
    verifyTwoStepCode.mockRejectedValueOnce(new TwoStepError("wrong-code")).mockResolvedValue(undefined);
    render(<TwoStepSettings />);

    expect(await screen.findByText("Off")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    const heading = await screen.findByRole("heading", { name: "Set up two-step sign-in" });
    expect(heading).toHaveFocus();
    expect(await screen.findByRole("img", { name: "QR code to set up your authenticator app" })).toBeInTheDocument();
    expect(document.querySelector("[data-two-step-key]")).toHaveTextContent("JBSW Y3DP EHPK 3PXP");

    const field = codeField();
    expect(field).toHaveAttribute("inputmode", "numeric");
    expect(field).toHaveAttribute("autocomplete", "one-time-code");

    // Too short: said at the field, nothing sent.
    type("123");
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(field).toHaveAccessibleDescription("Enter the 6-digit code"));
    expect(field).toBeInvalid();
    expect(field).toHaveFocus();
    expect(verifyTwoStepCode).not.toHaveBeenCalled();

    // Letters and spaces are dropped as they're typed; a wrong code clears the field and says so.
    type("12 34 56x");
    expect(field).toHaveValue("123456");
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(field).toHaveAccessibleDescription("That code isn’t right. Check your app and try again."));
    expect(verifyTwoStepCode).toHaveBeenCalledWith("factor-new", "123456");
    expect(field).toHaveValue("");
    expect(field).toHaveFocus();

    type("654321");
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    expect(await screen.findByText("On")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Two-step sign-in is on.");
    expect(screen.getByRole("heading", { name: "Authenticator app" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();
  });

  it("a set-up that can't start says why, and Try again starts it", async () => {
    getTwoStepStatus.mockResolvedValue({ factorId: null });
    startTwoStepSetup.mockRejectedValueOnce(new TwoStepError("offline")).mockResolvedValue(SETUP);
    render(<TwoStepSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Set up" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t reach Sheltüh. Check your connection and try again.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("textbox", { name: "6-digit code" })).toBeInTheDocument();
  });

  it("a set-up left too long starts again; no connection and too many tries keep the code", async () => {
    getTwoStepStatus.mockResolvedValue({ factorId: null });
    startTwoStepSetup.mockResolvedValue(SETUP);
    verifyTwoStepCode
      .mockRejectedValueOnce(new TwoStepError("offline"))
      .mockRejectedValueOnce(new TwoStepError("too-many"))
      .mockRejectedValueOnce(new TwoStepError("expired"));
    render(<TwoStepSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Set up" }));
    await screen.findByRole("textbox", { name: "6-digit code" });

    type("123456");
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t reach Sheltüh. Check your connection and try again.");
    expect(codeField()).toHaveValue("123456");

    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Too many tries. Wait a minute, then try again."));

    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t start the set-up. Try again."));
    expect(screen.queryByRole("textbox", { name: "6-digit code" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("textbox", { name: "6-digit code" })).toBeInTheDocument();
    expect(startTwoStepSetup).toHaveBeenCalledTimes(2);
  });

  it("cancelling a set-up drops its key and goes back to Off", async () => {
    getTwoStepStatus.mockResolvedValue({ factorId: null });
    startTwoStepSetup.mockResolvedValue(SETUP);
    render(<TwoStepSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Set up" }));
    await screen.findByRole("textbox", { name: "6-digit code" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Off")).toBeInTheDocument();
    expect(removeTwoStep).toHaveBeenCalledWith("factor-new");
    expect(screen.getByRole("heading", { name: "Authenticator app" })).toHaveFocus();
  });

  it("on: removing asks for a code first, then says it's off", async () => {
    getTwoStepStatus.mockResolvedValueOnce({ factorId: "factor-1" }).mockResolvedValue({ factorId: null });
    verifyTwoStepCode.mockResolvedValue(undefined);
    render(<TwoStepSettings />);
    expect(await screen.findByText("On")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByRole("heading", { name: "Remove two-step sign-in" })).toBeInTheDocument();
    expect(codeField()).toHaveFocus();
    expect(removeTwoStep).not.toHaveBeenCalled();
    type("123456");
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Off")).toBeInTheDocument();
    expect(verifyTwoStepCode).toHaveBeenCalledWith("factor-1", "123456");
    expect(removeTwoStep).toHaveBeenCalledWith("factor-1");
    expect(screen.getByRole("status")).toHaveTextContent("Two-step sign-in is off.");
  });

  it("says when the status can't be loaded, and tries again", async () => {
    getTwoStepStatus.mockRejectedValueOnce(new TwoStepError("offline")).mockResolvedValue({ factorId: null });
    render(<TwoStepSettings />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t reach Sheltüh.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Off")).toBeInTheDocument();
  });
});

describe("the admin pages when the API asks for a code", () => {
  const admin = () => fakeAuthValue({ isAdmin: true, email: "admin@sheltuh.example", userId: "u-admin" });
  const mfaRequired = () => new ApiError(403, "Enter your two-step sign-in code to continue.", undefined, { error: "…", code: "mfa_required" });

  function renderAdmin() {
    return render(
      <FakeAuthProvider value={admin()}>
        <AdminSummaryProvider>
          <AdminShell>
            <p>The admin page</p>
          </AdminShell>
        </AdminSummaryProvider>
      </FakeAuthProvider>,
    );
  }

  it("without the switch the pages show as before, and nothing asks Supabase Auth about two-step", async () => {
    adminGetSummary.mockResolvedValue(adminSummary());
    renderAdmin();
    expect(await screen.findByText("The admin page")).toBeInTheDocument();
    await waitFor(() => expect(adminGetSummary).toHaveBeenCalled());
    expect(screen.getByText("The admin page")).toBeInTheDocument();
    expect(getTwoStepStatus).not.toHaveBeenCalled();
  });

  it("a plain 403 (no longer an admin) isn't a request for a code", async () => {
    adminGetSummary.mockRejectedValue(new ApiError(403, "Admin access required.", undefined, { error: "Admin access required." }));
    renderAdmin();
    await waitFor(() => expect(adminGetSummary).toHaveBeenCalled());
    expect(screen.getByText("The admin page")).toBeInTheDocument();
    expect(getTwoStepStatus).not.toHaveBeenCalled();
  });

  it("an admin with an app set up enters a code, and the page follows with focus on it", async () => {
    adminGetSummary.mockRejectedValueOnce(mfaRequired()).mockResolvedValue(adminSummary());
    getTwoStepStatus.mockResolvedValue({ factorId: "factor-1" });
    verifyTwoStepCode.mockRejectedValueOnce(new TwoStepError("wrong-code")).mockResolvedValue(undefined);
    renderAdmin();

    expect(await screen.findByRole("heading", { name: "Enter your code" })).toBeInTheDocument();
    expect(screen.queryByText("The admin page")).toBeNull();
    await waitFor(() => expect(codeField()).toHaveFocus());

    type("111111");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(codeField()).toHaveAccessibleDescription("That code isn’t right. Check your app and try again."));
    expect(screen.queryByText("The admin page")).toBeNull();

    type("123456");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("The admin page")).toBeInTheDocument();
    expect(verifyTwoStepCode).toHaveBeenLastCalledWith("factor-1", "123456");
    expect(adminGetSummary).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(document.querySelector("[data-admin-main]")).toHaveFocus());
  });

  it("an admin with no app yet sets one up there, then the page follows", async () => {
    adminGetSummary.mockRejectedValueOnce(mfaRequired()).mockResolvedValue(adminSummary());
    getTwoStepStatus.mockResolvedValue({ factorId: null });
    startTwoStepSetup.mockResolvedValue(SETUP);
    verifyTwoStepCode.mockResolvedValue(undefined);
    renderAdmin();

    fireEvent.click(await screen.findByRole("button", { name: "Set up" }));
    await screen.findByRole("img", { name: "QR code to set up your authenticator app" });
    type("123456");
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    expect(await screen.findByText("The admin page")).toBeInTheDocument();
  });

  it("asks again if the API still wants a code afterwards", async () => {
    adminGetSummary.mockRejectedValue(mfaRequired());
    getTwoStepStatus.mockResolvedValue({ factorId: "factor-1" });
    verifyTwoStepCode.mockResolvedValue(undefined);
    renderAdmin();
    await screen.findByRole("heading", { name: "Enter your code" });
    type("123456");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(getTwoStepStatus).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("heading", { name: "Enter your code" })).toBeInTheDocument();
    expect(codeField()).toHaveValue("");
  });

  it("a fixed summary that asks for a code shows the step too (FakeAdminSummaryProvider)", async () => {
    getTwoStepStatus.mockResolvedValue({ factorId: "factor-1" });
    render(
      <FakeAuthProvider value={admin()}>
        <FakeAdminSummaryProvider value={{ mfaRequired: true }}>
          <AdminShell>
            <p>The admin page</p>
          </AdminShell>
        </FakeAdminSummaryProvider>
      </FakeAuthProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Enter your code" })).toBeInTheDocument();
    expect(screen.queryByText("The admin page")).toBeNull();
  });
});
