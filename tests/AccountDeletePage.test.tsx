// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DeleteAccountPage from "@/app/account/delete/page";
import { ApiError } from "@/lib/api/client";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const getMyAccountDeletion = vi.fn();
const requestMyAccountDeletion = vi.fn();
vi.mock("@/lib/api/me", () => ({
  getMyAccountDeletion: (...args: unknown[]) => getMyAccountDeletion(...args),
  requestMyAccountDeletion: (...args: unknown[]) => requestMyAccountDeletion(...args),
}));

afterEach(cleanup);
beforeEach(() => {
  getMyAccountDeletion.mockReset();
  requestMyAccountDeletion.mockReset();
});

const REQUESTED_AT = "2026-12-02T01:00:00.000Z";

function renderPage(auth: AuthContextValue = fakeAuthValue({ userId: "u1", email: "mia@example.com" })) {
  return render(
    <FakeAuthProvider value={auth}>
      <DeleteAccountPage />
    </FakeAuthProvider>,
  );
}

const section = (name: string) => {
  const found = screen.getByRole("heading", { name }).closest("section");
  if (!found) throw new Error(`${name} not rendered`);
  return found;
};

describe("/account/delete — the page", () => {
  it("names Sheltüh and the Sheltüh Door app, gives the steps, and says what's deleted and what's kept, for how long", () => {
    renderPage(fakeAuthValue({ status: "signed-out", email: undefined, userId: undefined }));
    expect(screen.getByRole("heading", { level: 1, name: "Delete your Sheltüh account" })).toBeInTheDocument();
    expect(screen.getByText(/One account signs you in to Sheltüh and to the Sheltüh Door app\./)).toBeInTheDocument();

    const steps = section("Steps");
    expect(within(steps).getAllByRole("listitem")).toHaveLength(4);
    expect(steps).toHaveTextContent("sign out of the app on each phone");
    expect(steps).toHaveTextContent("Choose Delete my account, then Yes, delete my account.");
    expect(within(steps).getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute(
      "href",
      "mailto:support@sheltuh.com.au",
    );

    const deleted = section("What’s deleted");
    expect(deleted).toHaveTextContent("Your sign-in: your email address, password");
    expect(deleted).toHaveTextContent("Your Who’s Going profile");
    expect(deleted).toHaveTextContent("Your sign-in to the Sheltüh Door app stops working on every phone.");

    const kept = section("What’s kept, and for how long");
    expect(kept).toHaveTextContent("We keep them as financial records.");
    expect(kept).toHaveTextContent("for 12 months after the event ends");
    expect(kept).toHaveTextContent("until 25 months after the event ends, then it’s deleted");
    expect(kept).toHaveTextContent("until 2 years after the report is resolved");
    expect(kept).toHaveTextContent("Stripe handles card payments and keeps its own records of them");
    expect(kept).toHaveTextContent("Your organiser profile, your events, their orders and your payout records");
    expect(within(kept).getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
    expect(within(kept).getByRole("link", { name: "What organisers see" })).toHaveAttribute("href", "/privacy#organiser-orders");
  });

  it("signed out: the steps and a Sign in link back to this page, and no API call", () => {
    renderPage(fakeAuthValue({ status: "signed-out", email: undefined, userId: undefined }));
    const box = section("Ask us to delete it");
    expect(within(box).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Faccount%2Fdelete");
    expect(within(box).queryByRole("button", { name: "Delete my account" })).toBeNull();
    expect(getMyAccountDeletion).not.toHaveBeenCalled();
  });

  it("demo: says accounts aren't available, and calls nothing", () => {
    renderPage(fakeAuthValue({ configured: false, status: "signed-out" }));
    expect(screen.getByRole("note")).toHaveTextContent("Accounts aren’t available in this demo.");
    expect(screen.queryByRole("button", { name: "Delete my account" })).toBeNull();
    expect(getMyAccountDeletion).not.toHaveBeenCalled();
  });
});

describe("/account/delete — asking", () => {
  it("confirms first (focus on Cancel; Cancel returns it), then stores the request and shows Request received", async () => {
    getMyAccountDeletion.mockResolvedValue({ requested: false });
    requestMyAccountDeletion.mockResolvedValue({ requested: true, requestedAt: REQUESTED_AT });
    renderPage();
    const box = section("Ask us to delete it");
    const del = await within(box).findByRole("button", { name: "Delete my account" });
    expect(box).toHaveTextContent("Signed in as mia@example.com.");

    fireEvent.click(del);
    const confirm = within(box).getByRole("group", { name: /Ask us to delete this account\?/ });
    const cancel = within(confirm).getByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());
    expect(requestMyAccountDeletion).not.toHaveBeenCalled();
    fireEvent.click(cancel);
    await waitFor(() => expect(within(box).getByRole("button", { name: "Delete my account" })).toHaveFocus());

    fireEvent.click(within(box).getByRole("button", { name: "Delete my account" }));
    fireEvent.click(within(box).getByRole("button", { name: "Yes, delete my account" }));
    const received = await within(box).findByRole("heading", { name: "Request received" });
    await waitFor(() => expect(received).toHaveFocus());
    expect(requestMyAccountDeletion).toHaveBeenCalledTimes(1);
    expect(within(box).getByRole("status")).toHaveTextContent(
      "You asked on 2 December 2026 for the account mia@example.com to be deleted.",
    );
    expect(within(box).queryByRole("button", { name: "Delete my account" })).toBeNull();
  });

  it("on a revisit with an open request: Request received, and nothing to press", async () => {
    getMyAccountDeletion.mockResolvedValue({ requested: true, requestedAt: REQUESTED_AT });
    renderPage();
    const box = section("Ask us to delete it");
    expect(await within(box).findByRole("heading", { name: "Request received" })).toBeInTheDocument();
    expect(within(box).getByRole("status")).toHaveTextContent("You don’t need to ask again.");
    expect(within(box).queryByRole("button")).toBeNull();
    expect(requestMyAccountDeletion).not.toHaveBeenCalled();
  });

  it("a failed request keeps the confirm with an alert, and can be sent again", async () => {
    getMyAccountDeletion.mockResolvedValue({ requested: false });
    requestMyAccountDeletion
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce({ requested: true, requestedAt: REQUESTED_AT });
    renderPage();
    const box = section("Ask us to delete it");
    fireEvent.click(await within(box).findByRole("button", { name: "Delete my account" }));
    const yes = within(box).getByRole("button", { name: "Yes, delete my account" });
    fireEvent.click(yes);
    expect(await within(box).findByRole("alert")).toHaveTextContent("Couldn’t send your request. Try again.");
    fireEvent.click(within(box).getByRole("button", { name: "Yes, delete my account" }));
    expect(await within(box).findByRole("heading", { name: "Request received" })).toBeInTheDocument();
    expect(requestMyAccountDeletion).toHaveBeenCalledTimes(2);
  });

  it("an expired session says so, with Sign in back to this page", async () => {
    getMyAccountDeletion.mockRejectedValue(new ApiError(401, "Sign in required."));
    renderPage();
    const alert = await within(section("Ask us to delete it")).findByRole("alert");
    expect(alert).toHaveTextContent("Your session has expired. Sign in again to continue.");
    expect(within(alert).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Faccount%2Fdelete");
  });

  it("a failed check offers Try again, which looks again", async () => {
    getMyAccountDeletion.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce({ requested: false });
    renderPage();
    const box = section("Ask us to delete it");
    expect(await within(box).findByRole("alert")).toHaveTextContent("Couldn’t check your account. Try again.");
    fireEvent.click(within(box).getByRole("button", { name: "Try again" }));
    expect(await within(box).findByRole("button", { name: "Delete my account" })).toBeInTheDocument();
    expect(getMyAccountDeletion).toHaveBeenCalledTimes(2);
  });
});
